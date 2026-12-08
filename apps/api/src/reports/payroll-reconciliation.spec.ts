import { BookingStatus, OrderStatus, Prisma, Role, SettlementType } from '@prisma/client';
import { reconciliationCases } from './payroll-reconciliation';

const d = (value: string | number) => new Prisma.Decimal(value);
const day = (n: number) => new Date(Date.UTC(2025, 0, n, 12));
const start = new Date('2025-01-06T00:00:00Z');
const end = new Date('2025-01-12T23:59:59.999Z');
const visit = day(8);
const booking = (id: string, status: BookingStatus, startsAt = visit) => ({ id, startsAt, status });
const payment = (id: string, amount: number, voidedAt: Date | null = null) =>
  ({ id, amount: d(amount), method: 'CASH', paidAt: visit, voidedAt });
const person = (userId: string, share: number, rate?: number) =>
  ({ userId, sharePct: d(share), personalPercent: rate == null ? null : d(rate) });
const includedWash = () => ({
  stage: 'INTAKE' as const, washServiceId: 'internal', performedAt: visit, price: d(100), masterId: 'washer',
  washService: { name: 'internal', masterStudioCutKind: 'PCT' as const, masterStudioCutValue: d(60) }, paySnapshot: null,
});
const item = (id: string, serviceId = 'wash', price = 2400) => ({
  id, serviceId, qty: 1, price: d(price), bookingId: null,
  service: { name: serviceId, masterStudioCutKind: 'PCT' as const, masterStudioCutValue: d(60) },
  masterStudioCutKind: 'PCT' as const, masterStudioCutValue: d(60),
  masterId: null as string | null, masters: [] as ReturnType<typeof person>[],
  payrollExclusions: [] as { key: string }[],
});
const order = (id: string, cancelled = false) => ({
  id, orgId: 'org', vehicleId: 'car', vehicle: { make: 'Test', model: null },
  masterId: 'washer' as string | null, items: [item(`${id}-wash`)], includedWashes: [] as ReturnType<typeof includedWash>[],
  bookings: cancelled ? [booking(`${id}-visit`, 'CANCELLED')] : [] as ReturnType<typeof booking>[],
  createdAt: visit, deliveredAt: day(10) as Date | null, status: 'DELIVERED' as OrderStatus,
  settlement: 'IMMEDIATE' as SettlementType, discountAmount: d(0), bonusRedeemed: d(0),
  payments: [] as ReturnType<typeof payment>[], expenses: [] as { kind: string; userId: string | null; amount: Prisma.Decimal }[],
  materials: [] as { qty: Prisma.Decimal; unitCost: Prisma.Decimal }[], adminIntake: null as {adminId: string | null} | null,
});
type Order = ReturnType<typeof order>;
const profile = (userId: string, role: Role, legacyAdminPool = false, pct: number | null = 5, effectiveFrom = day(1)) =>
  ({ userId, user: { role, legacyAdminPool }, effectiveFrom, studioProfitPct: pct === null ? null : d(pct) });
type Period = {userId: string; periodStart: Date; periodEnd: Date};

function fixture(inside: Order[], outside: Order[] = [], profiles: ReturnType<typeof profile>[] = [], payouts: Period[] = []) {
  const orders = jest.fn().mockResolvedValueOnce(inside).mockResolvedValueOnce(outside).mockResolvedValue([]);
  const rates = jest.fn().mockResolvedValue([]);
  const savedKeys = jest.fn().mockResolvedValue([]);
  const answers = jest.fn().mockResolvedValue([]);
  const db = {
    order: { findMany: orders }, payrollProfile: {findMany: jest.fn().mockResolvedValue(profiles)},
    payrollReview: { findMany: answers },
    payout: { findMany: jest.fn().mockResolvedValue(payouts) },
    $queryRaw: (query: TemplateStringsArray, ...values: unknown[]) =>
      query.join('').includes('FROM payroll_reviews') ? savedKeys(...values) : rates(...values),
  } as unknown as Prisma.TransactionClient;
  return { db, load: (from = start, to = end) => reconciliationCases(db, 'org', from, to), orders, rates, savedKeys, answers };
}

function doubleManual() {
  const orders = [order('a', true), order('b')];
  for (const o of orders) {
    o.items.push(item(`${o.id}-polish`, 'polish'));
    o.expenses = [{kind: 'PAY', userId: 'washer', amount: d(800)}];
  }
  return orders;
}

