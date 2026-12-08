'use client';

import { useState } from 'react';
import { fromCents, money, parseMoneyInput, percentDiscountCents, toCents } from '@/lib/format';

export function DiscountFields({ subtotal, amount, percent, disabled = false, preferPercent = false, reasonThreshold, journalled = false, remaining }: {
  subtotal: string; amount: string; percent?: number | null; disabled?: boolean; preferPercent?: boolean;
  reasonThreshold?: string | null; journalled?: boolean; remaining?: string;
}) {
  const [unit, setUnit] = useState(percent != null || (preferPercent && toCents(amount) === 0n) ? 'percent' : 'rub');
  const [rub, setRub] = useState(amount);
  const [pct, setPct] = useState(String(percent ?? 0));
  const [reason, setReason] = useState('');
  const asPercent = unit === 'percent';
  const discount = asPercent
    ? /^\d{1,3}$/.test(pct) && Number(pct) <= 100 ? percentDiscountCents(subtotal, Number(pct)) : null
    : parseMoneyInput(rub);
  const debtAfter = remaining !== undefined && discount !== null ? toCents(remaining) + toCents(amount) - discount : null;
  const debtError = debtAfter !== null && debtAfter < 0n ? 'Скидка превышает остаток долга.'
    : remaining !== undefined && discount !== null && discount <= toCents(amount) ? 'Укажите скидку больше текущей.' : '';
  const valid = discount !== null && discount <= toCents(subtotal) && !debtError;
  const changed = asPercent ? percent == null || Number(pct) !== percent : percent != null || discount !== toCents(amount);
  const askReason = !disabled && valid && reasonThreshold != null && changed && discount > toCents(reasonThreshold);
  return (
    <div>
      <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
        <label>Скидка на заказ
          <select value={unit} onChange={(e) => setUnit(e.target.value)} disabled={disabled}>
            <option value="rub">В рублях</option><option value="percent">В процентах</option>
          </select>
        </label>
        <label>{asPercent ? 'Скидка, %' : 'Скидка, ₽'}
          <input name={asPercent ? 'discountPct' : 'discountAmount'} type="number" min="0"
            ref={(input) => { input?.setCustomValidity(debtError); }}
            max={asPercent ? 100 : subtotal} step={asPercent ? 1 : '0.01'} className="nospin"
            value={asPercent ? pct : rub} required disabled={disabled}
            onChange={(e) => (asPercent ? setPct : setRub)(e.target.value)} />
        </label>
      </div>
      {!disabled && valid && <p className="faint tnum" aria-live="polite">
        После сохранения: скидка {money(fromCents(discount))}, {debtAfter === null
          ? `к оплате ${money(fromCents(toCents(subtotal) - discount))}`
          : `к доплате ${money(fromCents(debtAfter))}`}.
      </p>}
      {debtError && changed && <p className="faint" aria-live="polite">{debtError}</p>}
      {!disabled && (askReason || journalled) && (
        <label>Причина скидки
          <input type="text" name="discountReason" value={reason} required={askReason} maxLength={500}
            pattern={askReason ? '.*\\S.*' : undefined} onChange={(e) => setReason(e.target.value)} />
          <span className="faint">{askReason ? 'Владелец увидит причину в журнале.' : 'Заполните, если хотите изменить причину.'}</span>
        </label>
      )}
    </div>
  );
}
