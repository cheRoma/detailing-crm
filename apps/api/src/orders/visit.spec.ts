import { Prisma } from '@prisma/client';
import { orderTotals } from './order-math';
import { bookingTileValue, firstBookingId, visitDay, visitLockKey } from './visit';

const d = (n: number | string) => new Prisma.Decimal(n);

describe('visitDay', () => {
  it('режет по Москве: 23:30 МСК и 00:30 МСК — разные дни', () => {
    expect(visitDay(new Date('2026-11-22T20:30:00Z')).day).toBe('2026-11-22');
    expect(visitDay(new Date('2026-11-22T21:30:00Z')).day).toBe('2026-11-23');
  });
  it('границы — московская полночь', () => {
    const { start, end } = visitDay(new Date('2026-11-22T10:00:00Z'));
    expect(start.toISOString()).toBe('2026-11-21T21:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-22T21:00:00.000Z');
  });
});

describe('visitLockKey', () => {
  it('организация, машина и день в ключе', () => {
    expect(visitLockKey('o1', 'v1', '2026-11-22')).toBe('visit:o1:v1:2026-11-22');
  });
});

describe('firstBookingId', () => {
  it('самая ранняя по startsAt, затем createdAt, затем id', () => {
    const t = new Date('2026-11-22T07:00:00Z');
    expect(
      firstBookingId([
        { id: 'b', startsAt: t, createdAt: new Date(2) },
        { id: 'a', startsAt: t, createdAt: new Date(2) },
        { id: 'c', startsAt: new Date('2026-11-22T09:00:00Z'), createdAt: new Date(1) },
      ]),
    ).toBe('a');
  });
  it('нет записей — null', () => expect(firstBookingId([])).toBeNull());
});

describe('bookingTileValue', () => {
  const t = (h: number) => new Date(`2026-11-22T0${h}:00:00Z`);
  const order = {
    discountAmount: d(400),
    items: [
      { price: d(2400), qty: 1, bookingId: 'andrey' },
      { price: d(90000), qty: 1, bookingId: 'zhenya' },
      { price: d(500), qty: 2, bookingId: null }, // дописано руками в карточке
    ],
    bookings: [
      { id: 'zhenya', startsAt: t(8), createdAt: new Date(1) },
      { id: 'andrey', startsAt: t(7), createdAt: new Date(1) },
    ],
  };
  it('первая запись: свои строки + ручные − скидка', () => {
    expect(bookingTileValue(order, 'andrey').toString()).toBe('3000');
  });
  it('остальные — только свои строки', () => {
    expect(bookingTileValue(order, 'zhenya').toString()).toBe('90000');
  });
  it('сумма плиток = итог заказа', () => {
    const sum = bookingTileValue(order, 'andrey').add(bookingTileValue(order, 'zhenya'));
    expect(sum.toString()).toBe('93000'); // 2400 + 90000 + 1000 − 400
  });
  it('сумма плиток = orderTotals(...).total', () => {
    const sum = bookingTileValue(order, 'andrey').add(bookingTileValue(order, 'zhenya'));
    expect(sum.toString()).toBe(orderTotals(order.items, order.discountAmount).total.toString());
  });
  it('скидка больше работ: итог зажат в 0, сумма плиток всё равно = итогу', () => {
    const big = { ...order, discountAmount: d(1000000) };
    const sum = bookingTileValue(big, 'andrey').add(bookingTileValue(big, 'zhenya'));
    expect(sum.toString()).toBe(orderTotals(big.items, big.discountAmount).total.toString());
    expect(sum.toString()).toBe('0');
    expect(bookingTileValue(big, 'andrey').toString()).toBe('0');
    expect(bookingTileValue(big, 'zhenya').toString()).toBe('0');
  });
  it('скидка больше работы первой записи: первая — 0, остаток скидки — со следующей, минуса нет', () => {
    const mid = { ...order, discountAmount: d(5000) }; // первая: 2400 + 1000 ручных = 3400
    expect(bookingTileValue(mid, 'andrey').toString()).toBe('0');
    expect(bookingTileValue(mid, 'zhenya').toString()).toBe('88400'); // 90000 − (5000 − 3400)
    const sum = bookingTileValue(mid, 'andrey').add(bookingTileValue(mid, 'zhenya'));
    expect(sum.toString()).toBe(orderTotals(mid.items, mid.discountAmount).total.toString());
  });
  it('строка записи, которой больше нет в заказе, — на первой', () => {
    const stray = { ...order, items: [...order.items, { price: d(700), qty: 1, bookingId: 'gone' }] };
    expect(bookingTileValue(stray, 'andrey').toString()).toBe('3700');
  });
});
