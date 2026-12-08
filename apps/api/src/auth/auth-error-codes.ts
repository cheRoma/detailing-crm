/**
 * Every machine code the auth module can throw (`AuthService`, `JwtAuthGuard`, `RolesGuard`).
 *
 * `INVALID_CREDENTIALS` is ONE code for «no such phone», «account inactive» and «wrong password»: the three
 * refusals carry the same text on purpose so an attacker cannot tell which phones exist, and a code that
 * told them apart would undo that. `INVALID_REFRESH_TOKEN` likewise covers all three refresh refusals
 * (bad signature, user row gone, token hash mismatch).
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const AUTH_CODES = {
  INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  INVALID_REFRESH_TOKEN: 'AUTH_INVALID_REFRESH_TOKEN',
  TOKEN_MISSING: 'AUTH_TOKEN_MISSING',
  TOKEN_INVALID: 'AUTH_TOKEN_INVALID',
  ROLE_FORBIDDEN: 'AUTH_ROLE_FORBIDDEN',
} as const;

export type AuthErrorCode = (typeof AUTH_CODES)[keyof typeof AUTH_CODES];
