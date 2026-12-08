/**
 * Every machine code the posts module can throw, in one place — same shape as
 * `orders/order-error-codes.ts` and `bookings/booking-error-codes.ts`.
 *
 * `NOT_FOUND` covers both bare `new NotFoundException()` throws in `PostsService.update` — the initial
 * unlocked read and the re-read under the advisory locks — the same post-not-found reason, checked
 * twice because the second read is the authoritative one.
 *
 * `PINNED_BOOKINGS`, `LAST_ACTIVE_POST` and `POOL_BELOW_PEAK` are the three distinct pool-capacity
 * refusals from #93/#148/#159 (see the doc comment on `PostsService.update`): a post can't change kind
 * or deactivate while it holds pinned future bookings, while it's the last active post of its kind with
 * bookings ahead, or while the pool without it would fall below the peak simultaneous occupancy those
 * bookings need. Each has its own wording (and `PINNED_BOOKINGS`/`LAST_ACTIVE_POST`/`POOL_BELOW_PEAK`
 * each vary theirs by `kindChanges` vs `deactivates`) but each is ONE reason, so ONE code.
 */
export const POST_CODES = {
  NOT_FOUND: 'POSTS_NOT_FOUND',
  PINNED_BOOKINGS: 'POSTS_PINNED_BOOKINGS',
  LAST_ACTIVE_POST: 'POSTS_LAST_ACTIVE_POST',
  POOL_BELOW_PEAK: 'POSTS_POOL_BELOW_PEAK',
} as const;

export type PostErrorCode = (typeof POST_CODES)[keyof typeof POST_CODES];
