import { remainingCents, toCents, type Priced } from './format';
import type { OrderStatus } from './orders';

/** What the hand-back rule needs to know about an order — the card and the drawer carry all of it. */
export interface HandBackFacts extends Priced {
  status: OrderStatus;
  settlement: 'IMMEDIATE' | 'COMPANY_ACCOUNT';
  payments: Array<{ amount: string }>;
  bonusRedeemed?: string;
  canHandBackNow?: boolean;
}

/**
 * CAN THIS CAR BE HANDED BACK RIGHT NOW — the web half of `OrdersService.deliver`'s rule (29.09).
 *
 * READY, as always. Or an open order (NEW / IN_PROGRESS), settled on the spot, NOT EMPTY and with
 * nothing left to pay: the studio took the money and is letting the car go, and making the admin walk
 * the order through «Начать → Готов» first is how 86 paid orders ended up never delivered.
 *
 * «Not empty» is the API's `paidStateOf`: a line on the order, or money on it. A bare order opened from
 * a booking owes nothing because nothing has been priced yet, and that is not «paid».
 * A company order (COMPANY_ACCOUNT) takes no payments — money comes by invoice — so it goes via READY.
 *
 * Who may press the button is a separate question — `canDeliverOrder`.
 */
export function canHandBackNow(order: HandBackFacts): boolean {
  // The master's response can confirm full coverage without disclosing redeemed points.
  if (order.canHandBackNow !== undefined) return order.canHandBackNow;
  if (order.status === 'READY') return true;
  if (order.status !== 'NEW' && order.status !== 'IN_PROGRESS') return false;
  if (order.settlement !== 'IMMEDIATE') return false;
  const paid = order.payments.reduce((c, p) => c + toCents(p.amount), 0n);
  if (order.items.length === 0 && paid <= 0n) return false;
  return remainingCents(order) <= 0n;
}
