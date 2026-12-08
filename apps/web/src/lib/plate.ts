/**
 * A Russian plate, split the way the metal is: the number, then the region, separated by a rule.
 *
 * This is display only. The API owns matching (`vehicles/plate.ts` folds the homoglyphs — a client who
 * writes their plate with a Latin «C» must still find their own car); here we only decide where the
 * line goes.
 *
 * Pure — no `server-only` — because the list, the card and the calendar all draw it, and two of those
 * are client components.
 */

export interface SplitPlate {
  /** «Е777КХ» — the letter-digits-letters body. */
  main: string;
  /** «750», or null when the plate does not carry one (foreign, trailer, or simply odd). */
  region: string | null;
}

// Only the twelve Cyrillic letters that exist on a Russian plate — they are the ones that have a Latin
// lookalike, which is exactly why they were chosen for the metal. Latin twins accepted too: an admin
// typing fast on an English layout writes «E777KX750», and that is the same car.
const LETTERS = 'АВЕКМНОРСТУХABEKMHOPCTYX';
const PLATE = new RegExp(`^([${LETTERS}]\\d{3}[${LETTERS}]{2})(\\d{2,3})$`, 'i');

/**
 * Split a plate for display. Anything that is not a standard private plate — a trailer, a foreign car,
 * a typo — comes back whole, with no region: the chip then draws one block instead of two. It never
 * throws and never drops characters, because a plate the screen refuses to show is worse than an ugly
 * one: it is the thing the admin identifies the car by.
 */
export function splitPlate(raw: string): SplitPlate {
  const clean = raw.replace(/\s+/g, '').toUpperCase();
  const m = PLATE.exec(clean);
  return m ? { main: m[1], region: m[2] } : { main: clean, region: null };
}
