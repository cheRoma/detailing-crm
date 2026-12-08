import { endOfDayMoscow } from './moscow-day';

describe('endOfDayMoscow', () => {
  it('returns 23:59:59 MSK of the given instant as UTC', () => {
    // 2026-07-23 10:00 UTC = 13:00 MSK → конец дня 2026-07-23 23:59:59 MSK = 20:59:59 UTC
    const end = endOfDayMoscow(new Date('2026-07-23T10:00:00Z'));
    expect(end.toISOString()).toBe('2026-07-23T20:59:59.000Z');
  });
  it('rolls to the correct MSK day near UTC midnight', () => {
    // 2026-07-23 22:30 UTC = 2026-07-24 01:30 MSK → конец 2026-07-24 23:59:59 MSK = 2026-07-24 20:59:59 UTC
    const end = endOfDayMoscow(new Date('2026-07-23T22:30:00Z'));
    expect(end.toISOString()).toBe('2026-07-24T20:59:59.000Z');
  });
});
