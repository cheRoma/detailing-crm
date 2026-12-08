/**
 * Which start times a client may ask for. Pure arithmetic over instants — no Prisma, no DI — so the
 * awkward cases (a service that cannot finish before closing, a slot that merely touches a busy one)
 * are unit-tested without a database.
 *
 * A slot is offered while the pool of posts of the service's type still has room: the peak number of
 * same-type bookings simultaneously active inside the window is below the post count of that type
 * (peak occupancy, not a plain overlap count — staggered back-to-back bookings never share an
 * instant). Capacity is counted per type — a wash service only
 * sees wash-post capacity. Masters are ignored HERE — the Mini App and the bot create requests the admin confirms. /zapis INSTANT adds
 * the master rule on top (`online-masters.ts`).
 */
// 10:00–21:00, 30-minute step — only a DEFAULT now and the admin limit, not the studio's hours. The hours a CLIENT
// is offered (/zapis, Mini App, bot) are the owner's setting — `OrgSettings.workDays/openMin/closeMin`, read by
// `studioHours` in bookings.service; these constants are what a missing settings row reads as (`DEFAULT_HOURS` in
// studio-hours.ts). `CLOSE_MIN` is also the ADMIN limit for a named end (`assertEndsWithinDay`), independent of the
// setting: the admin may book a day off or a late car by agreement; the grid stretches for him.
export const OPEN_MIN = 10 * 60;
export const CLOSE_MIN = 21 * 60;
export const SLOT_MIN = 30;

export interface BusyInterval {
  startsAt: Date;
  endsAt: Date;
}

export interface FreeStartsParams {
  /** Число активных постов нужного типа — потолок одновременных броней этого типа. */
  capacity: number;
  /** Занятые интервалы SLOT_HOLDING-броней ТОГО ЖЕ типа (и постовые, и «плавающие» без поста). */
  busy: BusyInterval[];
  durationMin: number;
  /** The instant the studio opens on the target day, in the tenant's zone. */
  dayOpenUtc: Date;
  /** The instant it closes. */
  dayCloseUtc: Date;
  /** Nothing at or before this instant is offered (usually «now»). */
  notBefore: Date;
}

const MIN_MS = 60_000;

/**
 * Peak simultaneous occupancy of `intervals` at any instant inside `[start, end)`. A booking needs a
 * post for its WHOLE duration, but existing same-type bookings are freely assignable across the pool of
 * posts of that type, so the pool has room for a new booking on `[start,end)` iff this peak is below the
 * pool size. Counting merely-overlapping intervals instead over-counts staggered (back-to-back) bookings
 * and false-rejects valid slots. Sweep the clamped endpoints; at a shared instant a close (-1) is
 * processed before an open (+1) because the intervals are half-open (touch is not overlap).
 */
export function peakOverlap(
  intervals: Array<{ startsAt: Date; endsAt: Date }>,
  start: Date,
  end: Date,
): number {
  return peakOverlapAt(intervals, start, end).peak;
}

/**
 * `peakOverlap` plus WHEN the peak is first reached (`at`, null when nothing falls inside the window).
 * One sweep for both, so the number a 409 names and the instant it names can't disagree. An interval
 * already running at `start` is clamped to it, so a peak made of visits in progress is reported at
 * `start`.
 */
export function peakOverlapAt(
  intervals: Array<{ startsAt: Date; endsAt: Date }>,
  start: Date,
  end: Date,
): { peak: number; at: Date | null } {
  const events: Array<[number, number]> = [];
  const s0 = start.getTime();
  const e0 = end.getTime();
  for (const it of intervals) {
    const s = Math.max(it.startsAt.getTime(), s0);
    const e = Math.min(it.endsAt.getTime(), e0);
    if (s >= e) continue; // no real overlap with the window (or zero-length)
    events.push([s, 1]);
    events.push([e, -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // same instant: -1 before +1
  let cur = 0;
  let peak = 0;
  let at: number | null = null;
  for (const [t, delta] of events) {
    cur += delta;
    if (cur > peak) {
      peak = cur;
      at = t;
    }
  }
  return { peak, at: at === null ? null : new Date(at) };
}

export function freeStarts({
  capacity,
  busy,
  durationMin,
  dayOpenUtc,
  dayCloseUtc,
  notBefore,
}: FreeStartsParams): Date[] {
  const out: Date[] = [];
  const durationMs = durationMin * MIN_MS;
  for (let t = dayOpenUtc.getTime(); t + durationMs <= dayCloseUtc.getTime(); t += SLOT_MIN * MIN_MS) {
    if (t <= notBefore.getTime()) continue;
    const start = new Date(t);
    const end = new Date(t + durationMs);
    // A slot is offered while the pool of posts of this type has room: the PEAK number of same-type
    // bookings simultaneously active inside [start,end) is below the pool size. Peak, not a plain
    // overlap count — staggered back-to-back bookings each overlap the window but never each other, so
    // counting them over-counts and false-rejects. The admin side (assertNoConflict) decides conflicts
    // with the same peakOverlap rule, or the bot would show a slot the admin then refuses.
    if (capacity > 0 && peakOverlap(busy, start, end) < capacity) out.push(new Date(t));
  }
  return out;
}
