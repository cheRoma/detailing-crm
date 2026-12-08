/**
 * Every machine code the payroll module can throw (`PayoutService`, `PayrollConfigService`), in one
 * place — same shape as `orders/order-error-codes.ts`. Money rules are untouched: a code names the
 * refusal that was already there, it never decides one.
 *
 * One code per REASON, not per throw site:
 *   · `PERIOD_OVERLAP` covers the pre-check before the transaction and the re-check under the advisory
 *     lock — one refusal asked twice, the second read being the authoritative one.
 *   · `NOT_FOUND` is the bare `new NotFoundException()` in `PayoutService.markPaid`.
 *   · `USER_NOT_FOUND` covers both services' identical lookup of the employee.
 *   · `PERIOD_SETTLED` and `SALARY_MUST_BE_EXPLICIT` are the two guards on versioned pay terms (see the
 *     «Условия оплаты» section of CLAUDE.md): a version cannot land on a settled stretch, and one
 *     inserted ahead of existing versions cannot inherit an amount.
 */
export const PAYROLL_CODES = {
  USER_NOT_FOUND: 'PAYROLL_USER_NOT_FOUND',
  ORDER_NOT_FOUND: 'PAYROLL_ORDER_NOT_FOUND',
  NOT_FOUND: 'PAYROLL_NOT_FOUND',
  PERIOD_END_BEFORE_START: 'PAYROLL_PERIOD_END_BEFORE_START',
  PERIOD_IN_FUTURE: 'PAYROLL_PERIOD_IN_FUTURE',
  PERIOD_OVERLAP: 'PAYROLL_PERIOD_OVERLAP',
  REVIEW_REQUIRED: 'PAYROLL_REVIEW_REQUIRED',
  REVIEW_STALE: 'PAYROLL_REVIEW_STALE',
  SHIFTS_COUNT_REQUIRED: 'PAYROLL_SHIFTS_COUNT_REQUIRED',
  SHIFT_DATE_INVALID: 'PAYROLL_SHIFT_DATE_INVALID',
  SHIFTS_COUNT_INVALID: 'PAYROLL_SHIFTS_COUNT_INVALID',
  ADMIN_SELECTION_CHANGED: 'PAYROLL_ADMIN_SELECTION_CHANGED',
  WEEK_MONTHLY_SALARY: 'PAYROLL_WEEK_MONTHLY_SALARY',
  ALREADY_CLOSED: 'PAYROLL_ALREADY_CLOSED',
  MONTH_NOT_FINISHED: 'PAYROLL_MONTH_NOT_FINISHED',
  ALREADY_PAID: 'PAYROLL_ALREADY_PAID',
  PERIOD_SETTLED: 'PAYROLL_PERIOD_SETTLED',
  MASTER_RATE_PAST: 'PAYROLL_MASTER_RATE_PAST',
  MASTER_RATE_DAY_STARTED: 'PAYROLL_MASTER_RATE_DAY_STARTED',
  SALARY_MUST_BE_EXPLICIT: 'PAYROLL_SALARY_MUST_BE_EXPLICIT',
  STUDIO_PCT_MUST_BE_EXPLICIT: 'PAYROLL_STUDIO_PCT_MUST_BE_EXPLICIT',
  // PATCH /settings: studio hours that make no day (open >= close, off the 30-minute step, no work day),
  // checked on the final values — what was sent merged over what is stored.
  SETTINGS_HOURS_INVALID: 'PAYROLL_SETTINGS_HOURS_INVALID',
} as const;

export type PayrollErrorCode = (typeof PAYROLL_CODES)[keyof typeof PAYROLL_CODES];
