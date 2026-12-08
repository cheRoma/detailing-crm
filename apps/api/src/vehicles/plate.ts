/**
 * Russian plates are written with the twelve Cyrillic letters that look identical to Latin ones
 * (А В Е К М Н О Р С Т У Х). The same car is typed one way by one admin and the other way by the
 * next, and neither search finds the other. So we store the raw plate for display and a normalized
 * form for lookup: uppercase, punctuation and spaces stripped, homoglyphs folded to Latin.
 *
 * Letters outside that set are kept as-is rather than dropped: a foreign plate (Ф, Д, Λ) must still
 * round-trip, and since the query goes through this same function, equal inputs still match.
 *
 * MUST stay in sync with the SQL backfill in the plate_normalized migration:
 *   translate(upper(regexp_replace(plate, '[^[:alnum:]]', '', 'g')), 'АВЕКМНОРСТУХ', 'ABEKMHOPCTYX')
 */
const HOMOGLYPHS: Record<string, string> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X',
};

export function normalizePlate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let out = '';
  for (const ch of raw.toUpperCase()) {
    // Drop anything that is not a letter or a digit: spaces, dashes, region separators.
    if (!/[\p{L}\p{N}]/u.test(ch)) continue;
    out += HOMOGLYPHS[ch] ?? ch;
  }
  return out.length > 0 ? out : null;
}
