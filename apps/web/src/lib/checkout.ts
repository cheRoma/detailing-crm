import { parseMoneyInput, remainingCents, toCents } from './format';
import type { HandBackFacts } from './hand-back';
import type { OrderCard } from './orders';

export type CheckoutFacts = HandBackFacts & Pick<OrderCard, 'loyalty'>;
export type SheetOrder = CheckoutFacts & Pick<OrderCard,
  'id' | 'discountPct' | 'discountReasonThreshold' | 'discountLogActive' | 'hasPaymentHistory'
  | 'paidTwins' | 'responsibleAdmin' | 'responsibleAdminId'
>;

export function redemptionInput(remaining: bigint, loyalty: OrderCard['loyalty'], raw: string) {
  const bonus = raw.trim() ? parseMoneyInput(raw) : 0n;
  const max = toCents(loyalty?.mode === 'BONUS' ? loyalty.maxRedeemable : '0');
  return { bonus, max, cashDue: remaining - (bonus ?? 0n), exceedsBonusLimit: bonus !== null && bonus > max };
}

export interface CheckoutState {
  /** Есть ли что принимать: счёт по месту и долг > 0. Юрлицо платит по счёту — полей нет. */
  showMoney: boolean;
  remaining: bigint;
  cash: bigint;
  card: bigint;
  bonus: bigint;
  cashDue: bigint;
  exceedsBonusLimit: boolean;
  /** В поле не сумма («12,345», «abc») — кнопки закрыты, лучше не дать нажать, чем записать не то. */
  invalid: boolean;
  /** На сколько введённое больше остатка, или null. */
  over: bigint | null;
  canPay: boolean;
  /** Ровно весь остаток и машина ещё не выдана. */
  canPayAndDeliver: boolean;
}

/**
 * Кнопки оплаты в окне записи (Slava, 20.11). Пустое поле — ноль; остаток — тот же `remainingCents`,
 * что у карточки, полосы и правила выдачи, чтобы окно и карточка не разошлись в копейке.
 */
export function checkoutState(order: CheckoutFacts, cashRaw: string, cardRaw: string, bonusRaw = ''): CheckoutState {
  const remaining = remainingCents(order);
  const showMoney = order.settlement === 'IMMEDIATE' && remaining > 0n;
  const parse = (raw: string) => (raw.trim() === '' ? 0n : parseMoneyInput(raw));
  const c = parse(cashRaw);
  const k = parse(cardRaw);
  const { bonus: b, cashDue, exceedsBonusLimit } = redemptionInput(remaining, order.loyalty, bonusRaw);
  const invalid = c === null || k === null || b === null;
  const cash = c ?? 0n;
  const card = k ?? 0n;
  const bonus = b ?? 0n;
  const sum = cash + card + bonus;
  const over = !invalid && sum > remaining ? sum - remaining : null;
  const canPay = showMoney && !invalid && !exceedsBonusLimit && sum > 0n && over === null;
  return {
    showMoney,
    remaining,
    cash,
    card,
    bonus,
    cashDue,
    exceedsBonusLimit,
    invalid,
    over,
    canPay,
    canPayAndDeliver: canPay && sum === remaining && order.status !== 'DELIVERED',
  };
}
