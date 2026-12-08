import 'server-only';
import { apiGet } from './api';
import type { AbsenceKind } from './staff';

/**
 * Reference data the new-order modal needs: who the client is, what car, which services (priced by
 * vehicle class), which masters. Hand-written slices, like `lib/orders` — only the fields the picker
 * draws. Types are safe to `import type` from a client component (Next erases them before bundling,
 * so the `server-only` guard never runs there).
 */

export type VehicleClass = 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';

export interface VehicleRef {
  id: string;
  make: string;
  /** `null` ⇒ модель не назвали. Печатать через `carName()`, а не склейкой. */
  model: string | null;
  plate: string | null;
  vehicleClass: VehicleClass;
}

export interface ClientRef {
  id: string;
  name: string;
  phone: string | null;
  type: 'INDIVIDUAL' | 'COMPANY';
  vehicles: VehicleRef[];
}

export interface ServiceRef {
  id: string;
  name: string;
  active: boolean;
  durationMin: number;
  /** Groups the service in the order picker («Мойка авто» / «Детейлинг» / …). Null when uncategorised. */
  category: string | null;
  prices: Array<{ vehicleClass: VehicleClass; price: string }>;
  /** Open-price service: no per-class matrix — the amount is typed by hand at booking/order time (the
      class grid on this service is empty by construction; see `Service.openPrice` on the API). */
  openPrice: boolean;
  /** Indicative «от N» hint shown for an open-price service — not a floor, may be null (no hint). */
  priceFrom: string | null;
}

export interface MasterRef {
  id: string;
  name: string;
  /**
   * Приходит только когда спросили про конкретную услугу. `false` — это «никто не отмечал», а НЕ «не
   * умеет»: поле говорит про полноту наших данных, а не про человека, и запрещать на нём нельзя.
   */
  canDo?: boolean;
  /** Приходит только когда спросили про конкретный день. `null` — человек на месте. */
  absence?: { id: string; kind: AbsenceKind; startsOn: string; endsOn: string } | null;
}

export interface PostRef {
  id: string;
  name: string;
  active: boolean;
  kind: 'WASH' | 'DETAILING';
}

/** A car found BY ITS PLATE, with whoever owns it — the admin at the gate has a number, not a name. */
export interface VehicleHit extends VehicleRef {
  client: { id: string; name: string; phone: string | null } | null;
}

export const listServices = () => apiGet<ServiceRef[]>('/services');
/**
 * Мастера. БЕЗ параметров отвечает ровно как раньше — `{ id, name }` и ничего больше; это обещание
 * живым вызывающим, а не удобство. `on` добавляет `absence` (кто в этот день отсутствует), `serviceId`
 * — `canDo`. Считает по-прежнему API: второй реализации подсказок в вебе нет и быть не должно.
 */
export const listMasters = (params: { serviceId?: string; on?: string } = {}) => {
  const q = new URLSearchParams();
  if (params.serviceId) q.set('serviceId', params.serviceId);
  if (params.on) q.set('on', params.on);
  const qs = q.toString();
  return apiGet<MasterRef[]>(qs ? `/users/masters?${qs}` : '/users/masters');
};
export const listPosts = () => apiGet<PostRef[]>('/posts');
export const searchClients = (q: string) => apiGet<ClientRef[]>(`/clients?q=${encodeURIComponent(q)}`);
/** Partial numbers are the normal case: the admin reads the last three digits off the gate camera. */
export const searchVehiclesByPlate = (plate: string) =>
  apiGet<VehicleHit[]>(`/vehicles?plate=${encodeURIComponent(plate)}`);
/** The whole client, garage included — so adopting a car by its plate does not lose the owner's other cars. */
export const getClient = (id: string) => apiGet<ClientRef>(`/clients/${encodeURIComponent(id)}`);

/**
 * What the new-order modal submits. Client and vehicle are each EITHER an existing id OR the fields
 * to create one. The modal never sends a price — only `serviceId` + `qty`; the API snapshots the
 * price from `ServicePrice` by the vehicle's class. (A `'use server'` file may only export
 * async functions, so this shared payload type lives here, not next to the action.)
 */
export interface NewClientInput {
  name: string;
  phone?: string;
  type: 'INDIVIDUAL' | 'COMPANY';
}
export interface NewVehicleInput {
  make: string;
  /** Необязательна: марки достаточно, чтобы завести машину. Пустую строку API читает как «не знаем». */
  model?: string;
  plate?: string;
  vehicleClass: VehicleClass;
}

/**
 * Who the car belongs to and which car it is — the pair that opens BOTH payloads below, because both
 * endpoints do the same atomic thing: create the client and/or the car inside the same transaction as
 * the order or the booking. One type, so the two can never drift apart; `<ClientVehicleFields>` is the
 * one thing that produces it.
 */
export interface ClientVehicleInput {
  client: { id: string } | { create: NewClientInput };
  /**
   * Отсутствует ⇒ машину ещё не назвали, и запись создаётся без неё. Это законный ответ формы, а не
   * недозаполненное поле: `POST /bookings` принимает его, `POST /orders/walk-in` — нет (машина в цеху).
   */
  vehicle?: { id: string } | { create: NewVehicleInput };
}

export interface CreateOrderPayload extends ClientVehicleInput {
  responsibleAdminId?: string;
  /**
   * У ЗАКАЗА машина обязательна, в отличие от записи: `Order.vehicleId` — NOT NULL, и по классу этой
   * машины считаются цены всех строк. Поле сужает унаследованное необязательное, чтобы компилятор
   * поймал попытку открыть заказ на машине, которую никто не назвал.
   */
  vehicle: { id: string } | { create: NewVehicleInput };
  /** `price` is required for an OPEN-price service (`ServiceRef.openPrice`) — the API rejects the item
      without it — and must be OMITTED for a fixed one, which the API prices from the class matrix and
      rejects a sent price on. The modal enforces exactly that split before it ever calls this action. */
  items: Array<{ serviceId: string; qty: number; price?: number }>;
  /** Each id expands server-side into its component `items` — the API owns that mapping, not the modal. */
  bundles?: Array<{ bundleId: string }>;
  masterId?: string;
}

/**
 * What the new-booking sheet submits to `POST /bookings`. `startsAt` is a UTC ISO instant (built from
 * the clicked Moscow slot); the API derives `endsAt` from the sum of service durations.
 */
export interface CreateBookingPayload extends ClientVehicleInput {
  postId?: string;
  masterId?: string;
  startsAt: string;
  serviceIds: string[];
  /** Typed amounts for the open-price services among `serviceIds`. A service left out here stays
      «цена по осмотру» — the API stores no `BookingServicePrice` row for it. */
  openPrices?: Array<{ serviceId: string; price: number }>;
}
