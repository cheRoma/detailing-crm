/**
 * Every machine code the bookings module can throw, in one place — same shape as
 * `orders/order-error-codes.ts`. `BookingErrorCode` is a union of the values, so
 * `badRequestWithCode('...', BOOKING_CODES.POST_INACTIVE)` type-checks and
 * `badRequestWithCode('...', 'BOOKINGS_TYPO')` does not.
 *
 * One code can cover several throw sites that fail for the same REASON with the same or slightly
 * different wording — same rule `ORDER_CODES` documents for itself:
 *   · `NOT_FOUND` covers every bare `new NotFoundException()` in this module — a booking that plainly
 *     does not exist and a MASTER denied access to someone else's booking both surface as the same
 *     opaque 404, on purpose (same pattern as `ORDER_CODES.NOT_FOUND`).
 *   · `SERVICE_NOT_FOUND`, `CLIENT_NOT_FOUND`, `VEHICLE_NOT_FOUND`, `MASTER_NOT_FOUND`,
 *     `VEHICLE_WRONG_CLIENT`, `ORG_NOT_FOUND` and `POST_NOT_FOUND` each cover several throw sites (some
 *     inside `resolveClient`/`resolveVehicle`, some in `assertRefsOwned`, some in the Telegram/showcase
 *     paths) that all fail for the identical reason with the identical English wording — one lookup that
 *     didn't resolve, reported the same way wherever it happens.
 *   · `END_BEFORE_START` covers both the English `'endsAt must be after startsAt'` (a caller-supplied
 *     end at create time) and the Russian `'Конец записи должен быть позже начала'` (the derived end in
 *     `update()`) — the same reason in two call sites, the second already Russian because it is newer
 *     code, exactly the `DELIVERED_FROZEN` bilingual pattern in `ORDER_CODES`.
 *   · `IMAGE_NOT_FOUND` covers the throw in `bookings.service.ts` (`showcaseImage`) and the one in
 *     `public-showcase.controller.ts` (a malformed key rejected before the service is even called) —
 *     both say «this storefront photo isn't there» to the same visitor-facing endpoint.
 */
