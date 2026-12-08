'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

async function changePass(bookingId: string, method: 'POST' | 'DELETE') {
  try {
    await apiSend(`/bookings/${bookingId}/gate-pass`, method, method === 'POST' ? {} : undefined);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/calendar');
}

export async function issueGatePassAction(bookingId: string) {
  return changePass(bookingId, 'POST');
}

export async function revokeGatePassAction(bookingId: string) {
  return changePass(bookingId, 'DELETE');
}
