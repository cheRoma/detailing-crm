'use server';

import { ClientRef, VehicleHit, getClient, searchClients, searchVehiclesByPlate } from '@/lib/references';

/**
 * As-you-type client search. Empty query returns nothing rather than the whole book.
 *
 * It lives here, next to the picker that is its only caller, because it used to exist TWICE — one
 * byte-identical copy in `orders/new-order-actions` and another in `calendar/booking-actions`, one per
 * sheet. That is how the duplicate picker kept itself alive.
 */
export async function searchClientsAction(q: string): Promise<ClientRef[]> {
  const trimmed = q.trim();
  if (trimmed.length === 0) return [];
  try {
    return await searchClients(trimmed);
  } catch {
    return []; // a search that errors shows "no matches", never a crash mid-keystroke
  }
}

/**
 * The plate the admin is typing, against the cars we already know.
 *
 * This is the move the job actually starts with: a car rolls in and the number on it is the first —
 * often the only — thing anyone has. If we have seen it before, the client, the car and its size class
 * are all already known, and nobody should retype them. Under three characters we do not guess: every
 * plate in the yard contains a «7».
 */
export async function searchVehiclesByPlateAction(plate: string): Promise<VehicleHit[]> {
  const trimmed = plate.trim();
  if (trimmed.length < 3) return [];
  try {
    return await searchVehiclesByPlate(trimmed);
  } catch {
    return [];
  }
}

/** The owner of an adopted plate, with their whole garage — see `getClient`. */
export async function getClientAction(id: string): Promise<ClientRef | null> {
  try {
    return await getClient(id);
  } catch {
    return null;
  }
}
