import 'server-only';
import { cookies } from 'next/headers';

/**
 * Tokens live in httpOnly cookies and never enter JavaScript.
 *
 * The obvious alternative is `localStorage`. We have just finished scrubbing XSS out of the public
 * act page; on the admin side, where the money and other people's personal data are, one injection
 * would hand over a refresh token. So the browser holds an opaque cookie it cannot read, and only
 * this server ever sees a bearer token.
 */

export const ACCESS_COOKIE = 'crm_at';
export const REFRESH_COOKIE = 'crm_rt';

/** Refresh this long before the access token actually dies, so a slow render never races the clock. */
export const REFRESH_MARGIN_SECONDS = 60;

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

const COOKIE_BASE = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  secure: process.env.NODE_ENV === 'production',
} as const;

export async function setSession(tokens: Tokens): Promise<void> {
  const jar = await cookies();
  // The access cookie is a session cookie on purpose: closing the browser should not leave a valid
  // bearer token on disk. The refresh cookie outlives it, because that is its entire job.
  jar.set(ACCESS_COOKIE, tokens.accessToken, COOKIE_BASE);
  jar.set(REFRESH_COOKIE, tokens.refreshToken, { ...COOKIE_BASE, maxAge: 30 * 24 * 60 * 60 });
}

export async function clearSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
}

/** Is there anything that could be a session? Unverified on purpose: middleware does the real check. */
export async function hasSessionCookie(): Promise<boolean> {
  const jar = await cookies();
  return Boolean(jar.get(ACCESS_COOKIE)?.value || jar.get(REFRESH_COOKIE)?.value);
}

export async function readRefreshToken(): Promise<string | null> {
  return (await cookies()).get(REFRESH_COOKIE)?.value ?? null;
}

/**
 * Where to send someone after the login screen. Same-origin paths only — a `?next=https://evil` must
 * not become an open redirect — and never back to `/login` itself.
 *
 * Decided by PARSING, not by looking at the first characters: browsers read `/\evil.com` as
 * `//evil.com` (Codex, 20.11), and tabs/newlines are stripped before the URL is parsed. Whatever the
 * browser would make of the string is resolved against a placeholder origin; leaving it means refusal.
 */
export function safeNext(next: string | undefined | null): string {
  if (!next || !next.startsWith('/') || /[\\\u0000-\u001f]/.test(next)) return '/';
  const base = 'https://crm.invalid';
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return '/';
  }
  // The NORMALISED path is what we hand back, so it is what gets checked: `/.//evil.com` parses on our
  // origin yet normalises to `//evil.com`, which a redirect reads as another host (Codex, round 2).
  const path = url.pathname;
  if (url.origin !== base || path.startsWith('//') || path === '/login' || path.startsWith('/login/')) return '/';
  return path + url.search + url.hash;
}

export async function readAccessToken(): Promise<string | null> {
  return (await cookies()).get(ACCESS_COOKIE)?.value ?? null;
}

/**
 * The `exp` claim, without verifying the signature.
 *
 * We are not authenticating here — the API does that, and it holds the secret. All we need is "is
 * this about to expire", and reading that from an unverified payload is safe: a forged token buys
 * an attacker an early refresh attempt, which the API will refuse anyway.
 */
export function expiresAt(jwt: string): number | null {
  const payload = jwt.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number };
    return typeof json.exp === 'number' ? json.exp : null;
  } catch {
    return null;
  }
}

export function isExpiringSoon(jwt: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  const exp = expiresAt(jwt);
  // A token we cannot read is a token we cannot trust to be alive. Treat it as due for refresh.
  if (exp === null) return true;
  return exp - nowSeconds <= REFRESH_MARGIN_SECONDS;
}

export type ViewerRole = 'OWNER' | 'ADMIN' | 'MASTER';
export interface Viewer {
  role: ViewerRole;
  userId: string;
}

/**
 * The role and user id off the access cookie, unverified — same trust model as `expiresAt`: the API
 * does the real authorization, this only decides what the UI bothers to render (payments off a
 * master's screen, «Выдать» off a non-primary master's). A forged claim buys nothing the API honours.
 */
export async function readViewer(): Promise<Viewer | null> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { role?: ViewerRole; sub?: string };
    return json.role && json.sub ? { role: json.role, userId: json.sub } : null;
  } catch {
    return null;
  }
}
