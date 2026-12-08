import type { ThrottlerStorage } from '@nestjs/throttler';

// The package declares the record type but does not export it.
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

interface Entry {
  hits: number;
  windowEndsAt: number;
  /** 0 = not blocked. */
  blockedUntil: number;
}

/**
 * Process memory, one API instance — the stand runs exactly one, so there is nothing to share a counter
 * with. A second instance would need Redis; until then a restart forgets the counters, and that is the
 * whole cost.
 *
 * Why not the library's own `ThrottlerStorageService` (6.5.0): it parks the decay timers per THROTTLER
 * NAME, not per key, and clears them all when any single key's block expires. One scanner serving its
 * block out froze every other visitor's counter at whatever it had reached — so they drifted into a
 * block of their own for traffic that had long left the window. It also never forgets a key, and the
 * login limit is keyed by a phone number the caller types: an unbounded map with the caller holding the
 * pen. This is a fixed window per key, swept lazily, and it can do the two things login needs that the
 * interface cannot: give a hit back (`release`) and forget a key (`reset`).
 */
export class MemoryThrottlerStorage implements ThrottlerStorage {
  private readonly entries = new Map<string, Entry>();
  private nextSweepAt = 0;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly sweepEveryMs = 60_000,
  ) {}

  // The throttler name is not a separate dimension here: every key already carries it (the stock
  // `generateKey` hashes it in, the login throttlers prefix it).
  async increment(key: string, ttl: number, limit: number, blockDuration: number): Promise<ThrottlerStorageRecord> {
    const now = this.now();
    this.sweep(now);

    let e = this.entries.get(key);
    if (e && e.blockedUntil > now) return this.record(e, now);
    // A served block starts the count over; so does a lapsed window.
    if (!e || e.blockedUntil !== 0 || e.windowEndsAt <= now) {
      e = { hits: 0, windowEndsAt: now + ttl, blockedUntil: 0 };
      this.entries.set(key, e);
    }
    e.hits += 1;
    if (e.hits > limit) e.blockedUntil = now + blockDuration;
    return this.record(e, now);
  }

  /** Give back one hit — a request that was counted up front and turned out not to be abuse. A block
   * already in force stays: it was earned by the hits that came before. */
  release(key: string): void {
    const e = this.entries.get(key);
    if (e && e.blockedUntil === 0 && e.hits > 0) e.hits -= 1;
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  /** For tests: how many keys are held. */
  get size(): number {
    return this.entries.size;
  }

  private record(e: Entry, now: number): ThrottlerStorageRecord {
    return {
      totalHits: e.hits,
      timeToExpire: Math.max(0, Math.ceil((e.windowEndsAt - now) / 1000)),
      isBlocked: e.blockedUntil > now,
      timeToBlockExpire: Math.max(0, Math.ceil((e.blockedUntil - now) / 1000)),
    };
  }

  private sweep(now: number) {
    if (now < this.nextSweepAt) return;
    this.nextSweepAt = now + this.sweepEveryMs;
    for (const [key, e] of this.entries) {
      if (e.windowEndsAt <= now && e.blockedUntil <= now) this.entries.delete(key);
    }
  }
}
