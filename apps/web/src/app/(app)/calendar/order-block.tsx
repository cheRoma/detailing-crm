'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { callAction } from '@/lib/call-action';
import { AttemptKeys } from '@/lib/attempt-key';
import { checkoutState, type SheetOrder } from '@/lib/checkout';
import { canHandBackNow } from '@/lib/hand-back';
import { fromCents, money, orderSubtotal, orderTotal, paidCents, toCents } from '@/lib/format';
import { applySheetDiscount, checkoutAction, deliverOrderAction, loadOrderForSheet, markOrderReadyAction } from './booking-actions';
import { applyDeliveredDiscount } from '../orders/[orderId]/actions';
import { DiscountFields } from '../discount-fields';
import { discountInput } from '@/lib/form-data';
import { BonusField } from '../bonus-field';
import { PaidTwinsNote } from '../orders/paid-twins-note';
import type { AdminRef } from '@/lib/admin-shifts';
import { AdminPicker } from '../admin-picker';
import { setResponsibleAdmin } from '../admin-actions';

// A copy of `STATUS_LABELS` (`lib/orders.ts`): that module is server-only and cannot load here.
const STATUS: Record<SheetOrder['status'], string> = {
  NEW: 'Новый',
  IN_PROGRESS: 'В работе',
  READY: 'Готов',
  DELIVERED: 'Выдан',
};

/**
 * The whole visit from the booking sheet (Slava, 20.11): status, money, «Готов», cash + card,
 * «Принять и выдать», «Выдать», and the two acts. OWNER/ADMIN only — the caller decides. Every action
 * keeps the sheet open and re-reads the order: the next step is right here, not behind a click.
 */
