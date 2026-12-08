/**
 * Every machine code the reports module can throw (`ReportsService`, `report-math.ts`).
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const REPORT_CODES = {
  USER_NOT_FOUND: 'REPORTS_USER_NOT_FOUND',
  TAX_PROFILE_NOT_CONFIGURED: 'REPORTS_TAX_PROFILE_NOT_CONFIGURED',
  INVALID_RANGE: 'REPORTS_INVALID_RANGE',
  RANGE_END_BEFORE_START: 'REPORTS_RANGE_END_BEFORE_START',
} as const;

export type ReportErrorCode = (typeof REPORT_CODES)[keyof typeof REPORT_CODES];
