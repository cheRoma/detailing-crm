import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listClients } from '@/lib/clients';
import { money, plural } from '@/lib/format';
import { readViewer } from '@/lib/session';
import {
  INVOICE_PAGE_SIZE,
  InvoiceListItem,
  InvoiceStatus,
  STATUSES,
  STATUS_LABELS,
  STATUS_PILL_CLASS,
  currentMonthPeriod,
  formatPeriod,
  isInvoiceStatus,
  listInvoices,
  paymentCell,
} from '@/lib/invoices';
import { StripScroll } from '@/app/strip-scroll';
import { NewInvoiceModal } from './new-invoice-modal';

export const dynamic = 'force-dynamic';

function listHref(status?: InvoiceStatus, clientId?: string, page = 1) {
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (clientId) query.set('clientId', clientId);
  if (page > 1) query.set('page', String(page));
  return query.size ? `/invoices?${query}` : '/invoices';
}

/**
 * Счета юрлицам — the ledger a company account gets billed through, instead of paying at the counter
 * like everyone else (`Order.settlement === 'COMPANY_ACCOUNT'`; see `orders.service.ts`).
 *
 * OWNER/ADMIN, matching `@Roles('OWNER', 'ADMIN')` on `InvoicesController` — read the controller before
 * changing this gate. This is the same wall as «Услуги»/«Склад», not the tighter OWNER-only one on
 * «Сотрудники»/«Дашборд»: money moving between the studio and a company account is administrative work,
 * and an ADMIN who can already touch orders and the price list is trusted with it too.
 *
 * `GET /invoices` now carries the company's name (a join) and `paid`/`remaining` (summed from real
 * `Payment` rows) straight off `InvoicesService.list()` — see `lib/invoices.ts`. No second fetch of the
 * client base is needed here any more, and none should be reintroduced: the first version of this
 * screen joined the name from `listClients()` (newest 50, ALL types) plus a per-miss `getClient()`
 * fallback, which was both an accidental match (nothing here filtered to companies) and an N+1.
 */
