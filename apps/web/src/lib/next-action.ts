import { money } from './format';
import { canHandBackNow, type HandBackFacts } from './hand-back';
import { consentIsActionable, type OrderRow, type OrderStatus } from './orders';

// The hand-back rule lives in its own module so a browserless spec can import it (`orders.ts` is
// `server-only`); re-exported here because it is one of the «what next» rules.
export { canHandBackNow, type HandBackFacts };

/**
 * WHAT DO I DO NEXT — the one question this CRM exists to answer, and the one it never answered.
 *
 * Every rule below is DERIVED FROM STATE THE API ALREADY KNOWS. That is not a stylistic preference,
 * it is the whole design constraint: an operational screen earns its authority by being right, and a
 * «next step» invented to fill a column is worse than an empty column — it is an instruction, and
 * people follow instructions. There is no call log in this system and no task table, so there is no
 * «перезвонить клиенту» here, however much a CRM mockup would like one.
 *
 * Pure: no fetch, no `server-only`. The drawer, the list and the work centre all read the same
 * sentence from the same function, which is the only way three screens can agree about one car.
 */

/**
 * The two facts about an order that do NOT live on the order itself. Both come from the whole-shop
 * reports (`/reports/debtors`, `/reports/stuck-orders`), both are OWNER/ADMIN-only — a master's
 * screen simply passes nothing, and the rules below degrade to what a master may see anyway.
 */
export interface OrderSignals {
  /** Outstanding balance on a delivered, pay-now order. Fixed-2 string, as all money here is. */
  debt?: string;
  /** How long this order has been open past the alert threshold. Whole days. */
  stuckDays?: number;
}

export type Tone = 'warn' | 'danger' | 'ok' | 'neutral';

export interface Risk {
  label: string;
  tone: Tone;
}

/**
 * What the person reading the screen is actually allowed to do about this car.
 *
 * A step nobody on this screen can take is not a step, it is a taunt. The case that forced this: the
 * API lets only the PRIMARY master hand a car back, but a master who merely worked a line-item on it
 * can still READ it — so his list would print «Выдать машину» next to a car he cannot deliver, and
 * he would hunt the screen for a button that was never going to be there. (The API would reject him
 * anyway; the UI would just have wasted his morning first.)
 *
 * Defaults to true, which is right for OWNER and ADMIN — the roles this screen was built for.
 */
export interface Actor {
  canDeliver?: boolean;
}

/**
 * The next step, as a sentence the admin can act on. `null` means THERE IS NOTHING TO DO — a
 * delivered, settled car is finished, and the list stays silent about it (the same discipline that
 * stopped this screen printing «Акта нет» on every row that never had one).
 *
 * The order of these branches is the order of the studio's actual priorities, and the first one is
 * first for a reason: a car whose signed act no longer describes the work is a car that may not
 * legally leave, and that outranks any step in its own status ladder.
 */
export function nextActionOf(
  order: OrderRow & Partial<Pick<HandBackFacts, 'settlement' | 'payments'>>,
  signals: OrderSignals = {},
  actor: Actor = {},
): string | null {
  if (consentIsActionable(order)) return 'Оформить доп-согласование';

  // An open order the customer has already paid for in full: the car is leaving, and the step that
  // matters is the hand-back, not «Начать работу». Only screens that load payments (the card, the
  // drawer) can know this; the list and /today pass a bare row and keep the status ladder.
  if (
    (order.status === 'NEW' || order.status === 'IN_PROGRESS') &&
    order.settlement !== undefined &&
    order.payments !== undefined &&
    actor.canDeliver !== false &&
    canHandBackNow({ ...order, settlement: order.settlement, payments: order.payments })
  ) {
    return 'Выдать машину';
  }

  switch (order.status) {
    case 'NEW':
      return 'Начать работу';
    case 'IN_PROGRESS':
      return 'Отметить готовым';
    case 'READY':
      // Silent for a master who may not hand this car back: the status pill already says «Готов», and
      // what happens next is the admin's move, not his. An empty cell is the honest answer to «what do
      // I do next» when the answer is «nothing — wait for someone else».
      return actor.canDeliver === false ? null : 'Выдать машину';
    case 'DELIVERED':
      // The car is gone; the only thing that can still be owed is money.
      return signals.debt ? `Получить оплату — ${money(signals.debt)}` : null;
  }
}

