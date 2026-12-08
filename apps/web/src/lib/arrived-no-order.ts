/**
 * Очередь «Приехали без заказа» на /today: записи «Прибыл», у которых нет заказа.
 *
 * Машину с ОТДЕЛЬНЫМ открытым заказом (walk-in мимо брони, заказ другой записи) очередь не оговаривает:
 * работа по ней оформлена, и строка отправила бы админа открывать второй заказ. Но заказ ВИЗИТА этих же
 * записей — не повод прятать: соседняя запись, которая к нему не присоединилась (у открытой услуги не
 * названа цена), — ровно та работа, которой нет в счёте, и молчать о ней нельзя (Codex P2).
 */
export function arrivedWithoutOrder<
  B extends { status: string; order: { id: string } | null; vehicle: { id: string } | null; startsAt: string | null },
>(bookings: B[], openOrders: Array<{ id: string; status: string; vehicle: { id: string } }>): B[] {
  const visitOrderIds = new Set(bookings.flatMap((b) => (b.order ? [b.order.id] : [])));
  const carsWithOtherOrders = new Set(
    openOrders.filter((o) => o.status !== 'DELIVERED' && !visitOrderIds.has(o.id)).map((o) => o.vehicle.id),
  );
  return bookings
    .filter((b) => b.status === 'ARRIVED' && !b.order && !(b.vehicle && carsWithOtherOrders.has(b.vehicle.id)))
    .sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
}
