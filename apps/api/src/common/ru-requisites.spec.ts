import { blankToNull, isDigitsOfLength } from './ru-requisites';

describe('isDigitsOfLength', () => {
  it('accepts a digit-only string at an allowed length', () => {
    expect(isDigitsOfLength('7701234567', [10, 12])).toBe(true);
    expect(isDigitsOfLength('770123456789', [10, 12])).toBe(true);
    expect(isDigitsOfLength('770101001', [9])).toBe(true);
  });

  it('rejects letters, punctuation, and lengths outside the allowed set', () => {
    expect(isDigitsOfLength('not-a-number', [10, 12])).toBe(false);
    expect(isDigitsOfLength('123', [10, 12])).toBe(false);
    expect(isDigitsOfLength('77012345678', [10, 12])).toBe(false); // 11 digits — neither 10 nor 12
    expect(isDigitsOfLength('7701234-67', [10])).toBe(false);
  });

  it('rejects non-string values outright', () => {
    expect(isDigitsOfLength(7701234567, [10])).toBe(false);
    expect(isDigitsOfLength(null, [10])).toBe(false);
    expect(isDigitsOfLength(undefined, [10])).toBe(false);
  });
});

describe('blankToNull', () => {
  it('turns an empty or whitespace-only string into null', () => {
    expect(blankToNull({ value: '' })).toBeNull();
    expect(blankToNull({ value: '   ' })).toBeNull();
  });

  it('trims a non-blank string rather than passing it through with padding', () => {
    expect(blankToNull({ value: '  ООО «Студия»  ' })).toBe('ООО «Студия»');
  });

  it('leaves non-string values alone', () => {
    expect(blankToNull({ value: null })).toBeNull();
    expect(blankToNull({ value: undefined })).toBeUndefined();
  });
});
