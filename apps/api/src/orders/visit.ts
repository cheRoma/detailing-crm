import { Prisma } from '@prisma/client';
import { DEFAULT_TZ } from '../common/studio-time';
import { zonedDateString, zonedTimeToUtc } from '../reports/zoned-year';


export function visitDay(startsAt: Date): { day: string; start: Date; end: Date } {
  const day = zonedDateString(startsAt, DEFAULT_TZ);
  const [y, m, d] = day.split('-').map(Number);
  return { day, start: zonedTimeToUtc(y, m, d, 0, 0, 0, DEFAULT_TZ), end: zonedTimeToUtc(y, m, d + 1, 0, 0, 0, DEFAULT_TZ) };
}

/** Ключ advisory-лока визита. Берётся ПОСЛЕ лока строки записи и ДО любого лока заказа или машины. */
export function visitLockKey(orgId: string, vehicleId: string, day: string): string {
  return `visit:${orgId}:${vehicleId}:${day}`;
}

type BookingOrderKey = { id: string; startsAt: Date | null; createdAt: Date };

/** Первая запись заказа: ей принадлежат строки без записи и скидка, её заметка — заметка заказа. */
/** Записи заказа в порядке визита: startsAt, затем createdAt, затем id (запись без времени — в конец). */
function orderedBookings<T extends BookingOrderKey>(bookings: T[]): T[] {
  const key = (b: BookingOrderKey) => [b.startsAt?.getTime() ?? Number.MAX_SAFE_INTEGER, b.createdAt.getTime()] as const;
  return [...bookings].sort((a, b) => {
    const [as, ac] = key(a);
    const [bs, bc] = key(b);
    return as - bs || ac - bc || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}

export function firstBookingId(bookings: BookingOrderKey[]): string | null {
  return orderedBookings(bookings)[0]?.id ?? null;
}

/**
 * Сумма на плитке записи с заказом: свои строки; первой записи — ещё строки без записи (дописанные в
 * карточке заказа или от записи, что больше не ссылается на заказ — иначе их деньги пропали бы со всех
 * плиток). Скидка заказа вычитается по записям в их порядке (`firstBookingId` и далее по времени): сначала
 * с первой, пока та не дойдёт до нуля, остаток — со следующей. Так плитка не уходит в минус, когда скидка
 * больше работы первой записи (мойка 2 400 + оклейка 90 000, скидка 5 000), а сумма по всем записям заказа
 * = `orderTotals(...).total` ПО ПОСТРОЕНИЮ — поэтому итог дня сходится с плитками.
 */
export function bookingTileValue(
  order: {
    discountAmount: Prisma.Decimal;
    items: Array<{ price: Prisma.Decimal; qty: number; bookingId: string | null }>;
    bookings: BookingOrderKey[];
  },
  bookingId: string,
): Prisma.Decimal {
  const zero = new Prisma.Decimal(0);
  const ordered = orderedBookings(order.bookings);
  const first = ordered[0]?.id;
  const known = new Set(ordered.map((b) => b.id));
  const gross = new Map<string, Prisma.Decimal>(ordered.map((b) => [b.id, zero]));
  for (const it of order.items) {
    const owner = it.bookingId !== null && known.has(it.bookingId) ? it.bookingId : first;
    if (owner === undefined) continue;
    gross.set(owner, gross.get(owner)!.add(it.price.mul(it.qty)));
  }
  let discountLeft = order.discountAmount;
  for (const b of ordered) {
    const g = gross.get(b.id)!;
    const taken = Prisma.Decimal.min(g, Prisma.Decimal.max(discountLeft, zero));
    discountLeft = discountLeft.sub(taken);
    if (b.id === bookingId) return g.sub(taken);
  }
  return zero;
}
