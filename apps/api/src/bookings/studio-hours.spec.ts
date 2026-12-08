import { CLOSE_MIN, OPEN_MIN } from './availability';
import { ALL_DAYS, DEFAULT_HOURS, isWorkDay, validateHours, weekdayOf } from './studio-hours';

describe('studio hours', () => {
  it('defaults are the behaviour before the setting existed: every day, 10:00–21:00', () => {
    expect(DEFAULT_HOURS).toEqual({ openMin: OPEN_MIN, closeMin: CLOSE_MIN, workDays: ALL_DAYS });
    expect(ALL_DAYS).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
  });

  describe('weekdayOf', () => {
    it('reads the weekday of a local date, without any time zone', () => {
      expect(weekdayOf('2026-11-29')).toBe('SUN');
      expect(weekdayOf('2026-11-30')).toBe('MON');
      expect(weekdayOf('2026-11-28')).toBe('SAT');
      expect(weekdayOf('2027-01-01')).toBe('FRI');
    });
  });

  describe('isWorkDay', () => {
    const noSunday = { ...DEFAULT_HOURS, workDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as typeof ALL_DAYS };
    it('a day off is not a work day; the next one is', () => {
      expect(isWorkDay(noSunday, '2026-11-29')).toBe(false);
      expect(isWorkDay(noSunday, '2026-11-30')).toBe(true);
    });
    it('defaults: every day works', () => {
      for (const d of ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']) {
        expect(isWorkDay(DEFAULT_HOURS, d)).toBe(true);
      }
    });
  });

  describe('validateHours', () => {
    const ok = (h: Partial<typeof DEFAULT_HOURS>) => validateHours({ ...DEFAULT_HOURS, ...h });
    it('accepts the defaults and the whole day', () => {
      expect(ok({})).toBeNull();
      expect(ok({ openMin: 0, closeMin: 1440 })).toBeNull();
      expect(ok({ closeMin: 1200 })).toBeNull();
      expect(ok({ workDays: ['SUN'] })).toBeNull();
    });
    it('opening must come before closing', () => {
      expect(ok({ openMin: 1200, closeMin: 1200 })).not.toBeNull();
      expect(ok({ openMin: 1230, closeMin: 1200 })).not.toBeNull();
    });
    it('30-minute step', () => {
      expect(ok({ openMin: 615 })).not.toBeNull();
      expect(ok({ closeMin: 1250 })).not.toBeNull();
      expect(ok({ openMin: 630, closeMin: 1230 })).toBeNull();
    });
    it('within one day', () => {
      expect(ok({ openMin: -30 })).not.toBeNull();
      expect(ok({ closeMin: 1470 })).not.toBeNull();
    });
    it('at least one work day', () => {
      expect(ok({ workDays: [] })).not.toBeNull();
    });
  });
});
