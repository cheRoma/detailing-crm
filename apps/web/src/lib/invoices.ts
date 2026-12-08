import 'server-only';
import { apiGet } from './api';
import { moscowToday } from './format';

/**
 * Company invoices — «счета юрлицам». Hand-written, like `lib/orders.ts`: `InvoiceListItem` is exactly
 * what `InvoicesService.list()` returns, no more. As of this list's second pass, that includes the
 * company's name (a join) and `paid`/`remaining` (summed from `Payment.amount` by the service, in
 * `Decimal` — never re-derive money client-side from a rendered field, see `money-and-testing-laws`).
 */

export type InvoiceStatus = 'DRAFT' | 'SENT' | 'PAID' | 'CANCELLED';

export interface InvoiceListItem {
  id: string;
  clientId: string;
  client: { name: string };
  periodStart: string;
  periodEnd: string;
  total: string;
  /** Summed off real `Payment` rows by the service — never derive these from `total`/`status`. */
  paid: string;
  remaining: string;
  status: InvoiceStatus;
  /** Only a SENT (or later) invoice has one — `stampForSending` assigns it. A draft's is null. */
  number: string | null;
  issuedAt: string | null;
  createdAt: string;
}

export const INVOICE_PAGE_SIZE = 20;

export function listInvoices(clientId: string | undefined, status: InvoiceStatus | undefined, page: number) {
  // One extra row tells the ledger whether there is a next page, without a second count query.
  const query = new URLSearchParams({ limit: String(INVOICE_PAGE_SIZE + 1), offset: String((page - 1) * INVOICE_PAGE_SIZE) });
  if (clientId) query.set('clientId', clientId);
  if (status) query.set('status', status);
  return apiGet<InvoiceListItem[]>(`/invoices?${query}`);
}

/** One line of billed work, as `getOne` returns it — a delivered order rolled into the document. */
export interface InvoiceLine {
  id: string;
  orderId: string;
  amount: string;
  active: boolean;
  order: {
    vehicle: { id: string; make: string; model: string | null; plate: string | null };
    items: Array<{ service: { name: string } }>;
  };
}

export interface InvoicePayment {
  id: string;
  amount: string;
  method: string;
  paidAt: string;
}

/**
 * One car's slice of the invoice — count of jobs, the services done, and what they added up to.
 *
 * ONE shape whether the invoice is a draft or a document, and that is deliberate: for a DRAFT the
 * server computes this live (a preview that follows Славик's edits until he presses «Отправить»), and
 * for anything sent it reads the copy frozen into `documentSnapshot` at that moment. Nothing here
 * branches on which, because there is nothing to branch on — the API decided, and it hands back the
 * same seven fields either way. Rename a service after sending and this still says what the paper said.
 */
export interface InvoiceByVehicle {
  vehicleId: string;
  make: string;
  /** `null` ⇒ модель не была известна. Снимок счёта хранит ровно то, что знали в момент отправки. */
  model: string | null;
  plate: string | null;
  count: number;
  services: string[];
  total: string;
}

/**
 * Exactly the nine columns `ISSUER_REQUISITES_SELECT` (`REQUISITES_SELECT` in the API's
 * `settings.service.ts`) names — a CLOSED set of keys, not `[key: string]: unknown`. The index
 * signature this replaced made `keyof InvoiceRequisiteParty` resolve to plain `string`, so a typo in
 * a field name the print page reads (`bankBicTYPO`) compiled cleanly and `fieldValue()` printed a
 * plausible «—» for it — silence on exactly the two fields money actually moves through (р/с, БИК).
 * The API's own `document-snapshot.ts` already buys this same protection server-side
 * (`satisfies Partial<Record<keyof Client, true>>` on `BUYER_REQUISITES_SELECT`) — this is that
 * discipline's web mirror, closed the same way.
 */
export interface InvoiceIssuerRequisites {
  legalName: string | null;
  inn: string | null;
  kpp: string | null;
  /** ОГРН (13 цифр) или ОГРНИП (15) — одна строка на бумаге, длину задаёт форма собственности. */
  ogrn: string | null;
  legalAddress: string | null;
  bankName: string | null;
  bankAccount: string | null;
  bankBik: string | null;
  bankCorrAccount: string | null;
  directorName: string | null;
}

/** Exactly `BUYER_REQUISITES_SELECT`'s four columns — the buyer has no bank details of its own to print. */
export interface InvoiceBuyerRequisites {
  companyLegalName: string | null;
  companyInn: string | null;
  companyKpp: string | null;
  companyLegalAddress: string | null;
}

