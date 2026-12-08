/**
 * Every machine code the materials (stock) module can throw, in one place — same shape as
 * `orders/order-error-codes.ts`.
 *
 * One code per REASON, not per throw site:
 *   · `NOT_FOUND` covers every «no such material» in this module — the bare `new NotFoundException()`
 *     after a row lock, `assertExists`, and the two `Material <id> not found` variants in `recount`
 *     and the count pre-check (the id in the text is plumbing, the reason is the same).
 *   · `SUPPLIER_NOT_FOUND` covers `assertSupplier` and the intake's inline supplier lookup.
 *   · `STOCK_CHANGED_DURING_COUNT` carries the material name and both quantities in its text; the web
 *     rewrites it from the message.
 */
export const MATERIAL_CODES = {
  NOT_FOUND: 'MATERIALS_NOT_FOUND',
  SUPPLIER_NOT_FOUND: 'MATERIALS_SUPPLIER_NOT_FOUND',
  LEGAL_ENTITY_NOT_FOUND: 'MATERIALS_LEGAL_ENTITY_NOT_FOUND',
  LEGAL_ENTITY_NEEDS_SUPPLIER: 'MATERIALS_LEGAL_ENTITY_NEEDS_SUPPLIER',
  BARCODE_INVALID: 'MATERIALS_BARCODE_INVALID',
  PACK_SIZE_UNIT_TOGETHER: 'MATERIALS_PACK_SIZE_UNIT_TOGETHER',
  INTAKE_QTY_AND_PACKS: 'MATERIALS_INTAKE_QTY_AND_PACKS',
  PACKS_AND_PRICE_TOGETHER: 'MATERIALS_PACKS_AND_PRICE_TOGETHER',
  QTY_AND_PRICE_TOGETHER: 'MATERIALS_QTY_AND_PRICE_TOGETHER',
  NO_PACK_SIZE: 'MATERIALS_NO_PACK_SIZE',
  INVALID_PACK_SIZE: 'MATERIALS_INVALID_PACK_SIZE',
  CORRECTION_MUST_BE_NEGATIVE: 'MATERIALS_CORRECTION_MUST_BE_NEGATIVE',
  CORRECTION_NOT_INTAKE: 'MATERIALS_CORRECTION_NOT_INTAKE',
  /** The corrected move is not in this org (foreign or made up) — 404, the same for both. */
  MOVE_NOT_FOUND: 'MATERIALS_MOVE_NOT_FOUND',
  CORRECTION_EXCEEDS_INTAKE: 'MATERIALS_CORRECTION_EXCEEDS_INTAKE',
  COUNTED_TWICE: 'MATERIALS_COUNTED_TWICE',
  STOCK_CHANGED_DURING_COUNT: 'MATERIALS_STOCK_CHANGED_DURING_COUNT',
  /** The item's pack or unit is not the one the count was taken in. Body carries `materialId`, like the above. */
  PACK_CHANGED_DURING_COUNT: 'MATERIALS_PACK_CHANGED_DURING_COUNT',
  /** Intake: the item's pack or unit is not the one the sheet showed. Body carries `materialId`. */
  PACK_CHANGED: 'MATERIALS_PACK_CHANGED',
  ALREADY_ORDERED: 'MATERIALS_ALREADY_ORDERED',
  NOT_NEEDED: 'MATERIALS_NOT_NEEDED',
  /** First count (SHELF) of an item with no average cost, counted as present, sent without a price. */
  OPENING_PRICE_REQUIRED: 'MATERIALS_OPENING_PRICE_REQUIRED',
  /** The consumption unit cannot change once stock is recorded in it (a move or a count line). */
  UNIT_LOCKED: 'MATERIALS_UNIT_LOCKED',
  /** A positive price that rounds to 0.00 per consumption unit (opening price or SHELF intake). */
  OPENING_PRICE_TOO_SMALL: 'MATERIALS_OPENING_PRICE_TOO_SMALL',
  /** Both openingPackPrice and openingUnitPrice in one count line — which one is the price? */
  OPENING_PRICE_TWICE: 'MATERIALS_OPENING_PRICE_TWICE',
  /** SHELF intake at price 0: the price is what the consumption report is made of. */
  PRICE_REQUIRED: 'MATERIALS_PRICE_REQUIRED',
} as const;

export type MaterialErrorCode = (typeof MATERIAL_CODES)[keyof typeof MATERIAL_CODES];
