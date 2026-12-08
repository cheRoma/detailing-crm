import { Fragment } from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { formatDate, money } from '@/lib/format';
import {
  Invoice,
  InvoiceBuyerRequisites,
  InvoiceIssuerRequisites,
  InvoicePrint,
  formatPeriod,
  getInvoice,
} from '@/lib/invoices';
import { readViewer } from '@/lib/session';
import { PrintButton } from './print-button';
import { carName } from '@/lib/vehicle';

export const dynamic = 'force-dynamic'; // a legal document must never be served stale

/**
 * The printable счёт — THE document, mirroring `orders/[orderId]/act/page.tsx`'s pattern (server
 * render, no client fetch) but with no equivalent to copy: nothing else in this app prints A4 yet, so
 * the print-CSS at the bottom of `globals.css` is new, not borrowed.
 *
 * Reads `getOne`'s `print` field exactly as the card (Task 8) does, and for the identical reason: it
 * is the ONE place `requisitesFrom`/`canSend`/`missing`/`reason` are decided, and re-deriving any of
 * them here — "is this a draft", "what's missing", "why is there nothing to show" — would be a second
 * copy of `printRequisites()`'s own branching, free to drift from the 400 `stampForSending` actually
 * throws. `money`/`formatDate`/`formatPeriod` are the only formatting done here; `invoice.total` and
 * `invoice.byVehicle` ride straight off the server's own arithmetic, same law `paymentCell`'s comment
 * states for the card.
 */
