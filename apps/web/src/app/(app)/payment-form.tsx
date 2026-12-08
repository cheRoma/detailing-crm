'use client';

import { useRef, useState, type ReactNode } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { AttemptKeys } from '@/lib/attempt-key';
import { actionFailureKind } from '@/lib/action-failure';
import { formString } from '@/lib/form-data';
import { fromCents, toCents } from '@/lib/format';
import { redemptionInput } from '@/lib/checkout';
import type { OrderCard } from '@/lib/orders';
import { BonusField } from './bonus-field';

export function PaymentForm({ recordPayment, initialAmount, defaultMethod, methods, children, loyalty }: {
  recordPayment: (body: { amount: number; method: string; bonus?: string }, key: string) => Promise<{ error: string } | null>;
  /** Null hides the form while allowing a stale attempt's error to remain visible. */
  initialAmount: string | null;
  defaultMethod: string;
  methods: Record<string, string>;
  children?: ReactNode;
  loyalty?: OrderCard['loyalty'];
}) {
  const attempts = useRef(new AttemptKeys<'payment'>()).current;
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState<string | null>(null);
  const [method, setMethod] = useState(defaultMethod);
  const [bonus, setBonus] = useState('');
  const remaining = toCents(initialAmount ?? '0');
  const { bonus: bonusCents, cashDue, exceedsBonusLimit } = redemptionInput(remaining, loyalty, bonus);
  const acceptsBonus = method === 'CASH' || method === 'CARD';
  const invalidBonus = bonusCents === null || exceedsBonusLimit;
  const [error, setError] = useState('');

  async function submit(element: HTMLFormElement) {
    if (inFlight.current) return;
    const form = new FormData(element);
    const entered = formString(form.get('amount'));
    const body = { amount: Number(entered), method: formString(form.get('method')),
      ...(bonusCents && acceptsBonus ? { bonus: fromCents(bonusCents) } : {}) };
    inFlight.current = true;
    setBusy(true);
    setError('');
    setAmount(entered); // Pin the submitted draft even if a refusal revalidates the order.
    try {
      const failure = await recordPayment(body, attempts.keyFor('payment', body));
      if (failure) {
        setError(failure.error);
        return;
      }
      attempts.succeeded('payment');
      element.reset();
      setAmount(null);
      setMethod(defaultMethod);
      setBonus('');
    } catch (e) {
      unstable_rethrow(e);
      setAmount(entered);
      setError(actionFailureKind(e) === 'stale'
        ? 'CRM обновилась. Обновите страницу и проверьте список оплат.'
        : 'Ответ не пришёл. Нажмите «Принять оплату» ещё раз с той же суммой и способом.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const alert = error && <div className="banner err" role="alert">{error}</div>;
  if (initialAmount === null) return alert;
  return (
    <>
      {alert}
      <form
        onSubmit={(e) => {
          // A React form action may reset the selected method on a handled network error.
          // Only reset after a confirmed payment; an identical retry must keep its key.
          e.preventDefault();
          void submit(e.currentTarget);
        }}
        className="row"
        style={{ marginTop: '1rem', alignItems: 'flex-end', flexWrap: 'wrap' }}
      >
        {loyalty?.mode === 'BONUS' && (
          acceptsBonus ? <BonusField loyalty={loyalty} remaining={remaining} value={bonus} disabled={busy}
            onChange={setBonus} /> : <p className="faint">Бонусы можно списать отдельно или вместе с наличными и картой.</p>
        )}
        {bonus && loyalty?.mode !== 'BONUS' && <button type="button" className="btn small" disabled={busy}
          onClick={() => setBonus('')}>Списание недоступно · убрать бонусы</button>}
        <div>
          <label htmlFor="pay-amount">Сумма</label>
          <input
            id="pay-amount"
            name="amount"
            type="number"
            min={bonusCents && bonusCents > 0n ? '0' : '0.01'}
            step="0.01"
            required
            className="nospin"
            value={amount ?? (bonusCents ? fromCents(cashDue) : initialAmount)}
            onChange={(e) => setAmount(e.target.value)}
            disabled={busy}
          />
        </div>
        <div>
          <label htmlFor="pay-method">Способ</label>
          <select id="pay-method" name="method" value={method} onChange={(e) => setMethod(e.target.value)} disabled={busy}>
            {Object.entries(methods).map(([value, label]) => <option key={value} value={value}
              disabled={!!bonus && bonusCents !== 0n && value !== 'CARD' && value !== 'CASH'}>{label}</option>)}
          </select>
        </div>
        {children}
        <button className="btn primary fixed" type="submit" disabled={busy || invalidBonus}>Принять оплату</button>
      </form>
    </>
  );
}
