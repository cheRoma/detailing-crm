'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { VehicleClass } from '@/lib/references';

/**
 * Creating and editing a bundle (комплекс) — a named set of services sold together, priced by summing
 * its components' amounts per vehicle class. Same shape as `services/actions.ts`: errors come BACK as
 * `{ error }` rather than redirecting, because this screen is a sheet over a table, and bouncing the
 * admin to a URL with a query param would close the sheet they were filling in.
 */

export interface BundlePayload {
  name: string;
  /** PATCH replaces the whole item set — the sheet always sends every component it wants to keep. */
  items: Array<{ serviceId: string; prices: Array<{ vehicleClass: VehicleClass; amount: number }> }>;
  active?: boolean;
  /**
   * THE VERSION THE SHEET WAS OPENED ON. Only an edit carries one — a create has nothing to be stale
   * against. The API refuses with 409 if the bundle moved while the sheet was open.
   */
  expectedUpdatedAt?: string;
}

async function run(work: () => Promise<unknown>): Promise<{ error: string } | void> {
  try {
    await work();
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/bundles');
  // Bundles are sellable alongside plain services on the order sheet.
  revalidatePath('/orders');
}

export async function createBundle(payload: BundlePayload): Promise<{ error: string } | void> {
  return run(() => apiSend('/bundles', 'POST', payload));
}

export async function updateBundle(id: string, payload: BundlePayload): Promise<{ error: string } | void> {
  return run(() => apiSend(`/bundles/${id}`, 'PATCH', payload));
}

/** Archive, and un-archive. Not delete — a bundle that has ever been sold is history, same as a service. */
export async function setBundleActive(id: string, active: boolean): Promise<{ error: string } | void> {
  return run(() => apiSend(`/bundles/${id}`, 'PATCH', { active }));
}
