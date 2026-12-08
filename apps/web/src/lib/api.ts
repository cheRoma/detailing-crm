import 'server-only';
import { redirect } from 'next/navigation';
import { visitorHeaders } from './client-ip';
import { translate } from './messages';
import { readAccessToken } from './session';

/**
 * The only door to the API, and it only opens from the server. The browser never holds a token.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The API's machine code, when it sent one — for a screen that must REACT to a refusal, not just show it. */
    readonly code?: string,
    /** The API's own (untranslated) text, for a caller that needs a detail out of it. */
    readonly detail?: string,
    /**
     * Machine-readable facts the API put next to `code` (e.g. `materialId` of the item a count refusal is
     * about). Read these, not names parsed out of `detail`: two items may share a name.
     */
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const API_URL = process.env.API_URL ?? 'http://localhost:3001';

/**
 * Nest answers `{ statusCode, message: string | string[], code? }`. Those messages are the product:
 * «The work changed after the client agreed to it. Create an ADDENDUM act before delivery.» is the
 * whole point of the act. Collapsing it into "Ошибка 400" would throw away the feature.
 *
 * `code` is the throwing module's machine code (see `messages.ts`), translated first; framework text
 * without one falls back to the by-text dictionary. A `string[]` body is always `class-validator`'s —
 * those never carry a `code` — so it is translated by text, one entry at a time.
 */
async function readError(res: Response): Promise<string> {
  return (await readErrorBody(res)).text;
}

async function readErrorBody(
  res: Response,
): Promise<{ text: string; code?: string; detail?: string; extra?: Record<string, unknown> }> {
  const body = await res.json().catch(() => null);
  const message = (body as { message?: unknown } | null)?.message;
  const raw = (body as { code?: unknown } | null)?.code;
  const code = typeof raw === 'string' ? raw : undefined;
  // Translated here, once, at the only place an API error becomes text a person reads.
  if (Array.isArray(message)) return { text: message.map((m) => translate(m)).join('. ') };
  if (typeof message === 'string') {
    const STANDARD = new Set(['statusCode', 'message', 'code', 'error']);
    const rest = Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([k]) => !STANDARD.has(k)));
    const extra = Object.keys(rest).length > 0 ? rest : undefined;
    return { text: translate(message, code), code, detail: message, extra };
  }
  return { text: `Запрос не прошёл (${res.status})` };
}

async function request(path: string, init: RequestInit): Promise<Response> {
  const token = await readAccessToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    // An admin screen must never show a cached act: a stale «согласие устарело» banner is a lie.
    cache: 'no-store',
  });

  // Middleware refreshes before a page renders, so a 401 here means the session died mid-action.
  if (res.status === 401) redirect('/login?expired=1');
  if (!res.ok) {
    const e = await readErrorBody(res);
    throw new ApiError(res.status, e.text, e.code, e.detail, e.extra);
  }
  return res;
}

export async function apiGet<T>(path: string): Promise<T> {
  return (await request(path, { method: 'GET' })).json() as Promise<T>;
}

/**
 * `idempotencyKey` — для АДДИТИВНЫХ маршрутов, где слепой повтор был бы новой работой (дописывание в
 * заказ). Ключ рождает вызывающий, один на попытку человека, и шлёт ТОТ ЖЕ при повторе этой попытки;
 * сервер тогда отвечает снова, ничего не дописывая. Без ключа — поведение прежнее.
 */
export async function apiSend<T>(
  path: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
  opts?: { idempotencyKey?: string },
): Promise<T> {
  const headers: Record<string, string> = {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
  };
  const res = await request(path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (res.status === 204 ? undefined : await res.json().catch(() => undefined)) as T;
}

/**
 * HTML вместо JSON — единственный такой ответ в системе: печатная страница акта приходит от API уже
 * готовым документом (см. `orders/[orderId]/act/print/route.ts`).
 *
 * Заголовки отдаются вместе с телом намеренно: у документа своя защита (CSP `script-src 'none'`,
 * `nosniff`, `no-referrer`), и прокси обязан донести ЕЁ, а не сочинить вторую копию политики —
 * разошедшиеся копии CSP хуже одной (поднято Codex на ревью).
 *
 * Ошибки не глотаются: `request()` бросает `ApiError` на любой не-2xx, и 404 на чужой акт должен
 * доехать до браузера как 404 — вызывающий ловит и переводит его в ответ, а не в 500.
 */
export async function apiGetHtml(path: string): Promise<{ html: string; headers: Headers }> {
  const res = await request(path, { method: 'GET' });
  return { html: await res.text(), headers: res.headers };
}

/**
 * Сырой ответ API — для маршрутов, которые ПЕРЕНОСЯТ байты, а не разбирают их.
 *
 * НЕ через `request()`: тот бросает `ApiError` на любом не-2xx, и вызывающий не успевает посмотреть
 * на `ok`. Для релея это означало бы, что удалённая или чужая картинка превращается в 500 вместо
 * честного 404 — ошибка сервера там, где на самом деле «нет такого».
 *
 * 401 остаётся особым и здесь: сессия умерла посреди действия, и место человеку — на входе, а не в
 * пустой картинке.
 */
export async function apiGetRaw(path: string): Promise<Response> {
  const token = await readAccessToken();
  const res = await fetch(`${API_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  });
  if (res.status === 401) redirect('/login?expired=1');
  return res;
}

/** Multipart passes through this server. See the plan: for 100 MB video this is a known cost. */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  return (await request(path, { method: 'POST', body: form })).json() as Promise<T>;
}

/**
 * Unauthenticated: the login call is the one request that has no token to carry. It carries the
 * visitor's address instead — the API limits password guessing by it (a 429 arrives as text through
 * `readError`, like any other refusal).
 */
export async function apiLogin(phone: string, password: string): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await visitorHeaders()) },
    body: JSON.stringify({ phone, password }),
    cache: 'no-store',
  });
  if (!res.ok) throw new ApiError(res.status, res.status === 401 ? 'Неверный телефон или пароль' : await readError(res));
  return res.json();
}