it('exposes an 800 manual wage only as conditional when neither single exclusion removes it', async () => {
  const orders = doubleManual();
  const profiles = [profile('admin', 'ADMIN', true)];
  const cases = await fixture(orders, [], profiles).load();
  expect(cases).toHaveLength(2);
  for (const c of cases) {
    expect(c.affected).toEqual(['admin', 'washer']);
    for (const side of c.orders) {
      expect(side.amounts).toEqual({ admin: '120.00' });
      expect(side).toHaveProperty('conditionalAmounts', { admin: '200.00', washer: '800.00' });
    }
    expect(await reconciliationCases(fixture(orders, [], profiles).db, 'org', start, end, c.key)).toEqual([c]);
  }
});

it.each(['undisputed service', 'included wash'])('does not question a guaranteed manual wage with a remaining %s', async remaining => {
  const orders = doubleManual();
  for (const o of orders) {
    if (remaining === 'included wash') o.includedWashes.push(includedWash());
    else o.items.push(item(`${o.id}-other`, `undisputed-${o.id}`));
  }
  for (const c of await fixture(orders).load()) {
    expect(c.affected).not.toContain('washer');
    for (const side of c.orders) expect(side).toHaveProperty('conditionalAmounts', {});
  }
});

it('does not block a worker over someone else’s other disputed position on the same order', async () => {
  const orders = doubleManual();
  for (const o of orders) {
    o.expenses = [];
    o.items[1].masters = [person('polisher', 100)];
  }
  const cases = await fixture(orders).load();
  expect(cases.map(c => c.affected)).toEqual([['polisher'], ['washer']]);
});

it('keeps a collectively earned kopeck visible even when the first and last individual removals round to zero', async () => {
  const orders = [order('a', true), order('b')];
  for (const o of orders) {
    o.items = ['wash','polish','coat'].map(service => ({
      ...item(`${o.id}-${service}`, service, 0.01), masters: [person('washer', 100, 40)],
    }));
  }
  // 3 × .004 -> .01; 2 × .004 -> .01; 1 × .004 -> 0. Only the middle removal changes pay.
  const cases = await fixture(orders).load();
  for (const c of cases) {
    expect(c.affected).toContain('washer');
    expect(c.orders.map(o => o.amounts)).toEqual([{}, {}]);
    expect(c.orders.map(o => o.conditionalAmounts)).toEqual([{washer: '0.01'}, {washer: '0.01'}]);
  }
});

it('invalidates the remaining preview when another keep makes 800 direct, without changing its source version', async () => {
  const orders = doubleManual();
  const [polish, wash] = await fixture(orders).load();
  const preview = (key?: string) => {
    const f = fixture(orders);
    f.answers.mockResolvedValue([{ key: polish.key, version: polish.sourceVersion }]);
    return reconciliationCases(f.db, 'org', start, end, key);
  };
  orders[0].items[1].payrollExclusions = [{key: polish.key}];
  const now = (await preview()).find(c => c.key === wash.key)!;
  expect(now.sourceVersion).toBe(wash.sourceVersion);
  expect(now.version).not.toBe(wash.version);
  expect(now.orders.map(o => o.amounts.washer)).toEqual(['800.00', undefined]);
  expect(now.orders.map(o => o.conditionalAmounts)).toEqual([{}, {}]);
  expect(await preview(wash.key)).toEqual([now]);
  const saved = (await preview(polish.key))[0];
  expect(saved.sourceVersion).toBe(polish.sourceVersion);
  expect(saved.version).toBe(polish.version);
});

it('a current both decision guarantees manual pay; a stale both no longer guarantees it', async () => {
  const orders = doubleManual();
  const [polish, wash] = await fixture(orders).load();
  const preview = async (version: string, key?: string) => {
    const f = fixture(orders);
    f.answers.mockResolvedValue([{key: polish.key, version}]);
    return (await reconciliationCases(f.db, 'org', start, end, key)).find(c => c.key === wash.key)!;
  };
  const decided = await preview(polish.sourceVersion);
  expect(decided.affected).toEqual([]);
  expect(decided.orders.map(o => o.conditionalAmounts)).toEqual([{}, {}]);
  expect(decided.sourceVersion).toBe(wash.sourceVersion);
  expect(decided.version).not.toBe(wash.version);
  expect(await preview(polish.sourceVersion, wash.key)).toEqual(decided);
  expect(await preview('outdated')).toEqual(wash);
});

