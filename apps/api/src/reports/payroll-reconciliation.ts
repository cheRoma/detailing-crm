import { Prisma } from '@prisma/client';
import { requestHash } from '../common/idempotency';
import { ACTIVE_PAYMENT } from '../orders/active-payment';
import { paidStateOf } from '../orders/order-math';
import { netPaid, twinCandidateWhere, visitAnchor } from '../orders/paid-twins';
import { visitDay } from '../orders/visit';
import { vehicleTitle } from '../vehicles/vehicle-title';
import { participantsOf } from './report-math';
import { inPeriod, Order, Period, reconciliationMoney, reconciliationOrder, Side } from './payroll-reconciliation-money';

export type ReconciliationCase = {
  key: string;
  sourceVersion: string;
  version: string;
  kind: 'duplicate' | 'undelivered';
  orders: Array<{
    id: string;
    itemId: string | null;
    vehicle: string;
    service: string;
    visitAt: string;
    deliveredAt: string | null;
    cancelled: boolean;
    amounts: Record<string, string>;
    conditionalAmounts: Record<string, string>;
  }>;
  affected: string[];
};

type Candidate = { key: string; kind: ReconciliationCase['kind']; sides: Side[] };
type Item = Order['items'][number];

const cancelled = (o: Order) => o.bookings.length > 0 && o.bookings.every(b => b.status === 'CANCELLED');

function fullyPaidVisit(o: Order, now: Date, period: Period) {
  if (o.status === 'DELIVERED' || o.settlement !== 'IMMEDIATE') return false;
  const at = visitAnchor(o);
  if (at > now || !inPeriod(at, period)) return false;
  const active = o.payments.filter(p => p.voidedAt === null);
  return netPaid(active).gt(0) && paidStateOf(o.items, o.discountAmount, active, o.bonusRedeemed) === 'full';
}

function groupBy<T>(values: T[], keyOf: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const v of values) {
    const key = keyOf(v);
    const group = groups.get(key);
    if (group) group.push(v);
    else groups.set(key, [v]);
  }
  return groups;
}

function participants(item: Item, order: Order) {
  return participantsOf(item, order.masterId).map(p => p.userId).sort().join(':');
}

/** Match repeated services once per occurrence within an order pair. Reserve exact performer
 * matches first: an unmatched early line must not consume the only counterpart of a later one. */
function matchingItems(first: Order, second: Order) {
  const pairs: [Item, Item][] = [];
  const right = groupBy(second.items, i => i.serviceId);
  for (const [serviceId, items] of groupBy(first.items, i => i.serviceId)) {
    const remaining = new Set(right.get(serviceId) ?? []);
    const teams = groupBy([...remaining], i => participants(i, second));
    const unmatched: Item[] = [];
    for (const a of items) {
      const b = teams.get(participants(a, first))?.shift();
      if (b) {
        remaining.delete(b);
        pairs.push([a, b]);
      } else {
        unmatched.push(a);
      }
    }
    [...remaining].slice(0, unmatched.length).forEach((b, i) => pairs.push([unmatched[i], b]));
  }
  return pairs;
}

function duplicates(deliveries: Order[], period?: Period): Candidate[] {
  const result: Candidate[] = [];
  const visits = groupBy(deliveries, o => `${o.vehicleId}:${visitDay(visitAnchor(o)).day}`);
  for (const group of visits.values()) {
    group.sort((a, b) => a.id.localeCompare(b.id));
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      for (const b of group.slice(i + 1)) {
        if (!cancelled(a) && !cancelled(b)) continue;
        if (period && !inPeriod(a.deliveredAt!, period) && !inPeriod(b.deliveredAt!, period)) continue;
        for (const [left, right] of matchingItems(a, b)) {
          result.push({
            key: `duplicate:${left.id}:${right.id}`, kind: 'duplicate',
            sides: [{order: a, item: left}, {order: b, item: right}],
          });
        }
      }
    }
  }
  return result;
}

function duplicateIds(key: string): [string, string] | null {
  const [kind, left, right, extra] = key.split(':');
  return kind === 'duplicate' && left && right && left !== right && extra === undefined ? [left, right] : null;
}

function indexItems(orders: Order[]) {
  return new Map(orders.flatMap(order => order.items.map(item => [item.id, { order, item }] as const)));
}

