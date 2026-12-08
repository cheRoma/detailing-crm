/**
 * `FormData.get()` is typed `string | File | null` — never just `string`, because nothing stops a
 * request crafted directly against a server action from sending a file for a field every real form
 * renders as text. `String(file)` on that path used to print `"[object File]"` into whatever the
 * field fed (a phone number, a redirect target, a payroll note) instead of failing loudly.
 */
export function formString(value: FormDataEntryValue | null, fallback = ''): string {
  if (value === null) return fallback; // the field is absent — the form's own default applies
  // A file where every real form sends text is a crafted request. Refuse it: falling back here would
  // turn it into a valid-looking default (a payment «наличными», an intake act) that the API accepts,
  // where `String(file)` at least sent `"[object File]"` for the API to reject.
  if (typeof value !== 'string') throw new Error('Form field arrived as a file, expected text');
  return value;
}

/** Omit unchanged terms so saving a reason or reassigning a master cannot replace a standing discount. */
export function discountInput(fields: FormData, previousAmount: string, previousPercent: number | null) {
  const rub = fields.get('discountAmount');
  const pct = fields.get('discountPct');
  const reason = formString(fields.get('discountReason')).trim();
  const patch: { discountAmount?: number; discountPct?: number; discountReason?: string } = {};
  if (pct !== null && Number(formString(pct)) !== previousPercent) patch.discountPct = Number(formString(pct));
  if (rub !== null && (previousPercent !== null || Number(formString(rub)) !== Number(previousAmount))) {
    patch.discountAmount = Number(formString(rub));
  }
  if (reason) patch.discountReason = reason;
  return patch;
}
