/**
 * Codes for the helpers shared by several modules (`month.ts`, `single-ref.ts`, `idempotency.ts`). The 422 «Idempotency-Key was already used for a different request» stays uncoded: `UnprocessableEntityException` has no coded helper and is outside the 400/401/403/404/409 set.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const COMMON_CODES = {
  MONTH_BAD_FORMAT: 'COMMON_MONTH_BAD_FORMAT',
  MONTH_OUT_OF_RANGE: 'COMMON_MONTH_OUT_OF_RANGE',
  WEEK_NOT_MONDAY: 'COMMON_WEEK_NOT_MONDAY',
  REF_ID_AND_CREATE: 'COMMON_REF_ID_AND_CREATE',
  IDEMPOTENCY_KEY_INVALID: 'COMMON_IDEMPOTENCY_KEY_INVALID',
  IDEMPOTENCY_KEY_RACE: 'COMMON_IDEMPOTENCY_KEY_RACE',
  // a route that writes money requires the key (orders.checkout) — no header is a refusal, not «old tab»
  IDEMPOTENCY_KEY_REQUIRED: 'COMMON_IDEMPOTENCY_KEY_REQUIRED',
} as const;

export type CommonErrorCode = (typeof COMMON_CODES)[keyof typeof COMMON_CODES];
