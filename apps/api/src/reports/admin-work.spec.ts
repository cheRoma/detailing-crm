import { Prisma } from '@prisma/client';
import { adminStudioShare, shiftCounts } from './admin-work';

const d = (v: string) => new Prisma.Decimal(v);
const line = (id: string, base: string) => ({ id, day: '2025-04-07', base: d(base) });

it('rounds the net base once, with a separate legacy balance and signed, reconciling order contributions', () => {
  const result = adminStudioShare(d('0.11'), [line('a', '-0.30'), line('b', '0.12'), line('c', '0.18')], d('5'));
  expect(result).toMatchObject({ base: '0.11', share: '0.01', legacyAmount: '0.01' });
  expect(result.orders.map((o) => o.amount)).toEqual(['-0.01', '0.00', '0.01']);
});

it('combines manual counts strictly before the cutover with recorded dates on and after it', () => {
  const start = new Date('2025-04-01'), end = new Date('2025-04-30T23:59:59.999Z'), from = new Date('2025-04-07');
  const days = ['2025-04-06', '2025-04-07', '2025-04-20'];
  const live = shiftCounts(from, start, end, days, 4, false);
  expect(live).toMatchObject({ trackedShifts: false, manualShiftsBefore: '2025-04-07', shiftsCount: 6, shiftDays: days.slice(1) });
  expect(shiftCounts(from, start, end, days, 6, true)).toEqual(live);
  expect(() => shiftCounts(from, start, end, days, 7, false)).toThrow('только смены до перехода');
  expect(shiftCounts(null, start, end, [], 15, false)).toMatchObject({ trackedShifts: true, shiftsCount: 0 });
});

it('shows the count saved by a historical payout even without a historical shift salary', () => {
  const from = new Date('2025-04-01'), to = new Date('2025-04-30T23:59:59.999Z');
  expect(shiftCounts(null, from, to, [], 3, true).shiftsCount).toBe(3);
  expect(shiftCounts(null, from, to, [], undefined, true).shiftsCount).toBeNull();
});
