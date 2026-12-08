import { Prisma } from '@prisma/client';
import { requestHash } from '../common/idempotency';
import { weekBounds } from '../common/month';
import { commissionItemsOf, orderCommissionItems, payParticipant, serviceCut, washesForPay } from '../orders/item-attribution';
import { orderTotals } from '../orders/order-math';
import { visitAnchor } from '../orders/paid-twins';
import { studioPercentage } from './admin-work';
import { nonPayExpensesOf, orderPayByMaster, participantsOf, payRowsOf, studioLeftOf } from './report-math';

export const reconciliationOrder = {
  id: true, orgId: true, status: true, settlement: true, masterId: true, vehicleId: true,
  createdAt: true, deliveredAt: true, discountAmount: true, bonusRedeemed: true,
  vehicle: { select: { make: true, model: true } },
  bookings: { orderBy: { id: 'asc' }, select: { id: true, startsAt: true, status: true } },
  items: {
    orderBy: { id: 'asc' },
    select: {
      id: true, qty: true, price: true, bookingId: true, masterId: true, serviceId: true, ...serviceCut,
      masters: { orderBy: { userId: 'asc' }, select: payParticipant },
      service: { select: { name: true, ...serviceCut } },
      payrollExclusions: { select: { key: true } },
    },
  },
  includedWashes: washesForPay,
  expenses: { orderBy: { id: 'asc' }, select: { kind: true, userId: true, amount: true } },
  materials: { orderBy: { id: 'asc' }, select: { qty: true, unitCost: true } },
  payments: { orderBy: { id: 'asc' }, select: { id: true, amount: true, method: true, paidAt: true, voidedAt: true } },
  adminIntake: { select: { adminId: true } },
} satisfies Prisma.OrderSelect;

export type Order = Prisma.OrderGetPayload<{ select: typeof reconciliationOrder }>;
export type Side = { order: Order; item: Order['items'][number] | null };
export type Period = { start: Date; end: Date };
export const inPeriod = (at: Date, period: Period) => at >= period.start && at <= period.end;
const zero = new Prisma.Decimal(0);
const noPay = { base: zero, commissions: new Map<string, { commission: Prisma.Decimal }>() };

type Work = ReturnType<typeof commissionItemsOf<Order['items'][number]>>;

// Other deliveries in a studio pool supply only their payroll base, never their bookings or payments.
const baseSelect = {
  id: true, orgId: true, status: true, deliveredAt: true, masterId: true, discountAmount: true,
  items: reconciliationOrder.items, includedWashes: washesForPay, adminIntake: reconciliationOrder.adminIntake,
  materials: reconciliationOrder.materials, expenses: reconciliationOrder.expenses,
} satisfies Prisma.OrderSelect;
type BaseOrder = Prisma.OrderGetPayload<{ select: typeof baseSelect }>;

/** Reprice the remaining work, never the bill. PAY, discount and order-level costs stay whole until
 * the last work is removed. Recomputing both totals also captures a kopeck carried by a later item. */
function earnings(order: BaseOrder, work: Work, keep: (item: Order['items'][number]) => boolean) {
  const items = order.items.filter(keep);
  if (!items.length && order.items.length && !order.includedWashes.length) return noPay;
  const remaining = work.filter(({ source }) => source.kind === 'wash' || keep(source.item));
  const commissions = orderPayByMaster(remaining, order.masterId, payRowsOf(order.expenses));
  const pay = [...commissions.values()].reduce((sum, m) => sum.add(m.commission), zero);
  const total = orderTotals(items, order.discountAmount).total;
  const materialsCost = order.materials.reduce((sum, m) => sum.add(m.qty.mul(m.unitCost)), zero)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const base = studioLeftOf({ total, materialsCost, pay, ...nonPayExpensesOf(order.expenses) });
  return { base, commissions };
}

const counted = (item: Order['items'][number]) => !item.payrollExclusions.length;
const periodId = (p: Period) => `${+p.start}:${+p.end}`;

function defaultPeriod(at: Date, requested: Period): Period {
  if (inPeriod(at, requested)) return requested;
  // The other delivery has no requested range. Use its payroll week unless an actual payout
  // below supplies the employee's exact settlement boundaries.
  const monday = new Date(at);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return weekBounds(monday.toISOString().slice(0, 10));
}

const profileSelect = {
  userId: true, effectiveFrom: true, studioProfitPct: true,
  user: { select: { role: true, legacyAdminPool: true } },
} satisfies Prisma.PayrollProfileSelect;
type Profile = Prisma.PayrollProfileGetPayload<{ select: typeof profileSelect }>;

/** A missing intake is legacy; a present intake with a null admin explicitly belongs to nobody. */
function eligible(p: Profile, order: BaseOrder) {
  return p.user.role !== 'ADMIN' || (order.adminIntake ? order.adminIntake.adminId === p.userId : p.user.legacyAdminPool);
}

