'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { InvoiceIssuerRequisites } from '@/lib/invoices';
import { DRAFT_COOKIE, DRAFT_TTL_SECONDS } from './draft';

const FIELDS = [
  'legalName',
  'inn',
  'kpp',
  'ogrn',
  'legalAddress',
  'bankName',
  'bankAccount',
  'bankBik',
  'bankCorrAccount',
  'directorName',
] as const satisfies ReadonlyArray<keyof InvoiceIssuerRequisites>;

/**
 * The whole nine-field form, in ONE `PATCH /settings`, on submit — never per-field. `StudioRequisitesDto`
 * (`apps/api/.../studio-requisites.dto.ts`) validates strict LENGTHS (ИНН 10/12, КПП/БИК 9, счета 20
 * digits) — firing that on blur would reject a half-typed «77012» the moment Славик tabs off ИНН, and
 * he fills this form in gradually, over more than one sitting. A plain `<form action={...}>` submit is
 * what keeps this to one round trip, fired only when he presses «Сохранить».
 *
 * Every one of the nine rides along on every submit, even the ones he left untouched — that is not a
 * silent wipe. `StudioRequisitesDto`'s `blankToNull` turns an empty box into `null`, and
 * `SettingsService#update` writes it straight to `Org` inside one `$transaction`; a field that already
 * held nothing stays holding nothing (Prisma writing `null` over `null` is a no-op), and a field the
 * owner DID fill in earlier keeps it because its `<input>` was pre-filled from `getStudioRequisites()` —
 * he'd have to actually clear the box to erase it. That is exactly the partial save this screen exists
 * for: two fields in today, seven more next week, never all nine at once.
 *
 * Completeness (which of the nine a счёт actually NEEDS before it can be sent) is not this form's
 * concern and never re-derives `missingRequisites()`'s own list — that stays server-side, read by the
 * invoice card/print page off `print.missing`. This form only ever says "here is what you saved."
 *
 * REVIEW FIX: a refused submit used to lose every field but the one named in the error. `redirect()`
 * throws a brand-new GET at `/settings?error=…`, and nothing about the FormData this action received
 * survives that on its own — the page's next render fell back to `getStudioRequisites()`'s LAST-SAVED
 * values, so Славик's fresh nine keystrokes (eight of them fine) vanished under the one banner telling
 * him to fix the ninth. That is exactly the wall «сабмит, не blur» was written to keep him away from,
 * arriving through the redirect instead of a blur handler.
 *
 * Fixed without client JS (`useActionState` would need `'use client'` on a form this task deliberately
 * kept server-rendered): on a refusal, what he typed is stashed in a short-lived, httpOnly cookie before
 * the redirect fires, and `settings/page.tsx` reads it back — ONLY when `?error=` is on the URL, see
 * that file's own comment — and uses it in place of `getStudioRequisites()` for every `defaultValue`.
 * A SUCCESSFUL save clears the cookie right away — the instant the values are real, on `Org`, that
 * stash is not just stale, it is wrong.
 *
 * SECOND REVIEW FIX: `cookies().delete(DRAFT_COOKIE)` below used to pass a bare name. A `Set-Cookie`
 * with no `path` defaults to `Path=/` — it CANNOT clear a cookie that was `set()` with `path: '/settings'`
 * (below), because the two are different cookies to the browser despite sharing a name; the delete
 * silently no-opped and the stash outlived every successful save. Combined with the page reading it
 * unconditionally (the FIRST review fix, now also closed — see `page.tsx`), a refusal followed by a
 * correction and a real save kept showing the REFUSED value, with no error banner, for the rest of the
 * TTL: a screen asserting a fact the database had already contradicted. `delete()` now names the same
 * `path` `set()` used, so it targets the actual cookie instead of a phantom one at `/`.
 */
export async function updateStudioRequisites(formData: FormData): Promise<void> {
  const payload: Partial<InvoiceIssuerRequisites> = {};
  for (const field of FIELDS) {
    const raw = formData.get(field);
    payload[field] = typeof raw === 'string' ? raw : null;
  }

  try {
    await apiSend('/settings', 'PATCH', payload);
  } catch (e) {
    if (e instanceof ApiError) {
      (await cookies()).set(DRAFT_COOKIE, JSON.stringify(payload), {
        httpOnly: true,
        sameSite: 'lax',
        path: '/settings',
        maxAge: DRAFT_TTL_SECONDS,
      });
      redirect(`/settings?error=${encodeURIComponent(e.message)}`);
    }
    throw e;
  }

  // Saved for real — a stash from an EARLIER refusal is not merely superseded now, it is actively
  // wrong (it would show pre-save values over post-save ones on a stray reload inside the TTL window).
  // `path` MUST match the one `set()` used above — a bare name deletes a cookie at `Path=/`, a
  // different cookie from the one actually on the browser.
  (await cookies()).delete({ name: DRAFT_COOKIE, path: '/settings' });
  revalidatePath('/settings');
  // Every open счёт's «Счёт нельзя будет выставить» banner reads `print.missing`, built from these same
  // nine columns — a save here can turn that warning off (or on, for a field just cleared to blank).
  revalidatePath('/invoices');
}

/**
 * Режим склада. Галочка «вести учёт» включена ⇒ ACCOUNTING, снята ⇒ SHELF. Отказ API — тем же путём,
 * что у реквизитов: текстом на странице. Черновик тут не нужен — поле одно, и его видно.
 */
export async function updateStockMode(formData: FormData): Promise<void> {
  try {
    await apiSend('/settings', 'PATCH', { stockMode: formData.get('accounting') === 'on' ? 'ACCOUNTING' : 'SHELF' });
  } catch (e) {
    if (e instanceof ApiError) redirect(`/settings?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath('/settings');
  revalidatePath('/stock');
  revalidatePath('/stock/buy');
}

const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

/**
 * Рабочие дни и часы работы студии — клиентские двери записи (/zapis, Mini App, бот) не предлагают остальное.
 * Дни — галочки `day`, часы — минуты от полуночи из двух select. Отказ API (в т.ч. «ни одного дня» и «открытие
 * не раньше закрытия») — текстом на странице, как у соседних форм; форма из семи галочек и двух списков
 * перерисуется из сохранённого, набранного терять нечего.
 */
export async function updateStudioHours(formData: FormData): Promise<void> {
  const workDays = formData.getAll('day').filter((d): d is (typeof WEEKDAYS)[number] => WEEKDAYS.includes(d as never));
  // The API refuses an empty set too, but with a field name in its text; say it in words here.
  if (workDays.length === 0) redirect(`/settings?error=${encodeURIComponent('Отметьте хотя бы один рабочий день.')}`);
  try {
    await apiSend('/settings', 'PATCH', {
      workDays,
      openMin: Number(formData.get('openMin')),
      closeMin: Number(formData.get('closeMin')),
    });
  } catch (e) {
    if (e instanceof ApiError) redirect(`/settings?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath('/settings');
}
