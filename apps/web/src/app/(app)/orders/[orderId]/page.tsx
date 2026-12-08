import Link from 'next/link';
import { notFound } from 'next/navigation';
import { listActs } from '@/lib/acts';
import { ApiError } from '@/lib/api';
import { getAdminShift } from '@/lib/admin-shifts';
import { SavedAdminPicker } from '../../admin-picker';
import { setResponsibleAdmin } from '../../admin-actions';
import { bonusPoints, formatMoment, formatShortMoment, fromCents, money, moneyFromSignedCents, moscowToday, orderSubtotal, orderTotal, paidCents, remainingCents, toCents } from '@/lib/format';
import { canDeliverOrder, canHandBackNow, nextActionOf, risksOf, stepLabelOf } from '@/lib/next-action';
import {
  OrderCard,
  PAYMENT_LABELS,
  STATUS_LABELS,
  carOf,
  getOrderCard,
  nextStatus,
} from '@/lib/orders';
import { listMasters, listServices } from '@/lib/references';
import { listOrderBundles } from '@/lib/order-bundles';
import { sortBundles } from '@/lib/bundle-types';
import { readViewer } from '@/lib/session';
import { getOrderExpenses } from '@/lib/expenses';
import { listStaff } from '@/lib/staff';
import { OrderExpensesSection } from './expenses';
import { installedModules } from '@/lib/installed-modules';
import { getShelf } from '@/lib/stock';
import { loadSignals, signalsFor } from '@/lib/signals';
import { studioSplitOf } from '@/lib/studio-cut';
import { VEHICLE_CLASSES } from '@/lib/service-types';
import { translate } from '@/lib/messages';
import { timelineOf } from '@/lib/timeline';
import { Plate } from '@/app/plate';
import { RiskBadge } from '@/app/risk-badge';
import { SavedNotice } from '@/app/saved-notice';
import { changeStatus, deliver, recordPayment, setOrderComment } from './actions';
import { OrderEditForm } from './order-edit-form';
import { PaymentForm } from '../../payment-form';
import { DiscountFields } from '../../discount-fields';
import { PaymentRow } from './payment-row';
import { CorrectMaster } from './correct-master';
import { PaidTwinsNote, TwinConfirm } from '../paid-twins-note';
import { AppendWork } from './append-work';
import { MastersEditor } from './masters-editor';
import { RecordNotes } from '../../record-notes';
import { DeleteOrder } from './delete-order';
import { VehicleClassEditor } from './vehicle-class';
import { WashPerformer } from './wash-performer';

const classLabelOf = (c: string): string => VEHICLE_CLASSES.find((v) => v.key === c)?.label ?? c;

export const dynamic = 'force-dynamic'; // an order card must never be served stale

/**
 * One order, in full.
 *
 * It used to be one column of six stacked cards, which put the three things anyone opens this screen
 * to check — who is on it, what state it is in, what is still owed — eight hundred pixels apart and
 * below the fold, while the master-attribution editor sat at the top in the position of importance.
 * So it is now a RECORD: the work on the left, the facts and the single next move on a rail to the
 * right, which is the shape Attio and Linear both settle on for the same reason — the properties of a
 * record are glanced at, and the body of it is worked on.
 *
 * The rail leads with WHAT DO I DO NEXT, and that sentence is not written here: it is derived, in
 * `lib/next-action`, from the same state the list reads. Two screens describing one car have to agree,
 * and the only way to guarantee that is to have them say it with one function.
 */
