import { Prisma } from '@prisma/client';
import { badRequestWithCode } from '../common/coded-exception';
import { PAYROLL_CODES } from '../payroll/payroll-error-codes';

export interface AdminOrderBase {
  id: string;
  day: string;
  base: Prisma.Decimal;
}

export function studioPercentage(base: Prisma.Decimal, pct: Prisma.Decimal | null | undefined) {
  return Prisma.Decimal.max(0, base).mul(pct ?? 0).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Preserve the old single rounding and loss offset across the entire employee/window. Each
 * displayed amount is the change to that rounded running total, not a separately rounded fee. */
export function adminStudioShare<T extends AdminOrderBase>(legacyBase: Prisma.Decimal, lines: T[], pct?: Prisma.Decimal | null) {
  let base = legacyBase;
  let share = studioPercentage(base, pct);
  const legacyAmount = share.toFixed(2);
  const orders = lines.map((line) => {
    base = base.add(line.base);
    const next = studioPercentage(base, pct);
    const amount = next.sub(share).toFixed(2);
    share = next;
    return { ...line, base: line.base.toFixed(2), amount };
  });
  return { base: base.toFixed(2), share: share.toFixed(2), orders, legacyBase: legacyBase.toFixed(2), legacyAmount };
}

export function shiftCounts(from: Date | null, start: Date, end: Date, days: string[], input: number | undefined, settled: boolean) {
  const trackedShifts = from === null || start >= from;
  const crosses = from !== null && start < from && from <= end;
  if (crosses && !settled && input != null && input > (from.getTime() - start.getTime()) / 86_400_000) {
    throw badRequestWithCode('Укажите только смены до перехода на календарь', PAYROLL_CODES.SHIFTS_COUNT_INVALID);
  }
  const cutoff = from?.toISOString().slice(0, 10);
  const shiftDays = days.filter((day) => !cutoff || day >= cutoff);
  // A payout stores the TOTAL it paid. Only a live manual input names the pre-cutover part.
  const manualShifts = trackedShifts || input == null ? null : input - (settled ? shiftDays.length : 0);
  const liveCount = trackedShifts || crosses ? (manualShifts ?? 0) + shiftDays.length : manualShifts;
  return { trackedShifts, manualShiftsBefore: crosses ? cutoff! : null, manualShifts,
    shiftsCount: settled ? input ?? null : liveCount, shiftDays };
}
