import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { InvoiceIssuerRequisites } from '@/lib/invoices';
import { getStudioRequisites } from '@/lib/settings';
import { readViewer } from '@/lib/session';
import { updateStockMode, updateStudioHours, updateStudioRequisites } from './actions';
import { DRAFT_COOKIE } from './draft';

export const dynamic = 'force-dynamic';

const DAY_LABELS = [
  ['MON', 'Пн'],
  ['TUE', 'Вт'],
  ['WED', 'Ср'],
  ['THU', 'Чт'],
  ['FRI', 'Пт'],
  ['SAT', 'Сб'],
  ['SUN', 'Вс'],
] as const;
/** 00:00 … 24:00 in 30-minute steps — the API accepts exactly these. */
const TIME_OPTIONS = Array.from({ length: 49 }, (_, i) => i * 30);
const timeLabel = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export const metadata: Metadata = { title: 'Настройки' };

/**
 * Настройки — one screen so far, and on purpose only one: the studio's own legal identity, the
 * "Исполнитель" side of every счёт (Task 3's nine columns on `Org`). No payout cadence, split rule or
 * vehicle-class factor dial lives here — `UpdateSettingsDto` carries those too, but nothing in this
 * feature reads or writes them, and a page that grows fields nobody asked for is exactly the kind of
 * screen this codebase's own law warns against building ahead of a real second setting.
 *
 * OWNER-only, matching `GET/PATCH /settings`'s class-level `@Roles('OWNER')` — there is no admin-safe
 * slice of this endpoint the way `/settings/vehicle-factors` is for the norms screen, so this page
 * mirrors the gate itself (`redirect('/today')`) rather than let a Server Component 403 the whole page,
 * same discipline `dashboard/page.tsx` already follows.
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER') redirect('/today');

  const { error } = await searchParams;
  const requisites = await getStudioRequisites();

  /**
   * REVIEW FIX — the draft `updateStudioRequisites` stashes on a refusal (see its own long comment).
   * When present, it wins over `getStudioRequisites()`'s last-SAVED values for every `defaultValue`
   * below: it is exactly what Славик just typed, including the one field the banner above is refusing.
   *
   * SECOND REVIEW FIX — gated on `error`, not merely on the cookie existing. `updateStudioRequisites`'s
   * own `delete()` used to target the wrong `path` (see that file's comment) and never actually cleared
   * the stash on a successful save, so reading it UNCONDITIONALLY meant: refuse → correct the mistake →
   * save for real → the form still showed the REFUSED value, no error banner in sight, for the rest of
   * the TTL — a screen stating a fact `Org` had already contradicted. The `delete()` bug is fixed too,
   * but this gate is the one that actually closes it: even a cookie that somehow outlives its own
   * `delete()` (a race, a bug two commits from now) can only ever surface on the EXACT render that is
   * already showing the refusal it belongs to — never on a clean visit. A stash with no `error` on the
   * URL is not this refusal's draft to show; it is `getStudioRequisites()`'s turn.
   */
  let draft: Partial<InvoiceIssuerRequisites> | null = null;
  if (error) {
    const draftRaw = (await cookies()).get(DRAFT_COOKIE)?.value;
    if (draftRaw) {
      try {
        draft = JSON.parse(draftRaw) as Partial<InvoiceIssuerRequisites>;
      } catch {
        draft = null; // a corrupt cookie is not a value worth showing — fall back to the real one.
      }
    }
  }
  const values: Partial<InvoiceIssuerRequisites> = draft ?? requisites;
  const accounting = requisites.stockMode === 'ACCOUNTING';

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Настройки</h1>
          <div className="faint">
            Реквизиты студии — то, что печатается на каждом счёте юрлицу. И как вести склад.
          </div>
        </div>
      </header>

      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {/*
        The generic warning this task's step 3 asks for — deliberately NOT a list of which of the nine
        fields are still empty. That list is `missingRequisites()`'s own (server-side), read by the
        invoice card and print page as `print.missing` at the moment a real счёт needs it; repeating it
        here, disconnected from any specific счёт, would be exactly the second copy Important 3 forbids —
        the day a required field changes on the server, this banner would keep quoting the old rule.
      */}
      <div className="banner stale" role="status">
        <span aria-hidden>!</span>
        <span>
          Без реквизитов счёт клиенту не выставить. Заполняйте постепенно — какие поля ещё нужны для
          конкретного счёта, система подскажет прямо на нём.
        </span>
      </div>

      <section className="card">
        <div className="card-h">
          <h2>Реквизиты студии</h2>
        </div>
        <div className="card-b">
          <form
            action={updateStudioRequisites}
            style={{ display: 'flex', flexDirection: 'column', gap: '.8rem', maxWidth: '32rem' }}
          >
            <label>
              Юридическое название
              <input name="legalName" defaultValue={values.legalName ?? ''} maxLength={300} />
            </label>

            <div className="row">
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                ИНН
                <input name="inn" defaultValue={values.inn ?? ''} maxLength={12} inputMode="numeric" />
              </label>
              <label className="fixed" style={{ flex: '1 1 7rem' }}>
                КПП
                <input name="kpp" defaultValue={values.kpp ?? ''} maxLength={9} inputMode="numeric" />
              </label>
            </div>

            <p className="faint" style={{ margin: '-.4rem 0 0' }}>
              У ИП КПП нет — оставьте поле пустым, счёт выставится и так.
            </p>

            <label>
              ОГРН / ОГРНИП
              <input name="ogrn" defaultValue={values.ogrn ?? ''} maxLength={15} inputMode="numeric" />
            </label>
            <p className="faint" style={{ margin: '-.4rem 0 0' }}>
              У организации это 13 цифр, у ИП (ОГРНИП) — 15. Закон его на счёте не требует, но
              бухгалтерия клиента часто просит.
            </p>

            <label>
              Юридический адрес
              <input name="legalAddress" defaultValue={values.legalAddress ?? ''} maxLength={500} />
            </label>

            <label>
              Директор (ФИО)
              <input name="directorName" defaultValue={values.directorName ?? ''} maxLength={200} />
            </label>
            <p className="faint" style={{ margin: '-.4rem 0 0' }}>
              У ИП директора нет — впишите своё ФИО, оно и будет стоять в подписи.
            </p>

            <label>
              Банк
              <input name="bankName" defaultValue={values.bankName ?? ''} maxLength={300} />
            </label>

            <div className="row">
              <label className="fixed" style={{ flex: '1 1 13rem' }}>
                Расчётный счёт (р/с)
                <input
                  name="bankAccount"
                  defaultValue={values.bankAccount ?? ''}
                  maxLength={20}
                  inputMode="numeric"
                />
              </label>
              <label className="fixed" style={{ flex: '1 1 9rem' }}>
                БИК банка
                <input name="bankBik" defaultValue={values.bankBik ?? ''} maxLength={9} inputMode="numeric" />
              </label>
            </div>

            <label>
              Корреспондентский счёт (к/с)
              <input
                name="bankCorrAccount"
                defaultValue={values.bankCorrAccount ?? ''}
                maxLength={20}
                inputMode="numeric"
              />
            </label>

            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn primary fixed" type="submit">
                Сохранить
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Часы работы: действуют на клиентские двери (/zapis, Mini App, бот). Календарь админа открыт всегда. */}
      <section className="card">
        <div className="card-h">
          <h2>Часы работы</h2>
        </div>
        <div className="card-b">
          <form action={updateStudioHours} style={{ display: 'flex', flexDirection: 'column', gap: '.8rem', maxWidth: '32rem' }}>
            <div className="row" style={{ gap: '.9rem' }} role="group" aria-label="Рабочие дни">
              {DAY_LABELS.map(([key, label]) => (
                <label key={key} className="row" style={{ gap: '.35rem', flexWrap: 'nowrap' }}>
                  <input type="checkbox" className="fixed" name="day" value={key} defaultChecked={requisites.workDays.includes(key)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div className="row">
              <label className="fixed" style={{ flex: '1 1 8rem' }}>
                Открываемся
                <select name="openMin" defaultValue={requisites.openMin}>
                  {TIME_OPTIONS.map((m) => (
                    <option key={m} value={m}>{timeLabel(m)}</option>
                  ))}
                </select>
              </label>
              <label className="fixed" style={{ flex: '1 1 8rem' }}>
                Закрываемся
                <select name="closeMin" defaultValue={requisites.closeMin}>
                  {TIME_OPTIONS.map((m) => (
                    <option key={m} value={m}>{timeLabel(m)}</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="faint" style={{ margin: '-.4rem 0 0' }}>
              Онлайн-запись, заявки и бот не предлагают выходные и время вне этих часов. Календарь админа открыт всегда.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn fixed" type="submit">
                Сохранить часы
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Склад: один переключатель, и выключен он — это режим «полки» (есть / кончается / нет). Подпись
          внутри того же <label>, что и галочка: клик по тексту переключает её (урок карточки сотрудника). */}
      {(await installedModules()).stock && <section className="card">
        <div className="card-h">
          <h2>Склад</h2>
        </div>
        <div className="card-b">
          <form action={updateStockMode} style={{ display: 'flex', flexDirection: 'column', gap: '.8rem', maxWidth: '32rem' }}>
            <label className="row" style={{ gap: '.5rem', alignItems: 'flex-start', flexWrap: 'nowrap' }}>
              <input type="checkbox" className="fixed" name="accounting" defaultChecked={accounting} />
              <span>
                Вести учёт расхода: литры, нормы на работы, себестоимость.
                <span className="faint" style={{ display: 'block' }}>
                  Выключено — склад отвечает только «есть / кончается / нет» и где лежит. Позиции, фото и полки
                  не теряются при переключении.
                </span>
              </span>
            </label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              {/* «Применить», а не второе «Сохранить»: у реквизитов выше своя кнопка, и две одинаковые
                  на одной странице читаются как одна общая. */}
              <button className="btn fixed" type="submit">
                Применить
              </button>
            </div>
          </form>
        </div>
      </section>}
    </main>
  );
}
