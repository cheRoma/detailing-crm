import 'server-only';
import { isIP } from 'node:net';
import { headers } from 'next/headers';

/**
 * The visitor's address, carried to the API — which otherwise sees only this server.
 *
 * The API is reachable from nowhere but this container, so every request it gets comes from the same
 * docker address. Its limits (the login, the Mini App storefront) need to know WHO is behind that, and
 * this is the only process that does: nginx in front of us writes it into `X-Forwarded-For`.
 *
 * The RIGHTMOST entry, not the first: nginx's `$proxy_add_x_forwarded_for` APPENDS the peer it saw to
 * whatever the browser sent, so everything left of the last comma is the browser's own say-so. Next only
 * fills the header when it is absent (`??=` in base-server), so without nginx (dev) it is our own socket
 * peer. `X-Real-IP` is the fallback, for a proxy that sets only that one.
 *
 * Sent as a single, fresh `X-Forwarded-For`; the API believes it only because the request comes from
 * inside its trusted network (`TRUSTED_PROXY_CIDRS`), and never from anyone else.
 */
export async function visitorHeaders(): Promise<Record<string, string>> {
  const h = await headers();
  const ip = valid(h.get('x-forwarded-for')?.split(',').pop()) ?? valid(h.get('x-real-ip'));
  return ip ? { 'X-Forwarded-For': ip } : {};
}

function valid(raw: string | null | undefined): string | null {
  const ip = raw?.trim();
  return ip && isIP(ip) ? ip : null;
}
