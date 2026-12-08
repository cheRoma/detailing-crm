/**
 * Every machine code `ServicesService` can throw. `NOT_FOUND` covers the two bare 404s (`assertOwned` and the re-read under the pool locks).
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const SERVICE_CODES = {
  NOT_FOUND: 'SERVICES_NOT_FOUND',
  WASH_TARIFF_UNAVAILABLE: 'SERVICES_WASH_TARIFF_UNAVAILABLE',
  WRAP_SERVICE_ARCHIVED: 'SERVICES_WRAP_SERVICE_ARCHIVED',
  MATERIAL_NOT_FOUND: 'SERVICES_MATERIAL_NOT_FOUND',
  DUPLICATE_VEHICLE_CLASS: 'SERVICES_DUPLICATE_VEHICLE_CLASS',
  DUPLICATE_MATERIAL: 'SERVICES_DUPLICATE_MATERIAL',
  STUDIO_CUT_OVER_100: 'SERVICES_STUDIO_CUT_OVER_100',
  CHANGED_BY_SOMEONE_ELSE: 'SERVICES_CHANGED_BY_SOMEONE_ELSE',
  PRICE_TYPE_HAS_OPEN_BOOKINGS: 'SERVICES_PRICE_TYPE_HAS_OPEN_BOOKINGS',
  POST_KIND_HAS_FUTURE_BOOKINGS: 'SERVICES_POST_KIND_HAS_FUTURE_BOOKINGS',
} as const;

export type ServiceErrorCode = (typeof SERVICE_CODES)[keyof typeof SERVICE_CODES];
