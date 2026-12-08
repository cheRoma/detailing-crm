import { NextRequest } from 'next/server';
import { ApiError, apiGetHtml } from '@/lib/api';

/**
 * Печатная страница акта, отданная браузеру как есть.
 *
 * Route handler, а не React-страница: документ приходит от API готовым HTML — целиком, вместе со
 * своим `<head>` и печатными стилями, — и оборачивать его в каркас приложения было бы и невозможно,
 * и вредно: на бумагу должен уйти ровно тот лист, который клиент видит по ссылке.
 *
 * Почему не ссылка прямо на публичный `/public/acts/<token>`, как было в первой версии: тот маршрут
 * пишет `AcceptanceActView` — улику «клиент открыл документ». Админ, распечатавший бумагу за
 * стойкой, отвечал бы этой записью за клиента (поднято Codex на ревью). Здесь ходит авторизованный
 * `GET /acts/:id/print`, который ничего не записывает.
 *
 * Токен сессии живёт в куке веба, а API читает `Authorization` — поэтому запрос уходит отсюда, с
 * сервера, а не из браузера по прямой ссылке.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ orderId: string }> }) {
  await ctx.params; // маршрут вложен в заказ ради читаемого адреса; сам акт адресуется id ниже
  const actId = req.nextUrl.searchParams.get('actId');
  if (!actId) return new Response('Не указан акт', { status: 400 });

  let html: string;
  let apiHeaders: Headers;
  try {
    ({ html, headers: apiHeaders } = await apiGetHtml(`/acts/${encodeURIComponent(actId)}/print`));
  } catch (e) {
    // Чужой акт для этого сотрудника не существует, и браузер должен услышать именно это. Без
    // перехвата `ApiError` отказ доступа превратился бы в 500 — «у нас сломалось» вместо «вам нельзя»
    // (поднято Codex на ревью).
    if (e instanceof ApiError) return new Response('Акт недоступен', { status: e.status });
    throw e;
  }

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    // Документ печатают здесь и сейчас; закешированная копия — это распечатка вчерашней версии.
    'Cache-Control': 'no-store',
  });
  // Защита документа переносится ОТ API, а не переписывается здесь: вторая копия CSP — это два
  // разных обещания об одной странице, и однажды они разойдутся.
  for (const name of ['content-security-policy', 'x-content-type-options', 'referrer-policy']) {
    const value = apiHeaders.get(name);
    if (value) headers.set(name, value);
  }

  return new Response(html, { headers });
}
