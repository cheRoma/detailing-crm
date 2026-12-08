/**
 * Every machine code the clients module can throw (`ClientsService.getOne`).
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const CLIENT_CODES = {
  NOT_FOUND: 'CLIENTS_NOT_FOUND',
} as const;

export type ClientErrorCode = (typeof CLIENT_CODES)[keyof typeof CLIENT_CODES];
