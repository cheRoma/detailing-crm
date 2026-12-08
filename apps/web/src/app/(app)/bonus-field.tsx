'use client';

import { bonusPoints, fromCents, money } from '@/lib/format';
import { redemptionInput } from '@/lib/checkout';
import type { OrderCard } from '@/lib/orders';

export function BonusField({ loyalty, remaining, value, onChange, disabled }: {
  loyalty: NonNullable<OrderCard['loyalty']>;
  remaining: bigint;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const { bonus, max, cashDue, exceedsBonusLimit } = redemptionInput(remaining, loyalty, value);
  return (
    <div style={{ flexBasis: '100%' }}>
      <p className="faint">На балансе: {bonusPoints(loyalty.available)}. Можно списать до {money(loyalty.maxRedeemable)}.</p>
      <div className="row" style={{ alignItems: 'end' }}>
        <label>Списать бонусы
          <input name="bonus" inputMode="decimal" placeholder="0" value={value}
            onChange={(e) => onChange(e.target.value)} disabled={disabled} />
        </label>
        <button className="btn small fixed" type="button" disabled={disabled || max <= 0n}
          onClick={() => onChange(fromCents(max))}>Списать максимум</button>
      </div>
      {bonus === null ? <p className="danger-text">Введите сумму с точностью до копейки.</p>
        : exceedsBonusLimit ? <p className="danger-text">Сумма превышает доступный лимит.</p>
        : <p className="tnum" aria-live="polite">К оплате деньгами: {money(fromCents(cashDue))}</p>}
    </div>
  );
}
