import type { Act } from './acts';
import { money } from './format';
import { PAYMENT_LABELS, type OrderCard } from './orders';

/**
 * What actually happened to this car, in the order it happened.
 *
 * EVERY ENTRY IS AN EVENT THE API ALREADY RECORDS — an order created, an act finalized, a signature,
 * a refusal, a payment, a hand-back. Nothing is synthesised to make the panel look busier. A CRM
 * mockup would put «клиент открыл смету» and «отправлено SMS» in here; this system does not observe
 * either, and an interface that says a thing happened when it does not know that it happened is
 * lying to the person holding the keys to the car.
 *
 * Pure — the drawer and the full card render the same list from the same function, which is the only
 * way two screens can agree about one order.
 */

export interface Event {
  at: string;
  title: string;
  /** The detail line, when there is one. Never a restatement of the title. */
  detail?: string;
  /** The events that end a story: the money landed, the car left. Drawn in ink. */
  mark?: boolean;
}

export function timelineOf(order: OrderCard, acts: Act[]): Event[] {
  const events: Event[] = [{ at: order.createdAt, title: 'Заказ создан' }];

  for (const act of acts) {
    const kind = act.kind === 'ADDENDUM' ? 'Доп-согласование' : act.kind === 'HANDBACK' ? 'Акт выдачи' : 'Акт приёма';

    // Finalized ≠ signed, and conflating them is how an unsigned document quietly becomes «согласовано».
    // A finalized act is frozen and printable; a signed one is what the client actually agreed to.
    if (act.finalizedAt) events.push({ at: act.finalizedAt, title: `${kind} составлен` });
    if (act.signedAt) events.push({ at: act.signedAt, title: `${kind} подписан клиентом`, mark: true });

    // A refusal is not a failure of the process, it IS the process — the studio still has to record
    // that the client would not sign, and that record is what protects it later.
    if (act.refusedAt) {
      events.push({ at: act.refusedAt, title: `Клиент отказался подписать ${kind.toLowerCase()}` });
    }
  }

  for (const p of order.payments) {
    events.push({
      at: p.paidAt,
      title: `Оплата — ${money(p.amount)}`,
      detail: PAYMENT_LABELS[p.method] ?? p.method,
      mark: true,
    });
  }
  for (const p of order.voidedPayments ?? []) {
    const amount = money(p.amount);
    const method = PAYMENT_LABELS[p.method] ?? p.method;
    events.push(
      { at: p.paidAt, title: `Записана оплата: ${amount}`, detail: method },
      { at: p.voidedAt, title: `Оплата отменена: ${amount}`, detail: `${method} · ${p.voidedByName}: ${p.voidReason}` },
    );
  }

  for (const change of order.deliveredDiscounts ?? []) {
    events.push({ at: change.at, title: 'Скидка после выдачи',
      detail: `${change.author}: ${money(change.from)} → ${money(change.to)}. Остаток ${money(change.remaining)}.` });
  }

  for (const change of order.masterCorrections ?? []) {
    events.push({
      at: change.at,
      title: `Исправлен мастер: ${change.work}`,
      detail: `${change.from ?? 'Без мастера'} → ${change.to} (${Number(change.sharePct)}%). ${change.author}: ${change.reason}`,
    });
  }

  if (order.deliveredAt) events.push({ at: order.deliveredAt, title: 'Машина выдана', mark: true });

  // Oldest first: this is a story, and a story that opens with its ending is a status field, not a
  // history. (The card is short — a handful of events — so the newest is never far away.)
  return events.sort((a, b) => a.at.localeCompare(b.at));
}
