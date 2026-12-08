import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { listServices, sortServices } from '@/lib/services';
import { readViewer } from '@/lib/session';
import { installedModules } from '@/lib/installed-modules';
import { ServicesList } from './services-list';
import { IncludedWashSettings } from './included-wash-settings';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Услуги и цены' };

/**
 * THE PRICE LIST — the thing a studio changes most often, and the last thing it still needed a
 * developer for. `GET/POST/PATCH /services` have existed since the first backend plan; nothing in the
 * product ever called them. Exactly the shape the norms screen was in: the endpoint was there, and
 * there was no way to use it.
 *
 * OWNER/ADMIN, matching `/services` on the API. The catalogue is not a master's business, and a Server
 * Component that fetches what his role cannot read does not hide a section — it 403s and takes the page
 * down. That bug has shipped here once already.
 *
 * The one thing this screen exists to shout: WHICH CLASSES HAVE NO PRICE. A car whose size class is not
 * priced cannot be taken at all — the API refuses the order — and until now that fact only surfaced as
 * an English 400 in the admin's face, at the counter, with the client watching.
 */
export default async function ServicesPage() {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const services = sortServices(await listServices());

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Услуги и цены</h1>
          {/* Says the one thing an admin is afraid of when they touch a price list, before they touch
              it. The price is snapshotted onto the order when it is written (`OrderItem.price`), so
              yesterday's cars keep yesterday's money — «money-bearing config must not rewrite history»
              is a law in this codebase, not a hope. */}
          <div className="faint">
            Что студия продаёт и почём. Цена уходит в заказ снимком — правка прайса меняет только то,
            что посчитается дальше, и не трогает уже выписанные заказы.
          </div>
        </div>
      </header>

      <IncludedWashSettings services={services} owner={viewer.role === 'OWNER'} />
      <ServicesList services={services} onlineBooking={(await installedModules()).onlineBooking} />
    </main>
  );
}
