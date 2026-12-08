// apps/api/src/bookings/online-masters.ts
import { freeStarts, type BusyInterval, type FreeStartsParams } from './availability';

/**
 * /zapis «Сразу»: who can take a job. Pure arithmetic, like availability.ts — the service loads the rows.
 *
 * A master is free on [start, end) when they are not absent that local day and none of THEIR slot-holding bookings
 * (any post type — a man polishing cannot wash) overlaps it. Half-open intervals: back-to-back is not a clash.
 * Skills are already applied by the loader: every master here can do the service.
 */
export interface OnlineMaster {
  id: string;
  name: string;
  /** Their own slot-holding bookings, any kind. */
  busy: BusyInterval[];
  /** Local `YYYY-MM-DD` days with an absence of any kind (whole days, both ends inclusive at load). */
  absentDays: Set<string>;
}

const overlaps = (a: BusyInterval, s: Date, e: Date) => a.startsAt < e && a.endsAt > s;

export function freeMastersOn(masters: OnlineMaster[], start: Date, end: Date, day: string): OnlineMaster[] {
  return masters.filter((m) => !m.absentDays.has(day) && !m.busy.some((b) => overlaps(b, start, end)));
}

/** Minutes of the master's bookings inside the studio day — the load the even spread compares. */
function loadMin(m: OnlineMaster, dayOpen: Date, dayClose: Date): number {
  let ms = 0;
  for (const b of m.busy) {
    const s = Math.max(b.startsAt.getTime(), dayOpen.getTime());
    const e = Math.min(b.endsAt.getTime(), dayClose.getTime());
    if (e > s) ms += e - s;
  }
  return ms / 60_000;
}

/** The master an online booking goes to: free, least loaded that day, then by name, then id (stable). */
export function pickMaster(
  masters: OnlineMaster[],
  start: Date,
  end: Date,
  day: string,
  dayOpen: Date,
  dayClose: Date,
): OnlineMaster | null {
  const free = freeMastersOn(masters, start, end, day);
  free.sort(
    (a, b) =>
      loadMin(a, dayOpen, dayClose) - loadMin(b, dayOpen, dayClose) || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id),
  );
  return free[0] ?? null;
}

export interface OnlineFreeStartsParams extends FreeStartsParams {
  masters: OnlineMaster[];
  /** The local day the grid is for — the key absences are checked against. */
  day: string;
}

/**
 * The pool rule (`freeStarts`) AND a free skilled master. One function for the grid, the days list, the check under
 * the lock and the alternatives — what the page offers is exactly what the POST accepts.
 */
export function onlineFreeStarts(p: OnlineFreeStartsParams): Date[] {
  const durationMs = p.durationMin * 60_000;
  return freeStarts(p).filter((t) => freeMastersOn(p.masters, t, new Date(t.getTime() + durationMs), p.day).length > 0);
}
