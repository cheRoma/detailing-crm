/**
 * Every machine code `BranchesService` can throw. One code per REASON: `NOT_FOUND` covers both the bare 404 of `update` and the «Branch not found» of `assertUsable`; `MULTI_BRANCH_DISABLED` covers `create` and the reactivation guard in `update`.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const BRANCH_CODES = {
  NOT_FOUND: 'BRANCHES_NOT_FOUND',
  INACTIVE: 'BRANCHES_INACTIVE',
  MULTI_BRANCH_DISABLED: 'BRANCHES_MULTI_BRANCH_DISABLED',
  DEFAULT_CANNOT_DEACTIVATE: 'BRANCHES_DEFAULT_CANNOT_DEACTIVATE',
  BRANCH_ID_REQUIRED: 'BRANCHES_BRANCH_ID_REQUIRED',
  FILTER_NEEDS_MULTI_BRANCH: 'BRANCHES_FILTER_NEEDS_MULTI_BRANCH',
  EXTRA_BRANCHES_ACTIVE: 'BRANCHES_EXTRA_BRANCHES_ACTIVE',
} as const;

export type BranchErrorCode = (typeof BRANCH_CODES)[keyof typeof BRANCH_CODES];
