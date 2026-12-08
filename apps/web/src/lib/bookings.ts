import 'server-only';
import { apiGet } from './api';
import type { BookingRequest, CalendarBooking } from './booking-types';

/**
 * Server-only calendar fetch. The times come back as UTC ISO strings; the grid renders them in
 * Europe/Moscow (see `lib/format`). The pure shapes and labels live in `lib/booking-types` so a
 * client component can import them without dragging this fetch (and `next/headers`) into its bundle.
 */

export type { BookingRequest, BookingStatus, CalendarBooking } from './booking-types';
export { BOOKING_STATUS_LABELS, isDimmed, parseRequestNote } from './booking-types';

/**
 * The shape `/bookings/calendar` actually returns: `gatePasses` (0-1 rows), not the singular `gatePass`
 * the web reads — и `openPrices`, которых у МАСТЕРА нет вовсе: названные от руки суммы ему не
 * отдаются, как и всё остальное про деньги.
 */
type CalendarBookingApi = Omit<CalendarBooking, 'gatePass' | 'openPrices'> & {
  gatePasses?: NonNullable<CalendarBooking['gatePass']>[];
  openPrices?: CalendarBooking['openPrices'];
};

export const getCalendar = async (date: string, days: number): Promise<CalendarBooking[]> => {
  const rows = await apiGet<CalendarBookingApi[]>(`/bookings/calendar?date=${encodeURIComponent(date)}&days=${days}`);
  // An absent field means the pass controls are unavailable; an empty list offers issuance.
  return rows.map(({ gatePasses, openPrices, ...b }) => ({
    ...b,
    openPrices: openPrices ?? [],
    ...(gatePasses !== undefined && { gatePass: gatePasses[0] ?? null }),
  }));
};

/** Unconfirmed requests from the public site, newest first. Admin-only on the API. */
export const listBookingRequests = () => apiGet<BookingRequest[]>('/bookings/requests');

/** Just the waiting-request count for the badge — no notes (PII) fetched until the panel opens. */
/**
 * Итог московского дня над сеткой: записи на сумму и сколько из них уже оплачено, наличными и безналом.
 * Считает API (`daySummary`) по тем же правилам, что суммы плиток; `approx` — в сумме есть прикидка.
 */
export interface DaySummary {
  date: string;
  bookings: number;
  total: string;
  approx: boolean;
  paidCash: string;
  paidCashless: string;
  paidTotal: string;
}
export const getDaySummary = (date: string) =>
  apiGet<DaySummary>(`/bookings/day-summary?date=${encodeURIComponent(date)}`);

export const getRequestsCount = () => apiGet<{ count: number }>('/bookings/requests/count');
