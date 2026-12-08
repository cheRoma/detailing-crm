import { Prisma } from '@prisma/client';
import { MaterialsService } from './materials.service';

const d = (v: string | number) => new Prisma.Decimal(v);

describe('MaterialsService.nextAverage', () => {
  it('spec example: 10@100 + 10@110 -> avg 105', () => {
    const avg = MaterialsService.nextAverage(d(10), d(100), d(10), d(110));
    expect(avg.toFixed(2)).toBe('105.00');
  });

  it('intake into empty stock sets avg to purchase price', () => {
    const avg = MaterialsService.nextAverage(d(0), d(0), d(5), d(120));
    expect(avg.toFixed(2)).toBe('120.00');
  });

  it('weighted, not simple, average', () => {
    // 1 unit @ 100 + 9 units @ 200 -> 190, not 150.
    const avg = MaterialsService.nextAverage(d(1), d(100), d(9), d(200));
    expect(avg.toFixed(2)).toBe('190.00');
  });

  it('rounds to 2 decimal places', () => {
    // 3@100 + 1@101 -> 100.25
    const avg = MaterialsService.nextAverage(d(3), d(100), d(1), d(101));
    expect(avg.toFixed(2)).toBe('100.25');
  });

  it('rounds half-way cases up (ROUND_HALF_UP)', () => {
    // 1@100 + 1@100.25 -> 100.125 -> 100.13
    const avg = MaterialsService.nextAverage(d(1), d(100), d(1), d('100.25'));
    expect(avg.toFixed(2)).toBe('100.13');
  });
});

/**
 * Packs → consumption units. This is the one place in the system where MONEY IS DIVIDED, and it lives on
 * the server for exactly that reason: a browser doing «1 000 ₽ ÷ 0,75 л» has to round before it sends,
 * and that rounding goes straight into the moving average and into what we owe the supplier.
 */
describe('MaterialsService.fromPacks', () => {
  it('whole litres: 5 bottles × 1 l at 1200 ₽ -> 5 л по 1200 ₽/л', () => {
    const { qty, unitPrice } = MaterialsService.fromPacks(d(5), d(1200), d(1));
    expect(qty.toFixed(3)).toBe('5.000');
    expect(unitPrice.toFixed(2)).toBe('1200.00');
  });

  it('a 5 l canister: 3 × 5 l at 6000 ₽ -> 15 л по 1200 ₽/л', () => {
    const { qty, unitPrice } = MaterialsService.fromPacks(d(3), d(6000), d(5));
    expect(qty.toFixed(3)).toBe('15.000');
    expect(unitPrice.toFixed(2)).toBe('1200.00');
  });

  it('the case the front-end must never compute: 0.75 l bottles', () => {
    // 5 × 0.75 = 3.75 л, and 1000 / 0.75 = 1333.333… ₽/л. Rounded ONCE, here, at the end.
    const { qty, unitPrice } = MaterialsService.fromPacks(d(5), d(1000), d('0.75'));
    expect(qty.toFixed(3)).toBe('3.750');
    expect(unitPrice.toFixed(2)).toBe('1333.33');
  });

  it('keeps the INVOICE total whole — the kopeck the unit price cannot carry', () => {
    // Found by an outside review, and it is the reason `amount` exists at all.
    // Five bottles at 1 000 ₽ is 5 000 ₽ — that is what the supplier billed and what we owe him.
    // Reconstructing it from the rounded per-litre price gives 3,75 × 1333,33 = 4 999,9875 → 4 999,99.
    // One kopeck, on every purchase, compounding, in the one number that must match his paperwork.
    const { qty, unitPrice, amount } = MaterialsService.fromPacks(d(5), d(1000), d('0.75'));

    expect(amount.toFixed(2)).toBe('5000.00');
    expect(qty.mul(unitPrice).toFixed(2)).toBe('4999.99'); // ...which is why we do NOT use this
    expect(amount.equals(qty.mul(unitPrice))).toBe(false);
  });

  it('sub-unit packs: 4 × 250 ml at 300 ₽ -> 1 л по 1200 ₽/л', () => {
    // The bug this whole feature exists to prevent: entering «4» and having stock believe four LITRES.
    const { qty, unitPrice } = MaterialsService.fromPacks(d(4), d(300), d('0.25'));
    expect(qty.toFixed(3)).toBe('1.000');
    expect(unitPrice.toFixed(2)).toBe('1200.00');
  });

  it('feeds the moving average in consumption units, not packs', () => {
    // 5 l already in stock at 1000 ₽/л; two 5 l canisters arrive at 6000 ₽ each (1200 ₽/л).
    // Weighted over LITRES: (5×1000 + 10×1200) / 15 = 1133.33 — not the average of 1000 and 6000.
    const { qty, unitPrice } = MaterialsService.fromPacks(d(2), d(6000), d(5));
    const avg = MaterialsService.nextAverage(d(5), d(1000), qty, unitPrice);
    expect(avg.toFixed(2)).toBe('1133.33');
  });
});
