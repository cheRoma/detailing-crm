'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { BookingRequest, BookingStatus } from '@/lib/bookings';
import { listBookingRequests } from '@/lib/bookings';
import { getClientOverview, type ClientOverview } from '@/lib/clients';
import { getOrderCard } from '@/lib/orders';
import type { SheetOrder } from '@/lib/checkout';
import { CreateBookingPayload, NewVehicleInput, VehicleClass } from '@/lib/references';

/**
 * Create a booking in one atomic call. Like the walk-in order, `POST /bookings` creates the client
 * and/or car in the same transaction, so a conflict (or any failure) rolls everything back and a
 * resubmit cannot orphan a half-made client. Returns `{ error }` for the sheet to show; on success it
 * revalidates the calendar so the new card appears without a manual refresh, and the sheet closes.
 */
export async function createBookingAction(payload: CreateBookingPayload): Promise<{ error: string } | void> {
  try {
    await apiSend('/bookings', 'POST', payload);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

/** Load the incoming requests on demand — called when the panel opens, so the notes (names/phones)
 * never sit in the calendar's render payload. */
export async function loadRequestsAction(): Promise<BookingRequest[]> {
  try {
    return await listBookingRequests();
  } catch {
    return [];
  }
}

/**
 * Reschedule a booking by dragging its card onto another slot. The target is a post (posts view) or a
 * master (masters view: an id, or null when dropped on «Не назначено» to clear the master); the other
 * dimension is left untouched. Sends only what changed plus the new start; the API recomputes the end
 * from the services and re-checks the slot (under a lock) so a drop onto a taken slot is refused. On
 * success the grid refreshes and the card lands in its new place.
 */
export async function moveBookingAction(
  id: string,
  target: { postId?: string; masterId?: string | null },
  startsAt: string,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${id}`, 'PATCH', { ...target, startsAt });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

/**
 * Confirm an incoming site request into a scheduled booking: the admin assigns a real client, car,
 * post, master, time and services and the API flips REQUEST → CONFIRMED atomically. On success the
 * request leaves the incoming list and lands on the grid; a refusal (taken slot, etc.) comes back.
 */
export async function confirmRequestAction(
  id: string,
  payload: CreateBookingPayload,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${id}/confirm`, 'POST', payload);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

/**
 * Move a booking along its lifecycle (confirm / arrived / no-show / cancel). The API owns the legal
 * transitions and the slot re-check on confirm; this surfaces its refusal verbatim and refreshes the
 * grid on success so the card recolours in place.
 */
export async function changeBookingStatusAction(
  id: string,
  status: BookingStatus,
  responsibleAdminId?: string,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${id}/status`, 'PATCH', { status, responsibleAdminId });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

export async function restoreBookingAction(id: string): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${id}/restore`, 'POST', {});
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

/**
 * The bridge from calendar to shop floor: turn an ARRIVED booking into an order-in-progress. The API
 * requires ARRIVED, refuses a second order for the same booking, and carries over the client, car,
 * services and master. On success we land on the new order card; a refusal comes back for the sheet.
 *
 * `openPrices` supplies the amount for a booked OPEN-price service that has no stored
 * `BookingServicePrice` yet (or one the admin is correcting at the door) — omitted for a booking whose
 * open lines are all already priced, which needs no body at all. The API 400s with the service's name
 * if an open line is still unpriced after this.
 */
export async function createOrderFromBookingAction(
  id: string,
  openPrices?: Array<{ serviceId: string; price: number }>,
): Promise<{ error: string } | void> {
  let orderId: string;
  try {
    const body = openPrices && openPrices.length > 0 ? { openPrices } : {};
    const order = await apiSend<{ id: string }>(`/orders/from-booking/${id}`, 'POST', body);
    orderId = order.id;
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  // The booking now carries this order id — drop the stale calendar payload so a back-navigation
  // shows «Open order», not a second «Create order» that would 409.
  revalidatePath('/calendar');
  redirect(`/orders/${orderId}`);
}

/**
 * Заметка к визиту. Отдельный маршрут `PATCH /bookings/:id/comment`, а не общий PATCH: он открыт и
 * мастеру, а общий — нет. Пустое поле снимает заметку (API приводит пробелы к null).
 *
 * Ревалидируется и «Сегодня»: рабочий центр мастера читает те же брони, и заметка, не доехавшая до
 * него, — это ровно та жалоба, с которой задача началась.
 */
export async function setBookingCommentAction(id: string, comment: string) {
  try {
    const saved = await apiSend<{ comment: string | null }>(`/bookings/${id}/comment`, 'PATCH', { comment });
    revalidatePath('/calendar');
    revalidatePath('/today');
    revalidatePath('/orders/[orderId]', 'page');
    return { comment: saved.comment ?? '' };
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}

/**
 * Правит класс кузова у машины из карточки записи. `PATCH /vehicles/:id` существовал с самого
 * начала (OWNER+ADMIN принимают `vehicleClass`) — дыра была только в интерфейсе.
 *
 * Есть только на записи БЕЗ заказа: у заказа цены — снимок, и без пересчёта эта правка молча
 * разошлась бы с ними (см. `vehicle-class.tsx` в карточке заказа, где смена класса идёт вместе с
 * пересчётом). Вызывающий сам обязан не звать это для записи с заказом — маршрут этого не проверяет,
 * он про машину, а не про заказ.
 */
export async function setVehicleClassAction(
  vehicleId: string,
  vehicleClass: VehicleClass,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/vehicles/${vehicleId}`, 'PATCH', { vehicleClass });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

/**
 * Назвать машину у записи, которая создавалась без неё, — или заменить на ту, что реально приехала.
 *
 * Идёт через общий `PATCH /bookings/:id`, а не через «создать машину, потом прицепить»: API резолвит
 * новую машину в ТОЙ ЖЕ транзакции, что и правку записи, поэтому неудача не оставляет в гараже
 * клиента автомобиль, которого он никогда не видел.
 */
export async function attachVehicleAction(
  bookingId: string,
  vehicle: { id: string } | { create: NewVehicleInput },
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${bookingId}`, 'PATCH', { vehicle });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
  revalidatePath('/today');
}

/**
 * Поправить саму машину: опечатка в номере, дозаполненная модель.
 *
 * Отказ API возвращается ДОСЛОВНО — за ним стоит предохранитель «эта машина уже в подписанном акте»,
 * и подменять его своими словами значит прятать от админа единственное объяснение, почему правка не
 * прошла.
 */
export async function updateVehicleAction(
  vehicleId: string,
  patch: { make?: string; model?: string | null; plate?: string | null },
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/vehicles/${vehicleId}`, 'PATCH', patch);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
  revalidatePath('/today');
}

/**
 * Растянуть запись: новый конец приходит с карточки, всё остальное API берёт из брони.
 *
 * Отказ (занятый слот, переполненный пул, закрытие студии) возвращается ТЕКСТОМ и показывается над
 * сеткой: админ должен прочитать причину там же, где тянул, а не искать её в консоли.
 */
export async function resizeBookingAction(
  id: string,
  endsAt: string,
  /** Начало, которое видела эта вкладка. Разошлось с текущим — API откажет, а не запишет чужой слот. */
  expectedStartsAt: string,
  /** И конец: двое, тянущие одну запись, иначе затирают друг друга молча — начало-то не менялось. */
  expectedEndsAt: string,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${id}`, 'PATCH', { endsAt, expectedStartsAt, expectedEndsAt });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
  revalidatePath('/today');
}

/**
 * Вернуть расчёт по услугам: снимает ручную длительность, и API тем же запросом пересчитывает конец
 * из состава. Без этой кнопки растянутая один раз запись навсегда перестала бы слушать услуги.
 */
export async function recomputeDurationAction(id: string): Promise<{ error: string } | void> {
  try {
    await apiSend(`/bookings/${id}`, 'PATCH', { endsAtManual: false });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
  revalidatePath('/today');
}

/**
 * Карточка клиента сбоку от записи — грузится по клику, а не вместе с календарём: сетка из сотни
 * записей не должна тащить историю каждого клиента. Отказ возвращается словами, а не нулями: баланс
 * «0 ₽» на месте неполученного — враньё о деньгах голосом факта.
 */
export async function loadClientOverviewAction(
  clientId: string,
): Promise<{ overview: ClientOverview } | { error: string }> {
  try {
    return { overview: await getClientOverview(clientId) };
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}

/** The order behind a booking, for the sheet's order block. `null` + error text on a refusal. */
export async function loadOrderForSheet(orderId: string): Promise<{ order: SheetOrder } | { error: string }> {
  try {
    const o = await getOrderCard(orderId);
    // Only checkout facts cross into the calendar. A billed line needs its price; a wash fact never does.
    return { order: {
      id: o.id, status: o.status, settlement: o.settlement, canHandBackNow: o.canHandBackNow,
      items: o.items.map(({ price, qty }) => ({ price, qty })),
      payments: o.payments.map(({ amount }) => ({ amount })),
      discountAmount: o.discountAmount, discountPct: o.discountPct, hasPaymentHistory: o.hasPaymentHistory,
      discountReasonThreshold: o.discountReasonThreshold, discountLogActive: o.discountLogActive,
      bonusRedeemed: o.bonusRedeemed, loyalty: o.loyalty, paidTwins: o.paidTwins,
      responsibleAdmin: o.responsibleAdmin, responsibleAdminId: o.responsibleAdminId,
    } };
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}

export async function markOrderReadyAction(orderId: string): Promise<{ error: string } | void> {
  try {
    await apiSend(`/orders/${orderId}/status`, 'PATCH', { status: 'READY' });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

export async function deliverOrderAction(orderId: string): Promise<{ error: string } | void> {
  try {
    await apiSend(`/orders/${orderId}/deliver`, 'POST', {});
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

/**
 * Cash + card (+ hand-back) in one press. `key` is the sheet's ATTEMPT key: the same while the fields
 * are the same, so a retry after a dropped connection is answered, not paid twice.
 */
export async function checkoutAction(
  orderId: string,
  body: { cash: number; card: number; bonus?: string; deliver: boolean },
  key: string,
): Promise<{ error: string } | void> {
  try {
    await apiSend(
      `/orders/${encodeURIComponent(orderId)}/checkout`,
      'POST',
      body,
      { idempotencyKey: key },
    );
  } catch (e) {
    if (e instanceof ApiError) {
      revalidatePath(`/orders/${orderId}`);
      return { error: e.message };
    }
    throw e;
  }
  revalidatePath('/calendar');
  revalidatePath(`/orders/${orderId}`);
  revalidatePath(`/orders/${orderId}/print`);
  revalidatePath('/clients');
  revalidatePath('/orders');
  revalidatePath('/today');
}

export async function applySheetDiscount(orderId: string, discount: { discountPct?: number; discountAmount?: number; discountReason?: string }) {
  try {
    await apiSend(`/orders/${encodeURIComponent(orderId)}`, 'PATCH', discount);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
  revalidatePath(`/orders/${orderId}`);
}
