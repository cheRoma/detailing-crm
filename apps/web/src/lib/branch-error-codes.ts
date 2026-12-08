/**
 * Mirrors `apps/api/src/branches/branch-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `BRANCH_CODE_MESSAGES` in `messages.ts` is typed `Record<BranchErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const BRANCH_ERROR_CODES = [
  'BRANCHES_NOT_FOUND',
  'BRANCHES_INACTIVE',
  'BRANCHES_MULTI_BRANCH_DISABLED',
  'BRANCHES_DEFAULT_CANNOT_DEACTIVATE',
  'BRANCHES_BRANCH_ID_REQUIRED',
  'BRANCHES_FILTER_NEEDS_MULTI_BRANCH',
  'BRANCHES_EXTRA_BRANCHES_ACTIVE',
] as const;

export type BranchErrorCode = (typeof BRANCH_ERROR_CODES)[number];

export function isBranchErrorCode(code: string): code is BranchErrorCode {
  return (BRANCH_ERROR_CODES as readonly string[]).includes(code);
}
