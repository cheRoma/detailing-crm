'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { InvoiceBuyerRequisites } from '@/lib/invoices';
import { DRAFT_COOKIE, DRAFT_FORMS, DRAFT_TTL_SECONDS, parseDraft, type ClientDraft, type ClientDraftForm } from './draft';

const FIELDS = [
  'companyLegalName',
  'companyInn',
  'companyKpp',
  'companyLegalAddress',
] as const satisfies ReadonlyArray<keyof InvoiceBuyerRequisites>;

/**
 * The buyer side of a company's счёт-requisites — four fields, no bank of its own (a buyer is billed,
 * never paid from, so `CreateClientDto` never grew `companyBank*` columns the way `Org` did). One
 * `PATCH /clients/:id` per submit, same reasoning as `settings/actions.ts`'s `updateStudioRequisites`:
 * `CreateClientDto`'s validators on these four are the identical strict-LENGTH kind (ИНН 10/12, КПП 9),
 * and firing them per keystroke/blur would wall Славик off mid-digit exactly the same way.
 *
 * Redirects back to the SAME drawer (`?peek=<id>`) on failure, carrying the server's own sentence in
 * `?error=` — the identical shape `invoices/actions.ts`'s `run()` uses for the invoice card, aimed at a
 * drawer instead of a dedicated page because this client base has no `/clients/[id]` route of its own
 * (see `client-drawer.tsx`'s own comment: the drawer IS the card).
 *
 * REVIEW FIX: same wall as `updateStudioRequisites` hit, on four fields instead of nine — a refused
 * submit used to lose everything he had just typed, because `redirect()`'s fresh GET has nothing of
 * this action's FormData riding along with it and the drawer fell back to `getClientDetail()`'s
 * LAST-SAVED values. Fixed the same way, without client JS: a short-lived, httpOnly cookie carries the
 * refused values (plus `clientId`, see `DRAFT_COOKIE`'s own comment) across the redirect;
 * `client-drawer.tsx` reads it back for `defaultValue` — ONLY when its own `error` prop is set AND the
 * stash's `clientId` matches, see that file's comment — when its own `client.id` matches. A successful
 * save clears it immediately, same reasoning as the studio form.
 *
 * SECOND REVIEW FIX: `cookies().delete(DRAFT_COOKIE)` below used to pass a bare name, which deletes a
 * cookie at `Path=/` — never the one `set()` actually wrote at `path: '/clients'`. That, stacked on the
 * drawer reading the stash unconditionally (the FIRST fix, now closed in `client-drawer.tsx`), meant a
 * refusal on company A, followed by leaving the drawer and coming back later with a CLEAN url, still
 * showed company A's REFUSED values with no error banner — the same non-fact class as «оплачено 0 ₽»
 * on an unbilled счёт, just on a different screen. `delete()` now names the matching `path`.
 */
export async function updateClientRequisites(clientId: string, formData: FormData): Promise<void> {
  const payload: Partial<InvoiceBuyerRequisites> = {};
  for (const field of FIELDS) {
    const raw = formData.get(field);
    payload[field] = typeof raw === 'string' ? raw : null;
  }

  try {
    await apiSend(`/clients/${clientId}`, 'PATCH', payload);
  } catch (e) {
    if (e instanceof ApiError) {
      await stashFailure(clientId, 'requisites', payload as Record<string, string | null>, e.message, cameFromError(formData));
      redirect(drawerHref(clientId, formData, e.message));
    }
    throw e;
  }

  const otherFailure = await settleOwnFailure(clientId, 'requisites', true, cameFromError(formData));
  revalidatePath('/clients');
  // Any open счёт for this company reads its buyer-side `print.missing` off THIS record — a save here
  // can turn that warning off (or back on, for a field just cleared).
  revalidatePath('/invoices');
  // THIRD REVIEW FIX — back to a CLEAN drawer url. `revalidatePath` re-renders whatever url the
  // browser is on, and after a refusal that url still carries `?error=`: fix the ИНН, save
  // successfully, and the banner stayed up over the values that had just been written. A screen
  // saying «не сохранилось» about a save that happened is the same class of lie as «оплачено 0 ₽» on
  // an unbilled счёт — it is simply the polite direction of it.
  redirect(drawerHref(clientId, formData, otherFailure ?? undefined));
}

/**
 * Записать отказ формы, НЕ ТРОГАЯ отказ соседней.
 *
 * Раньше запись была безусловной, и порядок «сломал телефон → сломал ИНН» терял набранный телефон:
 * второй отказ затирал первый черновик целиком. Теперь ключ на форму, а `activeForm` называет тот
 * отказ, который показывает баннер.
 */