function sourceFingerprint(order: Order, work: Work, at: Date, profiles: Profile[]) {
  // An answer describes work, independent of which employee, week or month showed it. Include
  // the source's applicable percentage history, not the percentage selected by this particular
  // window's start, nor the payroll exclusions written as the consequence of an answer.
  const terms = [];
  const last = new Map<string, string>();
  for (const p of profiles) {
    if (p.effectiveFrom > at || !eligible(p, order)) continue;
    const pct = p.studioProfitPct?.toString() ?? '0';
    if (pct === (last.get(p.userId) ?? '0')) continue;
    last.set(p.userId, pct);
    terms.push([p.userId, p.user.role, p.user.legacyAdminPool, p.effectiveFrom, pct]);
  }
  return requestHash({
    orderId: order.id, vehicleId: order.vehicleId, masterId: order.masterId,
    status: order.status, settlement: order.settlement, createdAt: order.createdAt, deliveredAt: order.deliveredAt,
    discount: order.discountAmount, bonus: order.bonusRedeemed, bookings: order.bookings, payments: order.payments,
    adminIntake: order.adminIntake, materials: order.materials, expenses: order.expenses,
    items: order.items.map(i => [i.id, i.serviceId, i.bookingId]),
    washes: order.includedWashes.map(w => [w.stage, w.washServiceId, w.performedAt, w.masterId, w.price]),
    // Frozen service cuts on deliveries; live service cuts and effective personal rates on estimates.
    work: work.map(i => [i.serviceId, i.price, i.qty, i.masterId, i.masters, i.masterStudioCutKind, i.masterStudioCutValue]),
    terms,
  });
}

