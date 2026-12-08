/**
 * Mirrors `apps/api/src/suppliers/supplier-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `SUPPLIER_CODE_MESSAGES` in `messages.ts` is typed `Record<SupplierErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const SUPPLIER_ERROR_CODES = [
  'SUPPLIERS_NOT_FOUND',
  'SUPPLIERS_LEGAL_ENTITY_NOT_FOUND',
] as const;

export type SupplierErrorCode = (typeof SUPPLIER_ERROR_CODES)[number];

export function isSupplierErrorCode(code: string): code is SupplierErrorCode {
  return (SUPPLIER_ERROR_CODES as readonly string[]).includes(code);
}
