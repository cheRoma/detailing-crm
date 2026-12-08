/**
 * A tax year is a calendar year in the tenant's timezone, not in UTC.
 *
 * A payment taken on 1 January at 00:30 Moscow time is 31 December 21:30 UTC — the previous tax
 * year. One payment on the wrong side of that line moves the verdict of the whole screen, so the
 * boundary is computed in the tenant's zone or not at all.
 *
 * No new dependency: `Intl` already ships the IANA database with Node.
 */

/** How far the zone's wall clock is ahead of UTC at this instant, in milliseconds. */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);

  const at = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)!.value);

  const wallClockAsUtc = Date.UTC(at('year'), at('month') - 1, at('day'), at('hour'), at('minute'), at('second'));
  // Truncate to whole seconds on both sides: formatToParts has no milliseconds to give back.
  return wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * Wall-clock time in `timeZone` → the UTC instant it denotes.
 *
 * Two passes, because the offset depends on the instant we are trying to find. The first guess uses
 * the offset at the naive-UTC reading of the same wall clock; the second re-reads the offset at that
 * guess. Moscow has had no DST since 2014, so the second pass is a no-op there — it is here so the
 * function stays correct for the next tenant, in a zone that does.
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute, second);
  const firstGuess = naive - zoneOffsetMs(new Date(naive), timeZone);
  return new Date(naive - zoneOffsetMs(new Date(firstGuess), timeZone));
}

/** The tax year as a half-open UTC interval: [1 Jan 00:00:00 local, 1 Jan next year 00:00:00 local). */
export function yearRangeUtc(year: number, timeZone: string): { start: Date; end: Date } {
  return {
    start: zonedTimeToUtc(year, 1, 1, 0, 0, 0, timeZone),
    end: zonedTimeToUtc(year + 1, 1, 1, 0, 0, 0, timeZone),
  };
}

/**
 * `YYYY-MM-DD` as the tenant would write it. Never `toISOString().slice(0, 10)` on an instant that
 * came from `yearRangeUtc`: the start of the Moscow year IS 31 December in UTC, so that would print
 * the day before — exactly the off-by-one this module exists to prevent.
 */
export function zonedDateString(instant: Date, timeZone: string): string {
  // 'en-CA' formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    instant,
  );
}

/** Which tax year an instant falls in, for this tenant. */
export function taxYearOf(instant: Date, timeZone: string): number {
  const year = Number(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).formatToParts(instant).find((p) => p.type === 'year')!
      .value,
  );
  return year;
}