async function stashFailure(
  clientId: string,
  form: ClientDraftForm,
  values: Record<string, string | null>,
  message: string,
  /**
   * Тот же гейт, что у `settleOwnFailure`, и по той же причине: уход из карточки отменяет отказ.
   * Без него прежний, брошенный черновик подхватывался бы новым отказом и всплывал позже — с
   * чёрного хода, в обход правила «черновик виден только там, где виден его баннер».
   */
  cameFromError: boolean,
): Promise<void> {
  const jar = await cookies();
  const prev = cameFromError ? parseDraft(jar.get(DRAFT_COOKIE)?.value, clientId) : null;
  const draft: ClientDraft = {
    clientId,
    activeForm: form,
    forms: { ...(prev?.forms ?? {}), [form]: { values, message } },
  };

  jar.set(DRAFT_COOKIE, JSON.stringify(shrinkToFit(draft)), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/clients',
    maxAge: DRAFT_TTL_SECONDS,
  });
}

/**
 * Убрать СВОЙ отказ после удачного сохранения и вернуть чужой, если он есть.
 *
 * Удалять куку целиком было слишком грубо: у юрлица обе формы на экране, и порядок «телефон
 * отвергли → плюнул, поправил реквизиты → сохранил» стирал и черновик телефона, и баннер о нём.
 * Человек остаётся перед формой, где номер тихо вернулся к прежнему, и без единого слова о том, что
 * его правка не прошла.
 */
async function settleOwnFailure(
  clientId: string,
  form: ClientDraftForm,
  /**
   * Показывался ли отказ на том кадре, с которого отправили эту форму.
   *
   * Правило: уход из карточки отменяет отказ. Оно закреплено в drawer'е — черновик всплывает ТОЛЬКО
   * на рендере, где виден его баннер, — и перенос чужого отказа не должен вносить его с чёрного
   * хода: закрыл карточку, вернулся по чистому адресу, удачно сохранил сведения, и брошенная ошибка
   * про ИНН всплыла бы обратно.
   *
   * ЧЕСТНО: воспроизвести это не удалось. Ревью назвало сценарий, я написал под него тест — и тест
   * зеленел с этой проверкой и без неё, на чистом сервере, вплоть до печати итогового адреса из
   * самого теста. Тест, который не может упасть, заявляет покрытие, которого нет, поэтому он удалён,
   * а проверка оставлена: она стоит одно скрытое поле и выражает правило прямо, вместо того чтобы
   * полагаться на то, что до неё почему-то не доходит. Если кто-то однажды поймает этот путь живьём
   * — здесь уже стоит замок, а не догадка.
   */
  cameFromError = false,
  /**
   * Ложь, когда соседней формы после этого сохранения на экране НЕ БУДЕТ. Такое бывает ровно один
   * раз: сведения сохранили со сменой типа на физлицо, а секция реквизитов рисуется только у юрлиц.
   * Пронести её ошибку туда значило бы оставить человека с баннером про ИНН и без формы, где этот
   * ИНН можно поправить, — тупик, из которого не выйти иначе как правкой адреса руками.
   */
  otherFormStillVisible = true,
): Promise<string | null> {
  const jar = await cookies();
  const prev = cameFromError ? parseDraft(jar.get(DRAFT_COOKIE)?.value, clientId) : null;
  const other = prev && otherFormStillVisible
    ? DRAFT_FORMS.filter((f) => f !== form).find((f) => prev.forms[f])
    : undefined;

  if (prev && other) {
    const kept: ClientDraft = { clientId, activeForm: other, forms: { [other]: prev.forms[other]! } };
    jar.set(DRAFT_COOKIE, JSON.stringify(kept), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/clients',
      maxAge: DRAFT_TTL_SECONDS,
    });
    return prev.forms[other]!.message;
  }

  // `path` ОБЯЗАН совпадать с тем, что в `set()` — иначе кука не удаляется вовсе (эта ошибка в этом
  // же файле уже была, см. SECOND REVIEW FIX выше).
  jar.delete({ name: DRAFT_COOKIE, path: '/clients' });
  return null;
}