it('uses a third order beyond the queried week when evaluating the other delivery’s conditional pay', async () => {
  const a = order('a'), b = order('b', true), c = order('c');
  b.deliveredAt = c.deliveredAt = day(18);
  b.items.push(item('b-polish', 'polish'));
  c.items = [item('c-polish', 'polish')];
  b.expenses = [{kind: 'PAY', userId: 'manual', amount: d(800)}];
  const f = fixture([a], [b,c]);
  f.orders.mockResolvedValueOnce([c]);
  const [listed] = await f.load();
  expect(listed.orders[1].conditionalAmounts).toEqual({manual: '800.00', washer: '1920.00'});
  expect(listed.affected).not.toContain('manual');
  expect(await reconciliationCases(fixture([a,b], [c]).db, 'org', start, end, listed.key)).toEqual([listed]);
  const next = fixture([b,c], [a]);
  next.orders.mockResolvedValueOnce([]);
  const same = (await next.load(day(13), day(19))).find(q => q.key === listed.key)!;
  expect(same.sourceVersion).toBe(listed.sourceVersion);
  expect(same.version).toBe(listed.version);
  expect(same.affected).toContain('manual');
});

it('matches a cancelled delivery to a later walk-in delivery even with its payment voided', async () => {
  const a = order('a', true), b = order('b');
  a.payments.push(payment('voided', 2400, visit));
  b.deliveredAt = day(17);
  b.masterId = 'second';
  const { load, orders } = fixture([a], [b]);
  const cases = await load();
  expect(cases).toHaveLength(1);
  expect(cases[0]).toMatchObject({
    kind: 'duplicate', affected: ['washer'],
    orders: [
      { id: 'a', itemId: 'a-wash', vehicle: 'Test', service: 'wash', cancelled: true, amounts: { washer: '960.00' } },
      { id: 'b', itemId: 'b-wash', cancelled: false, amounts: { second: '960.00' } },
    ],
  });
  expect(orders.mock.calls[1][0].where).toMatchObject({ orgId: 'org', status: 'DELIVERED' });
  const [next] = await fixture([b], [a]).load(day(13), day(19));
  expect(next).toMatchObject({ key: cases[0].key, version: cases[0].version, affected: ['second'] });
});

it('requires a wholly cancelled order and the same Moscow visit date, vehicle and service', async () => {
  const a = order('a', true), b = order('b');
  a.bookings.push(booking('live', 'ARRIVED'));
  expect(await fixture([a, b]).load()).toEqual([]);
  a.bookings.pop();
  b.createdAt = new Date('2025-01-08T21:00:00Z');
  expect(await fixture([a, b]).load()).toEqual([]);
  b.createdAt = new Date('2025-01-07T21:00:00Z');
  expect(await fixture([a, b]).load()).toHaveLength(1);
  b.vehicleId = 'other-car';
  expect(await fixture([a, b]).load()).toEqual([]);
  b.vehicleId = a.vehicleId;
  b.items = [item('polish', 'polish')];
  expect(await fixture([a, b]).load()).toEqual([]);
});

it('pairs repeated services one-to-one, preferring the same participants and keeping unrelated work', async () => {
  const a = order('a', true), b = order('b');
  a.items = [item('a0', 'polish'), item('a1'), item('a2')];
  b.items = [item('b0'), item('b1'), item('b2'), item('b3', 'coat')];
  a.items[1].masters = b.items[2].masters = [person('other', 100)];
  const cases = await fixture([a, b]).load();
  expect(cases.map(c => c.orders.map(o => o.itemId))).toEqual([['a1', 'b2'], ['a2', 'b0']]);
});

it('computes the actual difference in rounded order pay, keeping a whole-order PAY override until the last work', async () => {
  const a = order('a', true), b = order('b');
  a.items = [item('a0', 'wash', 0.01), item('a1', 'polish', 0.01)];
  // Both shares together round to one kopeck; either share on its own rounds to zero.
  for (const i of a.items) i.masters = [person('washer', 100, 40)];
  a.expenses.push({ kind: 'PAY', userId: 'manual', amount: d(15) });
  b.expenses.push({ kind: 'PAY', userId: 'washer', amount: d(50) });
  const [c] = await fixture([a,b]).load();
  expect(c.orders.map(o => o.amounts)).toEqual([{washer: '0.01'}, {washer: '50.00'}]);
});

