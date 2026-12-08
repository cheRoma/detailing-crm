import 'server-only';
import { apiGet } from './api';

/** «Расходы» заказа as the API returns them — Fixed-2 money strings, ready for `money()`. */
export type ExpenseKind = 'PAY' | 'FILM' | 'OTHER';

export interface ExpenseRow {
  id: string;
  kind: ExpenseKind;
  userId: string | null;
  userName: string | null;
  amount: string;
  note: string | null;
}

export interface OrderExpenses {
  orderId: string;
  countsForPayroll: boolean;
  mode: 'auto' | 'manual';
  rows: ExpenseRow[];
  /** What the service split would pay — always present, the hint behind «Вписать вручную». */
  auto: Array<{ userId: string; name: string; amount: string }>;
  total: string;
  materialsCost: string;
  pay: string;
  film: string;
  otherExpenses: string;
  studioLeft: string;
  /** The order's week is closed: read-only. */
  locked: boolean;
}

export const getOrderExpenses = (orderId: string) =>
  apiGet<OrderExpenses>(`/orders/${encodeURIComponent(orderId)}/expenses`);