/** The print payload `getOne` builds — see the long comment on `InvoicesService.printRequisites`. */
export type InvoicePrint =
  | {
      requisitesFrom: 'live';
      requisites: { issuer: InvoiceIssuerRequisites; buyer: InvoiceBuyerRequisites };
      canSend: boolean;
      missing: string[];
    }
  | { requisitesFrom: 'snapshot'; requisites: { issuer: InvoiceIssuerRequisites; buyer: InvoiceBuyerRequisites } }
  | { requisitesFrom: 'unavailable'; requisites: null; reason: string };

/**
 * `GET /invoices/:id` — the card (Task 8/9). Kept here alongside the list type, not yet drawn by any
 * screen. `paid`/`remaining` come from the SAME `InvoicesService#paidOf`/`#balanceOf` `list()` uses —
 * the raw `payments` array rides along too (the card needs the individual rows: method, date), but the
 * BALANCE itself must never be re-summed here from that array. A second reduce over `payments` in this
 * file would be exactly the third copy of one arithmetic `addPayment` already owns.
 */
export interface Invoice {
  id: string;
  clientId: string;
  /** The CRM's name for the client — never the legal one (`print.requisites.buyer` excludes it on
      purpose, see the long comment on `printRequisites` in the service). For the card's heading and
      the «← Все счета этой компании» link, not for anything printed. */
  client: { name: string };
  periodStart: string;
  periodEnd: string;
  total: string;
  paid: string;
  remaining: string;
  status: InvoiceStatus;
  number: string | null;
  issuedAt: string | null;
  createdAt: string;
  lines: InvoiceLine[];
  payments: InvoicePayment[];
  byVehicle: InvoiceByVehicle[];
  print: InvoicePrint;
}

export const getInvoice = (id: string) => apiGet<Invoice>(`/invoices/${encodeURIComponent(id)}`);

export const STATUS_LABELS: Record<InvoiceStatus, string> = {
  DRAFT: 'Черновик',
  SENT: 'Выставлен',
  PAID: 'Оплачен',
  CANCELLED: 'Отменён',
};

export const STATUSES: InvoiceStatus[] = ['DRAFT', 'SENT', 'PAID', 'CANCELLED'];

/**
 * Shared by the list row and the card (Task 8) — was a local const on the list page alone until the
 * card needed the same mapping; one export beats two copies drifting apart the day a status grows a
 * fifth colour. DRAFT reuses `.pill.draft` outright (the same "not a document yet" fact `.pill.draft`
 * already carries on an act); `.pill.st-*` is deliberately NOT reused — it already means something else
 * on an order row. See the CSS comment above `.pill.ist-sent` for the full reasoning.
 */
export const STATUS_PILL_CLASS: Record<InvoiceStatus, string> = {
  DRAFT: 'draft',
  SENT: 'ist-sent',
  PAID: 'ist-paid',
  CANCELLED: 'ist-cancelled',
};

export const isInvoiceStatus = (value: string | undefined): value is InvoiceStatus =>
  value !== undefined && Object.prototype.hasOwnProperty.call(STATUS_LABELS, value);


export type PaymentCell =
  | { kind: 'none' }
  | { kind: 'paid'; paid: string }
  | { kind: 'unpaid'; remaining: string }
  | { kind: 'partial'; paid: string; remaining: string };

export function paymentCell(invoice: Pick<InvoiceListItem, 'status' | 'paid' | 'remaining'>): PaymentCell {
  if (Number(invoice.paid) === 0 && (invoice.status === 'DRAFT' || invoice.status === 'CANCELLED')) {
    return { kind: 'none' };
  }
  if (Number(invoice.paid) === 0 && Number(invoice.remaining) === 0) return { kind: 'none' };
  if (Number(invoice.paid) === 0) return { kind: 'unpaid', remaining: invoice.remaining };
  if (Number(invoice.remaining) === 0) return { kind: 'paid', paid: invoice.paid };
  return { kind: 'partial', paid: invoice.paid, remaining: invoice.remaining };
}

