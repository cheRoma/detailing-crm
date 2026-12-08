/**
 * Every machine code the photos module can throw (`PhotosService`, `PhotosController`), in one place —
 * same shape as `orders/order-error-codes.ts`.
 *
 * One code per REASON, not per throw site:
 *   · `NOT_FOUND` covers the three bare `new NotFoundException()` in the read paths (`presignFor…`,
 *     the proxied stream, the presign by id) — a photo that does not exist and one the viewer may not
 *     see are the same opaque 404, on purpose.
 *   · `ACT_FINALIZED` covers three throws (draft attach, defect attach, and the re-check under the
 *     order lock): the media set of a finalized act is immutable, however the request got there.
 *   · `TOO_LARGE` covers the image/video and the avatar size checks; the limit is in the text, so
 *     the web rewrites it from the message.
 *   · `ORDER_NOT_FOUND` / `ACT_NOT_FOUND` are photos' own lookups (ACTS_* belong to the acts module).
 */
export const PHOTO_CODES = {
  NOT_FOUND: 'PHOTOS_NOT_FOUND',
  NO_FILE_UPLOADED: 'PHOTOS_NO_FILE_UPLOADED',
  ACT_NOT_FOUND: 'PHOTOS_ACT_NOT_FOUND',
  DEFECT_NOT_FOUND: 'PHOTOS_DEFECT_NOT_FOUND',
  ORDER_NOT_FOUND: 'PHOTOS_ORDER_NOT_FOUND',
  USER_NOT_FOUND: 'PHOTOS_USER_NOT_FOUND',
  MATERIAL_NOT_FOUND: 'PHOTOS_MATERIAL_NOT_FOUND',
  ACT_FINALIZED: 'PHOTOS_ACT_FINALIZED',
  UNSUPPORTED_MEDIA: 'PHOTOS_UNSUPPORTED_MEDIA',
  UNSUPPORTED_IMAGE: 'PHOTOS_UNSUPPORTED_IMAGE',
  AVATAR_NOT_IMAGE: 'PHOTOS_AVATAR_NOT_IMAGE',
  /** A shelf item photo that is a video: same reason as the avatar's, but not worded as an avatar. */
  NOT_AN_IMAGE: 'PHOTOS_NOT_AN_IMAGE',
  TOO_LARGE: 'PHOTOS_TOO_LARGE',
} as const;

export type PhotoErrorCode = (typeof PHOTO_CODES)[keyof typeof PHOTO_CODES];
