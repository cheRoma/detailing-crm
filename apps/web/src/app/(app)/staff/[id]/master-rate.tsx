'use client';

import { useActionState, useState } from 'react';
import Link from 'next/link';
import { formatDate } from '@/lib/format';
import type { MasterRate } from '@/lib/payroll';
import { saveMasterRate } from './actions';

function rateLabel(percent: string | null) {
  return percent === null ? 'по условиям услуги' : `${Number(percent).toLocaleString('ru-RU')}%`;
}

export function MasterRateSection({ userId, today, rates }: { userId: string; today: string; rates: MasterRate[] }) {
  const current = rates.find((rate) => rate.effectiveFrom <= today)?.percent ?? null;
  const [mode, setMode] = useState('personal');
  const [state, action, pending] = useActionState(saveMasterRate.bind(null, userId), { error: '', saved: '' });

  return (
    <section className="card" style={{ marginBottom: '1rem' }} aria-labelledby="master-rate-heading">
      <div className="card-b">
        <h2 className="dr-s" id="master-rate-heading">Личная ставка мастера</h2>
        <p>Сейчас: <strong>{rateLabel(current)}</strong>.</p>
        <p className="faint">
          Процент считается с той части работы, которую сделал мастер. Если двое разделили работу за
          10 000 ₽ пополам, при ставке 40% этот мастер получит 2 000 ₽. Для услуг с фиксированной
          суммой в рублях остаются <Link href="/services">условия услуги</Link>.
        </p>
        <form action={action} onReset={(event) => event.preventDefault()} aria-label="Изменить личную ставку">
          <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label>Как считать
              <select name="mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="personal">Личный процент</option>
                <option value="service">По условиям услуги</option>
              </select>
            </label>
            {mode === 'personal' && (
              <label className="fixed" style={{ width: '9rem' }}>Процент мастера
                <input name="percent" type="number" inputMode="decimal" min="0" max="100" step="0.01" required />
              </label>
            )}
            <label className="fixed">С какой даты
              <input name="effectiveFrom" type="date" defaultValue={today} min={today} required />
            </label>
            <button className="btn fixed" type="submit" disabled={pending}>Сохранить ставку</button>
          </div>
          <small className="faint">Ставка определяется при выдаче машины. Прошлые выдачи не пересчитываются.</small>
          {state.error && <p className="banner err" role="alert">{state.error}</p>}
          {state.saved && <p role="status">{state.saved}</p>}
        </form>
        {rates.length > 0 && (
          <>
            <h3 className="dr-s">Ставки по датам</h3>
            <ul className="plain">{rates.map((rate) => (
              <li key={rate.effectiveFrom} className="tnum">{formatDate(rate.effectiveFrom)} · {rateLabel(rate.percent)}</li>
            ))}</ul>
          </>
        )}
      </div>
    </section>
  );
}
