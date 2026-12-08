/**
 * What to tell a person when a server action never came back with an answer.
 *
 * A server action that RETURNS `{ error }` is a refusal the API made on purpose — that path is
 * `messages.ts`. This module is the other one: the call itself threw. Until 19.11 nothing caught it,
 * the throw climbed to the root, and the studio got Next's built-in English «This page couldn't load»
 * over the whole screen, losing whatever was typed in the open sheet. Slava saw it «often»; the server
 * logs were clean every time, because the failure lives in the browser.
 *
 * Three causes, three different instructions:
 *   · offline — the request did not get through (Wi-Fi blinked, the tab woke from sleep). It MAY have
 *     reached the server before the line dropped, so the honest advice is «check, then repeat»: a blind
 *     repeat is a second payment or a second booking.
 *   · stale — the tab was opened before a deploy and calls an action id the new build no longer has.
 *     Next refuses BEFORE running anything (`UnrecognizedActionError`), so repeating after a reload is
 *     safe, and the only cure IS a reload.
 *   · server — anything else: the action crashed on the server or a proxy answered with a page instead
 *     of a component stream. Same advice as offline: something may already be written.
 *
 * Pure on purpose (no `next/navigation` import): the classification is checked without a browser in
 * `e2e/action-failure.spec.ts`, the same way as the money parser.
 */

export type ActionFailureKind = 'offline' | 'stale' | 'server';

/** Browser wording for «fetch never got a response»: Chrome/Yandex, Safari, Firefox. */
const OFFLINE = /failed to fetch|load failed|networkerror|network error|network request failed/i;

/** `UnrecognizedActionError` text — kept as a fallback for when the class name does not survive. */
const STALE = /server action .* was not found on the server|failed to find server action/i;

export function actionFailureKind(err: unknown): ActionFailureKind {
  if (err && typeof err === 'object') {
    const name = (err as { name?: unknown }).name;
    const raw = (err as { message?: unknown }).message;
    const message = typeof raw === 'string' ? raw : '';
    if (name === 'UnrecognizedActionError' || STALE.test(message)) return 'stale';
    if (name === 'TypeError' && OFFLINE.test(message)) return 'offline';
    if (OFFLINE.test(message)) return 'offline';
  }
  return 'server';
}

export const ACTION_FAILURE_MESSAGES: Record<ActionFailureKind, string> = {
  offline:
    'Нет связи с сервером — действие могло не дойти. Проверьте, сохранилось ли оно, и только потом повторяйте.',
  stale: 'CRM обновилась, пока страница была открыта. Обновите страницу (F5) и повторите — до сервера ничего не дошло.',
  server:
    'Сервер не ответил как надо. Проверьте, сохранилось ли действие, и только потом повторяйте.',
};

export function actionFailureMessage(err: unknown): string {
  return ACTION_FAILURE_MESSAGES[actionFailureKind(err)];
}
