'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend, apiUpload } from '@/lib/api';
import type { ShelfState } from '@/lib/shelf';

/**
 * The shelf mode's doors. Every one answers `{ ok }` or `{ error }` with the API's refusal already
 * translated (`readError` in `lib/api.ts`), so a screen shows it next to the thing that was refused —
 * «Это уже заказали» is an answer to read, not a crash.
 */

type Result = { ok: true } | { error: string };

function revalidateShelf() {
  revalidatePath('/stock');
  revalidatePath('/stock/buy');
}

async function run(fn: () => Promise<unknown>): Promise<Result> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidateShelf();
  return { ok: true };
}

/** Any role: the master marks «кончается» himself. */
export async function setShelfStateAction(id: string, state: ShelfState): Promise<Result> {
  return run(() => apiSend(`/materials/${id}/shelf-state`, 'PATCH', { state }));
}

/** OWNER/ADMIN. A second «Заказано» on the same item is refused by the API (MATERIALS_ALREADY_ORDERED). */
export async function markOrderedAction(id: string): Promise<Result> {
  return run(() => apiSend(`/materials/${id}/ordered`, 'POST', {}));
}

export async function unmarkOrderedAction(id: string): Promise<Result> {
  return run(() => apiSend(`/materials/${id}/ordered`, 'DELETE'));
}

export async function archiveShelfItemAction(id: string): Promise<Result> {
  const result = await run(() => apiSend(`/materials/${id}`, 'PATCH', { active: false }));
  if ('ok' in result) revalidatePath('/stock/inventory');
  return result;
}

/**
 * «Пришло», OWNER/ADMIN. The price is required — the consumption report is in roubles. With a pack: packs +
 * price per pack, the API converts to units. Without one: units + price per unit. Exactly the API's two
 * shapes; the API also sets the shelf state from the new stock.
 */
export async function intakeAction(
  id: string,
  input: ({ packs: number; packPrice: number } | { qty: number; unitPrice: number }) & {
    /** The pack the sheet showed (`null` — none): the API refuses if it changed meanwhile (PACK_CHANGED). */
    packSize: number | null;
    /** The unit the sheet showed: «500» is ml or l only through it. Same refusal as a changed pack. */
    unit: string;
    /** Sent only when the sheet offered a choice: an id, or `null` — explicitly «Без поставщика». */
    supplierId?: string | null;
  },
): Promise<Result> {
  return run(() => apiSend(`/materials/${id}/intake`, 'POST', input));
}

export interface ShelfItemInput {
  name: string;
  shelf: string | null;
  shelfNote: string | null;
  /** Omitted on an edit that did not touch it: the stored mark may be fresher than the form. */
  shelfState?: ShelfState;
  /** Omitted when unchanged: the API refuses a new unit once stock is recorded in the old one. */
  unit?: string;
  /** Both or neither — null and null removes the pack. */
  packUnit?: string | null;
  packSize?: number | null;
  /** «Кончается» threshold in units; 0 — no threshold. */
  minQty?: number;
}

/** Create (id = null) or edit. Blank strings become null on the API, so the form may send them as typed. */
export async function saveShelfItemAction(
  id: string | null,
  input: ShelfItemInput,
): Promise<{ id: string } | { error: string }> {
  let row: { id: string };
  try {
    row = id
      ? await apiSend<{ id: string }>(`/materials/${id}`, 'PATCH', input)
      : await apiSend<{ id: string }>('/materials', 'POST', input);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidateShelf();
  return { id: row.id };
}

/**
 * The item photo, one per item (a new one replaces the old). Same shape as the staff photo upload: the
 * file travels through this server to the API as multipart. An empty pick is not an error — the person
 * opened the camera and changed their mind.
 */
export async function uploadShelfPhotoAction(id: string, formData: FormData): Promise<Result> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { ok: true };
  return run(() => apiUpload(`/materials/${id}/photo`, file));
}