function retainedPair(key: string, index: ReturnType<typeof indexItems>, period?: Period): Candidate | null {
  const ids = duplicateIds(key);
  if (!ids) return null;
  const left = index.get(ids[0]), right = index.get(ids[1]);
  if (!left || !right || left.order.id === right.order.id) return null;
  const sides = [left, right];
  if (!sides.some(s => s.item.payrollExclusions.some(e => e.key === key))) return null;
  if (!sides.some(({ order }) => order.status === 'DELIVERED' && order.deliveredAt && (!period || inPeriod(order.deliveredAt, period)))) return null;
  return { key, kind: 'duplicate', sides };
}

async function retainedPairs(
  db: Prisma.TransactionClient, orgId: string, period: Period | undefined, inside: Order[], outside: Order[],
) {
  const ids = inside.flatMap(order => order.items.map(item => item.id));
  if (!ids.length) return [];
  // Only the excluded item has an FK to the answer. When it was delivered outside the window
  // and its visit has since moved, the *kept* ID in the key is the only link from this period.
  const saved = await db.$queryRaw<{ key: string }[]>`
    SELECT key FROM payroll_reviews
    WHERE org_id = ${orgId} AND decision = 'keep' AND excluded_item_id IS NOT NULL
      AND ARRAY[split_part(key, ':', 2), split_part(key, ':', 3)] && ${ids}::text[]`;
  const known = indexItems([...inside, ...outside]);
  const missing = new Set(saved.flatMap(({key}) => duplicateIds(key) ?? []).filter(id => !known.has(id)));
  if (missing.size) {
    const orders = await db.order.findMany({
      where: { orgId, items: { some: { id: { in: [...missing] } } } }, select: reconciliationOrder,
    });
    for (const [id, side] of indexItems(orders)) known.set(id, side);
  }
  return saved.flatMap(({ key }) => retainedPair(key, known, period) ?? []);
}

function visitsOf(delivered: Order[]) {
  const days = groupBy(delivered, o => visitDay(visitAnchor(o)).day);
  return [...days.values()].map(orders => {
    const day = visitDay(visitAnchor(orders[0]));
    return { vehicleId: { in: [...new Set(orders.map(o => o.vehicleId))] }, ...twinCandidateWhere({ gte: day.start, lt: day.end }) };
  });
}

async function windowCandidates(db: Prisma.TransactionClient, orgId: string, period: Period, now: Date) {
  const range = { gte: period.start, lte: period.end };
  const inside = await db.order.findMany({
    where: { orgId, OR: [
      { status: 'DELIVERED', deliveredAt: range },
      {
        status: { not: 'DELIVERED' }, settlement: 'IMMEDIATE', payments: { some: ACTIVE_PAYMENT },
        OR: [{ createdAt: range }, { bookings: { some: { startsAt: range } } }],
      },
    ] },
    select: reconciliationOrder,
  });
  const delivered = inside.filter(o => o.status === 'DELIVERED' && o.deliveredAt);
  const outside = delivered.length ? await db.order.findMany({
    where: {
      orgId, status: 'DELIVERED', NOT: { deliveredAt: range },
      OR: visitsOf(delivered),
    },
    select: reconciliationOrder,
  }) : [];
  const allDelivered = new Map([...delivered, ...outside].map(o => [o.id, o]));
  const current = duplicates([...allDelivered.values()], period);
  const saved = await retainedPairs(db, orgId, period, delivered, outside);
  const cases = [...new Map([...current, ...saved].map(c => [c.key, c])).values()];
  for (const order of inside.filter(o => fullyPaidVisit(o, now, period))) {
    cases.push({key: `undelivered:${order.id}`, kind: 'undelivered', sides: [{order, item: null}]});
  }
  return { cases, inside: delivered };
}

async function candidatesForKey(db: Prisma.TransactionClient, orgId: string, period: Period, now: Date, key: string): Promise<Candidate[]> {
  const ids = duplicateIds(key);
  if (ids) {
    const orders = await db.order.findMany({
      where: { orgId, items: { some: { id: { in: ids } } } }, select: reconciliationOrder,
    });
    const saved = retainedPair(key, indexItems(orders), period);
    if (saved) return [saved];
    // Keep the entire two orders: repeated services still pair by their actual participants.
    return duplicates(orders.filter(o => o.status === 'DELIVERED' && o.deliveredAt), period).filter(c => c.key === key);
  }
  const [kind, id, extra] = key.split(':');
  if (kind !== 'undelivered' || !id || extra !== undefined) return [];
  const orders = await db.order.findMany({ where: { orgId, id }, select: reconciliationOrder });
  return orders.filter(o => fullyPaidVisit(o, now, period)).map(order => ({
    key, kind: 'undelivered', sides: [{ order, item: null }],
  }));
}

/** A multi-line side may have another disputed service with a *third* order, including a delivery
 * outside this report. Use the same neighborhood for list and keyed reads and for either period. */
