import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CLIENTS_CAP, CLIENT_TYPE_LABELS, listClients } from '@/lib/clients';
import { plural } from '@/lib/format';
import type { ClientRef } from '@/lib/references';
import { readViewer } from '@/lib/session';
import { Plate } from '@/app/plate';
import { ClientDrawer } from './client-drawer';
import { carName } from '@/lib/vehicle';

export const dynamic = 'force-dynamic';

/**
 * The client base — and in a detailing studio that means THE CARS, not the contacts. The studio knows
 * «Камри на 456» long before it knows «Алексей Козлов», so the garage is a column, not a detail buried
 * on a second screen.
 *
 * OWNER/ADMIN only, matching `/clients` on the API. A master must never be offered this link (the rail
 * already hides it) — a Server Component that fetches what the viewer's role cannot read does not
 * degrade gracefully, it 403s and takes the page down. That is not a hypothetical: it is how the
 * master's order list shipped broken.
 *
 * Deliberately absent: «последний контакт», «следующий контакт», «сегмент», «ценность клиента». The
 * system records no calls, no messages and no segments, and a CRM that prints a «last contacted» date
 * it inferred from an order is telling the admin something it does not know. What IS here — the cars,
 * the order history, the money actually spent — is read from real orders, in the drawer.
 */
export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; peek?: string; error?: string }>;
}) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const { q, peek, error } = await searchParams;
  const query = q?.trim() ?? '';
  const clients = await listClients(query || undefined);

  const peekHref = (id: string | null) => {
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (id) p.set('peek', id);
    const s = p.toString();
    return s ? `/clients?${s}` : '/clients';
  };

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Клиенты</h1>
          <div className="faint">
            {clients.length === 0
              ? 'Пока пусто'
              : clients.length === CLIENTS_CAP
                ? // The endpoint takes 50. Saying «50 клиентов» when there are four hundred is the same
                  // quiet lie the orders list used to tell about its hundred — so say what this is.
                  `Показаны ${CLIENTS_CAP} последних — уточните поиском`
                : `${clients.length} ${plural(clients.length, 'клиент', 'клиента', 'клиентов')}`}
          </div>
        </div>
      </header>

      {/* Search first, because an admin never arrives here to browse: they have a name or a phone in
          their hand. It is a GET form — the query lives in the URL, so a result page can be shared,
          refreshed and gone back to. */}
      <form className="views" role="search">
        <input
          className="search"
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Имя или телефон"
          aria-label="Поиск клиента"
        />
        <button className="btn small" type="submit">
          Найти
        </button>
        {query && (
          <Link className="btn small" href="/clients">
            Сбросить
          </Link>
        )}
      </form>

      {clients.length === 0 ? (
        <div className="empty">
          {query ? (
            <>
              <p className="muted">По запросу «{query}» никого нет.</p>
              <Link className="btn small" href="/clients">
                Показать всех
              </Link>
            </>
          ) : (
            // Clients are created by the order sheet, not here — there is no «＋ Новый клиент» button
            // anywhere in this product, and inventing one would be a second way to create a person.
            <p className="muted">Клиенты появляются здесь, когда вы оформляете заказ.</p>
          )}
        </div>
      ) : (
        <div className="olist clist">
          <div className="chead" aria-hidden>
            <div>Клиент</div>
            <div>Телефон</div>
            <div>Машины</div>
            <div className="r">Тип</div>
          </div>
          {clients.map((c) => (
            <ClientLine key={c.id} client={c} href={peekHref(c.id)} open={peek === c.id} />
          ))}
        </div>
      )}

      {peek && <ClientDrawer clientId={peek} owner={viewer.role === 'OWNER'} closeHref={peekHref(null)} error={error} query={query} />}
    </main>
  );
}

function ClientLine({ client, href, open }: { client: ClientRef; href: string; open: boolean }) {
  return (
    <div className={`crow${open ? ' on' : ''}`}>
      <div className="ocol">
        <Link href={href} className="oname ostretch" scroll={false}>
          {client.name}
        </Link>
      </div>

      <div className="ocol muted tnum">
        {client.phone ?? <span className="faint">нет телефона</span>}
      </div>

      {/* The garage. Plates, drawn as plates — this is how the studio actually identifies a person, and
          each one leads to that car's whole history. */}
      <div className="ocol">
        {client.vehicles.length === 0 ? (
          <span className="faint">машин нет</span>
        ) : (
          <div className="chips">
            {client.vehicles.map((v) =>
              v.plate ? (
                <Plate key={v.id} plate={v.plate} href={`/orders?vehicleId=${v.id}`} />
              ) : (
                <Link key={v.id} href={`/orders?vehicleId=${v.id}`} className="chipr" scroll={false}>
                  <span>
                    {carName(v)}
                  </span>
                </Link>
              ),
            )}
          </div>
        )}
      </div>

      <div className="ocol ototal">
        {/* «Частное лицо» is the normal case, and this list does not write the normal case on every
            row — the same rule the orders list already learned when it stopped printing «Акта нет» and
            «—» on settled rows (see `.onext` in globals.css: «writing «—» on every archived row is the
            same non-fact… this list already learned to stop printing»). A column of faint dashes over
            1100+ individuals distinguishes nothing and is read as noise; the header and the column stay
            for the sake of the exception, and only the exception speaks. So: nothing for a person, the
            «Юрлицо» chip for a company. */}
        {client.type === 'COMPANY' ? <span className="risk">{CLIENT_TYPE_LABELS.COMPANY}</span> : null}
      </div>
    </div>
  );
}
