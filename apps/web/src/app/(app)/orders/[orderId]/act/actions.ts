'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ApiError, apiSend, apiUpload } from '@/lib/api';
import { formString } from '@/lib/form-data';

/**
 * Every action ends the same way: revalidate the page, or bounce back with the API's own words.
 *
 * The API says «The work changed after the client agreed to it. Create an ADDENDUM act before
 * delivery.» That sentence IS the feature. Replacing it with "Ошибка 400" would throw away the one
 * thing the act exists to tell an admin.
 */
async function run(orderId: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (e) {
    if (e instanceof ApiError) {
      redirect(`/orders/${orderId}/act?error=${encodeURIComponent(e.message)}`);
    }
    throw e;
  }
  revalidatePath(`/orders/${orderId}/act`);
}

const actPath = (orderId: string) => `/orders/${orderId}/act`;

export async function createDraft(orderId: string, form: FormData): Promise<void> {
  const kind = formString(form.get('kind'), 'INTAKE');
  await run(orderId, () => apiSend(`/orders/${orderId}/acts`, 'POST', { kind }));
}

export async function addDefect(orderId: string, actId: string, form: FormData): Promise<void> {
  const note = formString(form.get('note')).trim();
  await run(orderId, () =>
    apiSend(`/acts/${actId}/defects`, 'POST', {
      section: form.get('section'),
      zone: form.get('zone'),
      kind: form.get('kind'),
      ...(note ? { note } : {}),
    }),
  );
}

export async function removeDefect(orderId: string, actId: string, defectId: string): Promise<void> {
  await run(orderId, () => apiSend(`/acts/${actId}/defects/${defectId}`, 'DELETE'));
}

export async function deleteDraft(orderId: string, actId: string): Promise<void> {
  await run(orderId, () => apiSend(`/acts/${actId}`, 'DELETE'));
}

/** Media on a draft act. Once finalized the evidence set is frozen, and the API says so. */
export async function uploadActMedia(orderId: string, actId: string, form: FormData): Promise<void> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) redirect(`${actPath(orderId)}?error=${encodeURIComponent('Выберите файл')}`);
  await run(orderId, () => apiUpload(`/acts/${actId}/media`, file as File));
}

export async function uploadDefectMedia(orderId: string, actId: string, defectId: string, form: FormData): Promise<void> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) redirect(`${actPath(orderId)}?error=${encodeURIComponent('Выберите файл')}`);
  await run(orderId, () => apiUpload(`/acts/${actId}/defects/${defectId}/media`, file as File));
}

export async function finalizeAct(orderId: string, actId: string): Promise<void> {
  await run(orderId, () => apiSend(`/acts/${actId}/finalize`, 'POST'));
}

/**
 * Signing is two calls that must both land: photograph the signed paper onto the order, then point
 * the act at it. The API refuses a signature photo from another order, so a half-finished sign leaves
 * an orphan photo, not a false signature.
 */
export async function signAct(orderId: string, actId: string, form: FormData): Promise<void> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) {
    redirect(`${actPath(orderId)}?error=${encodeURIComponent('Сфотографируйте подписанный акт')}`);
  }
  await run(orderId, async () => {
    const photo = await apiUpload<{ id: string }>(`/orders/${orderId}/photos`, file as File);
    await apiSend(`/acts/${actId}/sign`, 'POST', { signatureMediaId: photo.id });
  });
}

export async function refuseAct(orderId: string, actId: string): Promise<void> {
  await run(orderId, () => apiSend(`/acts/${actId}/refuse`, 'POST'));
}

export async function markSent(orderId: string, actId: string): Promise<void> {
  await run(orderId, () => apiSend(`/acts/${actId}/sent`, 'POST'));
}

export async function revokeShare(orderId: string, actId: string): Promise<void> {
  await run(orderId, () => apiSend(`/acts/${actId}/revoke-share`, 'POST'));
}
