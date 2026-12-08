import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listOrderBundles } from '@/lib/order-bundles';
import { sortBundles } from '@/lib/bundle-types';
import { formatShortMoment, money, moscowToday, orderTotal, plural } from '@/lib/format';
import { getAdminShift } from '@/lib/admin-shifts';
import { canDeliverOrder, nextActionOf, risksOf } from '@/lib/next-action';
import {
  OrderRow,
  PAGE_SIZE,
  STATUSES,
  STATUS_LABELS,
  carOf,
  getOrdersSummary,
  isStatus,
  listOrders,
} from '@/lib/orders';
import { listMasters, listServices } from '@/lib/references';
import { readViewer, type Viewer } from '@/lib/session';
import { loadSignals, signalsFor, type SignalMap } from '@/lib/signals';
import { Plate } from '@/app/plate';
import { RiskBadge } from '@/app/risk-badge';
import { StripScroll } from '@/app/strip-scroll';
import { NewOrderModal } from './new-order-modal';
import { OrderDrawer } from './order-drawer';
import { carName } from '@/lib/vehicle';

export const dynamic = 'force-dynamic'; // a stale «согласие устарело» badge is a lie, and a dangerous one

/** 1-based, as it reads in the URL. Junk («?page=abc», «?page=0») is page one, not a crash. */
const pageOf = (raw: string | undefined): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 1;
};

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; vehicleId?: string; clientId?: string; page?: string; peek?: string }>;
}) {
  const { status, vehicleId, clientId, page: rawPage, peek } = await searchParams;
  const active = isStatus(status) ? status : undefined;
  const page = pageOf(rawPage);

  // WHO is asking decides WHAT we may even fetch. `/services` and `/users/masters` are OWNER/ADMIN-only,
  // so loading them unconditionally 403s for a MASTER — and a 403 inside a Server Component is not a
  // hidden button, it is a DEAD PAGE: the master logs in and meets «This page couldn't load» instead of
  // his own work. That is what shipped, and it went unseen because every e2e signs in as the owner.
  //
  // The catalogue is only there to feed the «＋ Новый заказ» sheet, and creating an order is OWNER/ADMIN
  // anyway (`POST /orders/walk-in`) — so a master needs neither the data nor the button. The calendar
  // already reasons this way (`isAdmin` gates `listPosts`); this page simply never learned to.
  const viewer = await readViewer();
  const canCreate = viewer?.role === 'OWNER' || viewer?.role === 'ADMIN';

  // Four calls, and they answer four different questions. `listOrders` is THIS PAGE. `getOrdersSummary`
  // is the state of the shop — the chip counts and the stale-consent banner, which have to be true
  // whichever page is open. `loadSignals` is what the orders cannot say about themselves (who owes,
  // what has been standing too long), and it is the reason the «следующий шаг» column can be trusted.
  const [orders, summary, references, signals] = await Promise.all([
    listOrders({ status: active, vehicleId, clientId, page }),
    getOrdersSummary({ vehicleId, clientId }),
    canCreate ? Promise.all([listServices(), listMasters(), listOrderBundles(), getAdminShift(moscowToday())]) : null,
    loadSignals(viewer?.role),
  ]);
  const [services, masters, bundlesRaw, shift] = references ?? [[], [], [], null];
  const bundles = sortBundles(bundlesRaw.filter((b) => b.active));

  const total = active ? summary.byStatus[active] : summary.total;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  /**
   * Every link out of this page carries the SCOPE it was built in — the car, the client, the status,
   * the page. A page number alone is not a place: drop the scope on the way to page two and the admin
   * lands in the whole shop, having asked for one Camry.
   */
  const linkTo = (over: { page?: number; peek?: string | null }) => {
    const q = new URLSearchParams();
    if (active) q.set('status', active);
    if (vehicleId) q.set('vehicleId', vehicleId);
    if (clientId) q.set('clientId', clientId);
    const p = over.page ?? page;
    if (p > 1) q.set('page', String(p));
    if (over.peek) q.set('peek', over.peek);
    const s = q.toString();
    return s ? `/orders?${s}` : '/orders';
  };
  const hrefFor = (p: number) => linkTo({ page: p });
  const peekHref = (id: string | null) => linkTo({ peek: id });

  /**
   * Switching a view keeps the SCOPE and drops the PAGE. Both halves matter: switching from «Все» to
   * «Готов» while looking at one car must still be about that car, and it must land on page one —
   * «Готов» may have three orders where «Все» had sixty, and page four of three does not exist.
   */
  const viewHref = (s: (typeof STATUSES)[number] | null) => {
    const q = new URLSearchParams();
    if (s) q.set('status', s);
    if (vehicleId) q.set('vehicleId', vehicleId);
    if (clientId) q.set('clientId', clientId);
    const qs = q.toString();
    return qs ? `/orders?${qs}` : '/orders';
  };

  /** The scope, undone — the way back to «all orders» from one car or one person. */
  const scoped = Boolean(vehicleId || clientId);

  // A page past the end is a place that does not exist. Left alone it does not merely show nothing — it
  // LIES: «1981–3 из 3». Land on the last real page instead. (No loop is possible: lastPage is never
  // greater than itself, and it is never below 1.)
  if (total > 0 && page > lastPage) redirect(hrefFor(lastPage));

  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  const car = vehicleId ? orders[0]?.vehicle : undefined;
  const person = clientId ? orders[0]?.client : undefined;

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>{vehicleId ? 'История машины' : clientId ? 'Заказы клиента' : 'Заказы'}</h1>
          {scoped ? (
            <div className="carhead">
              {car ? (
                <>
                  <Plate plate={car.plate ?? '—'} />
                  <span className="muted">{carName(car)}</span>
                </>
              ) : person ? (
                <span className="muted">{person.name}</span>
              ) : (
                <span className="muted">Заказов пока нет.</span>
              )}
              {(car || person) && (
                <span className="faint">
                  · {summary.total} {plural(summary.total, 'заказ', 'заказа', 'заказов')}
                </span>
              )}
              <Link className="btn small" href="/orders">
                ← Все заказы
              </Link>
            </div>
          ) : (
            <div className="faint">
              {total === 0 ? 'Пока пусто' : `${from}–${to} из ${total} — новые сверху`}
            </div>
          )}
        </div>
        {/* A master cannot create an order (`POST /orders/walk-in` is OWNER/ADMIN), so offering him the
            button was never a shortcut — it was a promise the API breaks the moment he fills the form. */}
        {canCreate && shift && (
          <div className="right">
            <NewOrderModal services={services} masters={masters} bundles={bundles} shift={shift} />
          </div>
        )}
      </header>

      {/*
        States the fact, not the consequence. Whether a stale act actually blocks the hand-back
        depends on the tenant's acceptance-act policy, which this screen does not read — telling an
        OFF-policy tenant «машину не выдать» would be a lie, and the first lie is the one that
        teaches an admin to ignore the banner.
      */}
      {/* Counted by the API over every order still in the shop, not over the twenty rows below. A banner
          that only knew about the current page would go quiet on page two, which is worse than no banner:
          it would be a warning that switches itself off. */}
      {summary.staleActionable > 0 && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>
              {summary.staleActionable}{' '}
              {plural(summary.staleActionable, 'заказ изменился', 'заказа изменились', 'заказов изменились')} после
              согласия клиента.
            </b>
            Подписанный акт больше не описывает эти работы. Оформите доп-согласование.
          </span>
        </div>
      )}

      {/* Saved views — and they are the STATUS buckets, nothing more. That is a limit, not an oversight:
          a view the server cannot filter by is a view that starts lying the day the studio outgrows one
          page (this list already learned that lesson the expensive way). The «требует внимания» view
          everyone asks for is the whole of /today, which is built from endpoints that count the entire
          shop rather than the rows in front of you. */}
      <nav className="views" aria-label="Фильтр по статусу">
        <Chip href={viewHref(null)} label="Все" count={summary.total} current={active === undefined} />
        {STATUSES.map((s) => (
          <Chip
            key={s}
            href={viewHref(s)}
            label={STATUS_LABELS[s]}
            count={summary.byStatus[s]}
            current={active === s}
          />
        ))}
      </nav>
      {/* On a phone the bar above scrolls instead of wrapping, and «Выдан» is the last of five — off the
          right edge. A filter bar that hides the filter you are standing in is a bar that lies. */}
      <StripScroll selector=".views" active={active ?? 'all'} />

      {orders.length === 0 ? (
        /* An empty state that only states the emptiness leaves the admin on a dead end. Each of these
           has exactly one door out of it, and it is the door that fits the reason the screen is empty. */
        <div className="empty">
          {active ? (
            <>
              <p className="muted">Заказов со статусом «{STATUS_LABELS[active]}» нет.</p>
              <Link className="btn small" href={viewHref(null)}>
                Показать все
              </Link>
            </>
          ) : scoped ? (
            <>
              <p className="muted">
                {vehicleId ? 'По этой машине заказов пока нет.' : 'У этого клиента заказов пока нет.'}
              </p>
              <Link className="btn small" href="/orders">
                ← Все заказы
              </Link>
            </>
          ) : canCreate ? (
            <p className="muted">Заказов пока нет — начните с «＋ Новый заказ».</p>
          ) : (
            // A master has no such button, and pointing him at one is worse than saying nothing: he
            // hunts the screen for it. His list is empty because no car is assigned to HIM — that is
            // the fact, and the door out of it is the admin, not a control.
            <p className="muted">На вас пока не назначено ни одного заказа.</p>
          )}
        </div>
      ) : (
        <>
          <div className="olist">
            <div className="othead" aria-hidden>
              <div>Статус</div>
              <div>Клиент и машина</div>
              <div>Следующий шаг</div>
              <div>Мастер</div>
              <div className="r">Сумма</div>
            </div>
            {orders.map((order) => (
              <OrderLine
                key={order.id}
                order={order}
                signals={signals}
                viewer={viewer}
                href={peekHref(order.id)}
                open={peek === order.id}
              />
            ))}
          </div>

          {/* Only when there is somewhere to go. A pager on a single page is furniture. */}
          {lastPage > 1 && (
            <nav className="pager" aria-label="Страницы">
              {page > 1 ? (
                <Link className="btn small" href={hrefFor(page - 1)} rel="prev">
                  ← Назад
                </Link>
              ) : (
                <span className="btn small" aria-disabled="true">
                  ← Назад
                </span>
              )}

              <span className="pager-n tnum muted">
                Стр. {page} из {lastPage}
              </span>

              {page < lastPage ? (
                <Link className="btn small" href={hrefFor(page + 1)} rel="next">
                  Вперёд →
                </Link>
              ) : (
                <span className="btn small" aria-disabled="true">
                  Вперёд →
                </span>
              )}
            </nav>
          )}
        </>
      )}

      {/* The drawer is a URL, not component state — so it survives a refresh, it can be linked to, and
          (the reason that matters here) a Server Component renders it with money that is fresh rather
          than money the browser cached when the row was drawn. */}
      {peek && <OrderDrawer orderId={peek} closeHref={peekHref(null)} />}
    </main>
  );
}

