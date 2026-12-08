/**
 * Input helpers for the public /zapis page — no React, no `server-only`, so a page-less Playwright spec covers them.
 * The rules come from the Telegram Mini App (`/m`), where they already survived real visitors.
 */

/**
 * «+7 900 123-45-67» from whatever the visitor typed or pasted. The «+7» prefix is OURS, not the visitor's: it is
 * stripped before digits are read, so its 7 never counts as the first digit of the number (the mockup's bug: typing
 * 900… gave +7 970…). A pasted 11-digit 8 900… / 7 900… drops its leading trunk digit.
 */
export function formatPhone(raw: string): { display: string; canonical: string | null } {
  let d = raw.replace(/^\s*\+7/, '').replace(/\D/g, '');
  if (d.length > 10 && /^[78]/.test(d)) d = d.slice(1);
  d = d.slice(0, 10);
  const parts = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)];
  const display =
    '+7 ' + parts[0] + (parts[1] ? ' ' + parts[1] : '') + (parts[2] ? '-' + parts[2] : '') + (parts[3] ? '-' + parts[3] : '');
  return { display, canonical: d.length === 10 ? `+7${d}` : null };
}

/**
 * The Cyrillic letters a Russian plate uses, keyed by their Latin look-alikes on a phone keyboard. N → Н too: the
 * plate prototype (26.11) met «Н767НN76» from a real keyboard — the visitor reached for H and hit N.
 */
const PLATE_LATIN_TO_CYRILLIC: Record<string, string> = {
  A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', N: 'Н', O: 'О', P: 'Р', C: 'С', T: 'Т', Y: 'У', X: 'Х',
};

/** Main row 6 + region 3: the longest Russian plate, and what the booking has always sent for one. */
const PLATE_RAW_MAX = 9;
const RU_LETTER = '[АВЕКМНОРСТУХ]';
const RU_PLATE = new RegExp(`^${RU_LETTER}\\d{3}${RU_LETTER}{2}\\d{2,3}$`);
const RU_PLATE_TYPING = new RegExp(`^${RU_LETTER}\\d{3}${RU_LETTER}{2}\\d{1,3}$`);

/**
 * What a Russian plate field holds, without its display space: upper-cased, Latin look-alikes folded to Cyrillic,
 * anything that is not a letter or digit dropped, at most 9 characters. Any other letter is KEPT — an odd plate beats
 * a dead field. This raw string is what the booking sends (`plate`), exactly as the two old fields did together.
 * A plain A-Z/А-Я class on purpose: `\p{L}` throws on older mobile JS engines.
 */
export function plateRaw(value: string): string {
  let out = '';
  for (const ch of value.toUpperCase()) {
    if (out.length >= PLATE_RAW_MAX) break;
    const m = PLATE_LATIN_TO_CYRILLIC[ch] ?? ch;
    if (/[0-9A-ZА-ЯЁ]/.test(m)) out += m;
  }
  return out;
}

/**
 * The raw plate as the field SHOWS it: a space before the region once the main row is complete. The space is not
 * decoration — the plate font's `calt` shrinks and lifts every digit after it, which is how one input draws the
 * smaller region. Anything that does not look like a plate is shown as typed.
 */
export function plateDisplay(raw: string): string {
  return RU_PLATE_TYPING.test(raw) ? `${raw.slice(0, 6)} ${raw.slice(6)}` : raw;
}

/** A complete Russian plate (region of two or three digits). A hint, not a rule: the plate stays optional. */
export function isRuPlate(raw: string): boolean {
  return RU_PLATE.test(raw);
}

/**
 * One edit of the Russian plate field: the new shown value and where the caret goes. The caret keeps its place among
 * the RAW characters before it — typing in the middle, pasting, deleting — and steps over the display space.
 */
export function plateEdit(value: string, caret: number): { value: string; caret: number; raw: string } {
  const raw = plateRaw(value);
  const shown = plateDisplay(raw);
  const before = Math.min(plateRaw(value.slice(0, caret)).length, raw.length);
  return { value: shown, raw, caret: before + (shown[6] === ' ' && before > 6 ? 1 : 0) };
}

/** RU price, «2 800 ₽», from the API's decimal string. Narrow no-break space as thousands separator. */
export function rub(v: string | number): string {
  return Math.round(Number(v)).toLocaleString('ru-RU').replace(/ /g, ' ') + ' ₽';
}

/** A minimal iCalendar event for «Добавить в календарь», built on the device — nothing leaves the phone. */
export function icsFor(e: { title: string; startsAt: string; endsAt: string; location: string; uid?: string }): string {
  const z = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/[\\,;]/g, (c) => '\\' + c);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Studio//zapis//RU', 'BEGIN:VEVENT',
    // One UID per booking, not per start time: two bookings at the same hour (two posts) must stay two events.
    `UID:${e.uid ?? (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)}@studio`,
    `DTSTAMP:${z(new Date().toISOString())}`,
    `DTSTART:${z(e.startsAt)}`, `DTEND:${z(e.endsAt)}`,
    `SUMMARY:${esc(e.title)}`, `LOCATION:${esc(e.location)}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}
