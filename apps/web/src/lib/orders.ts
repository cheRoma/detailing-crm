import 'server-only';
import { apiGet } from './api';
import type { VehicleClass } from './references';
import type { IncludedWashStage } from './service-types';
import { carName } from './vehicle';
import type { AdminRef } from './admin-shifts';

/**
 * The slice of `GET /orders` this list draws. Hand-written, like the act screen's: the endpoint
 * returns payments, materials and item masters too, and the list has no business knowing about them.
 */

export type OrderStatus = 'NEW' | 'IN_PROGRESS' | 'READY' | 'DELIVERED';

/** Computed by the API per order. `has`: a finalized consent act exists. `stale`: it no longer fits. */
export interface ActConsent {
  has: boolean;
  stale: boolean;
}

export interface OrderRow {
  id: string;
  status: OrderStatus;
  createdAt: string;
  discountAmount: string;
  actConsent: ActConsent;
  client: { name: string; phone: string | null };
  // `id` was always in the payload (DETAIL_INCLUDE takes the whole vehicle); the type simply never
  // admitted it. It is what a plate links to — one car's history.
  vehicle: { id: string; make: string; model: string | null; plate: string | null };
  master: { id: string; name: string } | null;
  items: Array<{ id: string; price: string; qty: number; service: { id: string; name: string } }>;
}

/** How many rows a page of the list is. Dense enough to scan, short enough to land in one screen. */
export const PAGE_SIZE = 20;

export interface OrdersQuery {
  status?: OrderStatus;
  vehicleId?: string;
  /** One client's history — a different question from one car's: a household keeps two cars. */
  clientId?: string;
  page?: number; // 1-based, as it reads in the URL
  /**
   * How many rows to ask for. The list wants a page; the work centre wants the open orders in one go,
   * so it asks for the API's maximum (100) and then says out loud how many it actually saw — see
   * `/today`, where the AUTHORITATIVE counts come from `/orders/summary` and this fetch only supplies
   * the rows. A screen that quietly shows the first hundred of a hundred and ten is the exact bug
   * this list was rebuilt to kill; a screen that shows a hundred and SAYS so is not.
   */
  limit?: number;
}

/** The API's hard cap on `limit` (ListOrdersQueryDto). Named so a caller cannot ask for 101 and 400. */
export const MAX_LIMIT = 100;

/**
 * One page of orders, newest first.
 *
 * The status filter and the paging both happen ON THE SERVER. That is the point: this used to fetch the
 * first hundred orders and filter them in the browser, which is fine for a studio with ninety orders and
 * a lie for one with a hundred and ten — the hundred-and-eleventh simply did not exist, not in the list
 * and not in the counts. Paging over a filter that ran after the cut would only have made the lie longer.
 */
export const listOrders = (q: OrdersQuery = {}) => {
  const limit = Math.min(q.limit ?? PAGE_SIZE, MAX_LIMIT);
  const p = new URLSearchParams();
  if (q.status) p.set('status', q.status);
  if (q.vehicleId) p.set('vehicleId', q.vehicleId);
  if (q.clientId) p.set('clientId', q.clientId);
  p.set('limit', String(limit));
  // Paging is only meaningful for the page-sized list; a caller that asked for a bulk `limit` is not
  // paging through anything, and multiplying its offset by PAGE_SIZE would silently skip rows.
  p.set('offset', String(((q.page ?? 1) - 1) * limit));
  return apiGet<OrderRow[]>(`/orders?${p}`);
};

/**
 * The state of the shop — which is NOT a property of the page you happen to be looking at. The chips and
 * the «согласие устарело» banner have to be true whichever page is open, so they are counted over
 * everything, by the API, once.
 */
export interface OrdersSummary {
  total: number;
  byStatus: Record<OrderStatus, number>;
  /** Orders still in the shop whose signed consent no longer describes the work. The banner's number. */
  staleActionable: number;
}

/**
 * The summary takes the SAME narrowing the list does. It has to: the chips count the bucket you are
 * looking at, so narrowing the list to one car (or one client) and leaving the counts on the whole
 * shop puts «Готов 4» above a single row — a number that disagrees with the thing it is counting.
 */
export const getOrdersSummary = (scope: { vehicleId?: string; clientId?: string } = {}) => {
  const p = new URLSearchParams();
  if (scope.vehicleId) p.set('vehicleId', scope.vehicleId);
  if (scope.clientId) p.set('clientId', scope.clientId);
  const q = p.toString();
  return apiGet<OrdersSummary>(q ? `/orders/summary?${q}` : '/orders/summary');
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Новый',
  IN_PROGRESS: 'В работе',
  READY: 'Готов',
  DELIVERED: 'Выдан',
};

export const STATUSES = Object.keys(STATUS_LABELS) as OrderStatus[];

export const isStatus = (value: string | undefined): value is OrderStatus =>
  value !== undefined && Object.prototype.hasOwnProperty.call(STATUS_LABELS, value);

/**
 * A delivered car is gone. Its consent can no longer be repaired and no longer blocks anything, so
 * the badge states the fact quietly instead of demanding an action nobody can take.
 */
export const consentIsActionable = (order: OrderRow): boolean =>
  order.actConsent.stale && order.status !== 'DELIVERED';

/**
 * The car, WITHOUT its plate — because the plate is no longer a word in a sentence. It is drawn as a
 * plate, by `<Plate>`, next to this.
 */
export const carOf = (order: { vehicle: { make: string; model: string | null } }): string =>
  carName(order.vehicle);

/**
 * Оплаченный заказ ТОЙ ЖЕ машины с визитом в тот же или соседний московский день (API `paidTwinsOf`) —
 * кандидат в двойники, плашка над кнопкой оплаты. Мастеру и выданному заказу API отдаёт пустой список.
 */