it('uses frozen personal rates, own/legacy/admin and general studio shares, including losses elsewhere in the period', async () => {
  const a = order('a', true), b = order('b'), loss = order('loss');
  a.items[0].masters = [person('m1', 50, 25), person('m2', 50)];
  a.adminIntake = { adminId: 'own' };
  a.materials = [{ qty: d(1), unitCost: d(20) }];
  a.expenses.push({ kind: 'FILM', userId: null, amount: d(100) });
  loss.vehicleId = 'other';
  loss.adminIntake = {adminId: 'own'};
  loss.items = [item('loss-item', 'coat', 0)];
  loss.expenses.push({ kind: 'OTHER', userId: null, amount: d(2000) });
  const profiles = [
    profile('own', 'ADMIN'), profile('legacy', 'ADMIN', true), profile('general', 'OWNER'),
    profile('unassigned', 'ADMIN'), profile('fixed', 'MASTER', false, null),
    profile('own', 'ADMIN', false, 50, day(9)), // window started before this raise
  ];
  const [c] = await fixture([loss,b,a], [], profiles).load();
  // a has 1500 left; own's base never crosses zero. Global: 1500+1440−2000=940.
  expect(c.orders.map(o => o.amounts)).toEqual([
    { m1: '300.00', m2: '480.00', general: '47.00' },
    { washer: '960.00', general: '47.00', legacy: '72.00' },
  ]);
});

it('keeps the employee visible for a warning when the source in the requested period is already settled', async () => {
  const a = order('a', true), b = order('b');
  b.deliveredAt = day(18);
  const [c] = await fixture([a], [b], [], [{ userId: 'washer', periodStart: day(9), periodEnd: day(11) }]).load();
  expect(c.affected).toEqual(['washer']);
  expect(c.orders.map(o => o.amounts)).toEqual([{ washer: '960.00' }, { washer: '960.00' }]);
  b.deliveredAt = day(12);
  const [split] = await fixture([a,b], [], [], [{ userId: 'washer', periodStart: day(9), periodEnd: day(11) }]).load();
  expect(split.affected).toEqual(['washer']);
});

it('uses the profile and entire profit pool of an existing payout for that source', async () => {
  const a = order('a', true), b = order('b'), loss = order('loss');
  b.deliveredAt = day(18);
  loss.vehicleId = 'other-car';
  loss.deliveredAt = day(7);
  loss.expenses = [{kind: 'OTHER', userId: null, amount: d(4000)}];
  const p = { userId: 'owner', periodStart: day(9), periodEnd: day(11) };
  const profiles = [profile('owner','OWNER'), profile('owner','OWNER',false,10,day(9))];
  const [c] = await fixture([a, loss], [b], profiles, [p]).load();
  // The loss belongs to the requested week, but not to the existing settlement.
  expect(c.orders.map(o => o.amounts.owner)).toEqual(['144.00', '144.00']);
});

it('reconstructs the case without its own exclusion while respecting other verdicts, including on the same position', async () => {
  const a = order('a', true), b = order('b'), c = order('c');
  b.items.push(item('b-coat', 'coat'));
  b.expenses = [{kind: 'PAY', userId: 'manual', amount: d(200)}];
  const previous = await fixture([a,b,c]).load();
  const ab = previous.find(row => row.orders[1].id === b.id)!;
  const ac = previous.find(row => row.orders[1].id === c.id)!;
  a.items[0].payrollExclusions = [{key: ac.key}];
  b.items[1].payrollExclusions = [{key: 'separate-coat-case'}];
  const all = await fixture([a,b,c]).load();
  expect(all).toHaveLength(2);
  expect(all.find(row => row.key === ab.key)?.orders.map(o => o.amounts)).toEqual([{}, {washer: '960.00', manual: '200.00'}]);
  expect(all.find(row => row.key === ac.key)?.orders.map(o => o.amounts)).toEqual([{washer: '960.00'}, {washer: '960.00'}]);
});

it('preserves one decision across different report windows even when the studio percentages for their starts differ', async () => {
  const a = order('a', true), b = order('b');
  const versions = [profile('admin','ADMIN',true), profile('admin','ADMIN',true,10,day(9))];
  const [week] = await fixture([a,b], [], versions).load();
  const [short] = await fixture([a,b], [], versions).load(day(9), end);
  expect(week.orders[0].amounts.admin).toBe('72.00');
  expect(short.orders[0].amounts.admin).toBe('144.00');
  expect(short.sourceVersion).toBe(week.sourceVersion);
  expect(short.version).not.toBe(week.version);
});

