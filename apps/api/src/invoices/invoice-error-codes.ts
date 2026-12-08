/**
 * Every machine code the invoices module can throw, in one place — same shape as
 * `orders/order-error-codes.ts` and `bookings/booking-error-codes.ts`.
 *
 * One code per REASON, not per throw site:
 *   · `NOT_FOUND` covers every bare `new NotFoundException()` in `InvoicesService` — the invoice
 *     lookup and the re-check under its row lock, the same 404 asked at different moments.
 *   · `NOT_REVISABLE` covers the one throw whose text is picked by status from `NOT_REVISABLE` (draft /
 *     paid / cancelled): three sentences, one reason — «this invoice cannot be corrected in this state».
 *   · `REVISE_HAS_PAYMENTS` is deliberately NOT `HAS_PAYMENTS`: same fact, different advice. `cancel()`
 *     says «refund them before cancelling»; `revise()` owns its whole precondition and speaks in its own
 *     words (see the comment there), so the web keeps two sentences, keyed by two codes.
 *   · `REQUISITES_INCOMPLETE` is the snapshot builder refusing to issue an invoice: its message is a
 *     list of what is missing, composed at request time.
 */
export const INVOICE_CODES = {
  NOT_FOUND: 'INVOICES_NOT_FOUND',
  CLIENT_NOT_FOUND: 'INVOICES_CLIENT_NOT_FOUND',
  CLIENT_NOT_COMPANY: 'INVOICES_CLIENT_NOT_COMPANY',
  NO_UNBILLED_ORDERS: 'INVOICES_NO_UNBILLED_ORDERS',
  ORDER_NOT_FOUND: 'INVOICES_ORDER_NOT_FOUND',
  ONLY_DRAFT_REBUILDABLE: 'INVOICES_ONLY_DRAFT_REBUILDABLE',
  CANNOT_CANCEL_STATUS: 'INVOICES_CANNOT_CANCEL_STATUS',
  HAS_PAYMENTS: 'INVOICES_HAS_PAYMENTS',
  NOT_REVISABLE: 'INVOICES_NOT_REVISABLE',
  REVISE_HAS_PAYMENTS: 'INVOICES_REVISE_HAS_PAYMENTS',
  NUMBER_CONFLICT: 'INVOICES_NUMBER_CONFLICT',
  ILLEGAL_STATUS_TRANSITION: 'INVOICES_ILLEGAL_STATUS_TRANSITION',
  CANCELLED: 'INVOICES_CANCELLED',
  NOT_ISSUED: 'INVOICES_NOT_ISSUED',
  PAYMENT_EXCEEDS_BALANCE: 'INVOICES_PAYMENT_EXCEEDS_BALANCE',
  BALANCE_DUE: 'INVOICES_BALANCE_DUE',
  REQUISITES_INCOMPLETE: 'INVOICES_REQUISITES_INCOMPLETE',
} as const;

export type InvoiceErrorCode = (typeof INVOICE_CODES)[keyof typeof INVOICE_CODES];
