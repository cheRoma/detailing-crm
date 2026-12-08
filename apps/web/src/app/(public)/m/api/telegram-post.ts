import { publicPost, ZAPIS_SLUG } from '@/lib/public-api';

const headers = { 'Cache-Control': 'private, no-store' };

export async function telegramPost(req: Request, endpoint: 'telegram-contact' | 'telegram-online-bookings') {
  const initData = req.headers.get('x-telegram-init-data');
  if (!initData) return Response.json({ message: 'Telegram authorization required' }, { status: 401, headers });

  const body = endpoint === 'telegram-contact' ? {} : await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ message: 'Пустой запрос' }, { status: 400, headers });

  try {
    const attemptKey = endpoint === 'telegram-online-bookings' ? req.headers.get('idempotency-key') ?? undefined : undefined;
    const res = await publicPost(`/public/${ZAPIS_SLUG}/${endpoint}`, body, initData, attemptKey);
    return Response.json(await res.json(), { status: res.status, headers });
  } catch {
    return Response.json({ message: 'Нет связи со студией' }, { status: 502, headers });
  }
}