/**
 * Запас до браузерного лимита ~4096 на имя+значение куки.
 *
 * Меряем ПОСЛЕ `encodeURIComponent` — именно так значение уезжает в `Set-Cookie`, и кириллица в нём
 * весит по три символа на байт. Это стоило одного круга: посчитав байты UTF-8, я решил, что
 * предельные реквизиты (1681 байт) влезают, — а они не влезают, потому что в кодированном виде это
 * 4713. Измерено на живом браузере, с перезагрузкой страницы: черновик на 3590 переживает её,
 * на 4713 — исчезает. Проверка БЕЗ перезагрузки этого не видит: поля неуправляемые, браузер держит
 * напечатанное сам, и экран показывает «черновик вернулся» даже когда куку выбросили.
 */
const COOKIE_BUDGET = 3800;

function draftFits(draft: ClientDraft): boolean {
  return encodeURIComponent(JSON.stringify(draft)).length <= COOKIE_BUDGET;
}

/**
 * Ужимает черновик, пока он ГАРАНТИРОВАННО не влезет в куку.
 *
 * Проверять один раз и жертвовать одним полем мало: рядом может лежать отказ второй формы, и после
 * одной жертвы черновик всё ещё не влезал бы. Кука, которая не влезла, не ставится ВООБЩЕ — то есть
 * отказ теряет весь ввод молча, ровно то, ради чего черновик и существует.
 *
 * Порядок жертв — от наименее нужного к самому нужному:
 *   1. чужой отказ: он всё равно не рисуется, пока показан этот;
 *   2. самые длинные поля активной формы;
 *   3. в самом конце остаётся одно сообщение — баннер хотя бы скажет, ЧТО не так.
 */
function shrinkToFit(draft: ClientDraft): ClientDraft {
  if (draftFits(draft)) return draft;

  const active = draft.forms[draft.activeForm];
  if (!active) return draft;

  let shrunk: ClientDraft = { ...draft, forms: { [draft.activeForm]: active } };
  if (draftFits(shrunk)) return shrunk;

  const values: Record<string, string | null> = { ...active.values };
  const longestFirst = Object.keys(values).sort((a, b) => (values[b]?.length ?? 0) - (values[a]?.length ?? 0));
  for (const key of longestFirst) {
    if (!values[key]) continue;
    values[key] = null;
    shrunk = { ...draft, forms: { [draft.activeForm]: { values: { ...values }, message: active.message } } };
    if (draftFits(shrunk)) return shrunk;
  }

  return { ...draft, forms: { [draft.activeForm]: { values: {}, message: active.message } } };
}

/** Отправляли ли форму с кадра, на котором был виден отказ. Пишет скрытое поле в `client-drawer.tsx`. */
function cameFromError(formData: FormData): boolean {
  return formData.get('fromError') === '1';
}

/**
 * Куда вернуться после сохранения или отказа.
 *
 * Собирается ЗДЕСЬ из двух известных параметров, а не берётся из формы целиком: `returnQ` приходит
 * из браузера, и доверять ему как адресу означало бы открытый редирект. Список параметров у
 * `/clients` закрытый (`q`, `peek`, `error` — см. `page.tsx`), поэтому пересборка по именам
 * безопасна по построению.
 *
 * `q` тащим за собой, потому что админ ищет человека, открывает карточку из результатов поиска и
 * правит её. Жёсткий `/clients?peek=` возвращал бы его к неотфильтрованному списку — поиск
 * испарялся бы ровно в тот момент, когда он им пользуется.
 */
function drawerHref(clientId: string, formData: FormData, error?: string): string {
  const p = new URLSearchParams();
  const q = formData.get('returnQ');
  if (typeof q === 'string' && q.trim()) p.set('q', q.trim());
  p.set('peek', clientId);
  if (error) p.set('error', error);
  return `/clients?${p.toString()}`;
}

/** Поля, которые правит форма основных сведений. `source` сюда НЕ входит — см. ниже. */
const BASIC_FIELDS = ['name', 'phone', 'contactPerson', 'notes'] as const;

/**
 * Основные сведения о клиенте: имя, телефон, тип, контактное лицо, заметка.
 *
 * Жалоба, с которой всё началось: «нового завести могу, имеющегося отредактировать — нет».
 * `PATCH /clients/:id` принимал всё это с самого начала (`UpdateClientDto` даже расписывает, как
 * чинить старые записи с непарсящимся телефоном) — не было только формы.
 *
 * Узор ровно тот же, что у `updateClientRequisites` выше, и по той же причине: отказ здесь такой же
 * жёсткий (телефон обязан быть `+7XXXXXXXXXX`, а занятый чужим отдаёт 409), а `redirect()` уносит с
 * собой всё, что человек успел напечатать. Черновик в куке возвращает ввод; `form: 'basics'` не даёт
 * ему просочиться в форму реквизитов, которая рисуется на том же экране.
 *
 * `source` не редактируется НИГДЕ. Это происхождение записи (`yclients` у 1138 импортированных), а
 * не поле про клиента: дать его править — значит дать стереть знание о том, откуда взялась запись.
 *
 * Пустой телефон отправляется как `''`, а не пропускается: у клиента, чей номер не проходит
 * валидацию, это единственный путь починки — сервис нормализует пустое в NULL. Пропуск поля означал
 * бы «не трогать», и старая ложь осталась бы жить в `tel:`-ссылке карточки.
 */
