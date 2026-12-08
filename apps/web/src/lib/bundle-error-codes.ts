/**
 * Mirrors `apps/api/src/bundles/bundle-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `BUNDLE_CODE_MESSAGES` in `messages.ts` is typed `Record<BundleErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const BUNDLE_ERROR_CODES = [
  'BUNDLES_NOT_FOUND',
  'BUNDLES_SERVICE_NOT_FOUND',
  'BUNDLES_DUPLICATE_VEHICLE_CLASS',
  'BUNDLES_DUPLICATE_SERVICE',
  'BUNDLES_OPEN_PRICE_SERVICE',
  'BUNDLES_CHANGED_BY_SOMEONE_ELSE',
] as const;

export type BundleErrorCode = (typeof BUNDLE_ERROR_CODES)[number];

export function isBundleErrorCode(code: string): code is BundleErrorCode {
  return (BUNDLE_ERROR_CODES as readonly string[]).includes(code);
}
