/**
 * What counts as a phone — the browser's copy of the rule the API enforces.
 *
 * The same arithmetic as `apps/api/src/common/phone.ts` (11 digits starting with 7; `8XXXXXXXXXX` and
 * a bare ten-digit number both canonicalise). A second copy of a rule is normally a mistake, and this
 * one is a deliberate exception with a job: the API is the authority and will refuse a bad number
 * outright, but a 400 that arrives after the admin has filled in the car, the services and the price is
 * a punishment. The form says «this is not a number» while they are still typing it.
 *
 * The copy is safe to have precisely because it CANNOT be the one that decides: if these two ever
 * disagree, the server wins and the worst case is a form that is stricter than it needs to be.
 *
 * Deliberately looser than the staff form's `/^\+7\d{10}$/`, and that is not sloppiness — a staff phone
 * is a LOGIN and must be exactly one string, while a client's is whatever they said out loud at the
 * gate. «8 916…», «+7 916 …», «9161234501» are all the same person.
 *
 * Pure — no `server-only`, no fetch. The client picker is a client component.
 */
export function canonicalRuPhone(raw: string | null | undefined): string | null {
  let x = (raw ?? '').replace(/\D/g, '');
  if (x.length === 11 && x[0] === '8') x = `7${x.slice(1)}`;
  if (x.length === 10) x = `7${x}`;
  return x.length === 11 && x[0] === '7' ? x : null;
}

/**
 * A phone the form may submit. Blank is allowed: a walk-in who will not leave a number is still a
 * client, and forcing one out of them would only teach the admin to type «000».
 */
export const phoneAcceptable = (raw: string): boolean =>
  raw.trim() === '' || canonicalRuPhone(raw) !== null;

export const PHONE_HINT = 'Похоже, это не номер. Российский: +79161234567, 89161234567 или 9161234567.';