export async function updateClientBasics(clientId: string, formData: FormData): Promise<void> {
  const payload: Record<string, string | null> = {};
  for (const field of BASIC_FIELDS) {
    const raw = formData.get(field);
    payload[field] = typeof raw === 'string' ? raw.trim() : null;
  }
  const type = formData.get('type');
  if (type === 'INDIVIDUAL' || type === 'COMPANY') payload.type = type;

  /**
   * НЕТРОНУТЫЙ телефон не отправляется вовсе, и это не оптимизация.
   *
   * У части клиентов телефон не проходит нынешнюю валидацию — 1138 записей приехали импортом из
   * YClients, и `UpdateClientDto` прямо описывает путь: «пропусти `phone` — колонка не тронута, и
   * переименование такого клиента просто работает». Форма, которая ВСЕГДА кладёт телефон в запрос,
   * этот путь закрывает: сменить имя нельзя, пока не сотрёшь номер, а стирать его человек не
   * собирался и, скорее всего, не имеет права.
   *
   * Сравниваем с тем, что было ЗАГРУЖЕНО (скрытое поле), а не с черновиком: черновик — это то, что
   * человек напечатал и что отвергли, и сверяться с ним значило бы считать неизменившимся то, что он
   * как раз менял.
   */
  /**
   * Черновик — это ВСЁ, что человек видел в форме, включая нетронутый телефон. Payload — только то,
   * что уезжает в API. Разделять обязательно: иначе отказ по ЧУЖОЙ причине (пустое имя, например)
   * возвращал бы форму с пустым телефоном — ведь из payload он к тому моменту уже вынут, — и
   * следующее сохранение стёрло бы номер, которого никто не менял. Потеря данных без единого слова.
   */
  const draftValues: Record<string, string | null> = { ...payload };
  // Another tab can now edit the same note from a booking or order.
  const notesWas = formData.get('notesWas');
  if (typeof notesWas === 'string' && payload.notes === notesWas.trim()) {
    delete payload.notes;
    delete draftValues.notes;
  }

  const phoneWas = formData.get('phoneWas');
  if (typeof phoneWas === 'string' && payload.phone === phoneWas.trim()) {
    delete payload.phone;
  }

  try {
    await apiSend(`/clients/${clientId}`, 'PATCH', payload);
  } catch (e) {
    if (e instanceof ApiError) {
      const message = humanizeClientError(e);
      await stashFailure(clientId, 'basics', draftValues, message, cameFromError(formData));
      redirect(drawerHref(clientId, formData, message));
    }
    throw e;
  }

  // Секция реквизитов есть только у юрлица (`client-drawer.tsx` рисует её по `client.type`).
  // Сохранили как физлицо — её больше нет, и нести туда её ошибку некуда.
  const otherFailure = await settleOwnFailure(clientId, 'basics', payload.type !== 'INDIVIDUAL', cameFromError(formData));
  revalidatePath('/clients');
  revalidatePath('/calendar');
  revalidatePath('/orders/[orderId]', 'page');
  // Имя клиента печатается на счёте юрлицу — счёт читает его с этой же записи.
  revalidatePath('/invoices');
  // Чистый url — см. тот же комментарий у `updateClientRequisites`. Без него `?error=` переживает
  // удачное сохранение и баннер врёт поверх записанных значений.
  redirect(drawerHref(clientId, formData, otherFailure ?? undefined));
}

/**
 * 409 от `PATCH /clients/:id` означает ровно одно: телефон занят другим клиентом
 * (`@@unique([orgId, phone])`). Сервер отвечает про уникальный индекс, а у стойки стоит человек,
 * который просто вписал номер, — ему нужно предложение, а не диагноз базы.
 */
function humanizeClientError(e: ApiError): string {
  if (e.status === 409) return 'Такой телефон уже записан за другим клиентом. Проверьте номер.';
  return e.message;
}
