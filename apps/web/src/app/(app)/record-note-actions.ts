'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

export async function savePermanentNote(scope: 'vehicle' | 'client', id: string, text: string) {
  const resource = scope === 'vehicle' ? 'vehicles' : 'clients';
  try {
    const saved = await apiSend<{ notes: string | null }>(`/${resource}/${encodeURIComponent(id)}`, 'PATCH', { notes: text });
    revalidatePath('/calendar');
    revalidatePath('/clients');
    revalidatePath('/orders/[orderId]', 'page');
    return { comment: saved.notes ?? '' };
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    throw error;
  }
}
