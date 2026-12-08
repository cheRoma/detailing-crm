'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

export async function setAdminShift(day: string, expectedAdminId: string | null, adminId: string | null) {
  try {
    await apiSend(`/admin-shifts/${encodeURIComponent(day)}`, 'PUT', { adminId, expectedAdminId });
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    throw error;
  }
  revalidatePath('/calendar');
}

export async function setResponsibleAdmin(orderId: string, expectedAdminId: string | null, adminId: string | null) {
  try {
    await apiSend(`/orders/${encodeURIComponent(orderId)}/responsible-admin`, 'PATCH', { adminId, expectedAdminId });
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/orders/${orderId}`);
  revalidatePath('/calendar');
}