export function OrderBlock({ orderId, admins, onOrderChanged }: { orderId: string; admins: AdminRef[]; onOrderChanged: () => void }) {
  const router = useRouter();
  const [order, setOrder] = useState<SheetOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');
  const [bonus, setBonus] = useState('');
  const [editDiscount, setEditDiscount] = useState(false);
  const [twinOk, setTwinOk] = useState(false);
  const [pending, start] = useTransition();
  const attempts = useRef(new AttemptKeys<'pay' | 'payDeliver'>()).current;

  // Through `callAction`: a dropped connection or a deploy mid-load must become a message in the sheet,
  // not a forever «Загружаем заказ…» — and, after a payment, not the error screen over money that has
  // already been taken (Codex, 20.11).
  const load = () => callAction(() => loadOrderForSheet(orderId));
  // A failed RE-read drops the snapshot instead of keeping it: after a payment the old one shows the old
  // balance next to live buttons (Codex, 20.11). The sheet then says what failed and offers a retry.
  const apply = (res: Awaited<ReturnType<typeof load>>) => {
    if ('order' in res) setOrder(res.order);
    else {
      setOrder(null);
      setNotice(null);
      setError(res.error);
    }
  };
  const reload = async () => apply(await load());
  useEffect(() => {
    // `alive`: the sheet can be closed before the order arrives — a late answer must not land.
    let alive = true;
    void callAction(() => loadOrderForSheet(orderId)).then((res) => {
      if (!alive) return;
      if ('order' in res) setOrder(res.order);
      else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [orderId]);

  const act = (work: () => Promise<{ error: string } | void>, done: string, after?: () => void) => {
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await callAction(work);
      onOrderChanged();
      if (res?.error) {
        setError(res.error);
        // The refusal is often «the order moved under you» (paid or delivered in another tab): re-read
        // it so the sheet stops offering what the API just refused. Fields and attempt keys stay as
        // typed (Codex, 20.11). A good re-read keeps this error on screen; only `apply` on a failed
        // re-read replaces it.
        const fresh = await load();
        if ('order' in fresh) setOrder(fresh.order);
        else {
          // Neither the action's answer nor a re-read came back — a payment may have gone through.
          // No snapshot rather than an old one: the sheet shows this error with «Повторить».
          setOrder(null);
          setNotice(null);
        }
        return;
      }
      after?.();
      setNotice(done);
      await reload();
      router.refresh();
    });
  };

  if (!order) {
    return error ? (
      <div className="banner err" role="alert">
        <span aria-hidden>✕</span>
        <span>
          {error}{' '}
          <button
            className="btn small"
            type="button"
            disabled={pending}
            onClick={() => {
              setError(null);
              start(reload);
            }}
          >
            Повторить
          </button>{' '}
          <Link href={`/orders/${orderId}`}>Открыть заказ</Link>
        </span>
      </div>
    ) : (
      <p className="faint">Загружаем заказ…</p>
    );
  }

  const s = checkoutState(order, cash, card, bonus);
  const paid = paidCents(order.payments);
  const redeemed = toCents(order.bonusRedeemed ?? '0');
  const delivered = order.status === 'DELIVERED';
  const canEditDiscount = delivered ? s.showMoney : !order.hasPaymentHistory && !order.payments.length && redeemed === 0n;
  const pay = (deliver: boolean) => {
    const body = { cash: Number(fromCents(s.cash)), card: Number(fromCents(s.card)),
      ...(s.bonus > 0n ? { bonus: fromCents(s.bonus) } : {}), deliver };
    const slot = deliver ? 'payDeliver' : 'pay';
    act(
      () => checkoutAction(order.id, body, attempts.keyFor(slot, body)),
      deliver ? 'Оплата принята, машина выдана' : 'Оплата принята',
      () => {
        attempts.succeeded(slot);
        setCash('');
        setCard('');
        setBonus('');
        setTwinOk(false);
      },
    );
  };
  const twinBlocks = order.paidTwins.length > 0 && !twinOk;
  const open = order.status === 'NEW' || order.status === 'IN_PROGRESS';
  const canDeliver = canHandBackNow(order);

  return (
    <section className="receipt" aria-label="Заказ">
      <div className="sheet-s">Заказ</div>
      {order.settlement === 'COMPANY_ACCOUNT' ? (
        <p className="faint">Оплата по счёту</p>
      ) : (
        <div className="rtotal">
          <span>К оплате</span>
          <span className="tnum">{money(fromCents(s.remaining > 0n ? s.remaining : 0n))}</span>
        </div>
      )}
      <AdminPicker label="Ответственный администратор" empty="Не назначен" current={order.responsibleAdmin}
        admins={admins} disabled={pending} onPick={order.status === 'DELIVERED' ? undefined : (id) =>
          act(() => setResponsibleAdmin(orderId, order.responsibleAdminId, id), 'Ответственный сохранён')} />
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="banner ok" role="status">
          <span aria-hidden>✓</span>
          <span>{notice}</span>
        </div>
      )}
      <div className="rline">
        <span>Статус</span>
        <span className={`pill st-${order.status.toLowerCase()}`}>{STATUS[order.status]}</span>
      </div>
      <div className="rline">
        <span>Итого</span>
        <span className="tnum">{money(orderTotal(order))}</span>
      </div>
      <div className="rline">
        <span>{redeemed > 0n ? 'Оплачено деньгами' : 'Оплачено'}</span>
        <span className="tnum">{money(fromCents(paid))}</span>
      </div>
      {redeemed > 0n && <div className="rline"><span>Списано бонусами</span><span>{money(fromCents(redeemed))}</span></div>}
      {order.loyalty?.mode === 'DISCOUNT' && <p className="faint">У клиента постоянная скидка. Бонусы за этот заказ не начисляются.</p>}
      {(order.discountPct != null || toCents(order.discountAmount) > 0n) &&
        <div className="rline"><span>Скидка{order.discountPct != null && ` ${order.discountPct} %`}</span><span>{money(order.discountAmount)}</span></div>}

      {canEditDiscount && (
        editDiscount ? <form onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          const discount = discountInput(fields, order.discountAmount, order.discountPct ?? null);
          if (!Object.keys(discount).length) { setEditDiscount(false); return; }
          act(() => delivered
            ? applyDeliveredDiscount(order.id, discount, Number(order.discountAmount), Number(fromCents(s.remaining)))
            : applySheetDiscount(order.id, discount), 'Скидка сохранена', () => {
            setEditDiscount(false);
            setCash(''); setCard(''); setBonus('');
          });
        }}>
          <DiscountFields key={`${order.discountAmount}:${s.remaining}`} remaining={delivered ? fromCents(s.remaining) : undefined}
            subtotal={orderSubtotal(order)} amount={order.discountAmount} percent={order.discountPct}
            preferPercent disabled={pending} reasonThreshold={order.discountReasonThreshold} journalled={order.discountLogActive} />
          <button className="btn small" type="submit" disabled={pending}>Применить скидку</button>{' '}
          <button className="btn small" type="button" disabled={pending} onClick={() => setEditDiscount(false)}>Отмена</button>
        </form> : <button className="btn small" type="button" disabled={pending} onClick={() => setEditDiscount(true)}>Изменить скидку</button>
      )}
      {s.showMoney && <PaidTwinsNote twins={order.paidTwins} />}
      {s.showMoney && !(editDiscount && canEditDiscount) && (
        <div className="row" style={{ flexWrap: 'wrap', gap: '.5rem', alignItems: 'end', marginTop: '.6rem' }}>
          {order.loyalty?.mode === 'BONUS' &&
            <BonusField loyalty={order.loyalty} remaining={s.remaining} value={bonus} onChange={setBonus} disabled={pending} />}
          {bonus && order.loyalty?.mode !== 'BONUS' && <button type="button" className="btn small" disabled={pending}
            onClick={() => setBonus('')}>Списание недоступно · убрать бонусы</button>}
          <div>
            <label htmlFor="ck-cash">Наличными</label>
            <input id="ck-cash" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="0" disabled={pending} />
          </div>
          <div>
            <label htmlFor="ck-card">Картой</label>
            <input id="ck-card" inputMode="decimal" value={card} onChange={(e) => setCard(e.target.value)} placeholder="0" disabled={pending} />
          </div>
          {order.paidTwins.length > 0 && (
            <label htmlFor="ck-twin" className="row" style={{ gap: '.4rem', alignItems: 'center', flexBasis: '100%' }}>
              <input id="ck-twin" type="checkbox" className="fixed" checked={twinOk} onChange={(e) => setTwinOk(e.target.checked)} />
              <span>Это другая работа, принять оплату</span>
            </label>
          )}
          <button className="btn" type="button" disabled={pending || !s.canPay || twinBlocks} onClick={() => pay(false)}>
            Принять оплату
          </button>
          {s.canPayAndDeliver && (
            <button className="btn primary" type="button" disabled={pending || twinBlocks} onClick={() => pay(true)}>
              Принять и выдать
            </button>
          )}
          {s.over !== null && <span className="danger-text">Больше остатка на {money(fromCents(s.over))}</span>}
          {s.invalid && <span className="danger-text">Введите сумму цифрами, например 1500 или 1500,50</span>}
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap', gap: '.5rem', marginTop: '.6rem' }}>
        {open && (
          <button className="btn" type="button" disabled={pending} onClick={() => act(() => markOrderReadyAction(order.id), 'Отмечено: готов')}>
            Готов
          </button>
        )}
        {canDeliver && (
          <button className="btn" type="button" disabled={pending} onClick={() => act(() => deliverOrderAction(order.id), 'Машина выдана')}>
            Выдать
          </button>
        )}
        <Link className="btn small" href={`/orders/${order.id}/act?kind=INTAKE`}>
          Акт приёма
        </Link>
        <Link className="btn small" href={`/orders/${order.id}/act?kind=HANDBACK`}>
          Акт выдачи
        </Link>
      </div>
    </section>
  );
}
