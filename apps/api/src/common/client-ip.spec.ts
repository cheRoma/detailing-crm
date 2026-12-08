import { normalizeIp, parseTrustedProxies, rateLimitBucket, resolveClientIp } from './client-ip';

describe('client ip', () => {
  const defaults = parseTrustedProxies(undefined);

  it('normalises IPv4-mapped IPv6, rejects non-addresses', () => {
    expect(normalizeIp('::ffff:172.18.0.3')).toBe('172.18.0.3');
    expect(normalizeIp(' 2001:DB8::1 ')).toBe('2001:db8::1');
    expect(normalizeIp('1.2.3.4:5678')).toBeNull();
    expect(normalizeIp('unknown')).toBeNull();
    expect(normalizeIp('')).toBeNull();
  });

  it('believes the header only from a trusted peer, and only its rightmost entry', () => {
    // The `web` container on a docker network, as a dual-stack socket reports it.
    expect(resolveClientIp('::ffff:172.18.0.5', '6.6.6.6, 203.0.113.7', defaults)).toBe('203.0.113.7');
    expect(resolveClientIp('10.1.2.3', '2001:db8::7', defaults)).toBe('2001:db8::7');
    expect(resolveClientIp('127.0.0.1', ['6.6.6.6', '203.0.113.8'], defaults)).toBe('203.0.113.8');
    // Straight from the internet: the header is the caller's own words.
    expect(resolveClientIp('198.51.100.9', '203.0.113.7', defaults)).toBe('198.51.100.9');
    expect(resolveClientIp('::ffff:198.51.100.9', '127.0.0.1', defaults)).toBe('198.51.100.9');
  });

  it('a malformed rightmost entry falls back to the peer, never to the left side', () => {
    expect(resolveClientIp('172.18.0.5', '203.0.113.7, garbage', defaults)).toBe('172.18.0.5');
    expect(resolveClientIp('172.18.0.5', '', defaults)).toBe('172.18.0.5');
    expect(resolveClientIp('172.18.0.5', undefined, defaults)).toBe('172.18.0.5');
    expect(resolveClientIp(undefined, '203.0.113.7', defaults)).toBe('unknown');
  });

  it('the default list is loopback + private ranges, and nothing public', () => {
    for (const ip of ['127.0.0.1', '::1', '10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.1', 'fd00::1']) {
      expect(resolveClientIp(ip, '203.0.113.1', defaults)).toBe('203.0.113.1');
    }
    for (const ip of ['172.32.0.1', '8.8.8.8', '2001:db8::1', '169.254.1.1']) {
      expect(resolveClientIp(ip, '203.0.113.1', defaults)).toBe(ip);
    }
  });

  it('TRUSTED_PROXY_CIDRS: explicit list, empty = nobody, typo = boot failure', () => {
    const one = parseTrustedProxies('172.20.0.0/16, 192.0.2.1');
    expect(resolveClientIp('172.20.3.4', '203.0.113.1', one)).toBe('203.0.113.1');
    expect(resolveClientIp('192.0.2.1', '203.0.113.1', one)).toBe('203.0.113.1');
    expect(resolveClientIp('127.0.0.1', '203.0.113.1', one)).toBe('127.0.0.1');

    expect(resolveClientIp('127.0.0.1', '203.0.113.1', parseTrustedProxies(''))).toBe('127.0.0.1');

    for (const bad of ['10.0.0.0/33', '10.0.0/8', 'docker', '10.0.0.0/8/1', '::1/129', '10.0.0.0/']) {
      expect(() => parseTrustedProxies(bad)).toThrow(/TRUSTED_PROXY_CIDRS/);
    }
  });

  it('rate limits count IPv6 per /64 — one subscriber, one bucket — and IPv4 per address', () => {
    expect(rateLimitBucket('203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitBucket('2001:db8:1:2:aaaa::1')).toBe('2001:0db8:0001:0002::/64');
    expect(rateLimitBucket('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe('2001:0db8:0001:0002::/64');
    expect(rateLimitBucket('2001:db8:1:3::1')).toBe('2001:0db8:0001:0003::/64');
    expect(rateLimitBucket('::1')).toBe('0000:0000:0000:0000::/64');
    expect(rateLimitBucket('2001:db8::')).toBe('2001:0db8:0000:0000::/64');
    expect(rateLimitBucket('64:ff9b::192.0.2.1')).toBe('0064:ff9b:0000:0000::/64');
    expect(rateLimitBucket('fe80::1%eth0')).toBe('fe80:0000:0000:0000::/64');
    expect(rateLimitBucket('1:2:3:4:5:6:7:8')).toBe('0001:0002:0003:0004::/64');
  });
});
