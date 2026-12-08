import 'server-only';
import { apiGet } from './api';
import type { Role } from './roles';

/**
 * The staff list, as the owner sees it. `/users` is OWNER-only on the API, and this screen is the first
 * place a studio can hire someone without a developer — until now `prisma/add-user.ts` was the only door.
 *
 * Values the client needs (role labels, the percent formatter) live in `lib/roles.ts`, not here: this
 * module is `server-only`, and a client component may import its TYPES but never its exports.
 */

export interface StaffMember {
  id: string;
  phone: string;
  name: string;
  role: Role;
  active: boolean;
  createdAt: string;
  /** Про человека, не про права: «мастер-полировщик», «приёмщик». Роль решает, что можно в системе. */
  position: string | null;
  /** Календарные дни, а не моменты — на API это колонки `@db.Date`. */
  birthDate: string | null;
  hiredAt: string | null;
  photoId: string | null;
}

export const listStaff = () => apiGet<StaffMember[]>('/users');

export const getStaffMember = (id: string) => apiGet<StaffMember>(`/users/${encodeURIComponent(id)}`);

/** Что человек умеет делать. Подсказка при выборе мастера, не запрет. */
export const getStaffSkills = (id: string) =>
  apiGet<{ serviceIds: string[] }>(`/users/${encodeURIComponent(id)}/skills`);

export type AbsenceKind = 'VACATION' | 'SICK' | 'TRUANCY' | 'OTHER' | 'DAY_OFF';

export interface Absence {
  id: string;
  userId: string;
  kind: AbsenceKind;
  /** Обе границы ВКЛЮЧИТЕЛЬНЫЕ: отпуск «с 10 по 20» кончается 20-го вечером. */
  startsOn: string;
  endsOn: string;
  note: string | null;
  createdAt: string;
}

export const listAbsences = (params: { userId?: string; on?: string } = {}) => {
  const q = new URLSearchParams();
  if (params.userId) q.set('userId', params.userId);
  if (params.on) q.set('on', params.on);
  const qs = q.toString();
  return apiGet<Absence[]>(qs ? `/absences?${qs}` : '/absences');
};

/** Sorted the way a studio thinks about itself: owners, then admins, then masters; disabled at the end. */
export function sortStaff(staff: StaffMember[]): StaffMember[] {
  const rank: Record<Role, number> = { OWNER: 0, ADMIN: 1, MASTER: 2 };
  return [...staff].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.role !== b.role) return rank[a.role] - rank[b.role];
    return a.name.localeCompare(b.name, 'ru');
  });
}
