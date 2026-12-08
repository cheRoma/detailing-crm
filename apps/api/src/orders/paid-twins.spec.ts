import { inTwinWindow, visitAnchor } from './paid-twins';

// Moscow is UTC+3 all year: 12.11 00:00 MSK = 11.11 21:00Z.
const msk = (iso: string) => new Date(`${iso}+03:00`);

describe('paid twins — the window', () => {
  const anchor = msk('2026-11-12T19:00:00'); // Sadig's glass, 12.11 19:00

  it('same Moscow day is a twin', () => {
    expect(inTwinWindow(anchor, msk('2026-11-12T00:00:00'))).toBe(true);
    expect(inTwinWindow(anchor, msk('2026-11-12T23:59:59'))).toBe(true);
  });

  it('the neighbouring days are twins, whole days by Moscow, not ±24 h from the hour', () => {
    expect(inTwinWindow(anchor, msk('2026-11-11T00:00:00'))).toBe(true); // 43 h before — still the day before
    expect(inTwinWindow(anchor, msk('2026-11-13T23:59:59'))).toBe(true); // 29 h after — still the day after
  });

  it('two days away is a separate visit', () => {
    expect(inTwinWindow(anchor, msk('2026-11-10T23:59:59'))).toBe(false);
    expect(inTwinWindow(anchor, msk('2026-11-14T00:00:00'))).toBe(false); // Sadig's wash 11.11 vs 14.11
  });

  it('the visit day is the first booking, even a cancelled one; no bookings → opened at', () => {
    const createdAt = msk('2026-11-13T19:15:00');
    expect(visitAnchor({ createdAt, bookings: [] })).toEqual(createdAt);
    expect(
      visitAnchor({ createdAt, bookings: [{ startsAt: msk('2026-11-12T19:00:00') }, { startsAt: null }, { startsAt: msk('2026-11-14T10:00:00') }] }),
    ).toEqual(msk('2026-11-12T19:00:00'));
  });
});
