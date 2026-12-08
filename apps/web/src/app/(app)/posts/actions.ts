'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

/**
 * Posts — the studio itself, at last, without a developer. `GET/POST/PATCH /posts` have existed since
 * the capacity-pool work (#93); nothing in the product ever called POST or PATCH, so every post on the
 * live studio came from the seed script.
 *
 * Errors come back as `{ error }`, not a redirect — same reason as `services/actions.ts`: this screen
 * is a sheet over a list, and bouncing the admin to a URL would close the sheet mid-edit. The API's
 * refusal (PR #148, #159 — kind change or deactivation under future bookings, or a pool left too small
 * for their peak) is already the full Russian sentence a person needs; it is shown verbatim, never
 * duplicated here.
 */

export interface PostPayload {
  name?: string;
  kind?: 'WASH' | 'DETAILING';
}

async function run(work: () => Promise<unknown>): Promise<{ error: string } | void> {
  try {
    await work();
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/posts');
  // A post's kind and active flag ARE the capacity pool every booking check counts against — the
  // calendar and the work centre must see the change before the next slot is booked against it.
  revalidatePath('/calendar');
  revalidatePath('/today');
}

export async function createPost(payload: PostPayload): Promise<{ error: string } | void> {
  return run(() => apiSend('/posts', 'POST', payload));
}

export async function updatePost(id: string, payload: PostPayload): Promise<{ error: string } | void> {
  return run(() => apiSend(`/posts/${id}`, 'PATCH', payload));
}

export async function setPostActive(id: string, active: boolean): Promise<{ error: string } | void> {
  return run(() => apiSend(`/posts/${id}`, 'PATCH', { active }));
}
