/**
 * Pure booking shapes and labels — no `server-only`, no fetch. Client components (the calendar's
 * booking sheets) import the status labels and the `CalendarBooking` type from here; the server-only
 * fetcher lives next door in `lib/bookings.ts` and re-exports these for server callers.
 */

import { money } from './format';
import type { VehicleClass } from './references';

export type BookingStatus = 'REQUEST' | 'CONFIRMED' | 'ARRIVED' | 'NO_SHOW' | 'CANCELLED';

export interface BookingAmount {
  /** `null` ⇒ оценить было нечем. НЕ ноль: ноль читался бы как «работа бесплатная». */
  value: string | null;
  basis: 'order' | 'estimate';
  /** Услуги «цена по осмотру» без названной суммы. */
  unpricedOpen: number;
  /** Фиксированные услуги без цены для класса машины — или запись, где машины ещё нет. */
  unpricedFixed: number;
}

export interface CalendarBooking {
  id: string;
  status: BookingStatus;
  cancelledFrom?: 'REQUEST' | 'CONFIRMED' | 'ARRIVED' | null;
  /** Откуда пришла запись. `ONLINE` — страница /zapis (кнопка в Яндекс Картах). */
  source?: 'ADMIN' | 'SITE' | 'TELEGRAM' | 'ONLINE';
  startsAt: string | null;
  endsAt: string | null;
  /** Конец поставлен руками (админ растянул карточку), а не посчитан из услуг. */
  endsAtManual: boolean;
  serviceIds: string[];
  /**
   * Услуги записи словами, в порядке выбора. Считает API, а не экран: справочник услуг грузится только
   * администратору, и мастер остался бы без названия работы, которую сам и делает.
   */
  services: Array<{ id: string; name: string }>;
  /**
   * Сколько стоит этот визит. `null` у МАСТЕРА целиком — деньги от него закрыты везде, ровно как
   * `order.paid`. `basis` называет ПРОИСХОЖДЕНИЕ числа: у заказа сумма настоящая, у брони — оценка по
   * прайсу, и на экране они обязаны различаться.
   */
  amount: BookingAmount | null;
  post: { id: string; name: string } | null;
  master: { id: string; name: string } | null;
  // `id` was always in the payload (DETAIL_INCLUDE takes the whole client); the type simply never
  // admitted it — the same omission `vehicle.id` had. It is what lets the work centre recognise the
  // person arriving at noon as the one who still owes for the car they collected last week. BY
  // IDENTITY, never by name: two Ивановых are two people.
  client: { id: string; name: string; phone: string | null; notes?: string | null } | null;
  // vehicleClass rides along (the API returns the whole vehicle): it is what prices the services in
  // the detail sheet — a wash costs one thing on a Polo and another on an SUV.
  // `id` was always in the payload too (the API sends the whole vehicle) — needed to PATCH the class
  // from the detail sheet when the booking has no order yet (see booking-detail).
  vehicle: { id: string; make: string; model: string | null; plate: string | null; vehicleClass: VehicleClass; notes?: string | null } | null;
  // The order this booking was turned into, if any — the detail sheet links to it instead of
  // offering to create a second one. `paid` — состояние оплаты, посчитанное API: плитке нужны не суммы
  // (она их не показывает), а цвет полосы слева. Записи без заказа полосы не достаётся вовсе, а
  // МАСТЕРУ `paid` не приходит совсем (`null`): деньги от него закрыты — см. `BookingsService.calendar`.
  order: {
    id: string;
    paid: 'none' | 'partial' | 'full' | null;
    /** Чем заплатили. `null` — платежей нет либо смотрит мастер, которому деньги не отдаются. */
    payMethod: 'CASH' | 'CASHLESS' | 'MIXED' | null;
  } | null;
  // The active SmartGate pass (ISSUED or ARRIVED), if one was issued for this booking — mapped from
  // the API's `gatePasses` array (0 or 1 element) in `lib/bookings.ts`.
  gatePass?: { status: 'ISSUED' | 'ARRIVED' | 'CANCELLED'; arrivedAt: string | null; scheduleEndAt: string } | null;
  // Typed amounts for this booking's open-price services (BookingServicePrice). A service id in
  // `serviceIds` with no entry here is «цена по осмотру» — priced later, not zero — see booking-detail.
  openPrices: Array<{ serviceId: string; price: string }>;
  // Заметка к визиту. Приезжает вместе с бронью (Prisma отдаёт все скалярные поля модели) и рисуется
  // последней строкой плитки — ради неё вся задача: мастер читает её, ничего не открывая.
  comment: string | null;
}

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  REQUEST: 'Заявка',
  CONFIRMED: 'Подтверждена',
  ARRIVED: 'Прибыл',
  NO_SHOW: 'Неявка',
  CANCELLED: 'Отменена',
};

