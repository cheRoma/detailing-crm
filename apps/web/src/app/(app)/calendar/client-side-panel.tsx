'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ClientOverview } from '@/lib/clients';
import { formatDate, formatShortMoment, money, toCents } from '@/lib/format';
import { loadClientOverviewAction } from './booking-actions';

// `lib/orders` is server-only; four words are cheaper than splitting it.
const ORDER_STATUS: Record<ClientOverview['recent'][number]['status'], string> = {
  NEW: 'Новый',
  IN_PROGRESS: 'В работе',
  READY: 'Готов',
  DELIVERED: 'Выдан',
};

/** «−12 800 ₽» with a real minus: a hyphen next to money reads as a dash, not as a sign. */
const signed = (v: string) => money(v).replace(/^-/, '−');

/**
 * Карточка клиента СБОКУ от записи — «как в YClients» (видео студии 17.11): нажал на клиента в записи,
 * и справа видно, сколько он ездит, кто и что делал, сколько продано и сколько оплачено. Без перехода
 * на другой экран: админ в этот момент держит запись открытой и говорит с человеком.
 *
 * БАЛАНС — НЕ ДОЛГ, и подпись говорит это вслух. Долг (`/today`, карточка клиента) — только готовые и
 * выданные; баланс — все заказы в любом статусе, как считает YClients, с которым студия сверяется.
 *
 * Отказ загрузки — словами, не нулями: «0 ₽» на месте неизвестного — враньё о деньгах.
 */
export function ClientSidePanel({
  client,
  onClose,
}: {
  client: { id: string; name: string; phone: string | null };
  onClose: () => void;
}) {
  type Loaded = { overview: ClientOverview } | { error: string };
  // Keyed by client: a result for someone else (the booking switched underneath) reads as «loading».
  const [loaded, setLoaded] = useState<{ id: string; res: Loaded } | null>(null);
  const state = loaded?.id === client.id ? loaded.res : null;

  useEffect(() => {
    let live = true;
    const id = client.id;
    loadClientOverviewAction(id).then(
      (res) => live && setLoaded({ id, res }),
      () => live && setLoaded({ id, res: { error: 'Не удалось загрузить карточку клиента.' } }),
    );
    return () => {
      live = false;
    };
  }, [client.id]);

  return (
    <aside className="drawer client-side" aria-label={`Клиент — ${client.name}`}>
      <div className="dr-h">
        <div className="dr-t">
          <h2>{client.name}</h2>
          {client.phone && (
            <a href={`tel:${client.phone}`} className="tnum" style={{ fontSize: '13.5px' }}>
              {client.phone}
            </a>
          )}
        </div>
        <button className="btn small x" type="button" onClick={onClose} aria-label="Закрыть карточку клиента">
          ✕
        </button>
      </div>

      <div className="dr-b">
        {state === null ? (
          <p className="faint" style={{ margin: 0 }}>
            Загружаем…
          </p>
        ) : 'error' in state ? (
          <div className="banner err" role="alert">
            <span aria-hidden>✕</span>
            <span>{state.error}</span>
          </div>
        ) : (
          <Overview o={state.overview} />
        )}
      </div>

      <div className="dr-f">
        <Link className="btn" href={`/clients?peek=${client.id}`}>
          Вся карточка клиента →
        </Link>
      </div>
    </aside>
  );
}

function Overview({ o }: { o: ClientOverview }) {
  const balance = o.balance.startsWith('-') ? 'neg' : 'ok';
  return (
    <>
      <section>
        <h3 className="dr-s">Сводка</h3>
        <dl className="props">
          <dt>Последний визит</dt>
          <dd className="num">{o.lastVisitAt ? formatShortMoment(o.lastVisitAt) : <span className="faint">не было</span>}</dd>
          <dt>Всего визитов</dt>
          <dd className="num">{o.visits}</dd>
          {o.firstVisitAt && (
            <>
              <dt>У нас с</dt>
              <dd className="num">{formatDate(o.firstVisitAt)}</dd>
            </>
          )}
          <dt>Продано</dt>
          <dd className="num">{money(o.sold)}</dd>
          <dt>{o.bonusRedeemed ? 'Оплачено деньгами' : 'Оплачено'}</dt>
          <dd className="num">{money(o.paid)}</dd>
          {o.bonusRedeemed && <><dt>Списано бонусами</dt><dd className="num">{money(o.bonusRedeemed)}</dd></>}
          <dt>Баланс</dt>
          <dd className="num strong" data-balance={balance}>
            {balance === 'neg' ? <span className="danger-text" style={{ fontSize: 'inherit' }}>{signed(o.balance)}</span> : money(o.balance)}
          </dd>
        </dl>
        <p className="faint" style={{ margin: '.4rem 0 0', fontSize: '12.5px' }}>
          Баланс — оплачено{o.bonusRedeemed && ' плюс списанные бонусы'} минус продано по всем заказам, в том числе не выданным.
        </p>
      </section>

      <section>
        <h3 className="dr-s">
          Визиты
          {o.visits > o.recent.length && (
            <span className="faint">
              {' '}
              · последние {o.recent.length} из {o.visits}
            </span>
          )}
        </h3>
        {o.recent.length === 0 ? (
          <p className="faint" style={{ margin: 0 }}>
            Заказов ещё не было.
          </p>
        ) : (
          <ul className="tl">
            {o.recent.map((v) => (
              <li key={v.orderId} className={v.status === 'DELIVERED' ? 'mark' : undefined}>
                <b>
                  <Link href={`/orders/${v.orderId}`}>
                    {v.services.length > 0 ? v.services.join(', ') : 'Без работ'} — {money(v.total)}
                  </Link>
                </b>
                <time dateTime={v.at}>{formatShortMoment(v.at)}</time>
                <div className="det">
                  {ORDER_STATUS[v.status]}
                  {' · '}
                  {v.masters.length > 0 ? v.masters.join(', ') : <span className="faint">мастер не указан</span>}
                  {' · '}
                  <Paid v={v} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Paid({ v }: { v: ClientOverview['recent'][number] }) {
  if (v.settlement === 'COMPANY_ACCOUNT') return <span className="faint">по счёту</span>;
  const total = toCents(v.total);
  const paid = toCents(v.paid);
  if (v.bonusRedeemed) {
    return <span>{paid + toCents(v.bonusRedeemed) >= total ? 'оплачен' : 'частичная оплата'} ·
      деньгами {money(v.paid)}, бонусами {money(v.bonusRedeemed)}</span>;
  }
  if (total === 0n) return null;
  if (paid >= total) return <span>оплачен</span>;
  if (paid <= 0n) return <span className="danger-text">не оплачен</span>;
  return <span className="danger-text">оплачено {money(v.paid)} из {money(v.total)}</span>;
}
