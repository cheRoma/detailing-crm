import { BlockList, isIP } from 'net';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * WHO IS KNOCKING — the address every limit and every piece of evidence is keyed by.
 *
 * On the live stand the API is not published: the only thing that ever connects to it is the `web`
 * container, over the docker network. So the socket address is the same for every visitor on earth, and
 * a limit keyed by it is one bucket shared by all of them — one scanner exhausts the storefront for every
 * real customer, and a login limit keyed by it would lock the whole studio out at once.
 *
 * The real address travels in `X-Forwarded-For`, and it is believed under exactly two conditions:
 *   · the SOCKET peer is inside `TRUSTED_PROXY_CIDRS` (default: loopback and the private ranges docker
 *     hands out). Anyone else's header is ignored outright, whatever it says;
 *   · only the RIGHTMOST entry is taken — the one the trusted hop itself wrote. Everything to the left of
 *     it came from further out, and nginx's `$proxy_add_x_forwarded_for` APPENDS to whatever the browser
 *     sent, so the left side is the visitor's own fiction. One hop, never a walk further left: walking
 *     past «trusted-looking» entries is how a forged `X-Forwarded-For: 10.0.0.1` would become trusted.
 *
 * Why not `app.set('trust proxy', true)`: that makes `req.ip` the LEFTMOST entry (attacker-chosen, see
 * above) and trusts it from any peer at all. It is also a `main.ts` setting, which the e2e apps never
 * run — the limit would be tested against a different notion of «client» than the one in production.
 */

/** Loopback + RFC 1918 + IPv6 ULA: every range docker's default address pools draw from, and nothing
 * routable. Loopback is trusted because inside the API container it can only be the container itself. */
export const DEFAULT_TRUSTED_PROXIES = '127.0.0.0/8, ::1/128, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7';

/** `::ffff:10.0.0.5` is how a dual-stack socket reports an IPv4 peer. One spelling per address, or the
 * same visitor gets two buckets and an IPv4 CIDR never matches. */
export function normalizeIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const ip = raw.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  const plain = mapped ? mapped[1] : ip;
  const family = isIP(plain);
  if (family === 0) return null;
  return family === 6 ? plain.toLowerCase() : plain;
}

/**
 * `TRUSTED_PROXY_CIDRS`, comma-separated addresses or CIDRs. Empty string = trust nobody (every header
 * ignored). A typo throws at boot: a silently dropped range would quietly turn the limits back into one
 * shared bucket, and nobody would notice until a customer did.
 */
export function parseTrustedProxies(spec: string | undefined = process.env.TRUSTED_PROXY_CIDRS): BlockList {
  const list = new BlockList();
  const source = spec ?? DEFAULT_TRUSTED_PROXIES;
  for (const part of source.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [addr, prefix, ...rest] = part.split('/');
    const ip = normalizeIp(addr);
    const family = ip ? isIP(ip) : 0;
    const bits = prefix === undefined ? null : Number(prefix);
    const max = family === 6 ? 128 : 32;
    if (!ip || rest.length > 0 || (bits !== null && (!/^\d+$/.test(prefix) || bits > max))) {
      throw new Error(`TRUSTED_PROXY_CIDRS: «${part}» is not an address or CIDR`);
    }
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (bits === null) list.addAddress(ip, type);
    else list.addSubnet(ip, bits, type);
  }
  return list;
}

function isTrusted(list: BlockList, ip: string): boolean {
  return list.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

/** Pure, so the rule can be tested without a socket: the peer decides whether the header is read at all. */
export function resolveClientIp(
  socketAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trusted: BlockList,
): string {
  const peer = normalizeIp(socketAddress);
  if (!peer) return 'unknown';
  if (!isTrusted(trusted, peer) || forwardedFor === undefined) return peer;
  const joined = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor;
  // Malformed rightmost entry → the peer, never some other entry: the left side is not ours to believe.
  return normalizeIp(joined.split(',').pop()) ?? peer;
}

/**
 * The unit a RATE LIMIT counts, which is not always one address. An IPv6 customer is handed a whole /64
 * (2^64 addresses) and can take a fresh one per request, so a per-address limit on IPv6 is a limit on
 * nothing. The /64 is what one subscriber holds, so that is the bucket; IPv4 stays per address.
 *
 * Only for counting. Evidence (who opened an act) keeps the full address from `clientIpOf`.
 */
export function rateLimitBucket(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const hextets = expandIpv6(ip);
  return hextets ? `${hextets.slice(0, 4).join(':')}::/64` : ip;
}

/** Eight 4-digit hextets, or null. Handles `::` compression, a zone id and a trailing dotted IPv4. */
function expandIpv6(ip: string): string[] | null {
  let addr = ip.split('%')[0].toLowerCase();
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr);
  if (dotted) {
    const [a, b, c, d] = dotted[1].split('.').map(Number);
    addr = addr.slice(0, -dotted[1].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const [head, tail, ...rest] = addr.split('::');
  if (rest.length > 0) return null;
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const all = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...right];
  return all.every((h) => /^[0-9a-f]{1,4}$/.test(h)) ? all.map((h) => h.padStart(4, '0')) : null;
}

const CLIENT_IP = Symbol('clientIp');
type WithClientIp = Request & { [CLIENT_IP]?: string };

/**
 * The resolved address, set once per request by `ClientIpMiddleware`. Read it through here, not via
 * `req.ip` / `@Ip()` — those are the socket, which on the stand is the `web` container.
 *
 * Without the middleware (a bare test module, say) it degrades to the socket, never to a header.
 */
export function clientIpOf(req: Request): string {
  return (req as WithClientIp)[CLIENT_IP] ?? normalizeIp(req.socket?.remoteAddress) ?? 'unknown';
}

@Injectable()
export class ClientIpMiddleware implements NestMiddleware {
  // Parsed once per app, so a bad env fails the boot instead of the first request.
  private readonly trusted = parseTrustedProxies();

  use(req: Request, _res: Response, next: NextFunction) {
    (req as WithClientIp)[CLIENT_IP] = resolveClientIp(req.socket?.remoteAddress, req.headers['x-forwarded-for'], this.trusted);
    next();
  }
}
