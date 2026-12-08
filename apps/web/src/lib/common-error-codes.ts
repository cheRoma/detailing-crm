/**
 * Mirrors `apps/api/src/common/common-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `COMMON_CODE_MESSAGES` in `messages.ts` is typed `Record<CommonErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const COMMON_ERROR_CODES = [
  'COMMON_MONTH_BAD_FORMAT',
  'COMMON_MONTH_OUT_OF_RANGE',
  'COMMON_WEEK_NOT_MONDAY',
  'COMMON_REF_ID_AND_CREATE',
  'COMMON_IDEMPOTENCY_KEY_INVALID',
  'COMMON_IDEMPOTENCY_KEY_RACE',
  'COMMON_IDEMPOTENCY_KEY_REQUIRED',
] as const;

export type CommonErrorCode = (typeof COMMON_ERROR_CODES)[number];

export function isCommonErrorCode(code: string): code is CommonErrorCode {
  return (COMMON_ERROR_CODES as readonly string[]).includes(code);
}
