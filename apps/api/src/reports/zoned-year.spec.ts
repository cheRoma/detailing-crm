import { taxYearOf, yearRangeUtc, zonedTimeToUtc, zoneOffsetMs } from './zoned-year';

describe('the tax year belongs to the tenant, not to UTC', () => {
  const MSK = 'Europe/Moscow';

  it('starts the Moscow year three hours before the UTC year', () => {
    const { start } = yearRangeUtc(2026, MSK);
    expect(start.toISOString()).toBe('2025-12-31T21:00:00.000Z');
  });

  it('ends it three hours before the UTC year ends', () => {
    const { end } = yearRangeUtc(2026, MSK);
    expect(end.toISOString()).toBe('2026-12-31T21:00:00.000Z');
  });

  /**
   * The payment that moves the verdict. Taken at 00:30 on 1 January Moscow time, it is 31 December
   * in UTC. A UTC-naive implementation books it in the previous tax year, and the previous year is
   * the one whose closing number decides whether the patent is granted.
   */
  it('books a 1 January 00:30 Moscow payment in the new year', () => {
    const payment = new Date('2025-12-31T21:30:00Z'); // = 2026-01-01 00:30 +03:00
    expect(taxYearOf(payment, MSK)).toBe(2026);

    const { start } = yearRangeUtc(2026, MSK);
    expect(payment.getTime()).toBeGreaterThanOrEqual(start.getTime());
  });

  it('books a 31 December 23:30 Moscow payment in the old year', () => {
    const payment = new Date('2026-12-31T20:30:00Z'); // = 2026-12-31 23:30 +03:00
    expect(taxYearOf(payment, MSK)).toBe(2026);
    expect(payment.getTime()).toBeLessThan(yearRangeUtc(2026, MSK).end.getTime());
  });

  it('agrees with UTC when the tenant is in UTC', () => {
    expect(yearRangeUtc(2026, 'UTC').start.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('reports Moscow as three hours ahead, year round — no DST since 2014', () => {
    expect(zoneOffsetMs(new Date('2026-01-15T00:00:00Z'), MSK)).toBe(3 * 3600_000);
    expect(zoneOffsetMs(new Date('2026-07-15T00:00:00Z'), MSK)).toBe(3 * 3600_000);
  });

  /** The second pass in zonedTimeToUtc exists for the next tenant, in a zone that still shifts. */
  it('resolves a wall clock across a DST boundary in a zone that has one', () => {
    // Berlin: +01:00 in January, +02:00 in July.
    expect(zonedTimeToUtc(2026, 1, 1, 0, 0, 0, 'Europe/Berlin').toISOString()).toBe('2025-12-31T23:00:00.000Z');
    expect(zonedTimeToUtc(2026, 7, 1, 0, 0, 0, 'Europe/Berlin').toISOString()).toBe('2026-06-30T22:00:00.000Z');
  });

  it('rounds a sub-second instant to the zone offset, not into the next second', () => {
    expect(zoneOffsetMs(new Date('2026-01-15T00:00:00.750Z'), MSK)).toBe(3 * 3600_000);
  });
});
