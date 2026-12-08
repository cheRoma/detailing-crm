/**
 * Roles, in the words a studio uses. NOT `server-only` — deliberately, and this file exists for that
 * one reason: the staff screen's picker is a client component, and a `server-only` module may hand it
 * types but never VALUES. `lib/staff.ts` (which talks to the API) stays server-side; the vocabulary
 * lives here, where both sides can read it.
 */

export type Role = 'OWNER' | 'ADMIN' | 'MASTER';

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Владелец',
  ADMIN: 'Администратор',
  MASTER: 'Мастер',
};

/**
 * What a role actually means, shown next to the picker — because picking a role IS picking permissions,
 * and nobody keeps the access table in their head. An owner choosing «Администратор» should not have to
 * remember that it means «no reports, no cost prices».
 */
export const ROLE_HINTS: Record<Role, string> = {
  OWNER: 'Видит всё: деньги, отчёты, закупочные цены, настройки.',
  ADMIN: 'Ведёт заказы, календарь и оплаты. Не видит отчётов и себестоимости.',
  MASTER: 'Видит только свои заказы. Денег не видит.',
};

/** Как студия называет отсутствие. Клиентские компоненты берут подписи отсюда, а не из server-only. */
export const ABSENCE_KIND_LABELS = {
  VACATION: 'Отпуск',
  SICK: 'Больничный',
  TRUANCY: 'Прогул',
  OTHER: 'Другое',
  DAY_OFF: 'Выходной',
} as const;
