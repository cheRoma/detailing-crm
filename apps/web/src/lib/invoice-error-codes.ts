/**
 * Mirrors `apps/api/src/invoices/invoice-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `INVOICE_CODE_MESSAGES` in `messages.ts` is typed `Record<InvoiceErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const INVOICE_ERROR_CODES = [
  'INVOICES_NOT_FOUND',
  'INVOICES_CLIENT_NOT_FOUND',
  'INVOICES_CLIENT_NOT_COMPANY',
  'INVOICES_NO_UNBILLED_ORDERS',
  'INVOICES_ORDER_NOT_FOUND',
  'INVOICES_ONLY_DRAFT_REBUILDABLE',
  'INVOICES_CANNOT_CANCEL_STATUS',
  'INVOICES_HAS_PAYMENTS',
  'INVOICES_NOT_REVISABLE',
  'INVOICES_REVISE_HAS_PAYMENTS',
  'INVOICES_NUMBER_CONFLICT',
  'INVOICES_ILLEGAL_STATUS_TRANSITION',
  'INVOICES_CANCELLED',
  'INVOICES_NOT_ISSUED',
  'INVOICES_PAYMENT_EXCEEDS_BALANCE',
  'INVOICES_BALANCE_DUE',
  'INVOICES_REQUISITES_INCOMPLETE',
] as const;

export type InvoiceErrorCode = (typeof INVOICE_ERROR_CODES)[number];

export function isInvoiceErrorCode(code: string): code is InvoiceErrorCode {
  return (INVOICE_ERROR_CODES as readonly string[]).includes(code);
}
