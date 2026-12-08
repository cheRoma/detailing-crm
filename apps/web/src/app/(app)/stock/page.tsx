import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { listServicesWithNorms } from '@/lib/norms';
import { getShelf, listMaterials } from '@/lib/stock';
import { readViewer } from '@/lib/session';
import { asSupplier, toIntakeSupplier } from '@/lib/supplier-format';
import { SUPPLIERS_CAP, getSupplier, listSuppliers } from '@/lib/suppliers';
import { loadIntakeSuppliers } from './intake-suppliers';
import { ShelfView } from './shelf-view';
import { StockList } from './stock-list';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Склад' };

/**
 * The warehouse, at last with a door.
 *
 * The backend has been able to do all of this for weeks — intake, corrections, stock-takes, a moving
 * average, thresholds, Telegram alerts — and none of it was reachable without a developer. Which is why
 * the stand is sitting there with eight materials, zero consumption norms, and a margin that is a lie.
 *
 * OWNER and ADMIN, matching `/materials`. The admin sees purchase prices here because HE is the one
 * typing them off the invoice; margin inside an order stays owner-only, which is a different question.
 */
export default async function StockPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (!viewer) redirect('/login?expired=1');

  // The mode decides which warehouse this is. In SHELF mode every role gets the shelf — the master is
  // the one who notices a bottle running out. `/materials/shelf` carries no money, so it is his to read.
  const shelf = await getShelf();
  if (shelf.stockMode === 'SHELF') {
    const canManage = viewer.role === 'OWNER' || viewer.role === 'ADMIN';
    const { new: startNew } = await searchParams;
    // The supplier choice of «Пришло» — only for those who may record an intake.
    const intake = canManage ? await loadIntakeSuppliers() : { suppliers: [], defaults: {}, capped: false };
    return (
      <ShelfView
        items={shelf.items}
        canManage={canManage}
        startNew={canManage && startNew === '1'}
        suppliers={intake.suppliers}
        defaultSupplierOf={intake.defaults}
        suppliersCapped={intake.capped}
      />
    );
  }

  // ACCOUNTING: the screen below, OWNER/ADMIN as before. The master has nothing to do here.
  if (viewer.role !== 'OWNER' && viewer.role !== 'ADMIN') redirect('/today');

  const [materials, services, suppliers] = await Promise.all([
    listMaterials(),
    listServicesWithNorms(),
    listSuppliers(),
  ]);
  const active = materials.filter((m) => m.active);

  /**
   * Список поставщиков упирается в сотню (`take: 100` на API), а поставщик ПО УМОЛЧАНИЮ у материала —
   * не подсказка: приход без `supplierId` API пишет на него сам. Окажись он за краем сотни, лист
   * подставил бы в форму id, которого нет в выпадашке, — человек видел бы одного поставщика, а долг
   * лёг бы на другого. Поэтому каждый такой добирается по id, и выбранное всегда есть среди вариантов.
   */
  const listed = new Set(suppliers.map((s) => s.id));
  const missingDefaults = [
    ...new Set(active.map((m) => m.defaultSupplierId).filter((id): id is string => !!id && !listed.has(id))),
  ];
  const defaults = await Promise.all(missingDefaults.map(async (id) => asSupplier(await getSupplier(id))));
  // A warehouse whose norms are empty is a warehouse that never moves: the hand-over writes off nothing,
  // materials cost zero, and the margin is wrong in the owner's favour. That is not a detail to leave
  // for someone to discover — it is the first thing this screen has to say.
  const withoutNorms = services.filter((s) => s.active && s.norms.length === 0).length;

  return (
    <main className="work">
      <header
        className="row"
        style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}
      >
        <div>
          <h1>Склад</h1>
          <div className="faint">
            Что стоит на полках и сколько этого осталось. Списывается всё само — при выдаче машины, по
            нормам работ.
          </div>
        </div>
        <div className="row fixed">
          <Link className="btn fixed" href="/stock/inventory">
            Пересчёт
          </Link>
          <Link className="btn fixed" href="/stock/norms">
            Расход материалов
          </Link>
        </div>
      </header>

      {withoutNorms > 0 && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>Списание не работает: у {withoutNorms} работ не задан расход.</b>
            Пока не скажете, сколько чего уходит на работу, выдача машины не тронет склад, а материалы в
            отчётах будут нулевыми — и маржа будет выглядеть больше настоящей.{' '}
            <Link href="/stock/norms">Задать расход →</Link>
          </span>
        </div>
      )}

      {/* В приход — только то, что нужно выбору: без контактов и заметок. Отключённые поставщики и юрлица
          едут тоже — лист сам решает, кого показать (поставщик по умолчанию у материала может оказаться
          отключённым, а API всё равно запишет приход на него). */}
      <StockList
        materials={active}
        suppliers={[...suppliers, ...defaults].map(toIntakeSupplier)}
        suppliersCapped={suppliers.length >= SUPPLIERS_CAP}
      />
    </main>
  );
}