/**
 * «1–31 июля 2026», or «31 июля – 3 августа 2026» when the period crosses a month.
 *
 * `periodStart` and `periodEnd` are NOT symmetric, and reading both the same way was the bug: `create()`
 * (`invoices.service.ts`) stores `periodStart` as that day's UTC MIDNIGHT (`T00:00:00.000Z`) but
 * `periodEnd` as that day's UTC END (`T23:59:59.999Z`) — the calendar day it names is the UTC DATE
 * COMPONENT of the string, not "whatever day Moscow's clock shows at that instant". Reading `periodStart`
 * as an instant in Moscow (+3) is safe: UTC midnight is 03:00 Moscow, still the same day. Reading
 * `periodEnd` the same way is NOT: 23:59:59.999 UTC is 02:59:59.999 the FOLLOWING day in Moscow, so a
 * July period was rendering «1 августа», and a December one «1 января» of the NEXT year (the year here
 * is read off `end` too). Fixed by never converting the END instant to Moscow at all — its UTC date
 * component IS the day, so it is read directly and re-anchored to a safe midday UTC instant (the same
 * trick `formatDayHeading` already uses) purely so `Intl.DateTimeFormat`'s Moscow rendering of THAT
 * instant cannot itself roll over either direction.
 *
 * The YEAR itself only prints once, at the end, UNLESS the period actually crosses a turn of the
 * year — «1 декабря 2026 – 31 января 2027» prints BOTH years, not just the end's. Printing only the
 * end year was itself a bug (found on the печать page, Task 9's own review): a period billed «15
 * декабря – 15 января» would render as «15 декабря – 15 января 2027», and nothing on the page says
 * which December that is — the accountant reading the printed document cannot recover it, because the
 * SAME two words («15 декабря») are true of both Decembers a company might see across two invoices a
 * year apart. Same-year periods keep the terse form on purpose: repeating the year on both ends of
 * «1 июля – 31 июля 2026» would be noise, not information — the two dates are unambiguously the same
 * year already.
 */
export function formatPeriod(startIso: string, endIso: string): string {
  const MOSCOW = 'Europe/Moscow';
  const day = (d: Date) =>
    new Intl.DateTimeFormat('ru-RU', { timeZone: MOSCOW, day: 'numeric', month: 'long' }).format(d);
  const year = (d: Date) => new Intl.DateTimeFormat('ru-RU', { timeZone: MOSCOW, year: 'numeric' }).format(d);
  const start = new Date(startIso); // UTC midnight — safe to read as a Moscow instant, see above.
  const end = new Date(`${endIso.slice(0, 10)}T12:00:00Z`); // the UTC DATE only, anchored at safe midday.
  const startYear = year(start);
  const endYear = year(end);
  const startLabel = startYear === endYear ? day(start) : `${day(start)} ${startYear}`;
  return `${startLabel} – ${day(end)} ${endYear}`;
}

/**
 * The create-invoice sheet's default period: the current calendar month. Plain `YYYY-MM-DD` strings —
 * they drop straight into an `<input type="date">` and straight into `POST /invoices`, which reads both
 * ends as UTC day bounds itself (`create()` in `invoices.service.ts` does `.slice(0, 10)` before parsing).
 *
 * Deliberately `moscowToday()`, NOT the `utcToday()` the dashboard's date ranges use — that is a real
 * fork, not an oversight copied without reading `lib/format.ts:105-108`'s own comment on why the
 * dashboard picked UTC. The dashboard's ranges get fed BACK into `/reports/*`, which parses `from`/`to`
 * as UTC day bounds, so `utcToday()` keeps the query and the answer on the same clock. This value has no
 * such round trip: it only ever pre-fills two `<input type="date">` boxes that Славик is free to change
 * before submitting, so nothing downstream re-parses it against a UTC assumption — and "текущий месяц"
 * is a question a PERSON is being asked, at his desk, on his own wall clock. A three-hour window exists
 * either way (a car handed back at 01:00 Moscow on the 1st falls in the PREVIOUS UTC month, and either
 * clock choice would default this box to a period that misses it) — `draftFor`'s own comment already
 * calls this an accepted trade, and it costs nothing here beyond what the admin can see and correct on
 * the spot before pressing «Создать черновик».
 *
 * Computed here, server-side, and handed to the client sheet as props — not computed IN the sheet — so
 * "today" is never the browser's clock. Two admins in different time zones opening the same sheet must
 * see the same default period; a client `new Date()` would not guarantee that.
 */
export function currentMonthPeriod(): { start: string; end: string } {
  const today = moscowToday();
  const [year, month] = today.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = `${year}-${pad(month)}-01`;
  // Day 0 of NEXT month is the last day of THIS one — a portable way to get a month's length without a
  // lookup table (handles February and leap years for free).
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${year}-${pad(month)}-${pad(lastDay)}`;
  return { start, end };
}
