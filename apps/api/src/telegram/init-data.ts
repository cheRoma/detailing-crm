import { createHmac, timingSafeEqual } from 'crypto';

export interface InitDataUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface InitDataResult {
  ok: boolean;
  user?: InitDataUser;
}

/**
 * Verify a Telegram Mini App initData signature. The signature is an HMAC-SHA256 over the sorted
 * `key=value` pairs (excluding `hash` itself), keyed by HMAC("WebAppData", botToken). A TTL on
 * auth_date keeps an intercepted string from living forever. Algorithm per Telegram's docs.
 */
export function verifyInitData(initData: string, botToken: string, ttlSeconds: number): InitDataResult {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return { ok: false };
  params.delete('hash');

  const checkString = [...params.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(checkString).digest('hex');

  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false };

  const authDate = Number(params.get('auth_date'));
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > ttlSeconds) return { ok: false };

  let user: InitDataUser | undefined;
  const raw = params.get('user');
  if (raw) {
    try { user = JSON.parse(raw) as InitDataUser; } catch { return { ok: false }; }
  }
  return { ok: true, user };
}
