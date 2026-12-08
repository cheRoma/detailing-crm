import 'server-only';
import { apiGet } from './api';
import type { InvoiceIssuerRequisites } from './invoices';
import type { StockMode } from './shelf';

/** Studio work days and hours (`OrgSettings`), read by the «Часы работы» card of the same screen. */
export type Weekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';
export interface StudioHoursSettings {
  workDays: Weekday[];
  openMin: number;
  closeMin: number;
}

/**
 * The studio's own legal identity — the issuer side of every счёт (Task 3's `REQUISITES_SELECT` on
 * `Org`, printed as `InvoiceIssuerRequisites` on the invoice card and print page). `GET /settings`
 * hands back the whole flat settings object (payout cadence, split rule, size factors, ...) merged with
 * these nine columns — this screen draws only the nine, so it types only the nine, reusing
 * `InvoiceIssuerRequisites` rather than declaring the same closed set of names a second time (one
 * definition free to drift is exactly the trap that type's own comment in `lib/invoices.ts` names).
 *
 * OWNER-only on the API (`@Roles('OWNER')`, class-level on `SettingsController`) — unlike
 * `/settings/vehicle-factors`, which `lib/norms.ts` already reads for OWNER+ADMIN. There is no
 * admin-safe subset of `GET /settings` to fall back to, so `settings/page.tsx` mirrors the gate itself
 * with a `redirect('/today')` rather than let a Server Component 403 the whole page — the same
 * discipline `dashboard/page.tsx` and `norms/page.tsx`'s vehicle-factors split already follow.
 */
export const getStudioRequisites = () =>
  // `stockMode` rides along: the settings screen's second card (the warehouse mode) reads the same object,
  // and a second request for one field of it would be a second chance to disagree.
  apiGet<InvoiceIssuerRequisites & StudioHoursSettings & { stockMode: StockMode }>('/settings');

/**
 * Реквизиты для печатной бумаги. Отдельно от `getStudioRequisites()` выше, потому что тот читает
 * OWNER-only `GET /settings`: админ, который и печатает документ у машины, получил бы 403 на весь
 * серверный рендер страницы. Поля те же — тип один на оба чтения.
 */
export const getPrintRequisites = () => apiGet<InvoiceIssuerRequisites>('/settings/requisites');
