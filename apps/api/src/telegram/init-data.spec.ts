import { createHmac } from 'crypto';
import { verifyInitData } from './init-data';

function sign(params: Record<string, string>, token: string): string {
  const data: Record<string, string> = {
    ...params,
    auth_date: params.auth_date ?? String(Math.floor(Date.now() / 1000)),
  };
  const checkString = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(checkString).digest('hex');
  return new URLSearchParams({ ...data, hash }).toString();
}

const TOKEN = '123:ABC';

it('accepts a correctly signed initData and returns the user', () => {
  const initData = sign({ user: JSON.stringify({ id: 42, first_name: 'Иван' }) }, TOKEN);
  const r = verifyInitData(initData, TOKEN, 3600);
  expect(r.ok).toBe(true);
  expect(r.user?.id).toBe(42);
});

it('rejects a tampered hash', () => {
  const initData = sign({ user: JSON.stringify({ id: 42 }) }, TOKEN).replace(/hash=[a-f0-9]+/, 'hash=deadbeef');
  expect(verifyInitData(initData, TOKEN, 3600).ok).toBe(false);
});

it('rejects stale auth_date past ttl', () => {
  const old = String(Math.floor(Date.now() / 1000) - 7200);
  const initData = sign({ auth_date: old, user: JSON.stringify({ id: 42 }) }, TOKEN);
  expect(verifyInitData(initData, TOKEN, 3600).ok).toBe(false);
});

it('rejects a foreign token', () => {
  const initData = sign({ user: JSON.stringify({ id: 42 }) }, TOKEN);
  expect(verifyInitData(initData, 'other:token', 3600).ok).toBe(false);
});
