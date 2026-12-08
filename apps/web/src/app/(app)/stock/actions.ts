'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiGet, apiSend } from '@/lib/api';
import type { Material } from '@/lib/stock';
import { type IntakeSupplier, toIntakeSupplier } from '@/lib/supplier-format';
import { listSuppliers } from '@/lib/suppliers';

/**
 * The three things a studio does to its shelf: put a thing on it, receive more of it, admit the count
 * was wrong.
 *
 * Note what is NOT here: no arithmetic. «Пять бутылок по 1 000 ₽» goes to the API as packs and a pack
 * price, and the SERVER turns it into litres and roubles-per-litre. A browser that divided money would
 * have to round before sending, and that rounding lands in the moving average and in the supplier's debt.
 */

export interface NewMaterial {
  name: string;
  unit: string;
  packSize?: number;
  packUnit?: string;
  barcode?: string;
  minQty?: number;
}

/**
 * «Что это за банка?» — the only question a scan asks.
 *
 * Returns the material, or null when the code is unknown. Unknown is NOT an error: it is the ordinary
 * first meeting with a new bottle, and the screen answers it by offering to create it — with the code
 * already filled in, so the second bottle of that kind is a beep and nothing more.
 */
export async function findByBarcodeAction(
  code: string,
): Promise<{ material: Material | null } | { error: string }> {
  try {
    // `{ material: … | null }`, never a bare null: a Nest handler returning null sends an EMPTY body, and
    // `res.json()` dies on it. The scan would work, the code would be read, and the screen would blow up
    // on the way home.
    return await apiGet<{ material: Material | null }>(`/materials/by-barcode/${encodeURIComponent(code)}`);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}

/** Stick a code onto a material that was created before anyone thought to scan it. */
export async function attachBarcodeAction(id: string, barcode: string): Promise<{ error: string } | void> {
  try {
    await apiSend(`/materials/${id}`, 'PATCH', { barcode });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock');
}

export async function createMaterialAction(m: NewMaterial): Promise<{ error: string } | void> {
  try {
    await apiSend('/materials', 'POST', m);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock');
}

/**
 * Either packs + packPrice (what the invoice says), or qty + unitPrice. The API refuses both at once.
 *
 * `supplierId` — кому студия теперь должна за эту строку (без него приход не попадает ни в чей долг);
 * `legalEntityId` — через какое его юрлицо, и только вместе с поставщиком: API (и база, PR #168)
 * отвергают юрлицо без поставщика и юрлицо чужого поставщика.
 */
export type IntakeInput = (
  | { packs: number; packPrice: number; note?: string }
  | { qty: number; unitPrice: number; note?: string }
) & { supplierId?: string; legalEntityId?: string };

export async function intakeAction(id: string, input: IntakeInput): Promise<{ error: string } | void> {
  try {
    await apiSend(`/materials/${id}/intake`, 'POST', input);
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock');
}

/**
 * «Отдал соседу», «нашёл на полке». A signed delta with a REASON — required, because an unexplained
 * correction is indistinguishable from theft, and the reason is the only thing that tells them apart
 * six months later. Never touches the supplier's debt: this is not a purchase.
 */
export async function adjustAction(
  id: string,
  qtyDelta: number,
  reason: string,
): Promise<{ error: string } | void> {
  try {
    await apiSend(`/materials/${id}/adjust`, 'POST', { qtyDelta, reason });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock');
}

/** The threshold, and «мало» warnings, are the owner's dial: 0 means «never warn me about this one». */
export async function setMinQtyAction(id: string, minQty: number): Promise<{ error: string } | void> {
  try {
    await apiSend(`/materials/${id}`, 'PATCH', { minQty });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock');
}

/**
 * Поиск поставщика для прихода — дверь к тем, кто не вошёл в первую сотню списка. Та же подстрока имени
 * или телефона, что у `GET /suppliers?q=`, и тот же предел сотни на ответ.
 */
export async function searchSuppliersAction(q: string): Promise<{ suppliers: IntakeSupplier[] } | { error: string }> {
  try {
    return { suppliers: (await listSuppliers(q.trim())).map(toIntakeSupplier) };
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
}
