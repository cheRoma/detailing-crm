/**
 * Mirrors `apps/api/src/materials/material-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `MATERIAL_CODE_MESSAGES` in `messages.ts` is typed `Record<MaterialErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const MATERIAL_ERROR_CODES = [
  'MATERIALS_NOT_FOUND',
  'MATERIALS_SUPPLIER_NOT_FOUND',
  'MATERIALS_LEGAL_ENTITY_NOT_FOUND',
  'MATERIALS_LEGAL_ENTITY_NEEDS_SUPPLIER',
  'MATERIALS_BARCODE_INVALID',
  'MATERIALS_PACK_SIZE_UNIT_TOGETHER',
  'MATERIALS_INTAKE_QTY_AND_PACKS',
  'MATERIALS_PACKS_AND_PRICE_TOGETHER',
  'MATERIALS_QTY_AND_PRICE_TOGETHER',
  'MATERIALS_NO_PACK_SIZE',
  'MATERIALS_INVALID_PACK_SIZE',
  'MATERIALS_CORRECTION_MUST_BE_NEGATIVE',
  'MATERIALS_CORRECTION_NOT_INTAKE',
  'MATERIALS_MOVE_NOT_FOUND',
  'MATERIALS_CORRECTION_EXCEEDS_INTAKE',
  'MATERIALS_COUNTED_TWICE',
  'MATERIALS_STOCK_CHANGED_DURING_COUNT',
  'MATERIALS_PACK_CHANGED_DURING_COUNT',
  'MATERIALS_PACK_CHANGED',
  'MATERIALS_ALREADY_ORDERED',
  'MATERIALS_NOT_NEEDED',
  'MATERIALS_OPENING_PRICE_REQUIRED',
  'MATERIALS_UNIT_LOCKED',
  'MATERIALS_OPENING_PRICE_TOO_SMALL',
  'MATERIALS_OPENING_PRICE_TWICE',
  'MATERIALS_PRICE_REQUIRED',
] as const;

export type MaterialErrorCode = (typeof MATERIAL_ERROR_CODES)[number];

export function isMaterialErrorCode(code: string): code is MaterialErrorCode {
  return (MATERIAL_ERROR_CODES as readonly string[]).includes(code);
}
