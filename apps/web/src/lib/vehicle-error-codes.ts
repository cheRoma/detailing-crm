/**
 * Mirrors `apps/api/src/vehicles/vehicle-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `VEHICLE_CODE_MESSAGES` in `messages.ts` is typed `Record<VehicleErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const VEHICLE_ERROR_CODES = [
  'VEHICLES_NOT_FOUND',
  'VEHICLES_CLIENT_NOT_FOUND',
  'VEHICLES_IN_SIGNED_ACT',
] as const;

export type VehicleErrorCode = (typeof VEHICLE_ERROR_CODES)[number];

export function isVehicleErrorCode(code: string): code is VehicleErrorCode {
  return (VEHICLE_ERROR_CODES as readonly string[]).includes(code);
}
