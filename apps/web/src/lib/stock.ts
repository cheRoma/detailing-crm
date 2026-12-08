import 'server-only';
import { apiGet } from './api';
import type { ShelfItem, StockMode } from './shelf';

/**
 * The warehouse. `/materials` is OWNER+ADMIN — and the admin sees purchase prices here on purpose: he is
 * the one holding the invoice when the van arrives, so hiding the number he is about to type would be
 * theatre. (Cost inside an ORDER stays owner-only: that is margin, and margin is a different question.)
 */

export interface Material {
  id: string;
  name: string;
  /** The consumption unit: «л», «мл», «шт». Stock and write-offs are counted in this. */
  unit: string;
  /** How many consumption units are in one pack. Null ⇒ counted in its own unit (a cloth is a cloth). */
  packSize: string | null;
  /** What the pack is called: «бутылка», «канистра». */
  packUnit: string | null;
  /** The code on the bottle. Recognises it; cannot describe it — there is no product database behind it. */
  barcode: string | null;
  stockQty: string;
  avgCost: string;
  minQty: string;
  active: boolean;
  defaultSupplierId: string | null;
}

export const listMaterials = () => apiGet<Material[]>('/materials');

/** OWNER, ADMIN and MASTER — the one warehouse read the master is allowed, and the one that says the mode. */
export const getShelf = () => apiGet<{ stockMode: StockMode; items: ShelfItem[] }>('/materials/shelf');

/** One stock-take session, newest first. OWNER/ADMIN. */
export interface StockCountSummary {
  id: string;
  createdAt: string;
  userName: string;
  /** How many items were counted in it. */
  lines: number;
}

interface ConsumptionHead {
  materialId: string;
  name: string;
  unit: string;
  packSize: string | null;
  packUnit: string | null;
}

/** «Расход» between the previous stock-take and the chosen one (the latest by default). */
export interface Consumption {
  count: { id: string; createdAt: string } | null;
  prev: { id: string; createdAt: string } | null;
  /** Orders opened in the window — «сколько машин сделали». */
  orders: number;
  totalCost: string;
  /** `since` — set when this item's window starts before `prev` (it was skipped last time). */
  rows: Array<ConsumptionHead & { consumed: string; cost: string; since: string | null }>;
  /** Counted MORE than was there plus what came in — an intake nobody recorded. Not in the total. */
  surplus: Array<ConsumptionHead & { qty: string; since: string | null }>;
  /** Counted for the first time — the starting balance, not consumption. */
  opening: Array<ConsumptionHead & { qty: string }>;
}

export const listCounts = () => apiGet<StockCountSummary[]>('/materials/counts');

export const getConsumption = (countId?: string) =>
  apiGet<Consumption>(`/materials/consumption${countId ? `?count=${encodeURIComponent(countId)}` : ''}`);
