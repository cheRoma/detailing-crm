import 'server-only';
import { apiGet } from './api';
import { addDays } from './format';
import { shiftMonth, type PayrollMonth } from './payroll';
import { lastWeek, weekEnd } from './weeks';

export type StatementQuery = { from?: string | string[]; to?: string | string[] };
export type StatementRange = { from: string; to: string };
export type StatementReason = 'split' | 'monthlySalary' | 'missingShifts';

export type ClosedPayrollAmount = StatementRange & { name: string; amount: string };

export interface PayrollReview {
  key: string;
  version: string;
  kind: 'duplicate' | 'undelivered';
  closed: boolean;
  orders: Array<{
    id: string;
    itemId: string | null;
    vehicle: string;
    service: string;
    visitAt: string;
    deliveredAt: string | null;
    cancelled: boolean;
    amount: string;
    currentlyExcluded: boolean;
    conditionalAmount?: string;
    closedFor: ClosedPayrollAmount[];
  }>;
}

export const STATEMENT_REASON: Record<StatementReason, string> = {
  split: 'Есть свод за другие даты',
  monthlySalary: 'Оклад считается за календарный месяц',
  missingShifts: 'Не указано число смен',
};

export interface StatementRow {
  userId: string;
  name: string;
  active: boolean;
  reviewCount: number;
  serviceCount: number;
  worksTotal: string;
  shiftsCount: number | null;
  earned: string | null;
  advance: string | null;
  paid: string | null;
  remaining: string | null;
  accrualDiffersFromPayout: boolean;
  reason: StatementReason | null;
  basis: 'live' | 'payout' | 'split';
}

export function statementRange(query: StatementQuery): StatementRange {
  if (query.from === undefined && query.to === undefined) {
    const from = lastWeek();
    return { from, to: weekEnd(from) };
  }
  return {
    from: typeof query.from === 'string' ? query.from : '',
    to: typeof query.to === 'string' ? query.to : '',
  };
}

export function getPayrollStatement(range: StatementRange) {
  return apiGet<{ rows: StatementRow[] }>(`/reports/payroll-statement?${new URLSearchParams(range)}`);
}

export function cardStatementRange(month: string, week?: string | null): StatementRange {
  if (week) return { from: week, to: weekEnd(week) };
  return { from: `${month}-01`, to: addDays(`${shiftMonth(month, 1)}-01`, -1) };
}

export function statementDetailHref(id: string, range: StatementRange, params?: Record<string, string>) {
  return `/staff/payroll/${encodeURIComponent(id)}?${new URLSearchParams({ ...range, ...params })}`;
}

type StatementDetail = Pick<PayrollMonth,
  'name' | 'commission' | 'studioShare' | 'adminWork' | 'lines' | 'adjustments' | 'settledPayouts' | 'accrualDiffersFromPayout'
> & { salary: string | null; reason: StatementReason | null; reviews: PayrollReview[] };

export function getStatementDetail(userId: string, range: StatementRange) {
  return apiGet<StatementDetail>(`/reports/payroll-statement/${encodeURIComponent(userId)}?${new URLSearchParams(range)}`);
}
