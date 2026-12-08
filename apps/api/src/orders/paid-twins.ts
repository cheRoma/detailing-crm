import { Prisma } from '@prisma/client';
import { ACTIVE_PAYMENT } from './active-payment';
import { orderTotals } from './order-math';
import { visitDay } from './visit';


export interface PaidTwin {
  id: string;
  /** День визита близнеца, `YYYY-MM-DD` по Москве. */
  day: string;
  total: string;
  paid: string;
  status: string;
  master: string | null;
  services: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Момент, по которому определяется день визита заказа. */
export function visitAnchor(order: { createdAt: Date; bookings: Array<{ startsAt: Date | null }> }): Date {
  const starts = order.bookings.map((b) => b.startsAt).filter((d): d is Date => d !== null);
  if (starts.length === 0) return order.createdAt;
  return new Date(Math.min(...starts.map((d) => d.getTime())));
}

/** Лежит ли `other` в окне «тот же московский день визита ± одни сутки» вокруг `anchor`. */
export function inTwinWindow(anchor: Date, other: Date): boolean {
  const { gte, lt } = twinWindow(visitDay(anchor));
  return other >= gte && other < lt;
}

export function twinWindow({ start, end }: ReturnType<typeof visitDay>) {
  return { gte: new Date(start.getTime() - DAY_MS), lt: new Date(end.getTime() + DAY_MS) };
}

// A booked order may have been opened well before the visit. The earliest booking
// still decides the exact day after this candidate search.
export function twinCandidateWhere(range: ReturnType<typeof twinWindow>): Prisma.OrderWhereInput {
  return { OR: [{ createdAt: range }, { bookings: { some: { startsAt: range } } }] };
}

export function netPaid(payments: Array<{ amount: Prisma.Decimal }>) {
  return payments.reduce((sum, p) => sum.add(p.amount), new Prisma.Decimal(0));
}

type Db = Prisma.TransactionClient;

/**
 * Оплаченные близнецы заказа `orderId`. Читает только то, что видно владельцу и администратору (деньги) —
 * мастеру вызывающий это не отдаёт. Кандидаты отбираются грубо (открытие или запись в пределах трёх суток),
 * а окно решает `inTwinWindow` по дню визита.
 */
export async function paidTwinsOf(db: Db, orgId: string, orderId: string): Promise<PaidTwin[]> {
  const order = await db.order.findFirst({
    where: { id: orderId, orgId },
    select: { vehicleId: true, createdAt: true, bookings: { select: { startsAt: true } } },
  });
  if (!order) return [];
  const anchor = visitAnchor(order);
  const candidates = await db.order.findMany({
    where: {
      orgId,
      vehicleId: order.vehicleId,
      ...twinCandidateWhere(twinWindow(visitDay(anchor))),
      id: { not: orderId },
      payments: { some: ACTIVE_PAYMENT },
    },
    select: {
      id: true,
      status: true,
      createdAt: true,
      discountAmount: true,
      bookings: { select: { startsAt: true } },
      items: { select: { price: true, qty: true, service: { select: { name: true } } } },
      payments: { where: ACTIVE_PAYMENT, select: { amount: true } },
      master: { select: { name: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  return candidates
    // Оплачен — ПО ИТОГУ, а не «есть платёж со знаком плюс»: заказ, где деньги приняли и вернули, не близнец
    // (как `payMethodOf`: возврат оплатой не считается). Codex, PR #247.
    .filter((c) => netPaid(c.payments).gt(0) && inTwinWindow(anchor, visitAnchor(c)))
    .map((c) => ({
      id: c.id,
      day: visitDay(visitAnchor(c)).day,
      total: orderTotals(c.items, c.discountAmount).total.toFixed(2),
      paid: netPaid(c.payments).toFixed(2),
      status: c.status,
      master: c.master?.name ?? null,
      services: c.items.map((i) => i.service.name),
    }));
}

/**
 * Ключ advisory-лока «оплаты одной машины». Двери оплаты берут его ПОСЛЕ лока своего заказа и ДО поиска близнецов:
 * две оплаты разных заказов одной машины иначе идут под разными локами, обе не видят чужой незакоммиченный платёж,
 * и ни одна не оставляет следа (Codex, PR #247). Под этим ключом вторая ждёт коммита первой и видит её платёж.
 * Больше его не берёт никто, поэтому цикла с локами визита/заказа/машины нет.
 */
export function paymentTwinLockKey(orgId: string, vehicleId: string): string {
  return `paytwin:${orgId}:${vehicleId}`;
}
