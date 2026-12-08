import 'server-only';
import type { OrderSignals } from './next-action';
import { getDebtors, getStuckOrders, type Debtor, type StuckOrder } from './reports';
import type { ViewerRole } from './session';

/**
 * The two facts an order cannot tell you about itself: that it is owed for, and that it has been
 * standing too long. Both are whole-shop questions — «who owes» is not a property of the twenty rows
 * you happen to be looking at — so both are counted by the API over everything, exactly like the
 * status chips learned to be.
 *
 * OWNER/ADMIN only, because `/reports/*` is. A master gets an empty map and every screen degrades to
 * what he may see anyway: his own cars, their statuses, no money. This is not a cosmetic gate — a
 * Server Component that fetches what the viewer's role cannot read does not hide a button, it 403s
 * and takes the whole page down with it. That bug shipped once already.
 */
export type SignalMap = Map<string, OrderSignals>;

/**
 * Карта из УЖЕ прочитанных отчётов — для страниц, которые читают их сами.
 *
 * Отдельно от `loadSignals`, потому что иначе страница читает один и тот же отчёт ДВАЖДЫ за рендер:
 * раз для своей секции, раз внутри сигналов. Пока долгом были только выданные заказы, два снимка
 * никогда не встречались на одной строке; с готовыми встречаются — и платёж, пришедший между двумя
 * чтениями, заставил бы страницу спорить сама с собой: в одной секции «получить оплату», на той же
 * машине в другой — ни следа долга.
 */
export function signalsFrom(debtors: Debtor[], stuck: StuckOrder[]): SignalMap {
  const map: SignalMap = new Map();
  for (const d of debtors) map.set(d.orderId, { ...map.get(d.orderId), debt: d.remaining });
  for (const s of stuck) map.set(s.orderId, { ...map.get(s.orderId), stuckDays: s.ageDays });
  return map;
}

export async function loadSignals(role: ViewerRole | undefined): Promise<SignalMap> {
  if (role !== 'OWNER' && role !== 'ADMIN') return new Map();

  const [debtors, stuck] = await Promise.all([getDebtors(), getStuckOrders()]);
  return signalsFrom(debtors, stuck);
}

/** No entry means «nothing unusual», not «unknown» — so the callers never have to test for undefined. */
export const signalsFor = (map: SignalMap, orderId: string): OrderSignals => map.get(orderId) ?? {};
