import { NextRequest, NextResponse } from 'next/server';

/**
 * Refresh the access token before the page renders.
 *
 * It has to happen here. A Server Component cannot call `cookies().set()` — Next forbids writing a
 * cookie once the response has started streaming — so "refresh on 401 during render" is not a thing
 * that can work. Middleware runs first, owns the response, and can rewrite the jar.
 *
 * Concurrent refreshes are safe: since 20.11.2026 the API keeps a session per device and does not
 * rotate the refresh token, so a navigation and a prefetch refreshing at the same instant both win.
 * (Before, the loser of that race was logged out — Slava's «Назад выкидывает на вход».)
 */

const ACCESS_COOKIE = 'crm_at';
const REFRESH_COOKIE = 'crm_rt';
const REFRESH_MARGIN_SECONDS = 60;

/** `exp` only, unverified. The API holds the secret and does the actual authentication. */
function expiringSoon(jwt: string): boolean {
  const payload = jwt.split('.')[1];
  if (!payload) return true;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    if (typeof json.exp !== 'number') return true;
    return json.exp - Math.floor(Date.now() / 1000) <= REFRESH_MARGIN_SECONDS;
  } catch {
    return true; // unreadable is untrustworthy
  }
}

function toLogin(req: NextRequest): NextResponse {
  const url = new URL('/login', req.url);
  // Come back to where the user was actually going, once they are through the door.
  if (req.nextUrl.pathname !== '/') url.searchParams.set('next', req.nextUrl.pathname + req.nextUrl.search);
  const res = NextResponse.redirect(url);
  res.cookies.delete(ACCESS_COOKIE);
  res.cookies.delete(REFRESH_COOKIE);
  return res;
}

export async function middleware(req: NextRequest) {
  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;

  if (!access && !refresh) return toLogin(req);
  if (access && !expiringSoon(access)) return NextResponse.next();
  if (!refresh) return toLogin(req);

  const res = await fetch(`${process.env.API_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: refresh }),
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);

  // Only the API REFUSING the token ends the session. An API that is down, restarting mid-deploy or
  // answering 5xx says nothing about the session — and deleting the cookies on it signed the studio out
  // on every deploy. Let the page through: if the access token is still good it renders, if not its
  // own API call gets 401 and lands on /login with the cookies kept for the next try.
  if (res && res.status >= 400 && res.status < 500) return toLogin(req);
  if (!res?.ok) return NextResponse.next();

  const tokens = (await res.json()) as { accessToken: string; refreshToken: string };
  const next = NextResponse.next();
  const base = { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.NODE_ENV === 'production' };
  next.cookies.set(ACCESS_COOKIE, tokens.accessToken, base);
  next.cookies.set(REFRESH_COOKIE, tokens.refreshToken, { ...base, maxAge: 30 * 24 * 60 * 60 });
  return next;
}

export const config = {
  // Everything except the login page, the manual, Next's own assets, the favicon, and the brand mark.
  //
  // `brand` has to be here, and the reason is not obvious: the logo is shown ON the login screen, i.e.
  // to a visitor who by definition has no session. Worse, `next/image` fetches the underlying file
  // server-side over HTTP, cookieless — so without this exclusion the optimizer's own request gets
  // redirected to /login and the mark renders as a broken image on the only page that needs it.
  //
  // `help` is open on purpose, and it is a product decision, not a hole. The manual is read by the man
  // who has FORGOTTEN how the system works — standing next to a car, on his phone, at the moment he is
  // stuck. Put a password in front of that and he calls the admin instead, which is the very phone call
  // the section exists to prevent. It costs nothing to open: the pages quote the interface, not the
  // tenant — no clients, no plates, no money, and the one example car is invented. Nothing to leak.
  //
  // `m` is the Telegram Mini App (`/m`, `/m/api/*`): a Telegram user has no CRM cookie and never will,
  // so gating it behind this middleware would redirect every visitor straight to `/login`. It is the
  // public route group's OWN layout (no `AppShell`) that keeps it out of the CRM, not this matcher.
  // Match the whole `m` segment: /me and /materials need normal session renewal.
  // `zapis` is the public online booking page (/zapis, /zapis/api/*) — a visitor from Yandex Maps has no session.
  matcher: ['/((?!login|help|brand|m(?:/|$)|zapis|_next/static|_next/image|favicon.ico).*)'],
};
