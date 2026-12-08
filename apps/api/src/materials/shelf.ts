import { Prisma } from '@prisma/client';
import type { ShelfState, StockMode } from '@prisma/client';

/**
 * The shelf's rules, in one place, because two doors change the state — the master's narrow route and the
 * general material PATCH — and a message that depended on which door was used would be a bug.
 *
 * Only a move INTO scarcity is news: ENOUGH → LOW and anything → OUT (except OUT itself). OUT → LOW is a
 * change (somebody found a bottle) but nobody needs a Telegram about it. Back to ENOUGH means the thing
 * arrived, so a pending «ordered» mark has done its job and goes.
 */
export function shelfTransition(
  before: ShelfState,
  after: ShelfState,
): { changed: boolean; announce: 'LOW' | 'OUT' | null; clearOrder: boolean } {
  if (before === after) return { changed: false, announce: null, clearOrder: false };
  if (after === 'ENOUGH') return { changed: true, announce: null, clearOrder: true };
  if (after === 'OUT') return { changed: true, announce: 'OUT', clearOrder: false };
  // after === 'LOW'
  return { changed: true, announce: before === 'ENOUGH' ? 'LOW' : null, clearOrder: false };
}

/**
 * The state a COUNT or an INTAKE implies. Only those two call it: between counts the stock figure is the last
 * count plus intakes — an upper bound, not the shelf — so the masters' buttons are not overruled by it.
 * `minQty` 0 means «no threshold». At the threshold is already LOW: «кончается, когда осталась 1 бутылка».
 */
export function shelfStateForStock(stock: Prisma.Decimal, minQty: Prisma.Decimal): ShelfState {
  if (stock.lte(0)) return 'OUT';
  if (minQty.gt(0) && stock.lte(minQty)) return 'LOW';
  return 'ENOUGH';
}

export function shelfAlertText(i: {
  name: string;
  shelf: string | null;
  shelfNote: string | null;
  state: 'LOW' | 'OUT';
  actorName: string;
}): string {
  const head = i.state === 'LOW' ? `Кончается: ${i.name}` : `Нет на складе: ${i.name}`;
  const where = [i.shelf ? `Полка ${i.shelf}` : null, i.shelfNote].filter((s): s is string => !!s).join(' · ');
  return [head, where || null, `Отметил: ${i.actorName}`].filter((s): s is string => !!s).join('\n');
}

/** No settings row means ACCOUNTING — the column's own default. One reading, not two. */
export function stockModeOf(settings: { stockMode: StockMode } | null): StockMode {
  return settings?.stockMode ?? 'ACCOUNTING';
}