function Chip({ href, label, count, current }: { href: string; label: string; count: number; current: boolean }) {
  return (
    <Link href={href} className="chip" aria-current={current ? 'page' : undefined}>
      {label} <span className="n tnum">{count}</span>
    </Link>
  );
}

/**
 * A row is five columns, and the third one is why this screen was rebuilt: WHAT DO I DO NEXT. It is
 * derived from the order's real state (`lib/next-action`), never guessed, and it is silent on a
 * delivered, settled car — a finished thing has no next step, and printing «—» on every archived row
 * is the same non-fact this list already learned to stop repeating with «Акта нет».
 *
 * The row still opens the record — but into the DRAWER, beside the list, not away from it. An admin
 * works a page top to bottom; navigating away and back loses their place in it twenty times a morning.
 * The plate is the exception and stays a link of its own: it opens the CAR, not the order.
 */
function OrderLine({
  order,
  signals,
  viewer,
  href,
  open,
}: {
  order: OrderRow;
  signals: SignalMap;
  viewer: Viewer | null;
  href: string;
  open: boolean;
}) {
  const s = signalsFor(signals, order.id);
  // A step nobody reading this row can take is not a step. Only the PRIMARY master may hand a car
  // back, and a master who merely worked a line-item on it can still see the row — so «Выдать машину»
  // would send him hunting for a button that was never going to be there.
  const next = nextActionOf(order, s, { canDeliver: canDeliverOrder(order, viewer) });
  const risks = risksOf(order, s);
  // Nothing to do and nothing wrong: on a phone this row is two lines, not three. Hiding the cell is
  // not enough — the grid row it was assigned to would still hold its gaps open and leave a dead
  // stripe through the middle of the card.
  const silent = !next && risks.length === 0;

  return (
    <div className={`orow${silent ? ' silent' : ''}${open ? ' on' : ''}`}>
      <div className="ocol">
        <span className={`pill st-${order.status.toLowerCase()}`}>{STATUS_LABELS[order.status]}</span>
      </div>

      <div className="ocol">
        <Link href={href} className="oname ostretch" scroll={false}>
          {order.client.name}
        </Link>
        <div className="ocar">
          <span className="muted">{carOf(order)}</span>
          {order.vehicle.plate && (
            <Plate plate={order.vehicle.plate} href={`/orders?vehicleId=${order.vehicle.id}`} />
          )}
        </div>
      </div>

      <div className="ocol">
        {next && <div className="onext">{next}</div>}
        {risks.length > 0 && (
          <div className="orisks">
            {risks.map((r) => (
              <RiskBadge key={r.label} risk={r} />
            ))}
          </div>
        )}
      </div>

      <div className="ocol muted omaster">
        {order.master?.name ?? <span className="faint">не назначен</span>}
        <div className="faint">{formatShortMoment(order.createdAt)}</div>
      </div>

      <div className="ocol ototal tnum">{money(orderTotal(order))}</div>
    </div>
  );
}
