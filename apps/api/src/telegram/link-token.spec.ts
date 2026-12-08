import { newLinkToken } from './link-token';

describe('telegram newLinkToken', () => {
  it('is URL-safe and well within Telegram’s 64-char deep-link limit', () => {
    const t = newLinkToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]+$/); // Telegram start payload charset
    expect(t.length).toBeLessThanOrEqual(64);
  });

  it('is unique across calls', () => {
    const many = new Set(Array.from({ length: 1000 }, () => newLinkToken()));
    expect(many.size).toBe(1000);
  });
});
