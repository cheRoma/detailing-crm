import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { formatShortMoment, money } from '@/lib/format';
import {
  Invoice,
  STATUS_LABELS,
  STATUS_PILL_CLASS,
  formatPeriod,
  getInvoice,
  paymentCell,
} from '@/lib/invoices';
import { PAYMENT_LABELS } from '@/lib/orders';
import { readViewer } from '@/lib/session';
import { cancelInvoice, recordInvoicePayment, rebuildInvoice, reviseInvoice, sendInvoice, settleZeroBalance } from '../actions';
import { PaymentForm } from '../../payment-form';
import { carName } from '@/lib/vehicle';

export const dynamic = 'force-dynamic'; // a legal document must never be served stale

/**
 * `print.missing` names WHERE to fill each gap, in its own words («...— заполни их в разделе
 * «Настройки»» / «...— заполни их в карточке клиента», see `missingRequisites()` in
 * `document-snapshot.ts`) — this makes that place a real link instead of leaving Славик (or an admin)
 * to go find it himself. It only ever WRAPS the server's own substring; the sentence itself is never
 * rewritten, matching this task's own rule against paraphrasing a server message.
 *
 * The two PHRASES are mutually exclusive in practice — a studio-side problem names «в разделе
 * «Настройки»», a buyer-side one names «в карточке клиента», never both in the same string — so
 * checking one, then the other, is enough; there is no line that needs both links at once. That is a
 * claim about the two DIFFERENT phrases, not about either one appearing only once: `missingRequisites()`
 * interpolates the buyer's own name into its sentence («реквизиты покупателя «${buyerName}» … — заполни
 * их в карточке клиента»), and nothing stops a company being named, say, «ООО В Карточке Клиента» —
 * unreachable in practice (Славик types that name himself) but not impossible by construction, and a
 * function whose whole contract is "hand back the server's words verbatim" earns no exception for that.
 *
 * REVIEW FIX: `text.split(phrase)` used to do the wrapping, and `split` returns ONE piece per
 * occurrence — a repeated phrase silently produces a THIRD array element that `const [before, after] =
 * ...` never reads, dropping a slice of the server's own sentence with no error and no test the review
 * caught it with. `indexOf` + `slice` finds the FIRST occurrence only and keeps everything after it —
 * including any later repeat of the same phrase — inside `after`, verbatim, at zero extra cost.
 *
 * The STUDIO half only turns clickable for an OWNER (`canLinkSettings`) — `/settings` is OWNER-only on
 * the API, and the coordinator's own resolution of this task's role fork is explicit: an ADMIN reads the
 * identical sentence, just never as a link that would only bounce him back out via that page's own
 * `redirect('/today')`. The BUYER half links for BOTH roles straight to THIS company's own drawer
 * (`invoice.clientId`, not the bare list) — `/clients` and `PATCH /clients/:id` are both OWNER/ADMIN.
 */
function linkifyPhrase(text: string, phrase: string, href: string): React.ReactNode | null {
  const idx = text.indexOf(phrase);
  if (idx === -1) return null;
  const before = text.slice(0, idx);
  const after = text.slice(idx + phrase.length); // everything past the FIRST match, repeats included.
  return (
    <>
      {before}
      <Link href={href}>{phrase}</Link>
      {after}
    </>
  );
}

function linkifyMissing(text: string, clientId: string, canLinkSettings: boolean): React.ReactNode {
  const SETTINGS_PHRASE = 'в разделе «Настройки»';
  const CLIENT_PHRASE = 'в карточке клиента';

  if (canLinkSettings) {
    const wrapped = linkifyPhrase(text, SETTINGS_PHRASE, '/settings');
    if (wrapped) return wrapped;
  }
  const wrapped = linkifyPhrase(text, CLIENT_PHRASE, `/clients?peek=${clientId}`);
  if (wrapped) return wrapped;
  return text;
}

/**
 * One invoice, in full: the per-car breakdown, the payments taken, and the one set of actions its
 * STATUS actually allows — DRAFT can be re-priced, sent or withdrawn; SENT can take money, be corrected
 * or (unpaid) withdrawn; PAID and CANCELLED are read-only. `INVOICE_TRANSITIONS` in
 * `invoices.service.ts` is the single source of truth this mirrors; it is not re-derived here, only
 * matched status-by-status, so a new status the service ever grows fails to compile here rather than
 * silently offering a button the API will 400.
 *
 * Same record shape as the order card (`orders/[orderId]/page.tsx`): work on the left, facts and the
 * next move on a sticky rail. `paid`/`remaining` are read straight off `getOne` (`Prisma.Decimal`
 * arithmetic, done once, server-side) and never re-derived here — see the law at the top of `lib/orders.ts`
 * and `paymentCell`'s comment in `lib/invoices.ts` for why a second reduce over `payments` on this page
 * would be exactly the drift those already guard against.
 */
