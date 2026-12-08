import { canonicalRuPhone } from './phone';

describe('canonicalRuPhone', () => {
  it('canonicalises every RU format to the same 7XXXXXXXXXX', () => {
    expect(canonicalRuPhone('+79161234567')).toBe('79161234567');
    expect(canonicalRuPhone('89161234567')).toBe('79161234567');
    expect(canonicalRuPhone('9161234567')).toBe('79161234567');
    expect(canonicalRuPhone('+7 (916) 123-45-67')).toBe('79161234567');
  });

  it('rejects non-RU or malformed numbers (no false canonical)', () => {
    expect(canonicalRuPhone('+15551234567')).toBeNull(); // US, 11 digits starting 1
    expect(canonicalRuPhone('12345')).toBeNull();
    expect(canonicalRuPhone('')).toBeNull();
    expect(canonicalRuPhone(null)).toBeNull();
  });

  it('does not collide two different numbers that share a 10-digit suffix', () => {
    // A hypothetical foreign number ending in the same 10 digits canonicalises to null (or a distinct
    // value), never equal to the RU one — so a suffix prefilter can't bind the wrong client.
    expect(canonicalRuPhone('+449161234567')).not.toBe(canonicalRuPhone('+79161234567'));
  });
});