/**
 * WHY the row is urgent — the reasons behind the step, and the only place this screen spends colour.
 *
 * Deliberately absent: «высокая сумма». The brief asks for it and there is no honest way to draw it:
 * «high» is relative to a studio's average cheque, the average cheque lives behind an OWNER-only
 * report, and a hard-coded «≥ 50 000 ₽» would be a number this codebase invented and then presented
 * as the studio's own judgement. The total is right there in the last column, set in tabular figures
 * so the eye can compare it — that is what a number column is for.
 */
export function risksOf(order: OrderRow, signals: OrderSignals = {}): Risk[] {
  const risks: Risk[] = [];

  // The loudest badge in the list, and it stays the loudest: it is the only one that can stop a car
  // from being handed back.
  if (consentIsActionable(order)) risks.push({ label: 'Согласие устарело', tone: 'warn' });

  if (signals.debt) risks.push({ label: `Долг ${money(signals.debt)}`, tone: 'danger' });

  // Open far too long. These orders sit outside every financial report (all of which filter on
  // DELIVERED), so an abandoned one hides its own revenue and the materials it burned — it is
  // invisible everywhere else in the product.
  if (signals.stuckDays !== undefined) {
    risks.push({ label: `Стоит ${signals.stuckDays} ${plurDays(signals.stuckDays)}`, tone: 'warn' });
  }

  // Nobody is on it. Neutral, not a warning: an order can legitimately wait for an assignment for an
  // hour, and a shop where every fresh order screams in orange is a shop that stops looking.
  if (!order.master && order.status !== 'DELIVERED') risks.push({ label: 'Без мастера', tone: 'neutral' });

  // Delivered and stale: true, unrepairable, no longer actionable. Stated once, quietly — the car is
  // gone and the consent can never be re-signed.
  if (order.actConsent.stale && order.status === 'DELIVERED') {
    risks.push({ label: 'Выдан без доп-согласования', tone: 'neutral' });
  }

  return risks;
}

/**
 * The BUTTON that performs a status step, named once.
 *
 * The card and the drawer both move an order forward, and they used to name the move differently —
 * «Перевести в «В работе»» on one screen, «Начать работу» on the other. That is not a wording nit: two
 * labels for one action is a duplicate, and this codebase has a scar from the last one (the client
 * picker, duplicated three ways, whose copies quietly disagreed about the colour of «selected» and
 * about float money). One function, one word, both screens.
 *
 * It says what HAPPENS, not which enum value is written: «Перевести в «Готов»» describes the database.
 * «Отметить готовым» describes the car — and the person pressing it is looking at the car.
 */
export const stepLabelOf = (to: OrderStatus): string =>
  to === 'IN_PROGRESS' ? 'Начать работу' : to === 'READY' ? 'Отметить готовым' : 'Выдать машину';

/** «3 дня», «5 дней», «1 день» — an age nobody has to decline in their head. */
function plurDays(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return 'дней';
  const mod10 = n % 10;
  if (mod10 === 1) return 'день';
  if (mod10 >= 2 && mod10 <= 4) return 'дня';
  return 'дней';
}

/**
 * Does this order want a human today? The work centre's whole filter, in one predicate — and it is
 * deliberately NOT «status !== DELIVERED»: a car in progress on a post, with a master on it and a
 * signed act that still fits, is exactly what a working studio looks like. It is not a problem, and
 * putting it on the «сегодня» screen would bury the two rows that are.
 */
export const needsAttention = (order: OrderRow, signals: OrderSignals = {}): boolean =>
  consentIsActionable(order) ||
  signals.debt !== undefined ||
  signals.stuckDays !== undefined ||
  order.status === 'READY' ||
  (!order.master && order.status !== 'DELIVERED');

/**
 * Who may hand THIS car back. The API lets only the primary master do it, and a master who merely
 * worked a line-item can still read the order — so this is the one capability every screen has to
 * compute per row, not per page.
 */
export const canDeliverOrder = (
  order: { master: { id: string } | null },
  viewer: { role: 'OWNER' | 'ADMIN' | 'MASTER'; userId: string } | null,
): boolean => {
  if (!viewer) return false;
  if (viewer.role === 'OWNER' || viewer.role === 'ADMIN') return true;
  return viewer.userId === order.master?.id;
};
