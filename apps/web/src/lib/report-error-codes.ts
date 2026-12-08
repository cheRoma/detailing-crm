/**
 * Mirrors `apps/api/src/reports/report-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `REPORT_CODE_MESSAGES` in `messages.ts` is typed `Record<ReportErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const REPORT_ERROR_CODES = [
  'REPORTS_USER_NOT_FOUND',
  'REPORTS_TAX_PROFILE_NOT_CONFIGURED',
  'REPORTS_INVALID_RANGE',
  'REPORTS_RANGE_END_BEFORE_START',
] as const;

export type ReportErrorCode = (typeof REPORT_ERROR_CODES)[number];

export function isReportErrorCode(code: string): code is ReportErrorCode {
  return (REPORT_ERROR_CODES as readonly string[]).includes(code);
}