export async function reconciliationMoney(
  db: Prisma.TransactionClient, orgId: string, requested: Period, inside: Order[] | null, subjects: Order[],
) {
  const sourceDates = subjects.map(o => +(o.deliveredAt ?? visitAnchor(o)));
  const payouts = await db.payout.findMany({
    where: { orgId, periodStart: { lte: new Date(Math.max(...sourceDates)) }, periodEnd: { gte: new Date(Math.min(...sourceDates)) } },
    select: { userId: true, periodStart: true, periodEnd: true },
  });
  const periods = new Map<string, Period>();
  const contexts = new Map(subjects.map(order => {
    const at = order.deliveredAt ?? visitAnchor(order);
    const period = defaultPeriod(at, requested);
    periods.set(periodId(period), period);
    const settled = new Map<string, Period>();
    for (const p of payouts) {
      if (p.periodStart > at || p.periodEnd < at) continue;
      const actual = { start: p.periodStart, end: p.periodEnd };
      settled.set(p.userId, actual);
      periods.set(periodId(actual), actual);
    }
    return [order.id, { at, period, settled }] as const;
  }));
  const ranges = [...periods.values()];
  const profiles = await db.payrollProfile.findMany({
    where: { orgId, effectiveFrom: { lte: new Date(Math.max(...sourceDates)) } },
    orderBy: [{ userId: 'asc' }, { effectiveFrom: 'asc' }], select: profileSelect,
  });
  // A keyed read did not load the requested period. Fetch the complete applicable pools in that
  // case; when scanning the whole window only the part outside it can still be missing.
  const extra = inside ? ranges.filter(p => p.start < requested.start || p.end > requested.end) : ranges;
  const neighbors = extra.length && profiles.some(p => p.studioProfitPct?.gt(0)) ? await db.order.findMany({
    where: {
      orgId, status: 'DELIVERED', ...(inside && { NOT: { deliveredAt: { gte: requested.start, lte: requested.end } } }),
      OR: extra.map(p => ({ deliveredAt: { gte: p.start, lte: p.end } })),
    },
    select: baseSelect,
  }) : [];

  const prepared = new Map<string, { work: Work; actual: ReturnType<typeof earnings> }>();
  const orders = new Map([...(inside ?? []), ...neighbors, ...subjects].map(o => [o.id, o]));
  for (const order of orders.values()) {
    const work = order.status === 'DELIVERED' ? commissionItemsOf(order) : await orderCommissionItems(db, order);
    prepared.set(order.id, { work, actual: order.status === 'DELIVERED' ? earnings(order, work, counted) : noPay });
  }
  // The floor at zero and the one rounding apply to the employee's whole period. Subtracting two
  // standalone order percentages would miss both a loss elsewhere and a carried fractional kopeck.
  const windows = new Map(ranges.map(period => {
    const effective = new Map(profiles.filter(p => p.effectiveFrom <= period.start).map(p => [p.userId, p]));
    const bases = new Map<string, Prisma.Decimal>();
    for (const p of effective.values()) {
      if (!p.studioProfitPct?.gt(0)) continue;
      let total = zero;
      for (const order of orders.values()) {
        if (order.deliveredAt && inPeriod(order.deliveredAt, period) && eligible(p, order)) {
          total = total.add(prepared.get(order.id)!.actual.base);
        }
      }
      bases.set(p.userId, total);
    }
    return [periodId(period), { effective, bases }] as const;
  }));

  const profileIds = [...new Set(profiles.map(p => p.userId))];
  const fingerprints = new Map<string, string>();
  function fingerprintOf(order: Order) {
    let fingerprint = fingerprints.get(order.id);
    if (!fingerprint) {
      fingerprint = sourceFingerprint(order, prepared.get(order.id)!.work, contexts.get(order.id)!.at, profiles);
      fingerprints.set(order.id, fingerprint);
    }
    return fingerprint;
  }

  function measure(key: string, { order, item }: Side, disputed: Set<string>) {
    const { work, actual } = prepared.get(order.id)!;
    const { period, settled, at } = contexts.get(order.id)!;
    const conditionalAmounts: Record<string, string> = {};
    // A retained pair can outlive a delivery. That side remains evidence for the owner,
    // but changing its exclusion cannot change payroll until it is delivered again.
    if (item && (order.status !== 'DELIVERED' || !order.deliveredAt)) {
      return { amounts: {}, conditionalAmounts, affected: [] };
    }
    // Ignoring only our own answer makes rereading the same case idempotent. A separate ruling
    // that excludes the very same position (a third order) must still be respected.
    const included = (i: Order['items'][number]) => i.id === item?.id ? i.payrollExclusions.every(e => e.key === key) : counted(i);
    const withItem = earnings(order, work, included);
    const without = item ? earnings(order, work, i => i.id !== item.id && counted(i)) : noPay;
    const shares = profileIds.flatMap(id => {
      const window = windows.get(periodId(settled.get(id) ?? period))!;
      const p = window.effective.get(id);
      if (!p?.studioProfitPct?.gt(0) || !eligible(p, order)) return [];
      return [{ id, pct: p.studioProfitPct, others: window.bases.get(id)!.sub(actual.base) }];
    });
    function difference(before: typeof withItem, after: typeof without) {
      const money = new Map<string, Prisma.Decimal>();
      for (const [id, pay] of before.commissions) {
        money.set(id, pay.commission.sub(after.commissions.get(id)?.commission ?? 0));
      }
      for (const { id, pct, others } of shares) {
        const diff = studioPercentage(others.add(before.base), pct).sub(studioPercentage(others.add(after.base), pct));
        money.set(id, diff.add(money.get(id) ?? 0));
      }
      return money;
    }
    const direct = difference(withItem, without);
    const amounts = Object.fromEntries([...direct].filter(([, m]) => !m.isZero()).map(([id, m]) => [id, m.toFixed(2)]));
    if (item && disputed.size > 1 && included(item)) {
      const none = earnings(order, work, i => included(i) && !disputed.has(i.id));
      const needsWitness = new Map<string, string>();
      const possible = new Set([
        ...participantsOf(item, order.masterId).map(p => p.userId),
        ...payRowsOf(order.expenses).map(p => p.userId),
        ...shares.map(s => s.id),
      ]);
      // The combined figure is the whole order's exposure, never another per-line accrual.
      for (const [id, combined] of difference(withItem, none)) {
        const single = direct.get(id) ?? zero;
        if (combined.equals(single)) continue;
        if (!single.isZero()) conditionalAmounts[id] = combined.toFixed(2);
        else if (possible.has(id)) needsWitness.set(id, combined.toFixed(2));
      }
      // A joint loss alone is not evidence against every worker on every item. Check that removing
      // *this* item can change their pay while other disputes are resolved. Fixed PAY changes on
      // the last item; a rounded commission or studio percentage can change at an intermediate one.
      const removed = new Set<string>();
      for (const sibling of order.items) {
        if (!needsWitness.size) break;
        if (sibling.id === item.id || !disputed.has(sibling.id) || !included(sibling)) continue;
        removed.add(sibling.id);
        const keep = (i: Order['items'][number]) => included(i) && !removed.has(i.id);
        const remaining = earnings(order, work, keep);
        const next = earnings(order, work, i => i.id !== item.id && keep(i));
        for (const [id, change] of difference(remaining, next)) {
          if (needsWitness.has(id) && !change.isZero()) {
            conditionalAmounts[id] = needsWitness.get(id)!;
            needsWitness.delete(id);
          }
        }
      }
    }
    const affected = inPeriod(at, requested) ? [...Object.keys(amounts), ...Object.keys(conditionalAmounts)] : [];
    return { amounts, conditionalAmounts, affected };
  }
  return { measure, fingerprintOf };
}
