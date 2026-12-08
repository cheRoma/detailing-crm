'use client';

import { useRef, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { voidOrderPayment } from './actions';

export function PaymentRow({ orderId, paymentId, method, when, amount, canVoid }: {
  orderId: string; paymentId: string; method: string; when: string; amount: string; canVoid: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function confirm() {
    if (inFlight.current) return;
    if (!reason.trim()) {
      setError('Укажите причину отмены.');
      return;
    }
    inFlight.current = true;
    setError('');
    setBusy(true);
    try {
      const failure = await voidOrderPayment(orderId, paymentId, reason.trim());
      if (failure) setError(failure.error);
    } catch (e) {
      unstable_rethrow(e);
      setError('Ответ не пришёл. Можно повторить отмену.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <td>{method}</td>
        <td className="num muted">{when}</td>
        <td className="num">{amount}</td>
        {canVoid && (
          <td><button className="btn small" type="button" aria-expanded={asking}
            onClick={() => { setAsking(!asking); setError(''); }} disabled={busy}>Отменить оплату</button></td>
        )}
      </tr>
      {asking && (
        <tr><td colSpan={4}>
          <form action={confirm}>
            <p>Отменить {amount} ({method}, {when})? Поступления за этот день уменьшатся. Возврата через кассу или банк не будет.</p>
            <label htmlFor={`void-${paymentId}`}>Причина отмены</label>
            <input id={`void-${paymentId}`} required maxLength={500} value={reason} disabled={busy}
              onChange={(e) => setReason(e.target.value)} />
            {error && <p className="banner err" role="alert">{error}</p>}
            <div className="row" style={{ marginTop: '.5rem' }}>
              <button className="btn danger" type="submit" disabled={busy}>{busy ? 'Отменяем…' : 'Подтвердить отмену'}</button>
              <button className="btn" type="button" disabled={busy} onClick={() => { setAsking(false); setError(''); }}>Оставить оплату</button>
            </div>
          </form>
        </td></tr>
      )}
    </>
  );
}