export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; clientId?: string; page?: string }>;
}) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const { status, clientId, page: rawPage } = await searchParams;
  const active = isInvoiceStatus(status) ? status : undefined;
  const n = Number(rawPage);
  const page = Number.isInteger(n) && n >= 1 && (n - 1) * INVOICE_PAGE_SIZE <= 2147483647 ? n : 1;
  const [rows, companies] = await Promise.all([listInvoices(clientId, active, page), listClients(undefined, 'COMPANY')]);
  if (page > 1 && rows.length === 0) redirect(listHref(active, clientId));
  const hasNext = rows.length > INVOICE_PAGE_SIZE;
  const invoices = rows.slice(0, INVOICE_PAGE_SIZE);
  const companyName = rows[0]?.client.name ?? companies.find((c) => c.id === clientId)?.name;
  const first = (page - 1) * INVOICE_PAGE_SIZE + 1;
  const count = page > 1 || hasNext
    ? `Показаны ${first}–${first + invoices.length - 1}`
    : `${invoices.length} ${plural(invoices.length, 'счёт', 'счёта', 'счетов')}`;

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>{clientId ? 'Счета компании' : 'Счета'}</h1>
          {clientId ? (
            <div className="carhead">
              <span className="muted">{companyName ?? 'Компания'}</span>
              <span className="faint">
                · {count}
              </span>
              <Link className="btn small" href="/invoices">
                ← Все счета
              </Link>
            </div>
          ) : (
            <div className="faint">
              {invoices.length === 0 ? 'Пока пусто' : count}
            </div>
          )}
        </div>
        <div className="right">
          <NewInvoiceModal
            companies={companies.map((c) => ({ id: c.id, name: c.name }))}
            defaultPeriod={currentMonthPeriod()}
          />
        </div>
      </header>

      <nav className="views" aria-label="Фильтр по статусу">
        <Chip href={listHref(undefined, clientId)} label="Все" current={active === undefined} />
        {STATUSES.map((s) => (
          <Chip key={s} href={listHref(s, clientId)} label={STATUS_LABELS[s]} current={active === s} />
        ))}
      </nav>
      <StripScroll selector=".views" active={active ?? 'all'} />

      {invoices.length === 0 ? (
        <div className="empty">
          {active ? (
            <>
              <p className="muted">Счетов со статусом «{STATUS_LABELS[active]}» нет.</p>
              <Link className="btn small" href={listHref(undefined, clientId)}>
                Показать все
              </Link>
            </>
          ) : clientId ? (
            <>
              <p className="muted">У этой компании счетов пока нет.</p>
              <Link className="btn small" href="/invoices">
                ← Все счета
              </Link>
            </>
          ) : (
            // Where do invoices come from? The clients list answers the same question for itself
            // («Клиенты появляются здесь, когда вы оформляете заказ»); this one was a bare «нет».
            // Invoices exist for companies billed on account, not paid at the counter (see the file
            // header + `Order.settlement === 'COMPANY_ACCOUNT'`).
            <p className="muted">
              Счетов пока нет. Счёт выставляют компании, которая платит по счёту, а не на месте у стойки.
            </p>
          )}
        </div>
      ) : (
        <div className="ilist">
          <div className="ihead" aria-hidden>
            <div>Номер</div>
            <div>Компания</div>
            <div>Период</div>
            <div>Статус</div>
            <div>Оплата</div>
            <div className="r">Сумма</div>
          </div>
          {invoices.map((invoice) => (
            <InvoiceLine key={invoice.id} invoice={invoice} clientHref={listHref(active, invoice.clientId)} />
          ))}
        </div>
      )}
      {(page > 1 || hasNext) && (
        <nav className="pager" aria-label="Страницы">
          {page > 1 && <Link className="btn small" rel="prev" href={listHref(active, clientId, page - 1)}>← Назад</Link>}
          <span className="pager-n tnum muted">Стр. {page}</span>
          {hasNext && <Link className="btn small" rel="next" href={listHref(active, clientId, page + 1)}>Дальше →</Link>}
        </nav>
      )}
    </main>
  );
}

function Chip({ href, label, current }: { href: string; label: string; current: boolean }) {
  return (
    <Link href={href} className="chip" aria-current={current ? 'page' : undefined}>
      {label}
    </Link>
  );
}

function InvoiceLine({ invoice, clientHref }: { invoice: InvoiceListItem; clientHref: string }) {
  const payment = paymentCell(invoice);
  return (
    <div className="irow">
      <div className="icol">
        <Link href={`/invoices/${invoice.id}`} className="oname">{invoice.number ?? 'Черновик'}</Link>
      </div>

      <div className="icol">
        <Link href={clientHref} className="oname" scroll={false}>
          {invoice.client.name}
        </Link>
      </div>

      <div className="icol muted">{formatPeriod(invoice.periodStart, invoice.periodEnd)}</div>

      <div className="icol">
        <span className={`pill ${STATUS_PILL_CLASS[invoice.status]}`}>{STATUS_LABELS[invoice.status]}</span>
      </div>

      {/* Real numbers, off the service's own `Payment` sum — never «Ждёт оплаты» for both a company that
          paid 2 900 of 3 000 and one that paid nothing; those are different facts and now say so.
          `paymentCell()` owns the whole decision (`kind`); this only prints whichever branch it named. */}
      <div className="icol muted ipay">
        {payment.kind === 'none' ? (
          <span className="faint">—</span>
        ) : payment.kind === 'paid' ? (
          <div>Оплачено {money(payment.paid)}</div>
        ) : payment.kind === 'unpaid' ? (
          <div className="tnum">Осталось {money(payment.remaining)}</div>
        ) : (
          <>
            <div className="tnum">Осталось {money(payment.remaining)}</div>
            <div className="faint tnum">оплачено {money(payment.paid)}</div>
          </>
        )}
      </div>

      <div className="icol itotal tnum">{money(invoice.total)}</div>
    </div>
  );
}
