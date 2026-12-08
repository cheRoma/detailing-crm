/**
 * Mirrors `apps/api/src/smartgate/smartgate-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `SMARTGATE_CODE_MESSAGES` in `messages.ts` is typed `Record<SmartgateErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const SMARTGATE_ERROR_CODES = [
  'SMARTGATE_BOOKING_NOT_FOUND',
  'SMARTGATE_PLATE_MISSING',
  'SMARTGATE_VISIT_TIME_MISSING',
  'SMARTGATE_PASS_ALREADY_ISSUED',
  'SMARTGATE_PASS_NOT_FOUND',
] as const;

export type SmartgateErrorCode = (typeof SMARTGATE_ERROR_CODES)[number];

export function isSmartgateErrorCode(code: string): code is SmartgateErrorCode {
  return (SMARTGATE_ERROR_CODES as readonly string[]).includes(code);
}
