/**
 * Mirrors `apps/api/src/clients/client-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `CLIENT_CODE_MESSAGES` in `messages.ts` is typed `Record<ClientErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const CLIENT_ERROR_CODES = [
  'CLIENTS_NOT_FOUND',
] as const;

export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

export function isClientErrorCode(code: string): code is ClientErrorCode {
  return (CLIENT_ERROR_CODES as readonly string[]).includes(code);
}
