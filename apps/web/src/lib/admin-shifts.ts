import 'server-only';
import { apiGet } from './api';

export interface AdminRef { id: string; name: string }

export interface AdminShift {
  day: string;
  adminId: string | null;
  assignedAdmin: AdminRef | null;
  admins: AdminRef[];
}

export const getAdminShift = (day: string) =>
  apiGet<AdminShift>(`/admin-shifts?day=${encodeURIComponent(day)}`);
