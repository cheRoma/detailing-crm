'use client';

import { useState, useTransition } from 'react';
import { callAction } from '@/lib/call-action';
import type { IncludedWashStage, Service } from '@/lib/service-types';
import { setWashTariff, setWrapEligibility } from './actions';

const stages: { key: IncludedWashStage; label: string }[] = [
  { key: 'INTAKE', label: 'При приёме' },
  { key: 'HANDBACK', label: 'Перед выдачей' },
];

type Choice = { id: string; label: string; disabled?: boolean };

function tariffUnavailableReason(service: Service): string {
  if (!service.active) return 'в архиве';
  if (service.openPrice) return 'открытая цена';
  if (!service.prices.some((row) => Number(row.price) >= 0)) return 'нет цен по классам';
  return '';
}

function ServiceChoice({ label, current, options, adding, pending, save }: {
  label: string; current: string; options: Choice[]; adding?: boolean; pending: boolean; save: (id: string) => void;
}) {
  const [draft, setDraft] = useState(current);
  // Discard a vanished candidate before rendering again. The empty option is an explicit edit.
  if (draft !== current && draft !== '' && !options.some((s) => s.id === draft && !s.disabled)) {
    setDraft(current);
    return null;
  }
  const changed = draft !== current;
  return (
    <form className="row" aria-label={label} onSubmit={(event) => {
      event.preventDefault();
      if (changed && !pending) save(draft);
    }}>
      <label>{label}
        <select name="serviceId" value={draft} onChange={(e) => setDraft(e.target.value)} disabled={pending}>
          <option value="">{adding ? 'Выберите услугу' : 'Не задана'}</option>
          {options.map((s) => <option key={s.id} value={s.id} disabled={s.disabled}>{s.label}</option>)}
        </select>
      </label>
      <button className="btn small fixed" type="submit" disabled={!changed || pending}
        aria-label={adding ? 'Добавить' : `Сохранить: ${label}`}>{adding ? 'Добавить' : 'Сохранить'}</button>
    </form>
  );
}

export function IncludedWashSettings({ services, owner }: { services: Service[]; owner: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const eligible = services.filter((s) => s.includesWrapWashes);
  const counts = new Map<string, number>();
  for (const s of services) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
  const name = (s: Service) => counts.get(s.name) === 1 ? s.name : [s.name, s.category, s.id].filter(Boolean).join(' · ');
  const tariffChoices = services.filter((s) => !tariffUnavailableReason(s)).map((s) => ({ id: s.id, label: name(s) }));
  const save = (work: () => Promise<void | { error: string }>, message: string) => start(async () => {
    setError('');
    setNotice('');
    const result = await callAction(work);
    if (result?.error) setError(result.error);
    else setNotice(message);
  });

  return (
    <details className="card wash-settings">
      <summary>Мойки в составе оклейки</summary>
      <div className="card-b">
        <p className="muted">Клиенту обе мойки входят в цену оклейки. Для оплаты мойщика берётся тариф услуги по классу машины.</p>
        <h3 className="sheet-s">Какие услуги включают мойки</h3>
        {eligible.length === 0 ? <p className="faint">Пока ни одной.</p> : <ul>
          {eligible.map((s) => <li key={s.id}>
            {name(s)}{!s.active && ' (в архиве)'}{' '}
            {owner && <button className="btn small" type="button" aria-label={`Убрать: ${name(s)}`} disabled={pending}
              onClick={() => save(() => setWrapEligibility(s.id, false), 'Услуга убрана.')}>Убрать</button>}
          </li>)}
        </ul>}
        {owner && <ServiceChoice key={eligible.map((s) => s.id).join(',')} adding label="Основная услуга" current=""
          options={services.filter((s) => s.active && !s.includesWrapWashes).map((s) => ({ id: s.id, label: name(s) }))}
          pending={pending} save={(id) => save(() => setWrapEligibility(id, true), 'Услуга добавлена.')} />}

        <h3 className="sheet-s">Тарифы из прайса</h3>
        {stages.map(({ key, label }) => {
          const saved = services.find((s) => s.includedWashTariffs.some((t) => t.stage === key));
          const reason = saved && tariffUnavailableReason(saved);
          const savedName = saved ? name(saved) + (reason ? ` (${reason})` : '') : 'Не задана';
          if (!owner) return <p key={key}><b>{label}:</b> {savedName}</p>;
          const options = saved && reason ? [{ id: saved.id, label: savedName, disabled: true }, ...tariffChoices] : tariffChoices;
          return <ServiceChoice key={`${key}:${saved?.id ?? ''}`} label={label} current={saved?.id ?? ''}
            options={options} pending={pending}
            save={(id) => save(() => setWashTariff(key, id || null), `${label}: тариф ${id ? 'сохранён' : 'снят'}.`)} />;
        })}
        {error && <p className="banner err" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </div>
    </details>
  );
}
