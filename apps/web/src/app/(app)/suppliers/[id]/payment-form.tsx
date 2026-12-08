'use client';

import { useRef, useState, useTransition } from 'react';
import { AttemptKeys } from '@/lib/attempt-key';
import { fromCents, money, parseMoneyInput } from '@/lib/format';
import { blankToNull } from '@/lib/supplier-format';
import { addSupplierPaymentAction } from '../actions';

const METHODS: Array<{ value: string; label: string }> = [
  { value: 'TRANSFER', label: 'Перевод' },
  { value: 'CASH', label: 'Наличные' },
  { value: 'CARD', label: 'Карта' },
  { value: 'SBP_QR', label: 'СБП' },
];

/**
 * «Отметить оплату» поставщику.
 *
 * КЛЮЧ ПОПЫТКИ, а не ключ нажатия. Оплата аддитивна: связь оборвалась после записи, человек нажал ещё
 * раз — без ключа это была бы вторая оплата и долг, ушедший в минус на ту же сумму. `AttemptKeys`
 * отдаёт тот же ключ, пока сумма, способ и заметка те же, и сбрасывает его только успехом; сервер на
 * уже записанный ключ отвечает 409, и лист называет это тем, что оно есть: «оплата уже записана».
 *
 * Сумма разбирается `parseMoneyInput` (тот же `toCents`, что считает остатки), а не `parseFloat`.
 */
export function SupplierPaymentForm({ supplierId }: { supplierId: string }) {
  const attempts = useRef(new AttemptKeys<'payment'>()).current;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('TRANSFER');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const cents = parseMoneyInput(amount);
  const ready = cents !== null && cents > 0n;

  const submit = () => {
    if (cents === null || cents <= 0n) return;
    const payload = { amount: Number(fromCents(cents)), method, note: blankToNull(note) };
    start(async () => {
      setError(null);
      setDone(null);
      try {
        const res = await addSupplierPaymentAction(supplierId, {
          ...payload,
          idempotencyKey: attempts.keyFor('payment', payload),
        });
        if ('error' in res) return setError(res.error);
        attempts.succeeded('payment');
        setDone(
          res.replayed
            ? `Эта оплата (${money(fromCents(cents))}) уже была записана — второй раз не записали.`
            : `Оплата ${money(fromCents(cents))} записана.`,
        );
        setAmount('');
        setNote('');
      } catch {
        // ОБРЫВ: запрос мог дойти и записаться, а ответ — пропасть. Повтор той же суммы тем же способом
        // уйдёт с тем же ключом, и сервер его узнает, поэтому честный совет — «нажмите ещё раз».
        setError(
          'Связь оборвалась. Нажмите «Отметить оплату» ещё раз, не меняя суммы: если оплата уже записалась, второй раз она не запишется.',
        );
      }
    });
  };

  return (
    <div className="sheet-s" style={{ marginTop: '1rem' }}>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}
      {done && (
        <div className="banner ok" role="status">
          <span aria-hidden>✓</span>
          <span>{done}</span>
        </div>
      )}
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="fixed" style={{ flex: '1 1 8rem' }}>
          Сумма, ₽
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="12 000"
            aria-label="Сумма оплаты"
          />
        </label>
        <label className="fixed" style={{ flex: '1 1 8rem' }}>
          Способ
          <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Способ оплаты">
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="fixed" style={{ flex: '2 1 12rem' }}>
          Заметка
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="по счёту № 41" aria-label="Заметка к оплате" />
        </label>
        <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
          {pending ? 'Записываем…' : 'Отметить оплату'}
        </button>
      </div>
      {amount.trim() !== '' && !ready && <div className="danger-text">Сумма — число больше нуля, до копеек: 12 000 или 1 234,50.</div>}
    </div>
  );
}