export default async function InvoiceCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; confirm?: string }>;
}) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const { id } = await params;
  const { error, confirm } = await searchParams;

  let invoice: Invoice;
  try {
    invoice = await getInvoice(id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  const canRebuild = invoice.status === 'DRAFT';
  const canSend = invoice.status === 'DRAFT';
  const canCancel = invoice.status === 'DRAFT' || invoice.status === 'SENT';
  const canRevise = invoice.status === 'SENT';
  const canPay = invoice.status === 'SENT';

  /**
   * «Печать» is absent for exactly one state: a CANCELLED invoice that was withdrawn straight from
   * DRAFT and never reached `stampForSending` — `invoice.issuedAt === null` is that SAME fact
   * `printRequisites()` branches on (see its long comment), read here rather than re-derived, so this
   * button can never disagree with what the print page itself would say. Every other CANCELLED
   * invoice DID get sent once — reprinting it («что мы вообще отправляли») is legitimate — and DRAFT
   * always has live requisites to preview, so both keep the button.
   */
  const canPrint = !(invoice.status === 'CANCELLED' && invoice.issuedAt === null);

  /**
   * THE one money-status decision for this whole card, computed ONCE — `lib/invoices.ts`'s own comment
   * on `paymentCell` says the caller switches on `kind` and never re-inspects `paid`/`remaining`, and
   * that rule exists precisely because a second look at those two fields is how it drifts. It already
   * had: the payment card's header/empty-state below reads it, and so, now, does the «Сведения» rail's
   * «Оплачено» row, which used to print `money(invoice.paid)` unconditionally — true for every status,
   * but "Оплачено 0 ₽" on a DRAFT or a CANCELLED invoice is the exact non-fact `paymentCell`'s `'none'`
   * branch exists to suppress, the third door it walked through after the list row and this card's own
   * payment section.
   */
  const payment = paymentCell(invoice);

  /**
   * «Отменить» on a SENT invoice needs a confirmation step; on a DRAFT it does not — the two are not
   * the same weight of action. A DRAFT is ours, worth nothing, free to withdraw (`INVOICE_TRANSITIONS`
   * even lets `revise()` cancel-and-recut one silently). A SENT invoice may already be sitting in the
   * buyer's accounting department, `INVOICE_TRANSITIONS.CANCELLED = []` is a dead end, and there is no
   * fresh draft handed back the way «Исправить» gives one — cancelling a SENT invoice is strictly worse
   * than «Исправить» and deserves a harder stop than a bare click.
   *
   * `?confirm=cancel` in the URL, not a client component or a modal: the SAME server-redirect shape
   * `?error=` already uses on this page, so the trigger is a plain `<Link>` (a GET, no JS required) and
   * the confirmation itself is just another server-rendered banner. No new mechanism, no new state to
   * keep in sync with the invoice underneath it — reloading, going back, or the invoice changing status
   * out from under a stale tab all resolve themselves for free, because the banner's condition is read
   * off the SAME `invoice.status` the buttons are.
   */
  const confirmingCancel = confirm === 'cancel' && invoice.status === 'SENT';

  // OWNER only — `/settings` is OWNER-only on the API (`@Roles('OWNER')`, class-level on
  // `SettingsController`), and the coordinator's own resolution of this task's role fork is explicit:
  // an ADMIN sees the SAME server sentence, unlinked, never a link that would just bounce him back out.
  const canLinkSettings = viewer.role === 'OWNER';

  return (
    <main className="work">
      <header className="workh">
        <div>
          <Link href="/invoices" className="back">
            ← Все счета
          </Link>
          <h1>{invoice.number ? `Счёт № ${invoice.number}` : 'Черновик счёта'}</h1>
          <div className="rechead">
            <span className={`pill ${STATUS_PILL_CLASS[invoice.status]}`}>{STATUS_LABELS[invoice.status]}</span>
            <span className="muted">
              <Link href={`/invoices?clientId=${invoice.clientId}`}>{invoice.client.name}</Link>
              {' · '}
              {formatPeriod(invoice.periodStart, invoice.periodEnd)}
            </span>
          </div>
        </div>
        {canPrint && (
          <div className="right">
            <Link href={`/invoices/${invoice.id}/print`} className="btn fixed">
              Печать
            </Link>
          </div>
        )}
      </header>

      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {confirmingCancel && (
        <div className="banner stale" role="alert">
          <span aria-hidden>!</span>
          <span>
            <b>Отменить выставленный счёт?</b>
            <br />
            Документ мог уже попасть в бухгалтерию компании. Отменить обратно нельзя — только выставить
            новый счёт заново.
            <div className="row" style={{ marginTop: '.6rem' }}>
              <form action={cancelInvoice.bind(null, invoice.id)}>
                <button className="btn danger fixed" type="submit">
                  Да, отменить
                </button>
              </form>
              <Link href={`/invoices/${invoice.id}`} className="btn fixed">
                Не отменять
              </Link>
            </div>
          </span>
        </div>
      )}

      {/*
        Warn BEFORE the button, not only at the moment it is pressed. `print.missing` is the SAME list
        `stampForSending` would refuse with, read here off `getOne` rather than kept as a second copy —
        the requirement this satisfies is explicit: Славик must not learn his requisites are incomplete
        only by trying and being told no.
      */}
      {invoice.print.requisitesFrom === 'live' && !invoice.print.canSend && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>Счёт нельзя будет выставить, пока не заполнены реквизиты:</b>
            <ul style={{ margin: '.3rem 0 0', paddingLeft: '1.1rem' }}>
              {invoice.print.missing.map((m, i) => (
                <li key={i}>{linkifyMissing(m, invoice.clientId, canLinkSettings)}</li>
              ))}
            </ul>
          </span>
        </div>
      )}
      {invoice.print.requisitesFrom === 'unavailable' && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>{invoice.print.reason}</span>
        </div>
      )}

      <div className="rec">
        <div className="rec-main">
          <section className="card">
            <div className="card-h">
              <h2>Машины</h2>
              <div className="right sum">Итого {money(invoice.total)}</div>
            </div>
            <div className="card-b">
              {invoice.byVehicle.length === 0 ? (
                <p className="faint" style={{ margin: 0 }}>
                  В счёте нет ни одной машины.
                </p>
              ) : (
                <table>
                  <tbody>
                    {invoice.byVehicle.map((v) => (
                      <tr key={v.vehicleId}>
                        <td>
                          {carName(v)}
                          {v.plate ? ` · ${v.plate}` : ''}
                        </td>
                        <td className="muted">{v.services.join(', ')}</td>
                        <td className="num muted" style={{ whiteSpace: 'nowrap' }}>
                          {v.count > 1 ? `×${v.count}` : ''}
                        </td>
                        <td className="num">{money(v.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-h">
              <h2>Оплата</h2>
              {/*
                Reads the SAME `payment` computed once at the top of this component — the decision
                `lib/invoices.ts`'s own comment says exists exactly so a second `Number(remaining) === 0`
                never gets written on a second screen. It had already drifted here once (a CANCELLED or
                DRAFT invoice, never owing anything, read "Осталось 3 000 ₽") and, separately, in the
                «Сведения» rail below — one `paymentCell()` call for the whole card is what closes both.
              */}
              {payment.kind === 'paid' && <div className="right sum">Оплачено {money(payment.paid)}</div>}
              {(payment.kind === 'unpaid' || payment.kind === 'partial') && (
                <div className="right sum">Осталось {money(payment.remaining)}</div>
              )}
            </div>
            <div className="card-b">
              {invoice.payments.length > 0 && (
                <table>
                  <tbody>
                    {invoice.payments.map((p) => (
                      <tr key={p.id}>
                        <td>{PAYMENT_LABELS[p.method] ?? p.method}</td>
                        <td className="num muted">{formatShortMoment(p.paidAt)}</td>
                        <td className="num">{money(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {/*
                «Оплат ещё нет.» is only true for a SENT invoice waiting on its first payment — the ONE
                `paymentCell` kind ('unpaid') where "ещё" (a future payment is still possible) is honest.
                A DRAFT was never billed to anyone; a CANCELLED one never will be; both used to get this
                exact sentence, promising a future that document does not have. Each status gets its own
                true, past-or-present sentence instead — no case is left to fall through to a guess.
              */}
              {invoice.payments.length === 0 && (
                <p className="faint" style={{ marginTop: 0 }}>
                  {invoice.status === 'DRAFT'
                    ? 'Черновик ещё не выставлен — оплату принять нельзя.'
                    : invoice.status === 'CANCELLED'
                      ? 'Счёт отменён — оплаты по нему не было.'
                      : invoice.remaining === '0.00'
                        ? 'Сумма счёта нулевая — оплата не требуется.'
                        : 'Оплат ещё нет.'}
                </p>
              )}

              <PaymentForm
                key={invoice.id}
                recordPayment={recordInvoicePayment.bind(null, invoice.id)}
                initialAmount={canPay && invoice.remaining !== '0.00' ? '' : null}
                defaultMethod="TRANSFER"
                methods={PAYMENT_LABELS}
              />
              {canPay && invoice.remaining === '0.00' && (
                <form action={settleZeroBalance.bind(null, invoice.id)}>
                  <button className="btn small" type="submit">Закрыть счёт без платежа</button>
                </form>
              )}
            </div>
          </section>
        </div>

        <aside className="rec-rail">
          <section className="card">
            <div className="card-h">
              <h2>Действия</h2>
            </div>
            <div className="card-b">
              {invoice.status === 'PAID' && (
                <p className="faint" style={{ margin: 0 }}>
                  Счёт полностью оплачен — исправлять больше нечего.
                </p>
              )}
              {invoice.status === 'CANCELLED' && (
                <p className="faint" style={{ margin: 0 }}>
                  Счёт отменён. Строки сохранены для истории; чтобы выставить заново — создайте новый счёт.
                </p>
              )}

              {(canRebuild || canSend || canRevise || canCancel) && (
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {canRebuild && (
                    <form action={rebuildInvoice.bind(null, invoice.id)}>
                      <button className="btn fixed" type="submit">
                        Пересобрать
                      </button>
                    </form>
                  )}
                  {canSend && (
                    <form action={sendInvoice.bind(null, invoice.id)}>
                      <button className="btn primary fixed" type="submit">
                        Выставить
                      </button>
                    </form>
                  )}
                  {canRevise && (
                    <form action={reviseInvoice.bind(null, invoice.id)}>
                      <button className="btn fixed" type="submit">
                        Исправить
                      </button>
                    </form>
                  )}
                  {/* A DRAFT is ours and worth nothing — withdraw it in one click, no confirmation. */}
                  {canCancel && invoice.status === 'DRAFT' && (
                    <form action={cancelInvoice.bind(null, invoice.id)}>
                      <button className="btn danger fixed" type="submit">
                        Отменить
                      </button>
                    </form>
                  )}
                  {/* A SENT invoice may already be in the buyer's hands — this is a plain navigation
                      (`<Link>`, a GET) to the SAME card with `?confirm=cancel`, not a submit. The
                      confirmation banner above owns the actual cancel button once it is showing. */}
                  {canCancel && invoice.status === 'SENT' && !confirmingCancel && (
                    <Link href={`/invoices/${invoice.id}?confirm=cancel`} className="btn danger fixed">
                      Отменить
                    </Link>
                  )}
                </div>
              )}

              {canRebuild && (
                <p className="faint" style={{ margin: '.7rem 0 0' }}>
                  «Пересобрать» подхватит новые выданные заказы за период и обновит цены по текущим.
                </p>
              )}
              {canRevise && (
                <p className="faint" style={{ margin: '.7rem 0 0' }}>
                  «Исправить» отменит этот счёт и откроет новый черновик за тот же период — старый номер
                  останется за отменённым документом.
                </p>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-h">
              <h2>Сведения</h2>
            </div>
            <div className="card-b">
              <dl className="props">
                <dt>Статус</dt>
                <dd>
                  <span className={`pill ${STATUS_PILL_CLASS[invoice.status]}`}>
                    {STATUS_LABELS[invoice.status]}
                  </span>
                </dd>

                <dt>Компания</dt>
                <dd>
                  <Link href={`/invoices?clientId=${invoice.clientId}`}>{invoice.client.name}</Link>
                </dd>

                <dt>Период</dt>
                <dd>{formatPeriod(invoice.periodStart, invoice.periodEnd)}</dd>

                <dt>Создан</dt>
                <dd className="num">{formatShortMoment(invoice.createdAt)}</dd>

                {invoice.issuedAt && (
                  <>
                    <dt>Выставлен</dt>
                    <dd className="num">{formatShortMoment(invoice.issuedAt)}</dd>
                  </>
                )}

                {/*
                  The THIRD door the same non-fact walked through: this row used to print
                  `money(invoice.paid)` unconditionally, so a DRAFT or a CANCELLED invoice — both
                  paid=0 by construction — read «Оплачено 0 ₽», money nobody paid on a document that
                  cannot take any. Shown only for `payment.kind` 'paid'/'partial' — the two cases where
                  something real was actually paid — the same silence the list row and the card's own
                  payment section above already keep for every other kind.
                */}
                {(payment.kind === 'paid' || payment.kind === 'partial') && (
                  <>
                    <dt>Оплачено</dt>
                    <dd className="num strong">{money(payment.paid)}</dd>
                  </>
                )}
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
