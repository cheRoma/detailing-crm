import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ACTIVE_PAYMENT } from '../orders/active-payment';
import { orderTotals } from '../orders/order-math';
import { PrismaService } from '../prisma/prisma.service';
import { bonusExpiry, projectBalance } from './loyalty-balance';

type Tx = Prisma.TransactionClient;
const zero = new Prisma.Decimal(0);

export function enabledFor(client: { type: string }, org: { loyaltyStartedAt: Date | null }, now: Date): boolean {
  return client.type === 'INDIVIDUAL' && org.loyaltyStartedAt !== null && org.loyaltyStartedAt <= now;
}

/** The caller already owns the order lock. NO KEY UPDATE serializes account writers without
 * blocking the KEY SHARE used by ordinary client foreign keys on other orders. */
async function lockOrderAccount(tx: Tx, orgId: string, orderId: string) {
  await tx.$queryRaw`
    SELECT c.id FROM clients c JOIN orders o ON o.client_id = c.id AND c.org_id = o.org_id
    WHERE o.id = ${orderId} AND o.org_id = ${orgId} FOR NO KEY UPDATE OF c`;
}

function readOrder(db: Tx, orgId: string, id: string) {
  return db.order.findFirst({
    where: { orgId, id },
    select: {
      id: true, orgId: true, clientId: true, createdAt: true, status: true, settlement: true, deliveredAt: true,
      discountAmount: true, bonusRedeemed: true, loyaltyMode: true,
      org: { select: { loyaltyStartedAt: true } },
      client: { select: { type: true, loyaltyMode: true, fullBonusRedemption: true } },
      items: { select: { price: true, qty: true } }, payments: { where: ACTIVE_PAYMENT, select: { amount: true } },
    },
  });
}

type Order = NonNullable<Awaited<ReturnType<typeof readOrder>>>;
function orderMode(order: Order, now: Date, operation: 'redeem' | 'earn') {
  const launch = order.org.loyaltyStartedAt;
  if (!launch || launch > now || order.settlement !== 'IMMEDIATE') return null;
  // Today's points can settle an old debt. Its original hand-back still cannot earn cashback.
  if (order.status === 'DELIVERED' && (!order.deliveredAt || (operation === 'earn' && order.deliveredAt < launch))) return null;
  // A missing snapshot can only inherit the original bonus terms for a visit predating activation.
  return order.loyaltyMode ?? (order.createdAt < launch ? 'BONUS' : null);
}

function settlement(order: Order) {
  const { total } = orderTotals(order.items, order.discountAmount);
  const cash = order.payments.reduce((sum, p) => sum.add(p.amount), zero);
  const cashDue = Prisma.Decimal.max(0, total.sub(order.bonusRedeemed));
  return { total, cash, cashDue, remaining: Prisma.Decimal.max(0, cashDue.sub(cash)) };
}

async function readBalance(db: Tx, order: Order, now: Date) {
  const rows = await db.loyaltyEntry.findMany({
    where: { orgId: order.orgId, clientId: order.clientId }, orderBy: { id: 'asc' },
    select: { id: true, orderId: true, grantId: true, expiresOn: true, amount: true, createdAt: true },
  });
  return projectBalance(rows, now, order.id);
}

async function redemption(db: Tx, order: Order, now: Date) {
  const mode = orderMode(order, now, 'redeem');
  if (!mode || order.client.type !== 'INDIVIDUAL' || (mode === 'BONUS' && order.client.loyaltyMode !== 'BONUS')) return null;
  if (mode === 'DISCOUNT') return { view: { mode, available: '0.00', maxRedeemable: '0.00' }, bonus: null };
  const balance = await readBalance(db, order, now);
  const { total, remaining } = settlement(order);
  const cap = total.mul(order.client.fullBonusRedemption ? 1 : '0.70').toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
  const max = Prisma.Decimal.max(0, Prisma.Decimal.min(balance.available, remaining, cap.sub(order.bonusRedeemed)));
  return {
    view: { mode, available: balance.accountAvailable.toFixed(2), maxRedeemable: max.toFixed(2) },
    bonus: { balance, max, remaining },
  };
}

