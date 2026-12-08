/**
 * Every machine code `SuppliersService` can throw.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const SUPPLIER_CODES = {
  NOT_FOUND: 'SUPPLIERS_NOT_FOUND',
  LEGAL_ENTITY_NOT_FOUND: 'SUPPLIERS_LEGAL_ENTITY_NOT_FOUND',
} as const;

export type SupplierErrorCode = (typeof SUPPLIER_CODES)[keyof typeof SUPPLIER_CODES];
