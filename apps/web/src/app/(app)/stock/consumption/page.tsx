import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { readViewer } from '@/lib/session';
import { getConsumption, listCounts } from '@/lib/stock';
import { moneyRounded } from '@/lib/format';
import { packsApprox, qty } from '@/lib/stock-format';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Сколько ушло' };

const DAY = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });
const TIME = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
/** «17 ноября, 14:05» — two stock-takes on one day must not read the same. */
const moment = (iso: string) => `${DAY.format(new Date(iso))}, ${TIME.format(new Date(iso))}`;

/**
 * Between the previous stock-take and this one: what went, what it cost, how many cars. OWNER/ADMIN —
 * it is all roubles. The figures are the API's; this page only says them.
 */
export default async function ConsumptionPage({ searchParams }: { searchParams: Promise<{ count?: string }> }) {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/stock');
  const { count } = await searchParams;
  let r;
  let sessions;
  try {
    [r, sessions] = await Promise.all([getConsumption(count), listCounts()]);
  } catch (e) {
    // A stale `?count=` from another studio or a mistyped link — not a crash.
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  return (
    <main className="work">
      <header style={{ marginBottom: '1rem' }}>
        <Link href="/stock" className="back">
          ← Склад
        </Link>
        <h1 style={{ marginTop: '.4rem' }}>Сколько ушло</h1>
        {r.count && r.prev && (
          <div className="faint">
            С {moment(r.prev.createdAt)} по {moment(r.count.createdAt)} · машин: {r.orders} · ушло на{' '}
            <b>{moneyRounded(r.totalCost)}</b>
          </div>
        )}
      </header>

      {!r.count && (
        <p className="faint">
          Пересчётов ещё не было. Расход появится после второго пересчёта.{' '}
          <Link href="/stock/inventory">Сделать пересчёт →</Link>
        </p>
      )}
      {r.count && !r.prev && <p className="faint">Это первый пересчёт — расход появится после следующего.</p>}
      {r.count && r.prev && r.rows.length === 0 && (
        <p className="faint">Между этими пересчётами ничего не ушло.</p>
      )}

      {r.rows.length > 0 && (
        <section className="card">
          <div className="card-h">
            <h2>Ушло</h2>
          </div>
          <div className="card-b">
            <table>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.materialId}>
                    <td>
                      {x.name}
                      {x.since && <small className="faint"> · с {moment(x.since)}</small>}
                    </td>
                    <td className="muted">
                      {packsApprox(x.consumed, x)}
                      {qty(x.consumed)}{"\u00a0"}{x.unit}
                    </td>
                    <td className="num">{moneyRounded(x.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {r.surplus.length > 0 && (
        <section className="card">
          <div className="card-h">
            <h2>Больше, чем ожидали</h2>
          </div>
          <div className="card-b">
            <p className="faint" style={{ marginTop: 0 }}>
              Насчитали больше, чем было и пришло. Скорее всего, приход не отметили. В расход не входит.
            </p>
            <table>
              <tbody>
                {r.surplus.map((x) => (
                  <tr key={x.materialId}>
                    <td>
                      {x.name}
                      {x.since && <small className="faint"> · с {moment(x.since)}</small>}
                    </td>
                    <td className="muted">
                      +{packsApprox(x.qty, x)}
                      {qty(x.qty)}{"\u00a0"}{x.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {r.opening.length > 0 && (
        <section className="card">
          <div className="card-h">
            <h2>Посчитали впервые</h2>
          </div>
          <div className="card-b">
            <p className="faint" style={{ marginTop: 0 }}>
              С этого остатка начнётся счёт. В расход не входит.
            </p>
            <table>
              <tbody>
                {r.opening.map((x) => (
                  <tr key={x.materialId}>
                    <td>{x.name}</td>
                    <td className="muted">
                      {packsApprox(x.qty, x)}
                      {qty(x.qty)}{"\u00a0"}{x.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {sessions.length > 1 && (
        <section className="card">
          <div className="card-h">
            <h2>Пересчёты</h2>
          </div>
          <div className="card-b">
            <ul style={{ margin: 0 }}>
              {sessions.map((s) => (
                <li key={s.id}>
                  {s.id === r.count?.id ? (
                    <b>{moment(s.createdAt)}</b>
                  ) : (
                    <Link href={`/stock/consumption?count=${encodeURIComponent(s.id)}`}>{moment(s.createdAt)}</Link>
                  )}
                  <span className="faint">
                    {' '}
                    · {s.userName} · позиций: {s.lines}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </main>
  );
}
