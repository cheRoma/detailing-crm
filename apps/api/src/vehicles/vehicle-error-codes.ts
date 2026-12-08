/**
 * Every machine code `VehiclesService` can throw. `IN_SIGNED_ACT` is the `PRINTED_ON_ACT` guard.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const VEHICLE_CODES = {
  NOT_FOUND: 'VEHICLES_NOT_FOUND',
  CLIENT_NOT_FOUND: 'VEHICLES_CLIENT_NOT_FOUND',
  IN_SIGNED_ACT: 'VEHICLES_IN_SIGNED_ACT',
} as const;

export type VehicleErrorCode = (typeof VEHICLE_CODES)[keyof typeof VEHICLE_CODES];
