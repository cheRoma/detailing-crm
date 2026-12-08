/**
 * Every machine code `BundlesService` can throw.
 *
 * Same shape as `orders/order-error-codes.ts`: a code names the refusal that was already there, it never
 * decides one. `message` and the HTTP status are what they always were.
 */
export const BUNDLE_CODES = {
  NOT_FOUND: 'BUNDLES_NOT_FOUND',
  SERVICE_NOT_FOUND: 'BUNDLES_SERVICE_NOT_FOUND',
  DUPLICATE_VEHICLE_CLASS: 'BUNDLES_DUPLICATE_VEHICLE_CLASS',
  DUPLICATE_SERVICE: 'BUNDLES_DUPLICATE_SERVICE',
  OPEN_PRICE_SERVICE: 'BUNDLES_OPEN_PRICE_SERVICE',
  CHANGED_BY_SOMEONE_ELSE: 'BUNDLES_CHANGED_BY_SOMEONE_ELSE',
} as const;

export type BundleErrorCode = (typeof BUNDLE_CODES)[keyof typeof BUNDLE_CODES];