it('invalidates an unanswered preview when an unrelated expense changes the studio percentage', async () => {
  const a = order('a', true), b = order('b'), rest = order('rest');
  rest.vehicleId = 'other-car';
  rest.items[0].price = d(0);
  const read = async () => (await fixture([a, b, rest], [], [profile('admin', 'ADMIN', true)]).load())[0];
  const original = await read();
  rest.expenses = [{kind: 'OTHER', userId: null, amount: d(2000)}];
  const changed = await read();
  expect(original.orders[0].amounts.admin).toBe('72.00');
  expect(changed.orders[0].amounts.admin).toBe('44.00');
  expect(changed.sourceVersion).toBe(original.sourceVersion);
  expect(changed.version).not.toBe(original.version);
});

it('rounds the entire studio pool and does not invalidate a historical review on a live tariff edit', async () => {
  const a = order('a', true), b = order('b'), rest = order('rest');
  a.items[0].price = d(0.06);
  rest.items[0].price = d(0.05);
  rest.vehicleId = 'other-car';
  a.masterId = rest.masterId = null;
  b.deliveredAt = day(18);
  const admin = profile('admin', 'ADMIN', true);
  const read = async () => (await fixture([a,rest], [b], [admin]).load())[0];
  const review = await read();
  // Neither order alone would pay a kopeck at 5%; together they do.
  expect(review.orders[0].amounts).toEqual({admin: '0.01'});
  a.items[0].service.masterStudioCutValue = d(75);
  expect((await read()).version).toBe(review.version);
  admin.studioProfitPct = d(10);
  expect((await read()).version).not.toBe(review.version);
});

it('ignores the resolution itself in the version but detects changed source facts even with identical pay', async () => {
  const a = order('a', true), b = order('b');
  const read = async () => (await fixture([a,b]).load())[0];
  const original = await read();
  a.items[0].payrollExclusions.push({key: original.key});
  expect(await read()).toMatchObject({ key: original.key, version: original.version, orders: original.orders });
  a.payments.push(payment('new-payment', 10));
  const paid = await read();
  expect(paid.version).not.toEqual(original.version);
  a.items.push(item('extra', 'coat', 0));
  expect((await read()).version).not.toEqual(paid.version);
  a.items.pop();
  a.items[0].masters = [person('other', 100)];
  expect((await read()).version).not.toEqual(paid.version);
  a.items[0].masters = [];
  b.deliveredAt = day(9);
  expect((await read()).version).not.toEqual(paid.version);
});

it.each(['a', 'b'])('reopens the original keep pair after its visit no longer matches (excluded side %s)', async excluded => {
  const a = order('a', true), b = order('b');
  b.deliveredAt = day(18);
  b.masterId = 'outside-worker';
  const [original] = await fixture([a], [b]).load();
  const excludedItem = (excluded === 'a' ? a : b).items[0];
  excludedItem.payrollExclusions = [{key: original.key}];

  // Neither order now meets the cancellation rule; the usual neighbor lookup also misses b.
  a.bookings[0].status = 'ARRIVED';
  b.vehicleId = 'different-car';
  b.createdAt = day(15);
  const f = fixture([a], []);
  f.savedKeys.mockResolvedValue([{key: original.key}]);
  f.orders.mockResolvedValueOnce([b]);
  const reopened = await f.load();
  expect(reopened).toHaveLength(1);
  expect(reopened[0].key).toBe(original.key);
  expect(reopened[0].version).not.toBe(original.version);
  expect(reopened[0].affected).toEqual(['washer']);
  expect(reopened[0].orders.map(o => [o.itemId, o.cancelled, o.amounts])).toEqual([
    ['a-wash', false, {washer: '960.00'}], ['b-wash', false, {'outside-worker': '960.00'}],
  ]);
  expect(f.orders.mock.calls[2][0].where).toEqual({ orgId: 'org', items: { some: { id: { in: ['b-wash'] } } } });
  expect(f.savedKeys).toHaveBeenCalledWith('org', ['a-wash']);
  const focused = fixture([b,a]);
  expect(await reconciliationCases(focused.db, 'org', start, end, original.key)).toEqual(reopened);
  expect(focused.orders).toHaveBeenCalledTimes(1);
  expect(await reconciliationCases(fixture([a,b]).db, 'org', day(20), day(27), original.key)).toEqual([]);

  // "Both" removes the exclusion; there is no remaining reason to report this pair.
  excludedItem.payrollExclusions = [];
  expect(await fixture([a], []).load()).toEqual([]);
});

