'use client';

import { useRef, useState } from 'react';
import { callAction } from '@/lib/call-action';
import type { MasterRef } from '@/lib/references';
import type { IncludedWashStage } from '@/lib/service-types';
import { markIncludedWash } from './actions';

export function WashPerformer({ orderId, stage, serviceId, masters, reason }: {
  orderId: string; stage: IncludedWashStage; serviceId: string | null; masters: MasterRef[]; reason: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  async function save(masterId: string) {
    if (!serviceId || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await callAction(() => markIncludedWash(orderId, stage, masterId, serviceId));
      if (result?.error) setError(result.error);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {serviceId && <PerformerForm key={serviceId} masters={masters} busy={busy} onSave={save} onSelect={() => setError('')} />}
      {reason && <p className="faint">{reason}</p>}
      {error && <p className="danger-text" role="alert">{error === reason ? 'Работа не записана.' : error}</p>}
    </>
  );
}

function PerformerForm({ masters, busy, onSave, onSelect }: {
  masters: MasterRef[]; busy: boolean; onSave: (masterId: string) => Promise<void>; onSelect: () => void;
}) {
  const [masterId, setMasterId] = useState('');
  const selected = masters.some((m) => m.id === masterId) ? masterId : '';
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (selected) void onSave(selected); }}>
      <label>Исполнитель
        <select required value={selected} disabled={busy} onChange={(e) => { setMasterId(e.target.value); onSelect(); }}>
          <option value="">{masters.length ? 'Выберите мастера' : 'Нет активных мастеров'}</option>
          {masters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <button className="btn fixed" type="submit" disabled={!selected || busy}>
        {busy ? 'Сохраняю…' : 'Отметить'}
      </button>
    </form>
  );
}
