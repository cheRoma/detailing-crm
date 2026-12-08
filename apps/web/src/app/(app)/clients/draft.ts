/**
 * Split out of `actions.ts` for the same reason `settings/draft.ts` exists — a `'use server'` file may
 * export ONLY async functions, so the cookie name/shape both `actions.ts` (the writer) and
 * `client-drawer.tsx` (the reader) need cannot live there. See `actions.ts`'s long comment on
 * `updateClientRequisites` for the review fix this belongs to.
 *
 * `clientId` rides inside the stash (unlike the studio's — one org, one form) because this drawer
 * opens on a DIFFERENT client every time: without it, a refusal on company A's four fields would bleed
 * into company B's empty ones the moment an admin closed A and peeked at B inside the same TTL window.
 * `client-drawer.tsx` checks the id back out before trusting the stash at all.
 *
 * ОДНА ЗАПИСЬ НА ФОРМУ, а не одна на обе. Drawer юрлица показывает две формы сразу, и пока черновик
 * был один, второй отказ затирал первый: человек ломает телефон, потом ломает ИНН — и набранный
 * телефон исчезает, хотя его никто не сохранял. Ключ на форму закрывает это по построению.
 *
 * Сообщение хранится РЯДОМ со значениями, а не только в `?error=`, потому что при двух отказах
 * подряд адрес несёт лишь последний. `activeForm` называет тот отказ, который показан сейчас: drawer
 * рисует черновик ровно одной формы — той, о которой говорит баннер. Значения без объясняющей их
 * ошибки не показываются никогда: именно так выглядел «призрак», которого этот механизм уже ловил.
 */
export const DRAFT_COOKIE = 'crm_client_requisites_draft';

export const DRAFT_TTL_SECONDS = 300;

export type ClientDraftForm = 'basics' | 'requisites';

export const DRAFT_FORMS: readonly ClientDraftForm[] = ['basics', 'requisites'];

export interface ClientDraftEntry {
  /** Что человек отправил и что отвергли — вербатим. */
  values: Record<string, string | null>;
  /** Предложение сервера (или наше, если оно понятнее), уже человеческим языком. */
  message: string;
}

export interface ClientDraft {
  clientId: string;
  /** Чей отказ показан сейчас. Только его черновик drawer и рисует. */
  activeForm: ClientDraftForm;
  forms: Partial<Record<ClientDraftForm, ClientDraftEntry>>;
}

/**
 * Разбор куки, который НЕ ВЕРИТ ей на слово.
 *
 * Имя куки не менялось между версиями, поэтому в момент выката в браузере может лежать черновик
 * прежней формы — с другими полями или вовсе без них. Такой возвращается как `null`: пусть лучше
 * исчезнет один набранный текст, чем интерфейс начнёт показывать поля, которых не понимает.
 */
export function parseDraft(raw: string | undefined, clientId: string): ClientDraft | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<ClientDraft>;
    if (p.clientId !== clientId) return null;
    if (!p.activeForm || !DRAFT_FORMS.includes(p.activeForm)) return null;
    if (!p.forms || typeof p.forms !== 'object') return null;
    const active = p.forms[p.activeForm];
    if (!active || typeof active.message !== 'string' || typeof active.values !== 'object') return null;
    return { clientId, activeForm: p.activeForm, forms: p.forms };
  } catch {
    return null;
  }
}
