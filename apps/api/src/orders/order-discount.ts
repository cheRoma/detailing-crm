import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService, COUNTER_DISCOUNT, CounterDiscountHistory } from '../audit/audit.service';
import { badRequestWithCode } from '../common/coded-exception';
import { orderTotals, type PricedItem } from './order-math';
import { ORDER_CODES } from './order-error-codes';

export const DISCOUNT_REASON_THRESHOLD = new Prisma.Decimal(1000);
export const discountReasonRequired = () => badRequestWithCode(
  'Укажите причину разовой скидки свыше 1 000 ₽', ORDER_CODES.DISCOUNT_REASON_REQUIRED,
);

export function percentageDiscount(subtotal: Prisma.Decimal, percent: number): Prisma.Decimal {
  return subtotal.mul(percent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function worksSubtotal(items: PricedItem[]) {
  return orderTotals(items, new Prisma.Decimal(0)).worksTotal;
}

export type LockedDiscount = {
  discount_amount: Prisma.Decimal;
  discount_pct: number | null;
  discount_pct_needs_approval: boolean;
};

export async function latestDiscountEvent(db: Prisma.TransactionClient, orgId: string, orderId: string) {
  const row = await db.activityLog.findFirst({
    where: { orgId, entityType: 'orders', entityId: orderId, action: COUNTER_DISCOUNT },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { createdAt: true, metadata: true },
  });
  if (!row) return null;
  const event = row.metadata as CounterDiscountHistory;
  return { createdAt: row.createdAt, reason: event.reason, active: event.active };
}

type DiscountChange = {
  amount: Prisma.Decimal;
  pct: number | null;
  reason?: string | null;
  // The operator selected different terms, rather than just adding or removing work.
  newTerms?: boolean;
  reasonOnly?: boolean;
  previousSubtotal?: Prisma.Decimal;
  subtotal?: Prisma.Decimal;
};

/** Called under FOR UPDATE, before removing any data used for the snapshot. A visit without
 * an actor or a required reason may leave this order alone and open a separate one. */
export async function recordDiscountChange(
  tx: Prisma.TransactionClient, audit: AuditService, orgId: string, orderId: string,
  before: LockedDiscount, after: DiscountChange, actor?: { userId: string; role?: string },
): Promise<'untracked' | 'recorded' | 'missing-reason'> {
  const termsChanged = !before.discount_amount.equals(after.amount) || before.discount_pct !== after.pct;
  const fixedBefore = before.discount_pct === null && before.discount_amount.gt(0);
  const fixedAfter = after.pct === null && after.amount.gt(0);
  if (!termsChanged && after.reason === undefined && !(after.subtotal && fixedBefore)) return 'untracked';
  // A fixed amount can exceed the work value (old orders and direct API writes). Report what
  // the customer actually saved, while preserving the fixed agreement for future appends.
  let fromAmount = before.discount_amount;
  let toAmount = after.amount;
  if (fixedBefore || fixedAfter) {
    const base = after.previousSubtotal ?? worksSubtotal(await tx.orderItem.findMany({ where: { orderId }, select: { qty: true, price: true } }));
    if (fixedBefore) fromAmount = Prisma.Decimal.min(fromAmount, base);
    if (fixedAfter) toAmount = Prisma.Decimal.min(toAmount, after.subtotal ?? base);
  }
  const changed = termsChanged || !fromAmount.equals(toAmount);
  if (!changed && after.reason === undefined) return 'untracked';
  const latest = await latestDiscountEvent(tx, orgId, orderId);
  const current = latest?.active ? latest : null;
  const supplied = after.reason?.trim() || null;
  if (!changed) {
    if (after.reasonOnly && !current) throw new BadRequestException('У заказа нет действующей скидки в журнале');
    if (after.reasonOnly && !supplied) return 'missing-reason';
    if (!current || !supplied || supplied === current.reason) return 'untracked';
  }

  const growth = toAmount.gt(fromAmount);
  const large = toAmount.gt(DISCOUNT_REASON_THRESHOLD);
  // The existing bit identifies an admin's one-off percentage, including on old orders.
  // Inherited client percentages never set it. Owner-initiated grants are not counter grants.
  const startsLog = large && (after.newTerms
    ? actor?.role === 'ADMIN'
    : growth && (before.discount_pct_needs_approval || fixedAfter && actor?.role !== 'OWNER'));
  if (!current && !startsLog) return 'untracked';
  if (!actor || (!current && !supplied)) return 'missing-reason';
  const reason = supplied ?? current?.reason ?? null;
  if (actor.role !== 'OWNER' && large && (after.newTerms ? !supplied : growth && !reason)) return 'missing-reason';

  const author = await tx.user.findFirstOrThrow({ where: { orgId, id: actor.userId }, select: { name: true } });
  const { client } = await tx.order.findFirstOrThrow({ where: { orgId, id: orderId }, select: { client: { select: { id: true, name: true } } } });
  await audit.record({
    orgId, userId: actor.userId, entityType: 'orders', entityId: orderId, action: COUNTER_DISCOUNT,
    // Transaction start is not lock-acquisition order. Keep the chain ordered even in the same ms.
    createdAt: new Date(Math.max(Date.now(), (latest?.createdAt.getTime() ?? 0) + 1)),
    metadata: {
      authorName: author.name, clientId: client.id, clientName: client.name, reason,
      active: after.pct !== null ? after.pct > 0 : after.amount.gt(0),
      fromAmount: fromAmount.toFixed(2), toAmount: toAmount.toFixed(2),
      fromPct: before.discount_pct, toPct: after.pct,
    } satisfies CounterDiscountHistory,
  }, tx);
  return 'recorded';
}

/** Calculate the percent from all lines and round once. For fixed terms only the effective
 * reduction can change; keep the stored agreement intact. */
export async function applyAppendDiscount(
  tx: Prisma.TransactionClient, audit: AuditService, orgId: string, orderId: string,
  locked: LockedDiscount, extra: PricedItem[], actor?: { userId: string; role?: string }, reason?: string | null,
) {
  const pct = locked.discount_pct;
  if (pct === null && locked.discount_amount.isZero()) return true;
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { price: true, qty: true } });
  const previousSubtotal = worksSubtotal(items);
  const subtotal = previousSubtotal.add(worksSubtotal(extra));
  const amount = pct === null ? locked.discount_amount : percentageDiscount(subtotal, pct);
  const result = await recordDiscountChange(tx, audit, orgId, orderId, locked, { amount, pct, reason, previousSubtotal, subtotal }, actor);
  if (result === 'missing-reason') return false;
  if (pct !== null) await tx.order.update({ where: { id: orderId }, data: { discountAmount: amount } });
  return true;
}