export const BOOKING_CODES = {
  NOT_FOUND: 'BOOKINGS_NOT_FOUND',
  POST_NOT_FOUND: 'BOOKINGS_POST_NOT_FOUND',
  BRANCH_MISMATCH: 'BOOKINGS_BRANCH_MISMATCH',
  REQUEST_NOT_CONFIRMABLE: 'BOOKINGS_REQUEST_NOT_CONFIRMABLE',
  CLIENT_NOT_FOUND: 'BOOKINGS_CLIENT_NOT_FOUND',
  CLIENT_REF_INVALID: 'BOOKINGS_CLIENT_REF_INVALID',
  CLIENT_PHONE_DUPLICATE: 'BOOKINGS_CLIENT_PHONE_DUPLICATE',
  VEHICLE_NOT_FOUND: 'BOOKINGS_VEHICLE_NOT_FOUND',
  VEHICLE_WRONG_CLIENT: 'BOOKINGS_VEHICLE_WRONG_CLIENT',
  VEHICLE_REF_INVALID: 'BOOKINGS_VEHICLE_REF_INVALID',
  END_BEFORE_START: 'BOOKINGS_END_BEFORE_START',
  NEEDS_SERVICES_OR_END: 'BOOKINGS_NEEDS_SERVICES_OR_END',
  SERVICE_NOT_FOUND: 'BOOKINGS_SERVICE_NOT_FOUND',
  REFS_NOT_FOUND: 'BOOKINGS_REFS_NOT_FOUND',
  MASTER_NOT_FOUND: 'BOOKINGS_MASTER_NOT_FOUND',
  SERVICE_NOT_ACTIVE: 'BOOKINGS_SERVICE_NOT_ACTIVE',
  POST_INACTIVE: 'BOOKINGS_POST_INACTIVE',
  OPEN_PRICE_SERVICE_NOT_SELECTED: 'BOOKINGS_OPEN_PRICE_SERVICE_NOT_SELECTED',
  PRICE_NOT_MANUAL: 'BOOKINGS_PRICE_NOT_MANUAL',
  OPEN_PRICE_MUST_BE_POSITIVE: 'BOOKINGS_OPEN_PRICE_MUST_BE_POSITIVE',
  KIND_CHANGED_CONCURRENTLY: 'BOOKINGS_KIND_CHANGED_CONCURRENTLY',
  POST_KIND_MISMATCH: 'BOOKINGS_POST_KIND_MISMATCH',
  NO_FREE_POST: 'BOOKINGS_NO_FREE_POST',
  SLOT_CONFLICT: 'BOOKINGS_SLOT_CONFLICT',
  CONFIRM_REQUIRES_ASSIGNMENT: 'BOOKINGS_CONFIRM_REQUIRES_ASSIGNMENT',
  CLIENT_REQUIRED: 'BOOKINGS_CLIENT_REQUIRED',
  VEHICLE_REF_CONFLICT: 'BOOKINGS_VEHICLE_REF_CONFLICT',
  VEHICLE_LOCKED_BY_ORDER: 'BOOKINGS_VEHICLE_LOCKED_BY_ORDER',
  STARTS_AT_REQUIRED: 'BOOKINGS_STARTS_AT_REQUIRED',
  STALE_START: 'BOOKINGS_STALE_START',
  MANUAL_DURATION_NOT_ACKNOWLEDGED: 'BOOKINGS_MANUAL_DURATION_NOT_ACKNOWLEDGED',
  STALE_END: 'BOOKINGS_STALE_END',
  MANUAL_FLAG_NEEDS_END: 'BOOKINGS_MANUAL_FLAG_NEEDS_END',
  END_MANUAL_CONFLICT: 'BOOKINGS_END_MANUAL_CONFLICT',
  CANNOT_STRETCH_NON_SLOT: 'BOOKINGS_CANNOT_STRETCH_NON_SLOT',
  INVALID_DATE: 'BOOKINGS_INVALID_DATE',
  ORG_NOT_FOUND: 'BOOKINGS_ORG_NOT_FOUND',
  SLOT_TAKEN: 'BOOKINGS_SLOT_TAKEN',
  OUTSIDE_HORIZON: 'BOOKINGS_OUTSIDE_HORIZON',
  TOO_MANY_REQUESTS: 'BOOKINGS_TOO_MANY_REQUESTS',
  STUDIO_CLOSED: 'BOOKINGS_STUDIO_CLOSED',
  IMAGE_NOT_FOUND: 'BOOKINGS_IMAGE_NOT_FOUND',
  ILLEGAL_STATUS_TRANSITION: 'BOOKINGS_ILLEGAL_STATUS_TRANSITION',
  RESTORE_UNAVAILABLE: 'BOOKINGS_RESTORE_UNAVAILABLE',
  // /zapis: this phone already holds the allowed number of future online bookings
  ONLINE_LIMIT: 'BOOKINGS_ONLINE_LIMIT',
  // /zapis: an INSTANT service needs `startsAt`, a REQUEST one needs `day` + `part`
  ONLINE_WHEN_REQUIRED: 'BOOKINGS_ONLINE_WHEN_REQUIRED',
  // /zapis: a fixed-price service has no price for the chosen car class — the catalog does not offer it
  ONLINE_CLASS_UNAVAILABLE: 'BOOKINGS_ONLINE_CLASS_UNAVAILABLE',
  // /zapis «Заявка»: the chosen day is not one of the studio's work days (OrgSettings.workDays)
  ONLINE_DAY_CLOSED: 'BOOKINGS_ONLINE_DAY_CLOSED',
  // /zapis «Заявка»: the chosen part of day has no time under the studio hours (evening when closing by 17:00, …)
  ONLINE_PART_CLOSED: 'BOOKINGS_ONLINE_PART_CLOSED',
  ONLINE_PART_EXPIRED: 'BOOKINGS_ONLINE_PART_EXPIRED',
} as const;

export type BookingErrorCode = (typeof BOOKING_CODES)[keyof typeof BOOKING_CODES];
