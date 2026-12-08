import Link from 'next/link';
import { listActs } from '@/lib/acts';
import { ApiError } from '@/lib/api';
import { formatMoment, formatShortMoment, fromCents, money, orderTotal, remainingCents, toCents } from '@/lib/format';
import { canDeliverOrder, canHandBackNow, nextActionOf, risksOf, stepLabelOf } from '@/lib/next-action';
import { PAYMENT_LABELS, STATUS_LABELS, carOf, getOrderCard, nextStatus } from '@/lib/orders';
import { readViewer } from '@/lib/session';
import { loadSignals, signalsFor } from '@/lib/signals';
import { timelineOf } from '@/lib/timeline';
import { Plate } from '@/app/plate';
import { RiskBadge } from '@/app/risk-badge';
import { changeStatus, deliver } from './[orderId]/actions';
import { DrawerKeys } from './drawer-keys';

/**
 * The record, beside the queue rather than instead of it.
 *
 * This is the one pattern lifted wholesale from the reference set — Attio, GlossGenius and Rox all
 * land on it — and the reason is not aesthetic. An admin works a page of twenty orders top to bottom;
 * making them navigate away and back to check whether a car is paid for costs them their place in the
 * page twenty times a morning. The drawer answers the question in situ and lets them carry on.
 *
 * It is a Server Component reading `?peek=<id>`, so the money in it is fetched now, not cached when
 * the row was drawn — and the panel survives a refresh, and it can be linked to.
 *
 * WHAT IS IN IT is decided by what an admin actually opens a car to find out, in order: can it leave,
 * who owes what, what was agreed, what happened. Everything else is on the full card, one click away.
 */
