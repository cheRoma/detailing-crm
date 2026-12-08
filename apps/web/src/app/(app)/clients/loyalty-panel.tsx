'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import type { ClientLoyalty } from '@/lib/clients';
import { AttemptKeys } from '@/lib/attempt-key';
import { callAction } from '@/lib/call-action';
import { bonusPoints, formatDate, formatShortMoment, fromCents, parseMoneyInput, toCents } from '@/lib/format';
import { formString } from '@/lib/form-data';
import { adjustLoyalty, saveLoyaltySettings } from './loyalty-actions';

const kinds: Record<string, string> = {
  EARN: 'Начислено за заказ', REVERSE: 'Отмена начисления', REDEEM: 'Оплата бонусами',
  CREDIT: 'Ручное начисление', DEBIT: 'Ручное списание',
};

export function LoyaltyPanel({ data, clientId, owner, today }: {
  data: ClientLoyalty; clientId: string; owner: boolean; today: string;
}) {
  const [mode, setMode] = useState(data.mode);
  const [operation, setOperation] = useState('CREDIT');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const working = useRef(false);
  const attempts = useRef(new AttemptKeys<'adjust'>()).current;
  const hasBalance = toCents(data.available) > 0n;

  const submit = async (e: FormEvent<HTMLFormElement>, action: 'settings' | 'adjust') => {
    e.preventDefault();
    if (working.current) return;
    const form = e.currentTarget;
    const fields = new FormData(form);
    working.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      if (action === 'settings') {
        const result = await callAction(() => saveLoyaltySettings(clientId, mode === 'BONUS'
          ? { mode, fullRedemption: fields.has('fullRedemption') }
          : { mode, discountPct: Number(fields.get('discountPct')) }));
        if (result?.error) return setError(result.error);
        setNotice('Условия сохранены.');
      } else {
        const amount = parseMoneyInput(formString(fields.get('amount')));
        const reason = formString(fields.get('reason')).trim();
        if (amount === null || amount <= 0n || !reason) return setError('Укажите положительную сумму и причину операции.');
        const kind: 'CREDIT' | 'DEBIT' = operation === 'DEBIT' ? 'DEBIT' : 'CREDIT';
        const expiresOn = formString(fields.get('expiresOn'));
        const body = { kind, amount: fromCents(amount), reason, ...(expiresOn ? { expiresOn } : {}) };
        const result = await callAction(() => adjustLoyalty(clientId, body, attempts.keyFor('adjust', body)));
        if (result?.error) return setError(result.error);
        attempts.succeeded('adjust');
        form.reset();
        setOperation('CREDIT');
        setNotice('Операция записана.');
      }
    } finally {
      setBusy(false);
      working.current = false;
    }
  };

  return (
    <section className="loyalty-panel" aria-label="Бонусы и скидка">
      <h3 className="dr-s">Бонусы и скидка</h3>
      {!data.enabled ? <p className="faint">Программа ещё не действует.</p> : <>
        <dl className="props">
          <dt>Условия клиента</dt><dd>{data.mode === 'BONUS' ? 'Бонусы · возврат 5 %' : `Постоянная скидка ${data.discountPct} %`}</dd>
          <dt>Доступно бонусов</dt><dd className="num strong">{bonusPoints(data.available)}</dd>
          {data.mode === 'BONUS' && <><dt>Лимит на заказ</dt><dd>{data.fullRedemption ? 100 : 70} %</dd></>}
          {data.nextExpiry && <><dt>Использовать до</dt><dd>{formatDate(data.nextExpiry.date)} включительно · {bonusPoints(data.nextExpiry.amount)}</dd></>}
        </dl>
        {owner && <>
          <details>
            <summary>Изменить условия</summary>
            <form onSubmit={(e) => submit(e, 'settings')}>
              <fieldset disabled={busy}>
                <label>Вариант программы
                  <select value={mode} onChange={(e) => setMode(e.target.value as ClientLoyalty['mode'])}
                    aria-describedby={data.mode === 'BONUS' && hasBalance ? 'loyalty-switch-hint' : undefined}>
                    <option value="BONUS">Бонусы</option>
                    <option value="DISCOUNT" disabled={data.mode === 'BONUS' && hasBalance}>Постоянная скидка</option>
                  </select>
                </label>
                {mode === 'BONUS' ? <>
                  <label className="row"><input className="fixed" type="checkbox" name="fullRedemption" defaultChecked={data.fullRedemption} />
                    <span>Можно оплатить весь заказ бонусами</span></label>
                  {hasBalance && <p className="faint" id="loyalty-switch-hint">
                    Для перехода на скидку клиенту нужно потратить остаток. В последнем заказе спишите бонусы
                    и примите доплату кнопкой «Принять оплату». Когда баланс станет нулевым, сохраните здесь
                    постоянную скидку, затем выдайте машину. Новые 5 % за этот заказ не начислятся.
                  </p>}
                </> : <label>Постоянная скидка, %<input name="discountPct" type="number" required min="0" max="100" step="1" defaultValue={data.discountPct} /></label>}
                <button className="btn small" type="submit">Сохранить условия</button>
              </fieldset>
            </form>
          </details>
          {data.mode === 'BONUS' && <details>
            <summary>Начислить или списать бонусы</summary>
            <form onSubmit={(e) => submit(e, 'adjust')}>
              <fieldset disabled={busy}>
                <label>Операция
                  <select value={operation} onChange={(e) => setOperation(e.target.value)}>
                    <option value="CREDIT">Начисление</option>
                    <option value="IMPORT">Перенос из YClients</option>
                    <option value="DEBIT">Списание</option>
                  </select>
                </label>
                <label>Количество бонусов<input name="amount" type="number" inputMode="decimal" min="0.01" max="9999999999.99" step="0.01" required /></label>
                {operation !== 'DEBIT' && <label>Последний день действия
                  <input type="date" name="expiresOn" min={today} required={operation === 'IMPORT'} />
                </label>}
                {operation === 'IMPORT' && <p className="faint">Введите отдельно каждую сумму со своим сроком из YClients.</p>}
                {operation === 'CREDIT' && <p className="faint">Если оставить дату пустой, бонусы будут действовать шесть месяцев.</p>}
                <label>Причина операции<input name="reason" required maxLength={1000} /></label>
                <button className="btn small" type="submit">Записать операцию</button>
              </fieldset>
            </form>
          </details>}
        </>}
        {error && <div className="banner err" role="alert">{error}</div>}
        {notice && <p role="status">{notice}</p>}
        <h4>История бонусов</h4>
        {data.history.length === 0 ? <p className="faint">Операций ещё нет.</p> :
          <ul className="tl">{data.history.map((entry) => (
            <li key={entry.id}>
              <b>{kinds[entry.kind] ?? entry.kind} · {bonusPoints(entry.amount)}</b>
              <time dateTime={entry.date}>{formatShortMoment(entry.date)}</time>
              <div className="det">
                {[entry.reason, entry.authorName].filter(Boolean).join(' · ')}{' '}
                {entry.orderId && <Link href={`/orders/${entry.orderId}`}>Заказ →</Link>}
              </div>
            </li>
          ))}</ul>}
      </>}
    </section>
  );
}
