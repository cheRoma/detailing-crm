/**
 * Every machine code this module can throw, in one place. `ActErrorCode` is a union of the values, so
 * `badRequestWithCode('...', ACT_CODES.NO_WORK)` type-checks and `badRequestWithCode('...', 'ACTS_TYPO')`
 * does not — the whole point of collecting them here instead of inlining a string at each throw site.
 *
 * One code can cover several throw sites that fail for the same reason with slightly different English
 * (e.g. `ACT_NOT_FOUND` covers both `'Act not found'` and the bare, deliberately vague 404 the public
 * link uses) — the code names the REASON, the `message` stays whatever it already was.
 */
export const ACT_CODES = {
  ORDER_FROZEN: 'ACTS_ORDER_FROZEN',
  INTAKE_ALREADY_FINALIZED: 'ACTS_INTAKE_ALREADY_FINALIZED',
  ADDENDUM_NEEDS_INTAKE: 'ACTS_ADDENDUM_NEEDS_INTAKE',
  DRAFT_ALREADY_OPEN: 'ACTS_DRAFT_ALREADY_OPEN',
  UNKNOWN_ZONE: 'ACTS_UNKNOWN_ZONE',
  DEFECT_NOT_FOUND: 'ACTS_DEFECT_NOT_FOUND',
  DEFECT_HAS_MEDIA: 'ACTS_DEFECT_HAS_MEDIA',
  DRAFT_HAS_MEDIA: 'ACTS_DRAFT_HAS_MEDIA',
  ACT_NOT_FOUND: 'ACTS_ACT_NOT_FOUND',
  ALREADY_FINALIZED: 'ACTS_ALREADY_FINALIZED',
  NO_WORK: 'ACTS_NO_WORK',
  ALREADY_SIGNED: 'ACTS_ALREADY_SIGNED',
  CLIENT_REFUSED: 'ACTS_CLIENT_REFUSED',
  SIGNATURE_MEDIA_NOT_FOUND: 'ACTS_SIGNATURE_MEDIA_NOT_FOUND',
  ORDER_NOT_FOUND: 'ACTS_ORDER_NOT_FOUND',
  HANDBACK_REQUIRED: 'ACTS_HANDBACK_REQUIRED',
  CONSENT_REQUIRED: 'ACTS_CONSENT_REQUIRED',
  CONSENT_STALE: 'ACTS_CONSENT_STALE',
  FINALIZED_IMMUTABLE: 'ACTS_FINALIZED_IMMUTABLE',
  FINALIZE_BEFORE_OUTCOME: 'ACTS_FINALIZE_BEFORE_OUTCOME',
  NO_FILE_UPLOADED: 'ACTS_NO_FILE_UPLOADED',
} as const;

export type ActErrorCode = (typeof ACT_CODES)[keyof typeof ACT_CODES];
