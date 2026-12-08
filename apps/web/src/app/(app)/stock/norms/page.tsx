import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getVehicleFactors, listServicesWithNorms } from '@/lib/norms';
import { listMaterials } from '@/lib/stock';
import { readViewer } from '@/lib/session';
import { NormsList } from './norms-list';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Расход материалов' };

/**
 * The screen that makes the warehouse mean something.
 *
 * Everything else has worked for weeks — intake, thresholds, the moving average, the Telegram alert —
 * and none of it mattered: with no norms on file, handing a car back wrote off NOTHING. Stock never
 * moved, «Материалы» on the dashboard read zero, and the margin flattered itself on every car that left.
 *
 * OWNER and ADMIN both (the admin runs the shelf and enters the norms). The five vehicle-class dials
 * are owner-only to CHANGE — they alter what every future hand-over consumes — but readable by the
 * admin, because he needs to see what his norm will actually take off the shelf.
 */
export default async function NormsPage() {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/orders');

  const [services, materials, factors] = await Promise.all([
    listServicesWithNorms(),
    listMaterials(),
    getVehicleFactors(),
  ]);

  return (
    <main className="work">
      <header style={{ marginBottom: '1rem' }}>
        <Link href="/stock" className="back">
          ← Склад
        </Link>
        <h1 style={{ marginTop: '.4rem' }}>Расход материалов</h1>
        <div className="faint">
          Сколько чего уходит на каждую работу. По этим цифрам склад списывается сам, когда машину выдают.
        </div>
      </header>

      <NormsList
        services={services}
        materials={materials.filter((m) => m.active)}
        factors={factors}
        canEditFactors={viewer.role === 'OWNER'}
      />
    </main>
  );
}
