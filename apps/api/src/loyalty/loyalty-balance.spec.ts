import { Prisma } from '@prisma/client';
import { bonusExpiry, projectBalance, type LedgerMovement } from './loyalty-balance';

const d = (value: string | number) => new Prisma.Decimal(value);
const date = (day: string) => new Date(`${day}T00:00:00Z`);
function grant(id: number, amount: number, expiry: string, created = '2026-01-01'): LedgerMovement {
  return { id: BigInt(id), amount: d(amount), grantId: null, expiresOn: date(expiry), createdAt: date(created), orderId: `order-${id}` };
}
function move(id: number, grantId: number, amount: number, day: string): LedgerMovement {
  return { id: BigInt(id), amount: d(amount), grantId: BigInt(grantId), createdAt: date(day), expiresOn: null, orderId: null };
}

describe('client bonus lots', () => {
  it('counts six Moscow calendar months, clamping month end (including leap years)', () => {
    expect(bonusExpiry(new Date('2023-08-30T21:00:00Z'))).toEqual(date('2024-02-29'));
    expect(bonusExpiry(new Date('2024-08-30T21:00:00Z'))).toEqual(date('2025-02-28'));
  });

  it('spends earliest expiry first, then oldest grant; groups the next expiry and excludes the earning order', () => {
    const rows = [grant(1, 300, '2026-07-01'), grant(2, 75, '2026-04-01'), grant(3, 100, '2026-04-01')];
    const balance = projectBalance(rows, new Date('2026-04-01T20:59:59.999Z'), 'order-1');
    expect(balance.available.toString()).toBe('175');
    expect(balance.nextExpiry).toEqual({ date: '2026-04-01', amount: '175.00' });
    expect(balance.allocate(d(80))).toEqual([{ grantId: 2n, amount: d(75) }, { grantId: 3n, amount: d(5) }]);
    expect(projectBalance(rows, new Date('2026-04-01T21:00:00Z')).available.toString()).toBe('300');
  });

  it('reversing an expired lot creates debt only for the spent portion; future grants pay it permanently', () => {
    const rows = [
      grant(1, 100, '2026-02-01'), move(2, 1, -40, '2026-01-15'), move(3, 1, -100, '2026-02-15'),
      grant(4, 25, '2026-03-01', '2026-02-20'), grant(5, 30, '2026-07-01', '2026-04-01'),
    ];
    expect(projectBalance(rows, date('2026-04-02')).available.toString()).toBe('15');
    // The payment is reinstated after the original deadline. Release the still-live collateral;
    // never resurrect the expired 60 or an expired grant that had covered the debt.
    rows.push(move(6, 1, 100, '2026-04-05'));
    expect(projectBalance(rows, date('2026-04-05')).available.toString()).toBe('30');
  });

  it('reversing an unspent expired grant does not confiscate other credits', () => {
    const rows = [grant(1, 100, '2026-02-01'), grant(2, 40, '2026-08-01'), move(3, 1, -100, '2026-03-01')];
    expect(projectBalance(rows, date('2026-03-01')).available.toString()).toBe('40');
  });
});
