import 'server-only';
import { apiGet } from './api';

interface DiscountEvent {
  id: string;
  at: string;
  authorName: string | null;
  clientName: string;
  orderId: string;
  orderExists: boolean;
  fromAmount: string;
  toAmount: string;
  fromPct: number | null;
  toPct: number | null;
  reason: string | null;
}

export function getDiscountLog(cursor?: string) {
  const search = cursor ? `?${new URLSearchParams({ cursor })}` : '';
  return apiGet<{ rows: DiscountEvent[]; nextCursor?: string }>(`/reports/discount-log${search}`);
}

/**
 * The owner dashboard's slices of `/reports`. Money comes back as fixed-2 strings (never floats);
 * the screen formats them with `money()`. Types are safe to `import type` from a client component.
 */

export interface Dashboard {
  orderCount: number;
  revenue: string;
  avgCheck: string;
  materialsCost: string;
  commission: string;
  /** Из «Расходов» заказов: плёнка и прочее (люди не из штата, мелочь). */
  film: string;
  otherExpenses: string;
  /** «Осталось студии» за период: выручка − материалы − зарплаты по заказам − плёнка − прочее. */
  margin: string;
  byService: Array<{ serviceId: string; name: string; qty: number; revenue: string }>;
  byMaster: Array<{ masterId: string; name: string; orderCount: number; worksTotal: string; commission: string }>;
  postLoading: Array<{ postId: string; name: string; bookedMinutes: number }>;
}

export interface Debtor {
  orderId: string;
  /** WHO owes, by identity — not by name. Two Ивановых are two people, and a name is not an identity. */
  clientId: string;
  clientName: string;
  /** «Готов» или «Выдан» — экран не должен угадывать, стоит машина в цеху или уже уехала. */
  status: 'READY' | 'DELIVERED';
  total: string;
  paid: string;
  remaining: string;
}

/**
 * An order that never reached DELIVERED and has been open too long. These are invisible everywhere
 * else in the product — every financial report filters on DELIVERED — so an abandoned order silently
 * hides its own revenue and the materials it burned until somebody looks here.
 */
export interface StuckOrder {
  orderId: string;
  status: string;
  createdAt: string;
  ageDays: number;
  clientName: string;
  masterName: string | null;
  total: string;
}

export const getDashboard = (from: string, to: string) =>
  apiGet<Dashboard>(`/reports/dashboard?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

export const getDebtors = () => apiGet<Debtor[]>('/reports/debtors');

/**
 * `days` is the studio's patience, and it is a parameter rather than a constant on purpose — three
 * days is a forgotten order in a detailing shop and a normal Tuesday in a body shop. Both endpoints
 * are OWNER/ADMIN: a master sees his own work, not the shop's ledger.
 */
export const getStuckOrders = (days = STUCK_DAYS) => apiGet<StuckOrder[]>(`/reports/stuck-orders?days=${days}`);

/** The API's own default. Named here so the screen and the badge cannot drift apart. */
export const STUCK_DAYS = 3;
