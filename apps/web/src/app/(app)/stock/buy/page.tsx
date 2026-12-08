import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { readViewer } from '@/lib/session';
import { getShelf } from '@/lib/stock';
import { loadIntakeSuppliers } from '../intake-suppliers';
import { BuyList } from './buy-list';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Купить' };

/**
 * «Купить» — the shelf mode's shopping list. OWNER/ADMIN: they are the ones who order. Built from the
 * same `/materials/shelf` read as the shelf itself, split here: what nobody has ordered yet, and what
 * is on its way (by whom and when — so nobody orders it a second time).
 */
export default async function BuyPage() {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/stock');
  const { stockMode, items } = await getShelf();
  // In accounting mode there is no «кончается» to act on — the list would be empty and misleading.
  if (stockMode !== 'SHELF') redirect('/stock');

  const scarce = items.filter((i) => i.shelfState !== 'ENOUGH');
  // OUT before LOW: what is gone is more urgent than what is running low. `sort` is stable, so within
  // one state the API's shelf-then-name order survives.
  const rank = (s: string) => (s === 'OUT' ? 0 : 1);
  const toOrder = scarce.filter((i) => !i.orderedAt).sort((a, b) => rank(a.shelfState) - rank(b.shelfState));
  const coming = scarce.filter((i) => i.orderedAt);
  const intake = await loadIntakeSuppliers();
  return <BuyList toOrder={toOrder} coming={coming} suppliers={intake.suppliers} defaultSupplierOf={intake.defaults} suppliersCapped={intake.capped} />;
}
