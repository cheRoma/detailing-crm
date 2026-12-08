import type { Payout, SalaryUnit } from '@prisma/client';

type PayrollBasis = 'live' | 'payout' | 'split';
export type StatementPayout = Pick<Payout, 'userId' | 'periodStart' | 'periodEnd' | 'accrued' | 'paid' | 'shiftsCount'>;

export function accrualDiffersFromPayout(exactPayout: Pick<Payout, 'accrued'> | undefined, net: string) {
  return exactPayout !== undefined && !exactPayout.accrued.equals(net);
}

export function payrollBasis(payouts: Pick<Payout, 'periodStart' | 'periodEnd'>[], start: Date, end: Date): PayrollBasis {
  if (!payouts.length) return 'live';
  return payouts.length === 1 && payouts[0].periodStart.getTime() === start.getTime() && payouts[0].periodEnd.getTime() === end.getTime()
    ? 'payout' : 'split';
}

export function isCalendarMonth(start: Date, end: Date) {
  const nextMonth = new Date(start);
  nextMonth.setUTCMonth(start.getUTCMonth() + 1, 1);
  return start.getUTCDate() === 1 && end.getTime() + 1 === nextMonth.getTime();
}

export function statementReason(
  basis: PayrollBasis,
  row: { salaryUnit: SalaryUnit | null; trackedShifts: boolean; shiftsCount: number | null },
  calendarMonth: boolean,
) {
  if (basis === 'split') return 'split';
  if (basis === 'live' && row.salaryUnit === 'PER_PERIOD' && !calendarMonth) return 'monthlySalary';
  // During the calendar rollout, some days are tracked but the earlier manual part is unknown.
  if (row.salaryUnit === 'PER_SHIFT' && (row.shiftsCount === null || (basis === 'live' && !row.trackedShifts))) return 'missingShifts';
  return null;
}