export interface PaidTwin {
  id: string;
  /** `YYYY-MM-DD`, Москва. */
  day: string;
  total: string;
  paid: string;
  status: OrderStatus;
  master: string | null;
  services: string[];
}

export interface MasterCorrectionPreview {
  previewToken: string;
  sharePct: string;
  rows: Array<{ userId: string; name: string; before: string; after: string; manual: boolean }>;
}

/** The single-order shape `GET /orders/:id` returns (DETAIL_INCLUDE). Only the fields the card draws. */
export interface OrderCard {
  includedWashes?: Array<{
    stage: IncludedWashStage;
    washService: { id: string; name: string } | null;
    available: boolean;
    reason: string | null;
    completed: { master: { id: string; name: string }; performedAt: string } | null;
  }>;
  responsibleAdminId: string | null;
  responsibleAdmin: AdminRef | null;
  /** Оплаченные близнецы — см. `PaidTwin`. */
  paidTwins: PaidTwin[];
  /**
   * Почему нельзя дописать работы, СЛОВОМ СЕРВЕРА. `null` — можно. Причина одна: заказ на счёте всегда
   * уже выдан (в счёт попадают только выданные), поэтому «на счёте» никто никогда не прочтёт.
   */
  appendBlock: 'DELIVERED' | null;
  /** At least one person has an order-level salary in expenses. */
  manualPay: boolean;
  masterPay: Array<{ userId: string; name: string; source: 'expenses' | 'share'; amount: string | null }>;
  /** Pay for assigned work, calculated with each participant's terms. Order-wide manual pay has no item. */
  itemMasterPay: Array<{ itemId: string; userId: string; amount: string }>;
  /** Почему заказ нельзя удалить, словами API (`по заказу есть оплата`). `null` — можно. Мастеру всегда `null`. */
  deleteBlocker: string | null;
  id: string;
  status: OrderStatus;
  settlement: 'IMMEDIATE' | 'COMPANY_ACCOUNT';
  discountAmount: string;
  discountPct?: number | null;
  discountReasonThreshold?: string | null;
  discountLogActive?: boolean;
  bonusRedeemed?: string;
  canHandBackNow?: boolean;
  loyalty?: { mode: 'BONUS' | 'DISCOUNT'; available: string; maxRedeemable: string } | null;
  clientBonusAvailable?: string | null;
  comment: string | null;
  /** Заметки остальных записей визита (первая — это `comment`). Правятся в своей записи, здесь — только чтение. */
  visitNotes: Array<{ bookingId: string; master: string | null; comment: string }>;
  createdAt: string;
  /** When the car actually left. Always in the payload (DETAIL_INCLUDE takes every scalar); the type
      simply never admitted it — and it is the last event on this order's timeline. */
  deliveredAt: string | null;
  client: { id: string; name: string; phone: string | null; type: 'INDIVIDUAL' | 'COMPANY'; notes: string | null };
  // `id` was always in the payload (DETAIL_INCLUDE takes the whole vehicle); the type simply never
  // admitted it. It is what a plate links to — one car's history.
  //
  // `vehicle.vehicleClass` and the order's own `vehicleClass` below LOOK like a duplicate field. They
  // are not: this one is what the CAR is classed as right now (it can move — the booking sheet lets
  // an admin correct it); the order's own field is the class the order's line prices were actually
  // COMPUTED against, frozen at creation and moved only by a deliberate reprice (`vehicle-class.tsx`).
  // A car can be corrected to SUV while every line on this order still reads its PASSENGER prices —
  // that gap is not a bug, it is the exact situation the discrepancy banner exists to name.
  vehicle: { id: string; make: string; model: string | null; plate: string | null; vehicleClass: VehicleClass; notes: string | null };
  /** The class this order's line prices were computed against — a snapshot, not «the car's class».
      See the note on `vehicle.vehicleClass` above for why the two are not the same field. */
  vehicleClass: VehicleClass;
  master: { id: string; name: string } | null;
  items: Array<{
    id: string;
    masterId: string | null;
    price: string;
    qty: number;
    // The delivered STAMP of the studio cut (null until delivery); the split display falls back to the
    // service's live cut below when these are null. Decimal from the API, so a string.
    masterStudioCutKind: 'PCT' | 'FIXED' | 'MASTER_FIXED' | null;
    masterStudioCutValue: string | null;
    service: {
      id: string;
      name: string;
      masterStudioCutKind: 'PCT' | 'FIXED' | 'MASTER_FIXED';
      masterStudioCutValue: string;
    };
    masters: Array<{ userId: string; sharePct: string; user: { name: string } }>;
  }>;
  payments: Array<{ id: string; amount: string; method: string; paidAt: string }>;
  hasPaymentHistory?: boolean;
  deliveredDiscounts?: Array<{ at: string; author: string; from: string; to: string; remaining: string }>;
  masterCorrections?: Array<{
    at: string; author: string; work: string; from: string | null; to: string; sharePct: string; reason: string;
  }>;
  voidedPayments?: Array<{
    id: string; amount: string; method: string; paidAt: string;
    voidedAt: string; voidedByName: string; voidReason: string;
  }>;
}

export const getOrderCard = (id: string) => apiGet<OrderCard>(`/orders/${id}`);

export const PAYMENT_LABELS: Record<string, string> = {
  CASH: 'Наличные',
  CARD: 'Карта',
  TRANSFER: 'Перевод',
  SBP_QR: 'СБП',
};

/** The next legal forward status, or null at READY (delivery is a separate action). */
export const nextStatus = (s: OrderStatus): OrderStatus | null =>
  s === 'NEW' ? 'IN_PROGRESS' : s === 'IN_PROGRESS' ? 'READY' : null;