export async function OrderDrawer({ orderId, closeHref }: { orderId: string; closeHref: string }) {
  const viewer = await readViewer();
  const canSeeMoney = viewer?.role === 'OWNER' || viewer?.role === 'ADMIN';

  let order;
  let acts;
  try {
    [order, acts] = await Promise.all([getOrderCard(orderId), listActs(orderId)]);
  } catch (e) {
    // A peek at an order that is gone — or that this master may not read — must not take the LIST down
    // with it. The queue behind the drawer is the screen; the panel is a guest on it.
    if (e instanceof ApiError) return <Missing closeHref={closeHref} status={e.status} />;
    throw e;
  }

  const signals = signalsFor(await loadSignals(viewer?.role), orderId);
  // Only the PRIMARY master may hand a car back, and a master who merely worked a line-item on it can
  // still read the order — so the sentence and the button have to agree about that, or the panel
  // promises him a move the API will refuse.
  const canDeliver = canDeliverOrder(order, viewer);
  // The list row and the drawer must say the SAME sentence about the same car. They do, because they
  // read it from the same function — not because two authors happened to agree.
  const row = { ...order, actConsent: { has: acts.consentActId !== null, stale: acts.consentStale } };
  const next = nextActionOf(row, signals, { canDeliver });
  const risks = risksOf(row, signals);

  const paid = order.payments.reduce((c, p) => c + toCents(p.amount), 0n);
  const remaining = remainingCents(order);
  const step = nextStatus(order.status);
  /** The one thing that outranks the status ladder: the signature no longer covers the work. */
  const staleConsent = acts.consentStale && order.status !== 'DELIVERED';
  // READY, or open and paid in full (29.09) — and this viewer may hand it back. Same rule as the card.
  const handBack = canHandBackNow(order) && canDeliver;
  const events = timelineOf(order, acts.acts);

  return (
    <aside className="drawer" role="complementary" aria-label={`Заказ — ${order.client.name}`}>
      <DrawerKeys closeHref={closeHref} />

      <div className="dr-h">
        <div className="dr-t">
          <span className={`pill st-${order.status.toLowerCase()}`}>{STATUS_LABELS[order.status]}</span>
          <h2 style={{ marginTop: '.35rem' }}>{order.client.name}</h2>
        </div>
        <Link href={closeHref} className="btn small x" scroll={false} aria-label="Закрыть панель">
          ✕
        </Link>
      </div>

      <div className="dr-b">
        {/* The next step, restated where the buttons that perform it are. It is the first thing in the
            panel because it is the reason the panel was opened. */}
        {(next || risks.length > 0) && (
          <section>
            {next && <div className="onext" style={{ fontSize: '14px' }}>{next}</div>}
            {risks.length > 0 && (
              <div className="orisks">
                {risks.map((r) => (
                  <RiskBadge key={r.label} risk={r} />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Related records as chips, because a CRM's records point at each other and a pointer you
            cannot click is a dead end: the admin reads «Toyota Camry», wants this car's history, and
            has nowhere to go. The phone is a `tel:` — the admin is standing next to the car with a
            phone in their hand, and «позвонить клиенту» is the commonest thing they do from here. */}
        <section>
          <h3 className="dr-s">Клиент и машина</h3>
          <div className="chips">
            <Link href={`/clients?peek=${order.client.id}`} className="chipr" scroll={false}>
              <span className="k">Кл</span>
              <span>{order.client.name}</span>
            </Link>
            {order.client.phone && (
              <a href={`tel:${order.client.phone}`} className="chipr">
                <span className="k">Тел</span>
                <span>{order.client.phone}</span>
              </a>
            )}
            <Link href={`/orders?vehicleId=${order.vehicle.id}`} className="chipr" scroll={false}>
              <span className="k">Авто</span>
              <span>{carOf(order)}</span>
            </Link>
            {order.vehicle.plate && <Plate plate={order.vehicle.plate} />}
          </div>
        </section>

        <section>
          <h3 className="dr-s">Работы</h3>
          <table>
            <tbody>
              {order.items.map((i) => (
                <tr key={i.id}>
                  <td>{i.service.name}</td>
                  <td className="num muted">{i.qty > 1 ? `×${i.qty}` : ''}</td>
                  {canSeeMoney && <td className="num tnum">{money(i.price)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h3 className="dr-s">Сведения</h3>
          <dl className="props">
            <dt>Мастер</dt>
            <dd>{order.master?.name ?? <span className="faint">не назначен</span>}</dd>

            <dt>Открыт</dt>
            <dd className="num">{formatShortMoment(order.createdAt)}</dd>

            <dt>Акт</dt>
            <dd>
              {acts.acts.length === 0 ? (
                <span className="faint">нет</span>
              ) : (
                <Link href={`/orders/${orderId}/act`}>
                  {acts.acts.length} {acts.acts.length === 1 ? 'документ' : 'документа'}
                </Link>
              )}
            </dd>

            {canSeeMoney && (
              <>
                <dt>Итого</dt>
                <dd className="num strong">{money(orderTotal(order))}</dd>

                <dt>Оплата</dt>
                <dd className="num strong">
                  {order.settlement === 'COMPANY_ACCOUNT' ? (
                    <span className="muted">по счёту (юрлицо)</span>
                  ) : remaining <= 0n && (order.payments.length > 0 || toCents(order.bonusRedeemed ?? '0') > 0n) ? (
                    <span className="pill signed">Оплачено</span>
                  ) : (
                    <>
                      Остаток {money(fromCents(remaining))}
                      {order.payments.length > 0 && (
                        <div className="faint">
                          внесено {money(fromCents(paid))} ·{' '}
                          {order.payments.map((p) => PAYMENT_LABELS[p.method] ?? p.method).join(', ')}
                        </div>
                      )}
                    </>
                  )}
                  {toCents(order.bonusRedeemed ?? '0') > 0n && <div className="faint">Бонусами: {money(order.bonusRedeemed!)}</div>}
                </dd>
              </>
            )}
          </dl>
        </section>

        <section>
          <h3 className="dr-s">История</h3>
          <ul className="tl">
            {events.map((e, i) => (
              <li key={`${e.at}-${i}`} className={e.mark ? 'mark' : undefined}>
                <b>{e.title}</b>
                <time dateTime={e.at}>{formatMoment(e.at)}</time>
                {e.detail && <div className="det">{e.detail}</div>}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/*
        THE INK BUTTON *IS* THE NEXT STEP. Not a step — the one the panel just named.

        The first cut got this wrong in a way that is worth remembering: for a car that was READY with
        a stale consent, the panel said «Оформить доп-согласование» at the top and then offered «Выдать
        машину» as its ink button. The most prominent control on the screen contradicted the sentence
        above it — and ink is not a decoration, it is the app telling someone what to do. An admin
        working fast reads the button, not the paragraph.

        So the primary control is DERIVED from the same next-action the row is, and the hand-back drops
        to a plain button when the paperwork outranks it. It stays on the screen (the API may still
        allow it — whether a stale act actually blocks delivery is the tenant's policy, not this
        screen's guess), it simply stops being the thing the eye lands on.
      */}
      <div className="dr-f">
        {staleConsent ? (
          <>
            <Link href={`/orders/${orderId}/act`} className="btn primary">
              Оформить доп-согласование
            </Link>
            {handBack && (
              <form action={deliver.bind(null, orderId)}>
                <button className="btn" type="submit">
                  Выдать машину
                </button>
              </form>
            )}
          </>
        ) : handBack && order.status !== 'READY' ? (
          // Paid and still open: the car is leaving, so the hand-back wears the ink; the status step
          // stays as a plain button for whoever wants the ladder recorded.
          <>
            <form action={deliver.bind(null, orderId)}>
              <button className="btn primary" type="submit">
                Выдать машину
              </button>
            </form>
            {step && (
              <form action={changeStatus.bind(null, orderId, step)}>
                <button className="btn" type="submit">
                  {stepLabelOf(step)}
                </button>
              </form>
            )}
          </>
        ) : step ? (
          <form action={changeStatus.bind(null, orderId, step)}>
            <button className="btn primary" type="submit">
              {stepLabelOf(step)}
            </button>
          </form>
        ) : handBack ? (
          <form action={deliver.bind(null, orderId)}>
            <button className="btn primary" type="submit">
              Выдать машину
            </button>
          </form>
        ) : signals.debt ? (
          // The money is taken on the card, where the payment form lives — sending the admin there IS
          // the next step, so the link wears the ink.
          <Link href={`/orders/${orderId}`} className="btn primary">
            Принять оплату
          </Link>
        ) : null}

        <Link href={`/orders/${orderId}`} className="btn">
          Открыть карточку →
        </Link>
      </div>
    </aside>
  );
}

/** The order behind the link is gone, or was never this viewer's to read. Say which, and get out. */
function Missing({ closeHref, status }: { closeHref: string; status: number }) {
  return (
    <aside className="drawer" role="complementary" aria-label="Заказ недоступен">
      <DrawerKeys closeHref={closeHref} />
      <div className="dr-h">
        <div className="dr-t">
          <h2>Заказ недоступен</h2>
        </div>
        <Link href={closeHref} className="btn small x" scroll={false} aria-label="Закрыть панель">
          ✕
        </Link>
      </div>
      <div className="dr-b">
        <p className="muted" style={{ margin: 0 }}>
          {status === 404 ? 'Такого заказа больше нет.' : 'У вас нет доступа к этому заказу.'}
        </p>
      </div>
    </aside>
  );
}
