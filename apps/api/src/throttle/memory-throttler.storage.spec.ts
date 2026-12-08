import { MemoryThrottlerStorage } from './memory-throttler.storage';

describe('MemoryThrottlerStorage', () => {
  let now = 0;
  const clock = () => now;
  beforeEach(() => (now = 1_000_000));

  it('fixed window: limit passes, limit+1 blocks for blockDuration, then the count starts over', async () => {
    const s = new MemoryThrottlerStorage(clock);
    for (let i = 1; i <= 3; i++) expect((await s.increment('k', 10_000, 3, 20_000)).isBlocked).toBe(false);
    const blocked = await s.increment('k', 10_000, 3, 20_000);
    expect(blocked).toMatchObject({ isBlocked: true, timeToBlockExpire: 20 });

    now += 15_000; // window lapsed, block has not
    expect((await s.increment('k', 10_000, 3, 20_000)).isBlocked).toBe(true);

    now += 5_001;
    expect(await s.increment('k', 10_000, 3, 20_000)).toMatchObject({ isBlocked: false, totalHits: 1 });
  });

  it('keys are independent — one blocked key does not freeze or block another', async () => {
    const s = new MemoryThrottlerStorage(clock);
    for (let i = 0; i < 3; i++) await s.increment('a', 10_000, 2, 10_000);
    await s.increment('b', 10_000, 2, 10_000);
    now += 10_001;
    // `a`'s block ends; `b`'s hit must have decayed with its own window, not been frozen.
    await s.increment('a', 10_000, 2, 10_000);
    expect(await s.increment('b', 10_000, 2, 10_000)).toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('release gives one hit back but never lifts a block; reset forgets the key', async () => {
    const s = new MemoryThrottlerStorage(clock);
    await s.increment('k', 10_000, 2, 10_000);
    await s.increment('k', 10_000, 2, 10_000);
    s.release('k');
    expect(await s.increment('k', 10_000, 2, 10_000)).toMatchObject({ totalHits: 2, isBlocked: false });
    expect((await s.increment('k', 10_000, 2, 10_000)).isBlocked).toBe(true);
    s.release('k');
    expect((await s.increment('k', 10_000, 2, 10_000)).isBlocked).toBe(true);
    s.reset('k');
    expect(await s.increment('k', 10_000, 2, 10_000)).toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('expired keys are swept, so a caller-chosen key space does not grow forever', async () => {
    const s = new MemoryThrottlerStorage(clock, 1_000);
    for (let i = 0; i < 100; i++) await s.increment(`phone-${i}`, 5_000, 10, 5_000);
    expect(s.size).toBe(100);
    now += 6_000;
    await s.increment('fresh', 5_000, 10, 5_000);
    expect(s.size).toBe(1);
  });
});
