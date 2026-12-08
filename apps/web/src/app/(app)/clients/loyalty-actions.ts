'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { ClientLoyalty } from '@/lib/clients';

export async function saveLoyaltySettings(clientId: string, body: {
  mode: ClientLoyalty['mode']; discountPct?: number; fullRedemption?: boolean;
}) {
  try {
    await apiSend(`/clients/${encodeURIComponent(clientId)}/loyalty`, 'PATCH', body);
  } catch (e) {
    if (e instanceof ApiError) {
      revalidatePath('/clients');
      return { error: e.message };
    }
    throw e;
  }
  revalidatePath('/clients');
  revalidatePath('/calendar');
}

export async function adjustLoyalty(clientId: string, body: {
  kind: 'CREDIT' | 'DEBIT'; amount: string; reason: string; expiresOn?: string;
}, key: string) {
  if (!key) return { error: 'Обновите страницу и проверьте историю бонусов.' };
  try {
    await apiSend(`/clients/${encodeURIComponent(clientId)}/loyalty/adjustments`, 'POST', body, { idempotencyKey: key });
  } catch (e) {
    if (e instanceof ApiError) {
      revalidatePath('/clients');
      return { error: e.message };
    }
    throw e;
  }
  revalidatePath('/clients');
  revalidatePath('/calendar');
}
