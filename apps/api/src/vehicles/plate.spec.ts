import { normalizePlate } from './plate';

describe('normalizePlate', () => {
  it('folds Cyrillic homoglyphs to Latin so both spellings match', () => {
    // Typed with Cyrillic (what a Russian keyboard produces) and with Latin (what a hurried admin types).
    expect(normalizePlate('О123ВС777')).toBe('O123BC777');
    expect(normalizePlate('O123BC777')).toBe('O123BC777');
    expect(normalizePlate('О123ВС777')).toBe(normalizePlate('O123BC777'));
  });

  it('uppercases and strips spaces, dashes and separators', () => {
    expect(normalizePlate('о 123 вс-777')).toBe('O123BC777');
    expect(normalizePlate('  а001аа 199 ')).toBe('A001AA199');
  });

  it('covers all twelve legal Russian plate letters', () => {
    expect(normalizePlate('АВЕКМНОРСТУХ')).toBe('ABEKMHOPCTYX');
  });

  it('keeps letters outside the homoglyph set instead of dropping them', () => {
    // A foreign plate must survive; dropping Ф would silently make two different cars equal.
    expect(normalizePlate('ФД-42')).toBe('ФД42');
    expect(normalizePlate('ABC-1234')).toBe('ABC1234');
  });

  it('treats empty, blank and punctuation-only input as no plate', () => {
    expect(normalizePlate(null)).toBeNull();
    expect(normalizePlate(undefined)).toBeNull();
    expect(normalizePlate('')).toBeNull();
    expect(normalizePlate('   ')).toBeNull();
    expect(normalizePlate('---')).toBeNull();
  });

  it('is idempotent — normalizing a normalized plate changes nothing', () => {
    const once = normalizePlate('о 123 вс-777')!;
    expect(normalizePlate(once)).toBe(once);
  });
});
