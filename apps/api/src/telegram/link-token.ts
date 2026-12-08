import { randomBytes } from 'crypto';

/**
 * A short, URL-safe onboarding token stored server-side (see `TelegramLinkToken`). 16 random bytes →
 * 22 base64url chars, so `t.me/<bot>?start=<token>` fits Telegram's 64-char, [A-Za-z0-9_-] deep-link
 * payload limit. The token carries no data — it's looked up in the table, which makes it single-use
 * and revocable.
 */
export function newLinkToken(): string {
  return randomBytes(16).toString('base64url');
}
