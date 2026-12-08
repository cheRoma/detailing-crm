/**
 * Mirrors `apps/api/src/posts/post-error-codes.ts` by hand — same reason as `order-error-codes.ts`.
 * `POST_CODE_MESSAGES` in `messages.ts` is typed `Record<PostErrorCode, …>`, so leaving a code out of
 * THAT object fails to compile; leaving a code out of THIS array only means the completeness check
 * never runs for it, which is why the posts e2e walks this array and not the object's own keys.
 */
export const POST_ERROR_CODES = ['POSTS_NOT_FOUND', 'POSTS_PINNED_BOOKINGS', 'POSTS_LAST_ACTIVE_POST', 'POSTS_POOL_BELOW_PEAK'] as const;

export type PostErrorCode = (typeof POST_ERROR_CODES)[number];

export function isPostErrorCode(code: string): code is PostErrorCode {
  return (POST_ERROR_CODES as readonly string[]).includes(code);
}
