import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { installedModules } from '@/lib/installed-modules';
import { apiGet } from '@/lib/api';
import { sortBundles, type Bundle } from '@/lib/bundle-types';
import { listServices } from '@/lib/references';
import { readViewer } from '@/lib/session';
import { BundlesList } from './bundles-list';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Комплексы' };

/**
 * Комплексы — a named set of services sold as one item. `GET/POST/PATCH /bundles` exist on the API;
 * this is the screen that finally calls them.
 *
 * OWNER/ADMIN, matching `/services` — a bundle is a catalogue object, same gate as the price list.
 *
 * The price a client pays is not stored on the bundle: it is the SUM of its components' amounts per
 * size class (`bundleTotal`), computed on read. That is what keeps the bundle honest when a single
 * component's own catalogue price changes later — the bundle carries its own amounts, snapshotted at
 * the moment it was built, same as an order line carries its own price.
 */
export default async function BundlesPage() {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');
  if (!(await installedModules()).bundles) notFound();

  const [bundles, services] = await Promise.all([apiGet<Bundle[]>('/bundles'), listServices()]);

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Комплексы</h1>
          <div className="faint">
            Комплекс — набор услуг, который продаётся одной строкой. Цена клиенту по классу машины —
            сумма цен компонентов; она хранится в самом комплексе и не поедет, если завтра поменяется
            цена одной из услуг в прайсе.
          </div>
        </div>
      </header>

      <BundlesList bundles={sortBundles(bundles)} services={services} />
    </main>
  );
}
