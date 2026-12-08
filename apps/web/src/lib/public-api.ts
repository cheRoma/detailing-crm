import 'server-only';
import { visitorHeaders } from './client-ip';

/**
 * The public door to the API for website and Telegram visitors.
 *
 * `lib/api.ts` is the CRM's door: it reads the session cookie and `redirect('/login')` on a 401.
 * Neither makes sense here — a Mini App visitor has no CRM session and never will, so a 401 must
 * surface as an error a Route Handler can turn into a JSON response, not a redirect to a page that
 * doesn't apply to it. Hence a second, thinner helper rather than a flag on the first.
 *
 * The browser only calls the project's own route handlers, which use these helpers server-side.
 *
 * Every call carries the visitor's address (`visitorHeaders`): the API rate-limits these routes per
 * visitor, and without it all of Telegram would be one visitor — this server.
 */

const API_URL = process.env.API_URL ?? 'http://localhost:3001';

/** Default slug created by init-local. */
export const STUDIO_SLUG = 'studio';

/**
 * Both booking forms serve the same studio. The web e2e stand overrides the production slug for its seed.
 */
export const ZAPIS_SLUG = process.env.ZAPIS_STUDIO_SLUG ?? STUDIO_SLUG;

export async function publicGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { headers: await visitorHeaders(), cache: 'no-store' });
  if (!res.ok) throw new Error(`public API ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

/**
 * Like `publicGet`, but hands back the raw `Response` instead of parsing JSON — for callers
 * relaying a binary body (the `/m/img` photo proxy) or that need the upstream status code
 * themselves rather than `publicGet`'s generic thrown `Error`.
 */
export async function publicGetRaw(path: string): Promise<Response> {
  return fetch(`${API_URL}${path}`, { headers: await visitorHeaders(), cache: 'no-store' });
}

/**
 * Returns the raw `Response` rather than parsed JSON: the caller (a Route Handler) needs to relay
 * the API's own status code and body verbatim, including its error shape, back to the Mini App.
 */
export async function publicPost(path: string, body: unknown, initData: string, attemptKey?: string): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData, ...(await visitorHeaders()),
      ...(attemptKey === undefined ? {} : { 'Idempotency-Key': attemptKey }),
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
}

/**
 * Plain JSON POST for the /zapis page: no Telegram signature (the page is a browser page), the visitor's address
 * still forwarded — the API limits these routes per visitor. Returns the raw response so the caller can pass the
 * API's status and coded body (409 with `alternatives`) straight through.
 */
export async function publicPostJson(path: string, body: unknown): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await visitorHeaders()) },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
}