export async function getOrderLoyalty(db: Tx | PrismaService, orgId: string, orderId: string) {
  async function view(tx: Tx) {
    const order = await readOrder(tx, orgId, orderId);
    if (!order) return { loyalty: null, clientBonusAvailable: null };
    const now = new Date();
    const loyalty = (await redemption(tx, order, now))?.view ?? null;
    let clientBonusAvailable: string | null = null;
    if (loyalty?.mode === 'BONUS') clientBonusAvailable = loyalty.available;
    else if (order.client.loyaltyMode === 'BONUS' && enabledFor(order.client, order.org, now)) {
      // The customer's current account is independent of this order's settlement and frozen terms.
      clientBonusAvailable = (await readBalance(tx, order, now)).accountAvailable.toFixed(2);
    }
    return { loyalty, clientBonusAvailable };
  }
  return '$transaction' in db ? db.$transaction(view, { isolationLevel: 'RepeatableRead' }) : view(db);
}

export async function debitLots(tx: Tx, orgId: string, clientId: string, kind: 'REDEEM' | 'DEBIT', actorId: string,
  orderId: string | null, reason: string | null, createdAt: Date, allocations: { grantId: bigint; amount: Prisma.Decimal }[]) {
  const operationId = randomUUID();
  await tx.loyaltyEntry.createMany({
    data: allocations.map(({ grantId, amount }) => ({
      orgId, clientId, kind, actorId, orderId, reason, createdAt, operationId, grantId, amount: amount.neg(),
    })),
  });
  return operationId;
}

export async function redeemBonus(tx: Tx, orgId: string, orderId: string, amount: Prisma.Decimal, actorId: string) {
  if (!amount.isFinite() || !amount.gt(0) || amount.decimalPlaces() > 2) throw new BadRequestException('Некорректная сумма бонусов');
  await lockOrderAccount(tx, orgId, orderId);
  const order = await readOrder(tx, orgId, orderId);
  if (!order) throw new NotFoundException('Заказ не найден');
  const now = new Date();
  const state = await redemption(tx, order, now);
  if (!state?.bonus || amount.gt(state.bonus.max)) {
    throw new ConflictException({
      statusCode: 409, message: 'Сумма превышает доступное списание бонусов',
      available: state?.view.available ?? '0.00', maxRedeemable: state?.view.maxRedeemable ?? '0.00',
      remaining: (state?.bonus?.remaining ?? settlement(order).remaining).toFixed(2),
    });
  }
  await debitLots(tx, orgId, order.clientId, 'REDEEM', actorId, orderId, null, now, state.bonus.balance.allocate(amount));
  await tx.order.update({ where: { id: orderId, orgId }, data: { bonusRedeemed: { increment: amount } } });
}

export async function reconcileBonus(tx: Tx, orgId: string, orderId: string) {
  await lockOrderAccount(tx, orgId, orderId);
  const order = await readOrder(tx, orgId, orderId);
  const now = new Date();
  if (!order || orderMode(order, now, 'earn') !== 'BONUS' || order.status !== 'DELIVERED' || !order.deliveredAt) return;

  const entries = await tx.loyaltyEntry.findMany({
    where: { orgId, clientId: order.clientId, orderId, kind: { in: ['EARN', 'REVERSE'] } },
    select: { id: true, grantId: true, amount: true }, orderBy: { id: 'asc' },
  });
  const grant = entries[0];
  const { cash, cashDue, remaining } = settlement(order);
  const earned = remaining.isZero() ? Prisma.Decimal.max(0, Prisma.Decimal.min(cash, cashDue)).mul('0.05').toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : zero;
  const posted = entries.reduce((sum, row) => sum.add(row.amount), zero);
  const delta = earned.sub(posted);
  if (delta.isZero()) return;
  // A void must reduce previously earned points even after the client became a company or
  // switched to discounts. Neither a first grant nor a positive top-up can accrue in those modes.
  if (delta.gt(0) && (order.client.type !== 'INDIVIDUAL' || order.client.loyaltyMode !== 'BONUS')) return;
  await tx.loyaltyEntry.create({
    data: {
      orgId, clientId: order.clientId, orderId, createdAt: now, amount: delta,
      kind: delta.gt(0) ? 'EARN' : 'REVERSE',
      reason: delta.gt(0) ? '5 % с оплаты выданного заказа' : 'Пересчёт после изменения оплаты',
      grantId: grant?.id ?? null, expiresOn: grant ? null : bonusExpiry(order.deliveredAt),
    },
  });
}
