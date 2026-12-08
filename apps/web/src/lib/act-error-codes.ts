/**
 * Mirrors `apps/api/src/acts/act-error-codes.ts` by hand — the two apps do not share a build, so this
 * list is the boundary a code has to cross to get a screen translation. `ACT_CODE_MESSAGES` in
 * `messages.ts` is typed `Record<ActErrorCode, …>`, so leaving a code out of THAT object fails to
 * compile; leaving a code out of THIS array only means the completeness check never runs for it, which
 * is why the acts e2e (item 4 below) walks this array and not the object's own keys.
 */
export const ACT_ERROR_CODES = [
  'ACTS_ORDER_FROZEN',
  'ACTS_INTAKE_ALREADY_FINALIZED',
  'ACTS_ADDENDUM_NEEDS_INTAKE',
  'ACTS_DRAFT_ALREADY_OPEN',
  'ACTS_UNKNOWN_ZONE',
  'ACTS_DEFECT_NOT_FOUND',
  'ACTS_DEFECT_HAS_MEDIA',
  'ACTS_DRAFT_HAS_MEDIA',
  'ACTS_ACT_NOT_FOUND',
  'ACTS_ALREADY_FINALIZED',
  'ACTS_NO_WORK',
  'ACTS_ALREADY_SIGNED',
  'ACTS_CLIENT_REFUSED',
  'ACTS_SIGNATURE_MEDIA_NOT_FOUND',
  'ACTS_ORDER_NOT_FOUND',
  'ACTS_HANDBACK_REQUIRED',
  'ACTS_CONSENT_REQUIRED',
  'ACTS_CONSENT_STALE',
  'ACTS_FINALIZED_IMMUTABLE',
  'ACTS_FINALIZE_BEFORE_OUTCOME',
  'ACTS_NO_FILE_UPLOADED',
] as const;

export type ActErrorCode = (typeof ACT_ERROR_CODES)[number];

export function isActErrorCode(code: string): code is ActErrorCode {
  return (ACT_ERROR_CODES as readonly string[]).includes(code);
}
