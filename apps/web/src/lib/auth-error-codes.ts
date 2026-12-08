/**
 * Mirrors `apps/api/src/auth/auth-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `AUTH_CODE_MESSAGES` in `messages.ts` is typed `Record<AuthErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const AUTH_ERROR_CODES = [
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_INVALID_REFRESH_TOKEN',
  'AUTH_TOKEN_MISSING',
  'AUTH_TOKEN_INVALID',
  'AUTH_ROLE_FORBIDDEN',
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export function isAuthErrorCode(code: string): code is AuthErrorCode {
  return (AUTH_ERROR_CODES as readonly string[]).includes(code);
}
