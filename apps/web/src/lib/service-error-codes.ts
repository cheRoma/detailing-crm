/**
 * Mirrors `apps/api/src/services/service-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `SERVICE_CODE_MESSAGES` in `messages.ts` is typed `Record<ServiceErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const SERVICE_ERROR_CODES = [
  'SERVICES_NOT_FOUND',
  'SERVICES_WASH_TARIFF_UNAVAILABLE',
  'SERVICES_WRAP_SERVICE_ARCHIVED',
  'SERVICES_MATERIAL_NOT_FOUND',
  'SERVICES_DUPLICATE_VEHICLE_CLASS',
  'SERVICES_DUPLICATE_MATERIAL',
  'SERVICES_STUDIO_CUT_OVER_100',
  'SERVICES_CHANGED_BY_SOMEONE_ELSE',
  'SERVICES_PRICE_TYPE_HAS_OPEN_BOOKINGS',
  'SERVICES_POST_KIND_HAS_FUTURE_BOOKINGS',
] as const;

export type ServiceErrorCode = (typeof SERVICE_ERROR_CODES)[number];

export function isServiceErrorCode(code: string): code is ServiceErrorCode {
  return (SERVICE_ERROR_CODES as readonly string[]).includes(code);
}