async function neighborsOf(db: Prisma.TransactionClient, orgId: string, cases: Candidate[]) {
  const multi = new Map<string, Order>();
  const known = new Map<string, Order>();
  for (const c of cases) {
    for (const { order, item } of c.sides) {
      if (!item || order.status !== 'DELIVERED' || !order.deliveredAt) continue;
      known.set(order.id, order);
      if (order.items.length > 1) multi.set(order.id, order);
    }
  }
  if (!multi.size) return [];
  const targets = [...multi.values()];
  const others = await db.order.findMany({
    where: { orgId, status: 'DELIVERED', id: { notIn: [...known.keys()] }, OR: visitsOf(targets) }, select: reconciliationOrder,
  });
  for (const o of others) known.set(o.id, o);
  const orders = [...known.values()];
  const current = duplicates(orders).filter(c => c.sides.some(s => multi.has(s.order.id)));
  const saved = await retainedPairs(db, orgId, undefined, targets, orders);
  return [...new Map([...current, ...saved].map(c => [c.key, c])).values()];
}

export async function reconciliationCases(
  db: Prisma.TransactionClient, orgId: string, start: Date, end: Date, key?: string,
): Promise<ReconciliationCase[]> {
  const period = { start, end };
  const now = new Date();
  const { cases, inside } = key === undefined
    ? await windowCandidates(db, orgId, period, now)
    : { cases: await candidatesForKey(db, orgId, period, now, key), inside: null };
  if (!cases.length) return [];
  const neighbors = await neighborsOf(db, orgId, cases);
  const all = new Map([...neighbors, ...cases].map(c => [c.key, c]));
  const subjects = new Map([...all.values()].flatMap(c => c.sides.map(({order}) => [order.id, order] as const)));
  const { measure, fingerprintOf } = await reconciliationMoney(db, orgId, period, inside, [...subjects.values()]);
  const sourceVersions = new Map([...all.values()].map(c => [
    c.key, requestHash([c.key, c.sides.map(s => fingerprintOf(s.order))]),
  ]));
  const answers = neighbors.length ? await db.payrollReview.findMany({
    where: { orgId, key: { in: neighbors.map(c => c.key) } }, select: { key: true, version: true },
  }) : [];
  const answered = new Map(answers.map(a => [a.key, a.version]));
  const atRisk = new Map<string, Set<string>>();
  for (const c of neighbors) {
    if (answered.get(c.key) === sourceVersions.get(c.key)) continue;
    const ownsExclusion = c.sides.some(s => s.item?.payrollExclusions.some(e => e.key === c.key));
    if (!ownsExclusion && c.sides.some(s => s.item?.payrollExclusions.length)) continue;
    for (const { order, item } of c.sides) {
      if (!item || item.payrollExclusions.length) continue;
      const ids = atRisk.get(order.id) ?? new Set<string>();
      ids.add(item.id);
      atRisk.set(order.id, ids);
    }
  }
  return cases.sort((a,b) => a.key.localeCompare(b.key)).map(({ key, kind, sides }) => {
    const affected = new Set<string>();
    const context: Array<{ exclusions: string[][]; disputed: string[] }> = [];
    const orders = sides.map(side => {
      const {order, item} = side;
      const disputed = new Set(item ? atRisk.get(order.id) : []);
      if (item) disputed.add(item.id);
      const otherExclusions = order.items.flatMap(i => i.payrollExclusions.filter(e => e.key !== key).map(e => [i.id, e.key]));
      otherExclusions.sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y));
      context.push({ exclusions: otherExclusions, disputed: [...disputed].sort() });
      const money = measure(key, side, disputed);
      money.affected.forEach(id => affected.add(id));
      const at = order.bookings.find(b => b.id === item?.bookingId)?.startsAt ?? visitAnchor(order);
      return {
        id: order.id, itemId: item?.id ?? null,
        vehicle: vehicleTitle(order.vehicle), service: item?.service.name ?? order.items.map(i => i.service.name).join(', '),
        visitAt: at.toISOString(), deliveredAt: order.deliveredAt?.toISOString() ?? null,
        cancelled: cancelled(order), amounts: money.amounts, conditionalAmounts: money.conditionalAmounts,
      };
    });
    const sourceVersion = sourceVersions.get(key)!;
    const displayedMoney = orders.map(o => [o.amounts, o.conditionalAmounts]);
    return { key, kind, sourceVersion, version: requestHash([sourceVersion, context, displayedMoney]), orders, affected: [...affected].sort() };
  });
}