export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const { id } = await params;
  let invoice: Invoice;
  try {
    invoice = await getInvoice(id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  const { print } = invoice;

  return (
    <main className="work iprint docprint">
      <div className="iprint-bar noprint">
        <Link href={`/invoices/${invoice.id}`} className="back">
          ← Назад к счёту
        </Link>
        {/* Nothing to print in the `'unavailable'` case (either branch — see `printRequisites`'s own
            comment) — the button would only invite printing a blank page. */}
        {print.requisitesFrom !== 'unavailable' && <PrintButton />}
      </div>

      {print.requisitesFrom === 'unavailable' ? (
        // `print.reason` already distinguishes «never sent, nothing to print» from the legacy
        // snapshot-less gap — verbatim, the SAME sentence `printRequisites()` composed, not a second
        // copy invented here.
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>{print.reason}</span>
        </div>
      ) : (
        <InvoiceDocument invoice={invoice} print={print} />
      )}
    </main>
  );
}

const ISSUER_FIELDS: Array<{ key: keyof InvoiceIssuerRequisites; label: string }> = [
  { key: 'legalName', label: 'Организация' },
  { key: 'inn', label: 'ИНН' },
  { key: 'kpp', label: 'КПП' },
  // Одна строка на двоих: у организации это ОГРН, у ИП — ОГРНИП. Подпись называет оба, потому что
  // бумагу читает бухгалтер контрагента, а не тот, кто её заполнял.
  { key: 'ogrn', label: 'ОГРН / ОГРНИП' },
  { key: 'legalAddress', label: 'Адрес' },
  { key: 'directorName', label: 'Директор' },
  { key: 'bankName', label: 'Банк' },
  { key: 'bankAccount', label: 'Р/с' },
  { key: 'bankBik', label: 'БИК' },
  { key: 'bankCorrAccount', label: 'К/с' },
];

const BUYER_FIELDS: Array<{ key: keyof InvoiceBuyerRequisites; label: string }> = [
  { key: 'companyLegalName', label: 'Организация' },
  { key: 'companyInn', label: 'ИНН' },
  { key: 'companyKpp', label: 'КПП' },
  { key: 'companyLegalAddress', label: 'Адрес' },
];

/**
 * The h1's own words carry the document's state — the same rule the DRAFT preview already followed
 * («Черновик счёта…» IN the heading, impossible to miss). A cancelled SENT/PAID document used to say
 * so only in a `.faint` paragraph underneath a fully real «Счёт № … от …» — measured on the rendered
 * page at 13px, `rgb(110,113,105)` — which is backwards: a cancelled document, not a draft, is the one
 * that carries a genuine number and date and could be mistaken for a live demand for payment if the
 * one word marking it withdrawn is the quietest line on the sheet.
 */
function documentTitle(invoice: Invoice, isPreview: boolean): string {
  if (isPreview) return 'Черновик счёта — предварительный просмотр';
  const base = `Счёт № ${invoice.number} от ${formatDate(invoice.issuedAt!)}`;
  return invoice.status === 'CANCELLED' ? `${base} — ОТМЕНЁН` : base;
}

/**
 * The document itself — everything downstream of `print.requisitesFrom` being `'live'` (DRAFT preview)
 * or `'snapshot'` (SENT/PAID/a CANCELLED invoice that reached SENT). Narrowed by the caller's own `if`,
 * not re-checked here, so this component cannot be handed the `'unavailable'` shape by mistake.
 */
function InvoiceDocument({
  invoice,
  print,
}: {
  invoice: Invoice;
  print: Extract<InvoicePrint, { requisitesFrom: 'live' | 'snapshot' }>;
}) {
  const isPreview = print.requisitesFrom === 'live';

  return (
    <article className="iprint-doc">
      <header className="iprint-head">
        <h1>{documentTitle(invoice, isPreview)}</h1>
        {/*
          The plan's field list omitted this, and the omission was a miss the review caught: a company
          that gets a счёт every month can tell two documents apart only by number/date on the paper
          itself unless the paper also says WHAT it bills. `formatPeriod` — unchanged, already reads
          `periodEnd`'s UTC date directly rather than converting the stored `23:59:59.999Z` instant to
          Moscow (see its own comment: that conversion used to roll a July period into «1 августа»), and
          now also names the START year whenever it differs from the end year — a period billed across
          a turn of the year («15 декабря – 15 января») used to print only ONE year, at the end, leaving
          December's own year nowhere on the page.
        */}
        <p className="muted" style={{ marginTop: '.2rem' }}>
          За период: {formatPeriod(invoice.periodStart, invoice.periodEnd)}
        </p>
        {isPreview && (
          <p className="faint">
            Номер присваивается только при выставлении счёта клиенту — этот документ ещё может измениться.
          </p>
        )}
        {/* A cancelled document still prints its real content (see the long comment on
            `printRequisites` — a reprint of what was actually sent), but must never be mistaken for a
            live demand for payment. The word itself now lives in the h1 (`documentTitle`) — this line
            only adds WHY there is a real number on a document that is not a live demand. */}
        {invoice.status === 'CANCELLED' && (
          <p className="faint">Ниже — документ таким, каким он был выставлен.</p>
        )}
      </header>

      {/* Warn BEFORE printing, not only at «Выставить» — the same `print.missing` list the card (Task 8)
          shows before that button, read here rather than re-derived. */}
      {isPreview && !print.canSend && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>Реквизиты ещё не заполнены — печатать пока рано:</b>
            <ul style={{ margin: '.3rem 0 0', paddingLeft: '1.1rem' }}>
              {print.missing.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </span>
        </div>
      )}

      <div className="iprint-parties">
        <Party title="Исполнитель" data={print.requisites.issuer} fields={ISSUER_FIELDS} />
        <Party title="Покупатель" data={print.requisites.buyer} fields={BUYER_FIELDS} />
      </div>

      <section className="card">
        <div className="card-h">
          <h2>Работы</h2>
          <div className="right sum">Итого {money(invoice.total)}</div>
        </div>
        <div className="card-b">
          {invoice.byVehicle.length === 0 ? (
            <p className="faint" style={{ margin: 0 }}>
              В счёте нет ни одной машины.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Машина</th>
                  <th>Услуги</th>
                  <th style={{ textAlign: 'right' }}>Кол-во</th>
                  <th style={{ textAlign: 'right' }}>Сумма</th>
                </tr>
              </thead>
              <tbody>
                {invoice.byVehicle.map((v) => (
                  <tr key={v.vehicleId}>
                    <td>
                      {carName(v)}
                      {v.plate ? ` · ${v.plate}` : ''}
                    </td>
                    <td className="muted">{v.services.join(', ')}</td>
                    {/* Always the plain number, never `×N`/blank-for-one: the card page can afford the
                        terse form (no header names the column), but a `<thead>` saying «Кол-во» makes
                        this cell a documented FACT for the accountant — an empty cell under that header
                        reads as "unknown", not "one", and «×2» is not how a Russian invoice writes a
                        quantity. */}
                    <td className="num muted" style={{ whiteSpace: 'nowrap' }}>
                      {v.count}
                    </td>
                    <td className="num">{money(v.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <p className="iprint-novat">Без НДС (патент).</p>

      {/* «Место подписи/печати» — the design spec's own words for this row (Task 9's field list simply
          dropped it). `directorName` is already on the issuer card above as a fact; this is the same
          name, but as a place to actually sign next to, the way a paper document needs. */}
      <div className="iprint-sign">
        <div className="iprint-sign-row">
          <span className="faint">Руководитель</span>
          <span className="iprint-sign-line" aria-hidden />
          <span className="muted">/ {fieldValue(print.requisites.issuer.directorName)} /</span>
        </div>
        <div className="iprint-sign-stamp faint">М.П.</div>
      </div>
    </article>
  );
}

/** «—» for a blank field — an ИП has no КПП and never will, and that is a fact worth printing plainly,
    not an error to hide. */
function fieldValue(value: string | null): string {
  return value === null || value === '' ? '—' : value;
}

function Party<T extends { [K in keyof T]: string | null }>({
  title,
  data,
  fields,
}: {
  title: string;
  data: T;
  fields: Array<{ key: keyof T; label: string }>;
}) {
  return (
    <section className="card">
      <div className="card-h">
        <h2>{title}</h2>
      </div>
      <div className="card-b">
        <dl className="props">
          {fields.map((f) => (
            <Fragment key={String(f.key)}>
              <dt>{f.label}</dt>
              <dd>{fieldValue(data[f.key])}</dd>
            </Fragment>
          ))}
        </dl>
      </div>
    </section>
  );
}
