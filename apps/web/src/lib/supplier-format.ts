import { fromCents, money, toCents } from './format';
import type { Supplier, SupplierDetail } from './suppliers';

/**
 * Что экран говорит о расчётах с поставщиком. Чистая — без `server-only`: её читают и страница, и
 * клиентские листы.
 *
 * Число — ровно то, что прислал API (`balance`), здесь только его ЗНАК превращается в слово. Сам долг
 * не пересчитывается: см. шапку `lib/suppliers.ts`.
 */
export type BalanceState =
  | { kind: 'debt'; label: string }
  | { kind: 'settled'; label: string }
  | { kind: 'overpaid'; label: string };

export function balanceState(balance: string): BalanceState {
  const cents = toCents(balance);
  if (cents > 0n) return { kind: 'debt', label: `Долг ${money(fromCents(cents))}` };
  // Переплата — тоже факт, а не ноль: поставщик должен студии товаром или деньгами.
  if (cents < 0n) return { kind: 'overpaid', label: `Переплата ${money(fromCents(-cents))}` };
  return { kind: 'settled', label: 'Долга нет' };
}

/** Статусный цвет — только статусные токены (`.risk.danger` / `.risk.warn` / `.risk.ok`). */
export const BALANCE_TONE: Record<BalanceState['kind'], 'danger' | 'warn' | 'ok'> = {
  debt: 'danger',
  overpaid: 'warn',
  settled: 'ok',
};

/** «−500 ₽» у поправки прихода: `money()` знака не рисует, а минус здесь и есть смысл строки. */
export function signedMoney(value: string): string {
  const cents = toCents(value);
  return cents < 0n ? `−${money(fromCents(-cents))}` : money(fromCents(cents));
}

/** Необязательный текст формы: пустое — это `null`, а не строка `''` в базе. */
export const blankToNull = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** В клиентский лист — только сам поставщик, без сотни строк закупок и оплат. */
export function asSupplier(s: SupplierDetail): Supplier {
  const { id, name, contactPerson, phone, email, notes, active, legalEntities } = s;
  return { id, name, contactPerson, phone, email, notes, active, legalEntities };
}

/** Ровно то, что нужно выбору поставщика в приходе: без контактов, заметок и реквизитов. */
export interface IntakeSupplier {
  id: string;
  name: string;
  active: boolean;
  legalEntities: Array<{ id: string; legalName: string; active: boolean }>;
}

export function toIntakeSupplier(s: Supplier): IntakeSupplier {
  return {
    id: s.id,
    name: s.name,
    active: s.active,
    legalEntities: s.legalEntities.map((le) => ({ id: le.id, legalName: le.legalName, active: le.active })),
  };
}
