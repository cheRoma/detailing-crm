/**
 * Mirrors `apps/api/src/absences/absence-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `ABSENCE_CODE_MESSAGES` in `messages.ts` is typed `Record<AbsenceErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const ABSENCE_ERROR_CODES = [
  'ABSENCES_USER_NOT_FOUND',
  'ABSENCES_ENDS_BEFORE_START',
  'ABSENCES_NOT_FOUND',
] as const;

export type AbsenceErrorCode = (typeof ABSENCE_ERROR_CODES)[number];

export function isAbsenceErrorCode(code: string): code is AbsenceErrorCode {
  return (ABSENCE_ERROR_CODES as readonly string[]).includes(code);
}
