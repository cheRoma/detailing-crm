/**
 * The shelf mode's vocabulary. A module of its own, NOT in `lib/stock.ts`: that one is `server-only`
 * (it reads the API), and the client components that draw the shelf need these labels too.
 */

/** The three answers to «is there any?». */
export type ShelfState = 'ENOUGH' | 'LOW' | 'OUT';
/** SHELF — the simple warehouse (state, shelf, photo); ACCOUNTING — litres, norms, cost. */
export type StockMode = 'SHELF' | 'ACCOUNTING';

/** A shelf row as every role sees it. No money here by construction — the API does not select it. */
export interface ShelfItem {
  id: string;
  name: string;
  shelf: string | null;
  shelfNote: string | null;
  shelfState: ShelfState;
  photoId: string | null;
  orderedAt: string | null;
  orderedByName: string | null;
  /** The consumption unit: «л», «мл», «кг», «шт», «уп.». Stock is kept in it. */
  unit: string;
  stockQty: string;
  /** One pack holds this many units; null together with `packUnit` — no pack. */
  packSize: string | null;
  packUnit: string | null;
  /** «Кончается» threshold in units; «0» — no threshold. */
  minQty: string;
  /** False until the first count or intake: the stock is unknown, not zero. */
  counted: boolean;
}

export const SHELF_STATES: readonly ShelfState[] = ['ENOUGH', 'LOW', 'OUT'];

export const SHELF_STATE_LABEL: Record<ShelfState, string> = { ENOUGH: 'Есть', LOW: 'Кончается', OUT: 'Нет' };

/**
 * The item photo, through OUR origin (`/api/shelf-photo`), for the same reason the staff photo goes
 * through `/api/staff-photo`: a signed storage link points at a docker-network name the browser cannot reach.
 */
export const shelfPhotoUrl = (photoId: string) => `/api/shelf-photo?id=${encodeURIComponent(photoId)}`;