/**
 * Что плитка пишет про деньги. `null` ⇒ не пишет ничего: у мастера — потому что не его дело, у записи
 * без услуг — потому что говорить не о чем.
 *
 * ЗНАК «≈» НЕСЁТ СМЫСЛ: у заказа сумма настоящая, у брони — прайсовая прикидка, и к приезду машины она
 * может стать другой. Одно число двух происхождений обязано различаться глазом — тот же закон, по
 * которому зарплата называет основание расчёта.
 *
 * НЕПОЛНОТА НАЗЫВАЕТСЯ ЗДЕСЬ, А НЕ ТОЛЬКО В ПОДСКАЗКЕ. «≈ 1 500 ₽» у записи, где вторая услуга без
 * цены, читается как оценка ВСЕГО визита — админ назовёт эту цифру клиенту по телефону, не наводя мышь.
 * Поэтому к сумме приписано, чего в ней не хватает: `осм.` — услуга оценивается на осмотре, `?` — в
 * прайсе нет цены на этот класс кузова (расшифровка — в подсказке).
 */
export function amountLabel(amount: BookingAmount | null): string | null {
  if (!amount) return null;
  const { value, basis, unpricedOpen, unpricedFixed } = amount;
  if (value === null) {
    if (unpricedOpen + unpricedFixed === 0) return null; // услуг в записи нет вовсе
    // Причины разные, и путать их нельзя: «решим на осмотре» — обычный ход дела, «цена не задана» —
    // дырка в прайсе, из-за которой заказ по этой записи вообще не откроется.
    return unpricedFixed === 0 ? 'по осмотру' : 'цена не задана';
  }
  if (basis === 'order') return money(value);
  const missing = [unpricedOpen > 0 ? 'осм.' : null, unpricedFixed > 0 ? '?' : null].filter(Boolean);
  return missing.length > 0 ? `≈ ${money(value)} + ${missing.join(' ')}` : `≈ ${money(value)}`;
}

/**
 * Чем заплатили, словом для плитки.
 *
 * Коротко до предела: место в строке времени делят время и сумма, и длинное «БЕЗНАЛИЧНЫМИ»
 * вытолкнуло бы оттуда сумму — а она главнее, по ней называют цену клиенту.
 */
export function payMethodLabel(method: 'CASH' | 'CASHLESS' | 'MIXED' | null): string | null {
  if (method === null) return null;
  if (method === 'CASH') return 'НАЛ';
  return method === 'CASHLESS' ? 'БЕЗН' : 'НАЛ+БЕЗН';
}

/** Услуги одной строкой: первая и сколько ещё. Колонка узкая — перечисление обрежет первую же. */
export function servicesLabel(services: Array<{ name: string }>): string | null {
  if (services.length === 0) return null;
  return services.length === 1 ? services[0].name : `${services[0].name} +${services.length - 1}`;
}

/** A cancelled or no-show slot is history: the grid dims it rather than letting it shout. */
export const isDimmed = (b: CalendarBooking): boolean => b.status === 'CANCELLED' || b.status === 'NO_SHOW';

/**
 * Запись ЗАНИМАЕТ время в календаре. Зеркало `SLOT_HOLDING_STATUSES` на API — того самого списка, по
 * которому там разрешают растягивание.
 *
 * Заявка (`REQUEST`) со временем рисуется в сетке, но слота не держит: показать у неё ручку значило бы
 * предложить действие, которое API отвергнет всегда. Экран не должен обещать того, чего не будет.
 */
export const holdsSlot = (b: CalendarBooking): boolean => b.status === 'CONFIRMED' || b.status === 'ARRIVED';

/**
 * An unconfirmed request, either from the public site (free-text only, no slot) or filed through the
 * Telegram bot dialog (which carries the real slot the client picked).
 */
export interface BookingRequest {
  id: string;
  clientId?: string | null;
  vehicleId?: string | null;
  requestNote: string | null;
  createdAt: string;
  /** A bot request carries the slot the client picked; a site request has none. */
  startsAt: string | null;
  serviceIds: string[];
}

export interface ParsedRequest {
  name: string;
  phone: string;
  car: string;
  desiredServices: string;
  desiredAt: string;
  comment: string;
}

/**
 * Pull the fields back out of the note the public endpoint composed («Имя: …\nТелефон: …»). Best
 * effort — the note is the source of truth on screen; this only pre-fills the confirm form so the
 * admin doesn't retype the name and phone.
 */
export function parseRequestNote(note: string | null): ParsedRequest {
  const get = (label: string): string => {
    const line = (note ?? '').split('\n').find((l) => l.startsWith(`${label}:`));
    return line ? line.slice(label.length + 1).trim() : '';
  };
  return {
    name: get('Имя'),
    phone: get('Телефон'),
    car: get('Авто'),
    desiredServices: get('Услуги'),
    desiredAt: get('Желаемое время'),
    comment: get('Комментарий'),
  };
}
