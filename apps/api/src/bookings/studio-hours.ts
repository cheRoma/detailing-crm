import type { Weekday } from '@prisma/client';
import { CLOSE_MIN, OPEN_MIN, SLOT_MIN } from './availability';

/**
 * The studio's own hours as a CLIENT sees them (/zapis, Mini App, Telegram bot): working weekdays and the
 * open/close minute of the local day. Stored on `OrgSettings` (`workDays`, `openMin`, `closeMin`); the owner
 * edits them in «Настройки». The admin calendar is not bound by them — an admin may book a day off or a late
 * car by agreement, and `assertEndsWithinDay` stays on the constant `CLOSE_MIN`.
 */
export interface StudioHours {
  openMin: number;
  closeMin: number;
  workDays: Weekday[];
}

export const ALL_DAYS: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

/** What the studio offered before the setting existed — and what a missing settings row reads as. */
export const DEFAULT_HOURS: StudioHours = { openMin: OPEN_MIN, closeMin: CLOSE_MIN, workDays: ALL_DAYS };

// Date.getUTCDay() order: Sunday first.
const BY_UTC_DAY: Weekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

/** Weekday of a local `YYYY-MM-DD`. The date is already the studio's local day, so no zone is involved. */
export function weekdayOf(day: string): Weekday {
  return BY_UTC_DAY[new Date(`${day}T00:00:00Z`).getUTCDay()];
}

export function isWorkDay(hours: StudioHours, day: string): boolean {
  return hours.workDays.includes(weekdayOf(day));
}

/** Why these hours cannot be saved, or null when they can. Checked on the FINAL values (sent + stored). */
export function validateHours(h: StudioHours): string | null {
  if (h.workDays.length === 0) return 'Choose at least one work day';
  for (const m of [h.openMin, h.closeMin]) {
    if (!Number.isInteger(m) || m < 0 || m > 24 * 60) return 'Hours must fall within one day';
    if (m % SLOT_MIN !== 0) return `Hours go in ${SLOT_MIN}-minute steps`;
  }
  if (h.openMin >= h.closeMin) return 'Opening must come before closing';
  return null;
}
