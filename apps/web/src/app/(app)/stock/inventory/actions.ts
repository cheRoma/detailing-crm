'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';

/**
 * The recount, applied in ONE call.
 *
 * Not one request per material, and that is the whole design: a stock-take is a single statement about
 * the shelf at a moment in time. Applying it row by row would leave the shelf half-counted if the phone
 * lost signal at bottle nineteen — half-counted being the one state nobody can reason about afterwards.
 * The API writes one ADJUST per material whose figure actually moved, and sends a single low-stock alert
 * for the lot rather than thirty pings.
 *
 * Each count carries `expectedStockQty` — the figure the screen showed when that bottle was counted. If
 * the shelf moved in the meantime (a master handed a car back and 2 л of paste went out), the server
 * refuses with 409 instead of quietly adjusting those 2 л back in and erasing a real write-off.
 */
export async function applyInventoryAction(
  counts: Array<{
    materialId: string;
    actualQty: number;
    expectedStockQty: number;
    /** The pack the count was converted with (`null` — counted without one); the API refuses a changed pack. */
    packSize: number | null;
    /** The unit the count was typed in; the API refuses a changed one (same code as a changed pack). */
    unit: string;
    /**
     * SHELF only, and only for an item counted above zero that has no price yet (`avgCost` 0): «почём брали
     * последний раз». Exactly one of the two — per pack when the item has one, per unit otherwise.
     */
    openingPackPrice?: number;
    openingUnitPrice?: number;
  }>,
): Promise<
  { error: string; stale?: { materialId: string | null; kind: 'stock' | 'pack' }; reopen?: string } | void
> {
  try {
    await apiSend('/materials/inventory', 'POST', { counts });
  } catch (e) {
    if (e instanceof ApiError) {
      // The refusals the screen must ACT on: the stock or the pack of one item moved under the count. The
      // API names the item BY ID (two items may share a name), so the screen drops exactly that one.
      const kind =
        e.code === 'MATERIALS_STOCK_CHANGED_DURING_COUNT'
          ? 'stock'
          : e.code === 'MATERIALS_PACK_CHANGED_DURING_COUNT'
            ? 'pack'
            : null;
      const id = typeof e.extra?.materialId === 'string' ? e.extra.materialId : null;
      if (kind) return { error: e.message, stale: { materialId: id, kind } };
      // The opening price of one item is missing or below a kopeck per unit: that item's sheet reopens with
      // what was typed, the rest of the count stays.
      if (id && (e.code === 'MATERIALS_OPENING_PRICE_REQUIRED' || e.code === 'MATERIALS_OPENING_PRICE_TOO_SMALL')) {
        return { error: e.message, reopen: id };
      }
      return { error: e.message };
    }
    throw e;
  }
  revalidatePath('/stock');
  revalidatePath('/stock/inventory');
  revalidatePath('/stock/consumption');
}