it('retains the original pair when one order is reopened, without attributing hypothetical pay to that side', async () => {
  const a = order('a'), b = order('b');
  const key = 'duplicate:a-wash:b-wash';
  a.items[0].payrollExclusions = [{key}];
  b.status = 'IN_PROGRESS';
  b.deliveredAt = null;
  b.masterId = 'open-worker';
  const [dispute] = await reconciliationCases(fixture([a,b]).db, 'org', start, end, key);
  expect(dispute.affected).toEqual(['washer']);
  expect(dispute.orders.map(o => o.amounts)).toEqual([{washer: '960.00'}, {}]);
});

it('a direct lookup of an open order still checks the visit date and actual payment', async () => {
  const o = order('open');
  o.status = 'READY';
  o.deliveredAt = null;
  o.payments = [payment('cash', 2400)];
  const key = 'undelivered:open';
  expect(await reconciliationCases(fixture([o]).db, 'org', start, end, key)).toEqual(await fixture([o]).load());
  expect(await reconciliationCases(fixture([o]).db, 'org', day(12), day(15), key)).toEqual([]);
  o.payments = [];
  expect(await reconciliationCases(fixture([o]).db, 'org', start, end, key)).toEqual([]);
});

it('reads just the requested pair for resolve, but includes other delivered orders in its studio percentage', async () => {
  const a = order('a', true), b = order('b'), loss = order('loss');
  const owner = profile('owner', 'OWNER');
  loss.vehicleId = 'another-car';
  loss.masterId = null;
  loss.items = [item('loss-item', 'coat', 0)];
  loss.expenses = [{kind: 'OTHER', userId: null, amount: d(2000)}];
  const [whole] = await fixture([a,b,loss], [], [owner]).load();
  const focused = fixture([a,b], [a,b,loss], [owner]);
  const result = await reconciliationCases(focused.db, 'org', start, end, whole.key);
  expect(result).toEqual([whole]);
  expect(result[0].orders[0].amounts.owner).toBe('44.00');
  expect(focused.orders.mock.calls[0][0].where).toEqual({ orgId: 'org', items: { some: { id: { in: ['a-wash','b-wash'] } } } });
  expect(focused.orders.mock.calls[1][0].where).toMatchObject({ orgId: 'org', status: 'DELIVERED' });
});

it('estimates an open walk-in with a real full discounted payment and current personal rates', async () => {
  const o = order('open');
  o.status = 'IN_PROGRESS';
  o.deliveredAt = null;
  o.items = [item('wash', 'wash', 2100)];
  o.discountAmount = d(200);
  o.payments = [payment('cash', 1900)];
  const f = fixture([o], [], [profile('own', 'ADMIN', true)]);
  f.rates.mockResolvedValue([{userId: 'washer', percent: d(40)}]);
  const [c] = await f.load();
  expect(c).toMatchObject({ kind: 'undelivered', affected: ['own','washer'], orders: [
    {id: 'open', itemId: null, visitAt: visit.toISOString(), deliveredAt: null, amounts: { washer: '840.00', own: '53.00' }},
  ] });
  const changed = fixture([o], [], [profile('own', 'ADMIN', true)]);
  changed.rates.mockResolvedValue([{userId: 'washer', percent: d(25)}]);
  const [updated] = await changed.load();
  expect(updated.orders[0].amounts.washer).toBe('525.00');
  expect(updated.version).not.toBe(c.version);
});

it('does not count partial or void payments, refunds, bonus-only coverage, future or out-of-period visits, or invoices', async () => {
  const o = order('open');
  o.status = 'READY';
  o.deliveredAt = null;
  o.payments = [payment('part', 1200)];
  const check = () => fixture([o]).load();
  expect(await check()).toEqual([]);
  o.payments.push(payment('balance', 1200, visit));
  expect(await check()).toEqual([]);
  o.bonusRedeemed = d(1200);
  expect(await check()).toHaveLength(1);
  o.payments.push(payment('refund', -1200));
  o.bonusRedeemed = d(2400);
  expect(await check()).toEqual([]);
  o.payments = [payment('cash', 2400)];
  o.settlement = 'COMPANY_ACCOUNT';
  expect(await check()).toEqual([]);
  o.settlement = 'IMMEDIATE';
  o.bookings = [booking('outside', 'CONFIRMED', day(5))];
  expect(await check()).toEqual([]);
  const future = new Date(Date.now() + 86400000 * 10);
  o.bookings = [booking('future', 'CONFIRMED', future)];
  expect(await fixture([o]).load(start, future)).toEqual([]);
});
