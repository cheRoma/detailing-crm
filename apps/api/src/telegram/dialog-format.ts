/**
 * How the dialog words a keyboard: pure functions, no Prisma, no DI. They live apart from the service
 * because the timezone arithmetic here — «Сегодня»/«Завтра» and «what local day is it» — is the kind
 * of code that breaks silently at the day boundary, and a bug there sends a client to the wrong day.
 * Kept separately testable rather than reached only through an e2e walk of the whole dialog.
 *
 * Every clock-facing function takes the TENANT's zone. Hardcoding Moscow made the labels lie for
 * everyone else: a Vladivostok studio opening at 08:00 local was offered to its own clients as
 * «01:00». The zone must be the org's — the same one freeSlots/freeDays cut their days on, or the
 * buttons and the availability behind them disagree.
 */
import { vehicleTitle } from '../vehicles/vehicle-title';
import { Button } from './dialog-state';

import { DEFAULT_TZ } from '../common/studio-time';
export { dateTime, hhmm } from '../common/studio-time';

/** «BMW X5, А123БВ77» — или «Toyota, А123БВ77», когда модель не назвали. */
export function carLabel(v: { make: string; model: string | null; plate: string | null }): string {
  return [vehicleTitle(v), v.plate].filter(Boolean).join(', ');
}

/** Chunk buttons into rows of at most `perRow` — a single tall column scrolls off a phone. */
export function rows(buttons: Button[], perRow: number): Button[][] {
  const out: Button[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) out.push(buttons.slice(i, i + perRow));
  return out;
}

/**
 * Local `YYYY-MM-DD` in the studio's zone. It MUST go through Intl and not `toISOString().slice(0,10)`:
 * at 00:30 Moscow it is still yesterday in UTC, and slicing the ISO string would name the day before —
 * so «Сегодня» would land on the wrong button for three hours every night.
 */
export function zonedDay(d: Date, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);
}

/** «Сегодня» / «Завтра» / «15 марта» for a local `YYYY-MM-DD`, relative to the instant `now`. */
export function dayLabel(day: string, now: Date = new Date(), timeZone: string = DEFAULT_TZ): string {
  if (day === zonedDay(now, timeZone)) return 'Сегодня';
  // No RU zone keeps DST, so a day is exactly 24h — no calendar arithmetic needed here.
  if (day === zonedDay(new Date(now.getTime() + 24 * 3600_000), timeZone)) return 'Завтра';
  // Rendered in UTC on purpose: `day` is ALREADY a local date, so re-shifting it by a zone would
  // name the day before.
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(
    new Date(`${day}T00:00:00.000Z`),
  );
}
