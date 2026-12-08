import 'server-only';
import { apiGet } from './api';
import type { InvoiceBuyerRequisites } from './invoices';
import type { ClientRef } from './references';

/**
 * The client base. `GET /clients` already returns the garage (`include: { vehicles: true }`), which is
 * the whole reason a client screen is worth having in a detailing studio: the studio knows people by
 * their cars, and a contact card without the cars is an address book.
 *
 * Search is the API's (`?q=`), matching name OR phone — the two things an admin actually has when
 * someone rings. It is NOT filtered in the browser, and that is not fussiness: the endpoint takes the
 * newest 50, so a browser-side filter would search fifty people and report «не найдено» about the
 * five hundred it never fetched. This codebase has already paid for that lesson once, on the orders
 * list, and the bug was invisible until the studio grew.
 */
/**
 * `InvoiceBuyerRequisites` (Task 9's closed four-field type — see its own comment in `lib/invoices.ts`)
 * mixed in rather than re-declared: `getOne` (`clients.service.ts`) returns the bare Prisma row with no
 * `select`, so it already carries `companyLegalName`/`companyInn`/`companyKpp`/`companyLegalAddress`
 * verbatim — same four columns the print page prints as the invoice's «Покупатель» card. One name for
 * that shape, not two definitions of the same four fields free to drift the day a fifth is added.
 */
export interface ClientDetail extends ClientRef, InvoiceBuyerRequisites {
  /** Derived by the API, never stored: correcting a NO_SHOW marked in error corrects the count free. */
  noShowCount: number;
  /**
   * `contactPerson` and `notes` come off the bare Prisma row like the requisites above — the API has
   * always sent them, this type simply never named them, and the edit form is the first screen that
   * shows them. Naming them matters more than it looks: a form that renders `undefined` draws an empty
   * box, and the first save then writes that emptiness over a note nobody saw. Same shape as «оплачено
   * 0 ₽» on an unbilled счёт — the screen states a fact that isn't one, and the person believes it.
   */
  contactPerson: string | null;
  notes: string | null;
}

/**
 * `type` (feature: счета юрлицам, Task 8) is the API's own filter (`?type=`), applied BEFORE the
 * newest-50 cap — same reason `q` is server-side and not client-side: the create-invoice screen needs
 * COMPANY clients specifically, and an unfiltered fetch is a window individuals dominate everywhere
 * else this endpoint is called. A company that fell out of an unfiltered newest-50 would simply not be
 * choosable to bill, which is a worse failure than a slightly stale list.
 */
export const listClients = (q?: string, type?: 'COMPANY' | 'INDIVIDUAL') => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (type) params.set('type', type);
  const qs = params.toString();
  return apiGet<ClientRef[]>(qs ? `/clients?${qs}` : '/clients');
};

export const getClientDetail = (id: string) => apiGet<ClientDetail>(`/clients/${encodeURIComponent(id)}`);

/** How many rows `GET /clients` returns. Named because the screen has to say so when it hits the cap. */
export const CLIENTS_CAP = 50;

export const CLIENT_TYPE_LABELS: Record<ClientRef['type'], string> = {
  INDIVIDUAL: 'Частное лицо',
  COMPANY: 'Юрлицо',
};

/**
 * The client beside a booking — «как в YClients» (просьба студии 17.11). Counted by the API over ALL
 * orders; `recent` is only the newest ten.
 *
 * `balance` = paid + redeemed bonuses − sold over every order REGARDLESS OF STATUS, invoice payments included. It is not
 * «долг»: debt is READY/DELIVERED only (`/reports/debtors`) and stays that way.
 */
export interface ClientOverview {
  visits: number;
  firstVisitAt: string | null;
  lastVisitAt: string | null;
  sold: string;
  paid: string;
  bonusRedeemed?: string;
  balance: string;
  recent: Array<{
    orderId: string;
    at: string;
    status: 'NEW' | 'IN_PROGRESS' | 'READY' | 'DELIVERED';
    settlement: 'IMMEDIATE' | 'COMPANY_ACCOUNT';
    services: string[];
    masters: string[];
    total: string;
    paid: string;
    bonusRedeemed?: string;
  }>;
}

export const getClientOverview = (id: string) =>
  apiGet<ClientOverview>(`/clients/${encodeURIComponent(id)}/overview`);

export interface ClientLoyalty {
  enabled: boolean;
  mode: 'BONUS' | 'DISCOUNT';
  discountPct: number;
  fullRedemption: boolean;
  available: string;
  nextExpiry: { date: string; amount: string } | null;
  history: Array<{
    id: string; date: string; kind: string; amount: string; reason: string | null;
    orderId: string | null; authorName?: string | null;
  }>;
}

export const getClientLoyalty = (id: string) =>
  apiGet<ClientLoyalty>(`/clients/${encodeURIComponent(id)}/loyalty`);
