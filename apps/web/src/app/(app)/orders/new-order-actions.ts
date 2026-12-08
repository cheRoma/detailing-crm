'use server';

import { redirect } from 'next/navigation';
import { ApiError, apiSend } from '@/lib/api';
import { CreateOrderPayload } from '@/lib/references';

/**
 * Create the order in one atomic call. The API's `POST /orders/walk-in` creates the client and/or car
 * in the same transaction, so a failure leaves nothing behind and a resubmit cannot orphan or
 * duplicate — the frontend no longer stitches three calls together. Returns `{ error }` for the modal
 * to show; on success it redirects to the new card.
 */
export async function createOrderAction(payload: CreateOrderPayload): Promise<{ error: string } | void> {
  let orderId: string;
  try {
    const order = await apiSend<{ id: string }>('/orders/walk-in', 'POST', payload);
    orderId = order.id;
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  redirect(`/orders/${orderId}`);
}
