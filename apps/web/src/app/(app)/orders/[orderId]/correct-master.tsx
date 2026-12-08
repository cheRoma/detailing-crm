'use client';

import { useRef, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { newAttemptKey } from '@/lib/attempt-key';
import { actionFailureMessage } from '@/lib/action-failure';
import { money } from '@/lib/format';
import type { MasterCorrectionPreview } from '@/lib/orders';
import { confirmMasterCorrection, previewMasterCorrection } from './actions';

type Person = { id: string; name: string };
type Props = {
  orderId: string; itemId: string;
  current: Array<Person & { sharePct: number }>;
  masters: Person[];
};

export function CorrectMaster({ summary, ...props }: Props & { summary: string }) {
  const [open, setOpen] = useState(false);
  if (open) return <CorrectionForm {...props} close={() => setOpen(false)} />;
  return (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
      <span className="faint">{summary}</span>
      <button type="button" className="btn small" onClick={() => setOpen(true)}>Исправить мастера</button>
    </div>
  );
}

function CorrectionForm({ orderId, itemId, current, masters, close }: Props & { close: () => void }) {
  const [from, setFrom] = useState(current[0]?.id ?? '');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<MasterCorrectionPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [attemptKey, setAttemptKey] = useState('');
  // A refused confirmation refreshes the card. Start the next preview with a participant who
  // still exists; only an already previewed request keeps its original pair for a network retry.
  const source = preview || current.some((person) => person.id === from) ? from : (current[0]?.id ?? '');
  const recipients = masters.filter((person) => person.id !== source);
  const target = preview || recipients.some((person) => person.id === to) ? to : '';

  async function submit() {
    if (inFlight.current || !target || (preview && !reason.trim())) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      if (!preview) {
        const result = await previewMasterCorrection(orderId, itemId, source || null, target);
        if (result.preview) {
          setFrom(source);
          setTo(target);
          setPreview(result.preview);
        } else setError(result.error);
        return;
      }
      // A lost response may hide a committed correction. Freeze its payload and replay this key.
      const key = attemptKey || newAttemptKey();
      setAttemptKey(key);
      const result = await confirmMasterCorrection(orderId, itemId, {
        fromUserId: from || null, toUserId: to, reason: reason.trim(), previewToken: preview.previewToken,
      }, key);
      if (!result) return close();
      setAttemptKey('');
      setPreview(null);
      setError(result.error);
    } catch (e) {
      unstable_rethrow(e);
      setError(actionFailureMessage(e));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  return (
    <form action={submit}>
      {!preview && <div className="row">
        <label>Прежний мастер
          <select value={source} disabled={busy || current.length <= 1}
            onChange={(e) => { setFrom(e.target.value); setTo(''); setError(''); }}>
            {current.length === 0 && <option value="">Не назначен</option>}
            {current.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sharePct}%</option>)}
          </select>
        </label>
        <label>Новый мастер
          <select value={target} required disabled={busy} onChange={(e) => { setTo(e.target.value); setError(''); }}>
            <option value="">Выберите мастера</option>
            {recipients.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>}
      {preview && (
        <>
          <p>Доля работы: {Number(preview.sharePct)}%. {preview.rows.find((p) => p.userId === from)?.name ?? 'Без мастера'} → {preview.rows.find((p) => p.userId === to)?.name}.</p>
          <table>
            <caption>Начисления за весь заказ</caption>
            <thead><tr><th scope="col">Мастер</th><th scope="col">Было</th><th scope="col">Станет</th></tr></thead>
            <tbody>{preview.rows.map((row) => (
              <tr key={row.userId}>
                <th scope="row">{row.name}{row.manual && <div className="muted">Сумма из «Расходов» сохраняется</div>}</th>
                <td className="num">{money(row.before)}</td><td className="num">{money(row.after)}</td>
              </tr>
            ))}</tbody>
          </table>
          <label>Причина исправления
            <input required maxLength={500} value={reason} disabled={busy || !!attemptKey} onChange={(e) => setReason(e.target.value)} />
          </label>
        </>
      )}
      {error && <p className="banner err" role="alert">{error}</p>}
      <div className="segment" style={{ marginTop: '.5rem' }}>
        <button className="btn primary" type="submit" disabled={busy || !target || (!!preview && !reason.trim())}>
          {preview ? 'Подтвердить замену' : 'Проверить начисления'}
        </button>
        {preview && !attemptKey && (
          <button type="button" className="btn" disabled={busy} onClick={() => { setPreview(null); setError(''); }}>Изменить выбор</button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={close}>Закрыть</button>
      </div>
    </form>
  );
}
