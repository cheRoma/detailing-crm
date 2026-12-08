import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getShelf, listMaterials } from '@/lib/stock';
import { readViewer } from '@/lib/session';
import { InventoryRun } from './inventory-run';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Пересчёт' };

/**
 * The stock-take.
 *
 * This is the only moment a studio ever finds out that a canister walked off. Everything else on the
 * shelf is bookkeeping — intake adds, delivery subtracts, and the two agree with each other forever,
 * whatever is actually standing there. The recount is where the books meet the room.
 *
 * Which is why the discrepancies are shown BEFORE they are applied, with what they cost, and why the
 * whole count is applied in ONE call: a half-applied stock-take is the one state nobody can reason about
 * afterwards.
 */
export default async function InventoryPage() {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/orders');

  // The mode decides how a bottle is counted: on the shelf — full ones plus the opened one, and an opening
  // price for an item that has none; in ACCOUNTING — one figure, as before.
  const [materials, shelf] = await Promise.all([listMaterials(), getShelf()]);
  const { stockMode } = shelf;
  // Never counted, never received — the shelf says «не считали» for these, not «0».
  const firstCount = shelf.items.filter((i) => !i.counted).map((i) => i.id);

  return (
    <main className="work">
      <header style={{ marginBottom: '1rem' }}>
        <Link href="/stock" className="back">
          ← Склад
        </Link>
        <h1 style={{ marginTop: '.4rem' }}>Пересчёт</h1>
        <div className="faint">
          {stockMode === 'SHELF'
            ? 'Посчитайте, сколько полных и сколько в начатой. Расход за неделю появится в «Расходе» после следующего пересчёта. Ничего не изменится, пока вы не подтвердите пересчёт целиком.'
            : 'Идите вдоль полки, сканируйте банку и вводите, сколько её там на самом деле. Ничего не изменится, пока вы не подтвердите весь пересчёт целиком.'}
        </div>
      </header>

      <InventoryRun materials={materials.filter((m) => m.active)} mode={stockMode} firstCount={firstCount} />
    </main>
  );
}
