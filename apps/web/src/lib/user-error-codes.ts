/**
 * Mirrors `apps/api/src/users/user-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `USER_CODE_MESSAGES` in `messages.ts` is typed `Record<UserErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const USER_ERROR_CODES = [
  'USERS_NOT_FOUND',
  'USERS_SERVICE_NOT_FOUND',
  'USERS_CANNOT_DEACTIVATE_SELF',
  'USERS_LAST_OWNER',
] as const;

export type UserErrorCode = (typeof USER_ERROR_CODES)[number];

export function isUserErrorCode(code: string): code is UserErrorCode {
  return (USER_ERROR_CODES as readonly string[]).includes(code);
}
