/**
 * Mirrors `apps/api/src/photos/photo-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `PHOTO_CODE_MESSAGES` in `messages.ts` is typed `Record<PhotoErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the e2e walks this array and not the object's own keys.
 */
export const PHOTO_ERROR_CODES = [
  'PHOTOS_NOT_FOUND',
  'PHOTOS_NO_FILE_UPLOADED',
  'PHOTOS_ACT_NOT_FOUND',
  'PHOTOS_DEFECT_NOT_FOUND',
  'PHOTOS_ORDER_NOT_FOUND',
  'PHOTOS_USER_NOT_FOUND',
  'PHOTOS_MATERIAL_NOT_FOUND',
  'PHOTOS_ACT_FINALIZED',
  'PHOTOS_UNSUPPORTED_MEDIA',
  'PHOTOS_UNSUPPORTED_IMAGE',
  'PHOTOS_AVATAR_NOT_IMAGE',
  'PHOTOS_NOT_AN_IMAGE',
  'PHOTOS_TOO_LARGE',
] as const;

export type PhotoErrorCode = (typeof PHOTO_ERROR_CODES)[number];

export function isPhotoErrorCode(code: string): code is PhotoErrorCode {
  return (PHOTO_ERROR_CODES as readonly string[]).includes(code);
}
