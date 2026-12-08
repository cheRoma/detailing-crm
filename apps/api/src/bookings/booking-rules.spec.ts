import { rangesOverlap, assertTransitionAllowed, bookingsCount } from './booking-rules';
import { BadRequestException } from '@nestjs/common';

const at = (h: number, m = 0) => new Date(Date.UTC(2026, 0, 1, h, m));

describe('rangesOverlap', () => {
  it('overlapping ranges return true', () => {
    expect(rangesOverlap(at(10), at(12), at(11), at(13))).toBe(true);
  });
  it('touching edges do not overlap (half-open)', () => {
    expect(rangesOverlap(at(10), at(12), at(12), at(13))).toBe(false);
    expect(rangesOverlap(at(12), at(13), at(10), at(12))).toBe(false);
  });
  it('fully disjoint ranges return false', () => {
    expect(rangesOverlap(at(10), at(11), at(12), at(13))).toBe(false);
  });
  it('one range fully inside another returns true', () => {
    expect(rangesOverlap(at(10), at(14), at(11), at(12))).toBe(true);
  });
});

describe('assertTransitionAllowed', () => {
  it('allows REQUEST -> CONFIRMED', () => {
    expect(() => assertTransitionAllowed('REQUEST', 'CONFIRMED')).not.toThrow();
  });
  it('allows CONFIRMED -> ARRIVED / CANCELLED / NO_SHOW', () => {
    expect(() => assertTransitionAllowed('CONFIRMED', 'ARRIVED')).not.toThrow();
    expect(() => assertTransitionAllowed('CONFIRMED', 'CANCELLED')).not.toThrow();
    expect(() => assertTransitionAllowed('CONFIRMED', 'NO_SHOW')).not.toThrow();
  });
  it('rejects REQUEST -> ARRIVED', () => {
    expect(() => assertTransitionAllowed('REQUEST', 'ARRIVED')).toThrow(BadRequestException);
  });
  it('rejects transitions out of terminal states', () => {
    expect(() => assertTransitionAllowed('CANCELLED', 'CONFIRMED')).toThrow(BadRequestException);
    expect(() => assertTransitionAllowed('NO_SHOW', 'CONFIRMED')).toThrow(BadRequestException);
  });
  it('rejects a no-op same-state transition', () => {
    expect(() => assertTransitionAllowed('CONFIRMED', 'CONFIRMED')).toThrow(BadRequestException);
  });
});

describe('bookingsCount (#93 messages)', () => {
  it.each([
    [1, '1 запись'],
    [2, '2 записи'],
    [4, '4 записи'],
    [5, '5 записей'],
    [11, '11 записей'],
    [12, '12 записей'],
    [21, '21 запись'],
    [22, '22 записи'],
    [111, '111 записей'],
  ])('%i → %s', (n, text) => {
    expect(bookingsCount(n)).toBe(text);
  });
});