export default async function OrderCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { orderId } = await params;
  const { error, saved } = await searchParams;

  let order: OrderCard;
  let acts;
  try {
    order = await getOrderCard(orderId);
    acts = await listActs(orderId);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const consentStale = acts.consentStale;

  const viewer = await readViewer();
  const role = viewer?.role;
  const canSeeMoney = role === 'OWNER' || role === 'ADMIN';
  const paySources = order.manualPay ? Object.fromEntries(order.masterPay.map((p) => [p.userId, p.source])) : null;
  // A master may deliver only their OWN order — the API rejects a non-primary master, so a
  // participant master must not be shown the button that would only 404. The same fact drives the
  // «следующий шаг» sentence: a move he cannot make is not his next step.
  const canDeliver = canDeliverOrder(order, viewer);
  // The master picker lists staff, which is OWNER/ADMIN-only — a MASTER would 403 on it, so only
  // fetch it for editors.
  const masters = canSeeMoney ? await listMasters() : [];
  // Справочники нужны только тому, кто вправе дописывать работы, и грузятся ровно так же, как их грузит
  // список заказов для формы нового заказа.
  const [services, bundlesRaw, shift] = canSeeMoney
    ? await Promise.all([
        listServices(),
        listOrderBundles(),
        order.status === 'DELIVERED' ? null : getAdminShift(moscowToday()),
      ])
    : [[], [], null];
  const bundles = sortBundles(bundlesRaw.filter((b) => b.active));
  // «Расходы» — зарплаты людей: только владелец, и только ему грузим их и список сотрудников.
  const [expenses, staff] =
    role === 'OWNER' ? await Promise.all([getOrderExpenses(orderId), listStaff()]) : [null, []];
  // The list is active masters only. If the order is already on an archived master, they are not in
  // it — so add them, or the select would silently fall to «— не назначать —» and an unrelated save
  // (a comment) would strip the assignment. Keep the current master selectable.
  const masterOptions =
    order.master && !masters.some((m) => m.id === order.master!.id)
      ? [...masters, { id: order.master.id, name: `${order.master.name} (неактивен)` }]
      : masters;

  const next = nextStatus(order.status);
  const remaining = remainingCents(order);
  const isPaid = order.payments.length > 0;
  const hasBonus = toCents(order.bonusRedeemed ?? '0') > 0n;
  const hasPaymentHistory = (order.hasPaymentHistory ?? isPaid) || hasBonus;
  const hasDiscount = toCents(order.discountAmount) > 0n;
  // Built from the order as reloaded, so it states what the API now holds, not what was typed.
  const savedText =
    saved === 'discount'
      ? hasDiscount
        ? `Скидка ${money(order.discountAmount)} применена. Итого ${money(orderTotal(order))}.`
        : `Скидка снята. Итого ${money(orderTotal(order))}.`
      : saved === 'order'
        ? 'Сохранено.'
        : null;

  // Что экран знает СРАЗУ, из уже загруженной карточки, и поэтому решает ДО открытия панели, что
  // показать — кнопку смены класса или причину отказа. Третья причина («заказ в отправленном
  // счёте») карточке не приходит — она всплывает позже, из превью, см. `vehicle-class.tsx`.
  const vehicleClassBlockedByStatus =
    order.status === 'DELIVERED' ? 'Машина выдана — заказ заморожен'
       : hasBonus ? 'По заказу списаны бонусы' : isPaid ? 'По заказу приняты деньги'
       : hasPaymentHistory ? 'В истории заказа есть отменённая оплата' : null;
  // Машина числится ОДНИМ классом сейчас, а строки заказа посчитаны по классу, снятому на момент
  // расчёта, — расхождение возможно, только если класс машины поправили из записи (см. Task 8) уже
  // после того, как этот заказ был открыт или пересчитан.
  const vehicleClassMismatch = order.vehicleClass !== order.vehicle.vehicleClass;

  // The row's sentence, on the record. Same function, same shape — `OrderRow` and `OrderCard` differ
  // in what they carry, not in what they mean, and `actConsent` is the one field the card fetches
  // separately (from `/acts`) rather than being handed by the list endpoint.
  const asRow = { ...order, actConsent: { has: acts.consentActId !== null, stale: consentStale } };
  const signals = signalsFor(await loadSignals(role), orderId);
  const nextAction = nextActionOf(asRow, signals, { canDeliver });
  const risks = risksOf(asRow, signals);
  const events = timelineOf(order, acts.acts);

  /**
   * Does a control on this card actually PERFORM the next step? If it does, the button says so in its
   * own words and the sentence above it would be a label for a label. The one case it does not is the
   * money owed on a car that has already left — the form that takes it is further down the page, so
   * there the sentence has a job: it names the sum.
   */
  const blocked = consentStale && order.status !== 'DELIVERED';
  // May THIS viewer hand the car back now: READY, or an open order paid in full (29.09). One rule for
  // the button, the hint under it and the sentence above it — see `canHandBackNow`.
  const handBack = canHandBackNow(order) && canDeliver;
  // Paid and still open: the car is leaving, so the hand-back takes the ink and the status step stays
  // as a plain button — the admin may still want to record that the work was done.
  const handBackFirst = handBack && order.status !== 'READY';
  // The hint under the button names what delivery DOES, and that depends on the warehouse mode: on the
  // «Полка» delivery writes nothing off. Fetched only when the hint is shown; `/materials/shelf` is the
  // one read that tells the mode to every role (the admin delivers too, and `/settings` is owner-only).
  const writesOff = handBack && (await installedModules()).stock && (await getShelf()).stockMode === 'ACCOUNTING';
  const hasPrimary = blocked || next !== null || handBack;

  return (
    <main className="work">
      <header className="workh">
        <div>
          <Link href="/orders" className="back">
            ← Все заказы
          </Link>
          <h1>{order.client.name}</h1>
          {/* The car is the subject of this screen, so its plate is drawn full size — and it leads to
              everything this car has ever been through here. */}
          <div className="rechead">
            {order.vehicle.plate && (
              <Plate plate={order.vehicle.plate} size="lg" href={`/orders?vehicleId=${order.vehicle.id}`} />
            )}
            <span className="muted">{carOf(order)}</span>
          </div>
        </div>
      </header>

      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {!error && canSeeMoney && savedText && <SavedNotice text={savedText} />}

      {canSeeMoney && vehicleClassMismatch && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            Машина числится как «{classLabelOf(order.vehicle.vehicleClass)}», а заказ посчитан по «
            {classLabelOf(order.vehicleClass)}».
          </span>
        </div>
      )}

      {consentStale && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>Состав работ изменился после согласия клиента.</b>
            Подписанный акт больше не описывает эту работу. Оформите доп-согласование.
          </span>
        </div>
      )}

      <div className="rec">
        <div className="rec-main">
          <RecordNotes key={orderId} vehicle={order.vehicle} client={order.client} visit={order.comment}
            editPermanent={canSeeMoney} saveVisitAction={setOrderComment.bind(null, orderId)}>
            {order.visitNotes.length > 0 && (
              <ul className="faint visit-notes" aria-label="Заметки других записей визита">
                {order.visitNotes.map(n => (
                  <li key={n.bookingId}>{n.master ? `${n.master}: ` : ''}{n.comment}</li>
                ))}
              </ul>
            )}
          </RecordNotes>
          <section className="card">
            <div className="card-h">
              <h2>Работы</h2>
              {canSeeMoney && <div className="right sum">Итого {money(orderTotal(order))}</div>}
            </div>
            <div className="card-b">
              <table>
                <tbody>
                  {order.items.map((i) => (
                    <tr key={i.id}>
                      <td>{i.service.name}</td>
                      <td className="num muted">{i.qty > 1 ? `×${i.qty}` : ''}</td>
                      {canSeeMoney && <td className="num">{money(i.price)}</td>}
                    </tr>
                  ))}
                </tbody>
                {/* With a discount the header's «Итого» alone did not say whether it was already
                    taken off — so the sum is spelled out: works, minus discount, equals total. */}
                {canSeeMoney && hasDiscount && (
                  <tfoot className="totals">
                    <tr>
                      <td>Работы</td>
                      <td />
                      <td className="num">{money(orderSubtotal(order))}</td>
                    </tr>
                    <tr>
                      <td>Скидка{order.discountPct != null && ` ${order.discountPct} %`}</td>
                      <td />
                      <td className="num">−{money(order.discountAmount)}</td>
                    </tr>
                    <tr>
                      <td>Итого</td>
                      <td />
                      <td className="num">
                        {money(orderTotal(order))}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
              <div className="faint" style={{ marginTop: '.8rem' }}>
                Мастер: {order.master?.name ?? 'не назначен'}
              </div>
              {canSeeMoney && (
                <AppendWork
                  orderId={order.id}
                  vehicleClass={order.vehicleClass}
                  services={services}
                  bundles={bundles}
                  masters={masters}
                  orderMaster={order.master ?? null}
                  block={order.appendBlock}
                />
              )}
            </div>
          </section>

          {canSeeMoney && !!order.includedWashes?.length && (
            <section className="card">
              <div className="card-h"><h2>Мойки в составе оклейки</h2></div>
              <div className="card-b">
                <p className="muted" style={{ marginTop: 0 }}>Обе мойки входят в цену оклейки. Для клиента без доплаты.</p>
                {order.includedWashes.map(({ stage, washService, available, completed, reason }) => (
                  <div key={`${orderId}:${stage}`} role="group" aria-labelledby={`wash-${stage}`} style={{ marginTop: '1rem' }}>
                    <h3 className="sheet-s" id={`wash-${stage}`}>
                      {stage === 'INTAKE' ? 'Помыли при приёме' : 'Помыли перед выдачей'}
                    </h3>
                    {washService && <p>{washService.name}</p>}
                    {completed ? (
                      <p role="status">
                        Исполнитель: <strong>{completed.master.name}</strong>
                        {' · '}<time className="faint" dateTime={completed.performedAt}>{formatShortMoment(completed.performedAt)} МСК</time>
                      </p>
                    ) : (
                      <WashPerformer orderId={orderId} stage={stage} serviceId={available && washService ? washService.id : null}
                        masters={masters} reason={reason && translate(reason, 'ORDERS_INCLUDED_WASH_UNAVAILABLE')} />
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card">
            <div className="card-h">
              <h2>Мастера по работам</h2>
            </div>
            <div className="card-b">
              {order.manualPay && (
                <p className="faint" style={{ marginTop: 0 }} data-testid="manual-pay-note">
                  Зарплата из «Расходов» заменяет долю этого сотрудника за весь заказ. Остальные получают по долям.
                </p>
              )}
              {canSeeMoney && order.masterPay.length > 0 && (
                <>
                  <strong>За весь заказ</strong>
                  <ul>
                    {order.masterPay.map((p) => (
                      <li key={p.userId}>
                        {p.name}: {p.amount !== null && `${money(p.amount)} `}{p.source === 'expenses' ? 'из расходов' : 'по доле'}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {order.items.map((i, idx) => {
                const split = i.masters.map((m) => ({
                  userId: m.userId,
                  name: m.user.name,
                  sharePct: Number(m.sharePct),
                }));
                const canCorrect = role === 'OWNER' && order.status === 'DELIVERED';
                const inheritedId = i.masterId ?? order.master?.id;
                const effective = canSeeMoney && !split.length && inheritedId
                  ? [{ userId: inheritedId, sharePct: 100, name: order.masterPay.find((p) => p.userId === inheritedId)?.name ?? 'Назначенный мастер' }]
                  : split;
                const summary = effective.length
                  ? effective.map((s) => `${s.name} ${trimPct(s.sharePct)}%`).join(' · ')
                  : 'Мастера не распределены';
                const payouts = order.itemMasterPay.filter((p) => p.itemId === i.id);
                // Unassigned work has only a service quote. Once assigned, only payroll knows each
                // person's terms and the rounding across all lines of the order.
                const quote = !effective.length && !order.manualPay ? studioSplitOf(i) : null;
                const allocated = effective.length && payouts.length === effective.length
                  ? payouts.reduce((sum, p) => sum + toCents(p.amount), 0n) : null;
                return (
                  <div
                    key={i.id}
                    style={{
                      padding: '.6rem 0',
                      borderTop: idx === 0 ? 'none' : '1px solid var(--border)',
                    }}
                  >
                    <div style={{ fontWeight: 650, marginBottom: '.3rem' }}>{i.service.name}</div>
                    {canSeeMoney && quote && (
                      <div className="faint tnum" style={{ marginBottom: '.3rem', fontSize: '13px' }}>
                        По условиям услуги: студия {money(quote.studioCut)} · мастерам {money(quote.masterPool)}
                      </div>
                    )}
                    {canSeeMoney && allocated !== null && (
                      <div className="faint tnum" style={{ marginBottom: '.3rem', fontSize: '13px' }}>
                        {order.status === 'DELIVERED' ? 'При выдаче' : 'При выдаче сегодня'}: студия{' '}
                        {moneyFromSignedCents(toCents(i.price) * BigInt(i.qty) - allocated)} · мастерам {money(fromCents(allocated))}
                      </div>
                    )}
                    {canSeeMoney && order.status !== 'DELIVERED' ? (
                      <MastersEditor
                        orderId={orderId}
                        itemId={i.id}
                        serviceId={i.service.id}
                        current={effective}
                        masters={masters}
                        amounts={Object.fromEntries(payouts.map((p) => [p.userId, p.amount]))}
                        paySources={paySources}
                      />
                     ) : canCorrect ? (
                       <CorrectMaster orderId={order.id} itemId={i.id} masters={masters} summary={summary}
                         current={effective.map((s) => ({ id: s.userId, name: s.name, sharePct: s.sharePct }))} />
                     ) : <span className="faint">{summary}</span>}
                  </div>
                );
              })}
            </div>
          </section>

          {canSeeMoney && order.settlement === 'COMPANY_ACCOUNT' && (
            <section className="card">
              <div className="card-h">
                <h2>Оплата</h2>
              </div>
              <div className="card-b">
                <p className="faint" style={{ margin: 0 }}>
                  Юрлицо — оплата через счёт.
                </p>
              </div>
            </section>
          )}

          {canSeeMoney && order.settlement === 'IMMEDIATE' && (
            <section className="card">
              <div className="card-h">
                <h2>Оплата</h2>
                <div className="right sum">
                  {remaining <= 0n ? 'Оплачено' : `Остаток ${money(fromCents(remaining))}`}
                </div>
              </div>
              <div className="card-b">
                {((remaining > 0n && hasPaymentHistory) || hasBonus) && <p>Оплачено {hasBonus && 'деньгами '}{money(fromCents(paidCents(order.payments)))}</p>}
                {hasBonus && <p>Списано бонусами: {money(order.bonusRedeemed!)}</p>}
                {order.status === 'DELIVERED' && remaining > 0n && (
                  <details key={`${order.discountAmount}:${remaining}`}>
                    <summary>Изменить скидку</summary>
                    <OrderEditForm orderId={orderId}>
                      <input type="hidden" name="prevDiscount" value={order.discountAmount} />
                      <input type="hidden" name="prevPercent" value={order.discountPct ?? ''} />
                      <input type="hidden" name="deliveredRemaining" value={fromCents(remaining)} />
                      <DiscountFields subtotal={orderSubtotal(order)} amount={order.discountAmount} percent={order.discountPct}
                        remaining={fromCents(remaining)} reasonThreshold={order.discountReasonThreshold} />
                    </OrderEditForm>
                  </details>
                )}
                {order.loyalty?.mode === 'DISCOUNT' && <p className="faint">У клиента постоянная скидка. Бонусы за этот заказ не начисляются.</p>}
                {order.discountPct != null && <p>Скидка {order.discountPct} % · {money(order.discountAmount)}. Итого {money(orderTotal(order))}.</p>}
                {order.payments.length === 0 ? (
                  <p className="faint" style={{ marginTop: 0 }}>
                    {hasBonus ? 'Денежных оплат нет.' : hasPaymentHistory ? 'Действующих оплат нет.' : 'Оплат ещё нет.'}
                  </p>
                ) : (
                  <table>
                    <tbody>
                      {order.payments.map((p) => (
                        <PaymentRow key={p.id} orderId={orderId} paymentId={p.id} method={PAYMENT_LABELS[p.method] ?? p.method}
                          when={formatMoment(p.paidAt)} amount={money(p.amount)} canVoid={role === 'OWNER' && toCents(p.amount) > 0n} />
                      ))}
                    </tbody>
                  </table>
                )}

                {role === 'OWNER' && order.voidedPayments?.map((p) => (
                  <p key={p.id} className="muted">
                    Отменена оплата {money(p.amount)} · {PAYMENT_LABELS[p.method] ?? p.method} · {formatMoment(p.paidAt)}
                    <br />{formatMoment(p.voidedAt)} · {p.voidedByName}: {p.voidReason}
                  </p>
                ))}
                {remaining > 0n && <PaidTwinsNote twins={order.paidTwins} />}
                <PaymentForm
                  key={orderId}
                  recordPayment={recordPayment.bind(null, orderId)}
                  initialAmount={remaining > 0n ? fromCents(remaining) : null}
                  defaultMethod="CASH"
                  methods={PAYMENT_LABELS}
                  loyalty={order.loyalty}
                >
                  <TwinConfirm twins={order.paidTwins} id="pay-twin" />
                </PaymentForm>
              </div>
            </section>
          )}

          {expenses && (
            <OrderExpensesSection
              key={orderId}
              orderId={orderId}
              data={expenses}
              staff={staff.map((m) => ({ id: m.id, name: m.name, active: m.active }))}
            />
          )}

          {canSeeMoney && order.status !== 'DELIVERED' && (
            <section className="card">
              <div className="card-h">
                <h2>Оформление</h2>
              </div>
              <div className="card-b">
                <OrderEditForm orderId={orderId}>
                  <input type="hidden" name="prevDiscount" value={order.discountAmount} />
                  <input type="hidden" name="prevPercent" value={order.discountPct ?? ''} />
                  <div className="row" style={{ alignItems: 'flex-end' }}>
                    <DiscountFields key={`${orderId}:${order.discountAmount}:${order.discountPct}`}
                      subtotal={orderSubtotal(order)} amount={order.discountAmount} percent={order.discountPct}
                      disabled={hasPaymentHistory} reasonThreshold={order.discountReasonThreshold} journalled={order.discountLogActive} />
                    <div>
                      <label htmlFor="ed-master">Мастер</label>
                      <select id="ed-master" name="masterId" defaultValue={order.master?.id ?? ''}>
                        <option value="">— не назначать —</option>
                        {masterOptions.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {hasPaymentHistory && (
                    <p className="faint" style={{ margin: '.5rem 0 0' }}>
                      Скидку нельзя менять после оплаты — сумма уже согласована с клиентом.
                    </p>
                  )}
                </OrderEditForm>
              </div>
            </section>
          )}

          {/* What actually happened, in the order it happened. Every entry is an event the API already
              records — created, finalized, signed, paid, handed back. Nothing is synthesised to make
              the card look busier: an invented «клиент открыл смету» would be the interface lying to
              the person holding the keys to the car. */}
          <section className="card">
            <div className="card-h">
              <h2>История</h2>
            </div>
            <div className="card-b">
              <ul className="tl">
                {events.map((e, i) => (
                  <li key={`${e.at}-${i}`} className={e.mark ? 'mark' : undefined}>
                    <b>{e.title}</b>
                    <time dateTime={e.at}>{formatMoment(e.at)}</time>
                    {e.detail && <div className="det">{e.detail}</div>}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>

        <aside className="rec-rail">
          {canSeeMoney && (
            <section className="card">
              <div className="card-h"><h2>К оплате</h2>
                <strong className="right sum">{order.settlement === 'COMPANY_ACCOUNT'
                  ? 'По счёту' : money(fromCents(remaining > 0n ? remaining : 0n))}</strong>
              </div>
            </section>
          )}
          {/* THE MOVE. One card, one sentence, one button — because at any moment an order has exactly
              one thing that should happen to it, and a rail of eight buttons is a menu, not an
              instruction. */}
          <section className="card">
            <div className="card-h" id="hand-back">
              <h2>Что дальше</h2>
            </div>
            <div className="card-b">
              {/*
                The sentence is only printed when NOTHING ON THIS CARD PERFORMS IT.

                The button below carries the next step in its own words — «Оформить доп-согласование»,
                «Отметить готовым» — so printing the same words directly above it was a label for a
                label. What survives is the case the card cannot act on in place: money owed on a car
                that has already gone, where the sentence names the sum and the form that takes it is
                further down the page.
              */}
              {!hasPrimary && (
                <div className="onext" style={{ fontSize: '14px', whiteSpace: 'normal' }}>
                  {nextAction ?? <span className="faint">Заказ закрыт — машина выдана и оплачена.</span>}
                </div>
              )}

              {risks.length > 0 && (
                <div className="orisks" style={{ marginTop: hasPrimary ? 0 : '.5rem' }}>
                  {risks.map((r) => (
                    <RiskBadge key={r.label} risk={r} />
                  ))}
                </div>
              )}

              {/*
                THE INK BUTTON *IS* THE NEXT STEP — the one this card just named, not merely a step.

                For a READY car with a stale consent the card used to say «Оформить доп-согласование»
                and then offer «Выдать машину» in ink: the loudest control on the screen contradicting
                the sentence directly above it. Ink is not decoration, it is the app telling someone
                what to do, and an admin working fast reads the button rather than the paragraph.

                The hand-back does not disappear — whether a stale act actually blocks delivery is the
                tenant's acceptance-act policy and not this screen's guess — it just stops being the
                thing the eye lands on.
              */}
              <div className="row" style={{ marginTop: '.9rem' }}>
                {blocked ? (
                  <>
                    <Link href={`/orders/${orderId}/act`} className="btn primary fixed">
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
                ) : (
                  <>
                    {handBackFirst ? (
                      <>
                        <form action={deliver.bind(null, orderId)}>
                          <button className="btn primary" type="submit">
                            Выдать машину
                          </button>
                        </form>
                        {next && (
                          <form action={changeStatus.bind(null, orderId, next)}>
                            <button className="btn" type="submit">
                              {stepLabelOf(next)}
                            </button>
                          </form>
                        )}
                      </>
                    ) : next ? (
                      <form action={changeStatus.bind(null, orderId, next)}>
                        <button className="btn primary" type="submit">
                          {stepLabelOf(next)}
                        </button>
                      </form>
                    ) : handBack ? (
                      <form action={deliver.bind(null, orderId)}>
                        <button className="btn primary" type="submit">
                          Выдать машину
                        </button>
                      </form>
                    ) : null}

                    <Link href={`/orders/${orderId}/act`} className="btn fixed">
                      Акт приёмки
                    </Link>
                  </>
                )}

                {/* Бумага, которую клиент уносит: товарный чек или акт выполненных работ. Стоит ВНЕ
                    развилки `blocked` намеренно — устаревшее согласие на состав работ мешает выдать
                    машину, но не мешает распечатать, что сделано и почём. Внутри ветки кнопка
                    пропадала бы ровно у тех заказов, где админ дольше всего объясняется с клиентом
                    (поймано на ревью Codex). Мастеру не показываем: на листе цены. */}
                {canSeeMoney && (
                  <Link href={`/orders/${orderId}/print`} className="btn fixed">
                    Распечатать
                  </Link>
                )}
              </div>

              {handBack && (
                <p className="faint" style={{ margin: '.7rem 0 0' }}>
                  {writesOff
                    ? 'Выдача спишет материалы по нормам и закроет заказ: менять его потом будет нельзя.'
                    : 'Выдача закроет заказ: менять его потом будет нельзя.'}{' '}
                  Если для этих работ нужен акт, сначала оформите его.
                </p>
              )}
            </div>
          </section>

          {/* The properties of the record. The single `.pill` on this screen lives here — the status is
              a fact about the car, and facts belong on the rail. */}
          <section className="card">
            <div className="card-h">
              <h2>Сведения</h2>
            </div>
            <div className="card-b">
              <dl className="props">
                <dt>Статус</dt>
                <dd>
                  <span className={`pill st-${order.status.toLowerCase()}`}>{STATUS_LABELS[order.status]}</span>
                </dd>

                <dt>Клиент</dt>
                <dd>
                  {canSeeMoney ? (
                    <Link href={`/clients?peek=${order.client.id}`} scroll={false}>
                      {order.client.name}
                    </Link>
                  ) : (
                    order.client.name
                  )}
                </dd>

                {canSeeMoney && order.clientBonusAvailable != null && (
                  <>
                    <dt>Доступно бонусов</dt>
                    <dd className="num">{bonusPoints(order.clientBonusAvailable)}</dd>
                  </>
                )}

                {/* A `tel:` link, because the admin is standing next to the car with a phone in their
                    hand and «позвонить клиенту» is the commonest thing anyone does from this screen. */}
                {order.client.phone && (
                  <>
                    <dt>Телефон</dt>
                    <dd className="num">
                      <a href={`tel:${order.client.phone}`}>{order.client.phone}</a>
                    </dd>
                  </>
                )}

                <dt>Машина</dt>
                <dd>
                  <Link href={`/orders?vehicleId=${order.vehicle.id}`}>{carOf(order)}</Link>
                </dd>

                {canSeeMoney && (
                  <>
                    <dt>Класс кузова</dt>
                    <dd>
                      <VehicleClassEditor
                        orderId={orderId}
                        vehicleClass={order.vehicleClass}
                        blockedByStatus={vehicleClassBlockedByStatus}
                         discountAmount={order.discountAmount}
                        discountPct={order.discountPct}
                      />
                    </dd>
                  </>
                )}

                <dt>Мастер</dt>
                <dd>{order.master?.name ?? <span className="faint">не назначен</span>}</dd>

                <dt>Открыт</dt>
                <dd className="num">{formatShortMoment(order.createdAt)}</dd>

                <dt>Документы</dt>
                <dd>
                  {acts.acts.length === 0 ? (
                    <span className="faint">актов нет</span>
                  ) : (
                    <Link href={`/orders/${orderId}/act`}>
                      {acts.acts.length} {acts.acts.length === 1 ? 'документ' : 'документа'}
                    </Link>
                  )}
                </dd>

              </dl>
              {canSeeMoney && <SavedAdminPicker label="Ответственный администратор" empty="Не назначен"
                current={order.responsibleAdmin} admins={shift?.admins ?? []} notice="Ответственный сохранён"
                saveAction={order.status === 'DELIVERED' ? undefined : setResponsibleAdmin.bind(null, orderId, order.responsibleAdminId)} />}
            </div>
          </section>

          {canSeeMoney && (order.status === 'NEW' || order.status === 'IN_PROGRESS') && (
            <section className="card" aria-label="Удаление заказа">
              <div className="card-b">
                {order.deleteBlocker === null ? (
                  <DeleteOrder orderId={orderId} />
                ) : (
                  <p className="faint" style={{ margin: 0 }}>
                    Удалить заказ нельзя: {order.deleteBlocker}.
                  </p>
                )}
              </div>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}

function trimPct(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}
