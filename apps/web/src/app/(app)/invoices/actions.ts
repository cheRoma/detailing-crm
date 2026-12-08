'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

/**
 * Server actions over the готовый API (Tasks 1–7): create a draft, re-price it, send it, take a
 * payment, withdraw it, or correct a sent one. Same shape as the order card's `actions.ts`: on failure,
 * redirect back to the card with the API's own words in `?error=`; on success, revalidate and (where
 * the URL itself does not change) stay put. The API's messages ARE the product here more than almost
 * anywhere else in this codebase — this screen issues legal documents, and «Счёт нельзя выставить: не
 * заполнены реквизиты покупателя «ООО …» (ИНН) — заполни их в карточке клиента» is the whole point.
 */
async function run(invoiceId: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (e) {
    if (e instanceof ApiError) redirect(`/invoices/${invoiceId}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath(`/invoices/${invoiceId}`);
  // …and the list, because the row this card came from carries the same status/paid/remaining facts
  // this action just changed — the exact staleness `orders/[orderId]/actions.ts` already guards against.
  revalidatePath('/invoices');
}

/**
 * Cut a DRAFT over a company's un-billed delivered work in a period. Unlike every other action here,
 * there is no card to redirect BACK to on failure — the invoice does not exist yet — so this cannot use
 * `run()`. Returns `{ error }` for the creation sheet to show inline, mirroring `createOrderAction`.
 */
export async function createInvoice(payload: {
  clientId: string;
  periodStart: string;
  periodEnd: string;
}): Promise<{ error: string } | void> {
  let invoiceId: string;
  try {
    const invoice = await apiSend<{ id: string }>('/invoices', 'POST', payload);
    invoiceId = invoice.id;
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/invoices');
  redirect(`/invoices/${invoiceId}`);
}

/** Re-price a draft: pick up work delivered since it was cut, and re-read current line totals. */
export async function rebuildInvoice(invoiceId: string): Promise<void> {
  await run(invoiceId, () => apiSend(`/invoices/${invoiceId}/rebuild`, 'POST', {}));
}

/** DRAFT → SENT: assigns the number, freezes both sides' requisites. Refuses (400) if either is incomplete. */
export async function sendInvoice(invoiceId: string): Promise<void> {
  await run(invoiceId, () => apiSend(`/invoices/${invoiceId}/status`, 'PATCH', { status: 'SENT' }));
}

/** Withdraw an unpaid invoice, freeing its orders for a new one. Refuses if it has taken any payment. */
export async function cancelInvoice(invoiceId: string): Promise<void> {
  await run(invoiceId, () => apiSend(`/invoices/${invoiceId}/cancel`, 'POST', {}));
}

/**
 * «Исправить» — cancel this SENT invoice and jump straight to the fresh draft the API hands back.
 * `run()`'s "revalidate and stay" shape is wrong here: the old id is dead the instant this succeeds
 * (CANCELLED, immutable — see `cancelInTx`), and the card Славик needs next has a DIFFERENT id, the
 * one `revise()` just created. A plain `run()` would leave him staring at the cancelled original.
 */
export async function reviseInvoice(invoiceId: string): Promise<void> {
  let nextId: string;
  try {
    const draft = await apiSend<{ id: string }>(`/invoices/${invoiceId}/revise`, 'POST', {});
    nextId = draft.id;
  } catch (e) {
    if (e instanceof ApiError) redirect(`/invoices/${invoiceId}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath('/invoices');
  redirect(`/invoices/${nextId}`);
}

/**
 * Take a payment against a SENT (or already-PAID-adjacent) invoice. Flips to PAID when it zeroes out.
 * An overpayment comes back with `INVOICES_PAYMENT_EXCEEDS_BALANCE`, which `messages.ts` renders as
 * «…по счёту» (not the order card's «…по заказу»), so the refusal is shown as it arrived.
 */
export async function recordInvoicePayment(invoiceId: string, body: { amount: number; method: string }, key: string) {
  if (!key) return { error: 'Обновите страницу и проверьте список оплат.' };
  try {
    await apiSend(`/invoices/${invoiceId}/payments`, 'POST', body, { idempotencyKey: key });
  } catch (e) {
    if (e instanceof ApiError) {
      revalidatePath(`/invoices/${invoiceId}`);
      revalidatePath('/invoices');
      return { error: e.message };
    }
    throw e;
  }
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath('/invoices');
  return null;
}

export async function settleZeroBalance(invoiceId: string) {
  await run(invoiceId, () => apiSend(`/invoices/${invoiceId}/status`, 'PATCH', { status: 'PAID' }));
}
