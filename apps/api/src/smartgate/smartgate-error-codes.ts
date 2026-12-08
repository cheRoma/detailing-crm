/**
 * Every machine code `GatePassService` can throw with the coded statuses. The 503 «integration not configured» stays uncoded: `ServiceUnavailableException` has no coded helper.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const SMARTGATE_CODES = {
  BOOKING_NOT_FOUND: 'SMARTGATE_BOOKING_NOT_FOUND',
  PLATE_MISSING: 'SMARTGATE_PLATE_MISSING',
  VISIT_TIME_MISSING: 'SMARTGATE_VISIT_TIME_MISSING',
  PASS_ALREADY_ISSUED: 'SMARTGATE_PASS_ALREADY_ISSUED',
  PASS_NOT_FOUND: 'SMARTGATE_PASS_NOT_FOUND',
} as const;

export type SmartgateErrorCode = (typeof SMARTGATE_CODES)[keyof typeof SMARTGATE_CODES];
