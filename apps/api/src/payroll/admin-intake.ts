import { Prisma } from '@prisma/client';
import { conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { zonedDateString } from '../reports/zoned-year';
import { PAYROLL_CODES } from './payroll-error-codes';

export const adminName = { id: true, name: true } as const;

export function assertCurrentAdmin(current: string | null, expected: string | null | undefined) {
  if (expected !== undefined && current !== expected) {
    throw conflictWithCode('Администратор уже изменён. Обновите данные.', PAYROLL_CODES.ADMIN_SELECTION_CHANGED);
  }
}

export async function lockShiftDay(tx: Prisma.TransactionClient, orgId: string, day: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`admin-shift:${orgId}:${day}`}))`;
}

export async function requireActiveAdmin(tx: Prisma.TransactionClient, orgId: string, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE org_id = ${orgId} AND id = ${id} AND role = 'ADMIN' AND active FOR SHARE`;
  if (!rows.length) throw notFoundWithCode('Активный администратор не найден', PAYROLL_CODES.USER_NOT_FOUND);
  return id;
}

/** Neither the signed-in user nor the scheduled booking date is evidence of intake responsibility. */
export async function intakeAdmin(tx: Prisma.TransactionClient, orgId: string, choice?: string | null) {
  if (choice !== undefined) return choice === null ? null : requireActiveAdmin(tx, orgId, choice);
  const day = zonedDateString(new Date(), 'Europe/Moscow');
  await lockShiftDay(tx, orgId, day);
  const active = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE org_id = ${orgId} AND role = 'ADMIN' AND active ORDER BY id FOR SHARE`;
  const shift = await tx.adminShift.findUnique({ where: { orgId_day: { orgId, day: new Date(day) } } });
  if (shift && active.some((u) => u.id === shift.adminId)) return shift.adminId;
  return active.length === 1 ? active[0].id : null;
}
