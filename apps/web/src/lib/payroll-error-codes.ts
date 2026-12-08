/**
 * Mirrors `apps/api/src/payroll/payroll-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `PAYROLL_CODE_MESSAGES` in `messages.ts` is typed `Record<PayrollErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const PAYROLL_ERROR_CODES = [
  'PAYROLL_USER_NOT_FOUND',
  'PAYROLL_ORDER_NOT_FOUND',
  'PAYROLL_NOT_FOUND',
  'PAYROLL_PERIOD_END_BEFORE_START',
  'PAYROLL_PERIOD_IN_FUTURE',
  'PAYROLL_PERIOD_OVERLAP',
  'PAYROLL_REVIEW_REQUIRED',
  'PAYROLL_REVIEW_STALE',
  'PAYROLL_SHIFTS_COUNT_REQUIRED',
  'PAYROLL_SHIFT_DATE_INVALID',
  'PAYROLL_SHIFTS_COUNT_INVALID',
  'PAYROLL_ADMIN_SELECTION_CHANGED',
  'PAYROLL_WEEK_MONTHLY_SALARY',
  'PAYROLL_ALREADY_CLOSED',
  'PAYROLL_MONTH_NOT_FINISHED',
  'PAYROLL_ALREADY_PAID',
  'PAYROLL_PERIOD_SETTLED',
  'PAYROLL_MASTER_RATE_PAST',
  'PAYROLL_MASTER_RATE_DAY_STARTED',
  'PAYROLL_SALARY_MUST_BE_EXPLICIT',
  'PAYROLL_STUDIO_PCT_MUST_BE_EXPLICIT',
  'PAYROLL_SETTINGS_HOURS_INVALID',
] as const;

export type PayrollErrorCode = (typeof PAYROLL_ERROR_CODES)[number];

export function isPayrollErrorCode(code: string): code is PayrollErrorCode {
  return (PAYROLL_ERROR_CODES as readonly string[]).includes(code);
}
