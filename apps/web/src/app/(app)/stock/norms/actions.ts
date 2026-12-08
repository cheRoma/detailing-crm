'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

/**
 * Norms replace WHOLESALE, not one row at a time — `PUT /services/:id/norms` wipes the set and writes
 * the one it was given. That is the API's shape, and it is the right one: a norm list is a statement
 * about a job («полировка съедает вот это»), not a pile of independent rows that can half-apply.
 */
export async function setNormsAction(
  serviceId: string,
  norms: Array<{ materialId: string; qtyNorm: number }>,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/services/${serviceId}/norms`, 'PUT', { norms });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock/norms');
}

/** The five dials. Owner-only on the API — they change what every future hand-over consumes. */
export async function setVehicleFactorsAction(factors: {
  factorPassenger: number;
  factorCrossover: number;
  factorSuv: number;
  factorPickup: number;
  factorVan: number;
}): Promise<{ error: string } | void> {
  try {
    await apiSend('/settings', 'PATCH', factors);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock/norms');
}
