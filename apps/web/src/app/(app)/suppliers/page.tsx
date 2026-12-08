import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { RiskBadge } from '@/app/risk-badge';
import { plural } from '@/lib/format';
import { readViewer } from '@/lib/session';
import { BALANCE_TONE, asSupplier, balanceState } from '@/lib/supplier-format';
import { SUPPLIERS_CAP, getSupplier, listSuppliers } from '@/lib/suppliers';
import { SupplierButton } from './sheets';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Поставщики' };

/**
 * Поставщики и долг каждому.
 *
 * OWNER/ADMIN — как `@Roles('OWNER', 'ADMIN')` на `SuppliersController` и как «Склад» рядом в меню.
 *
 * ДОЛГ КАЖДОГО — из `GET /suppliers/:id`, по запросу на поставщика. Список (`GET /suppliers`) долга не
 * несёт, а посчитать его здесь из закупок и оплат значило бы завести второй подсчёт денег, который
 * однажды разойдётся с API.
 *
 * ИЗВЕСТНОЕ ОГРАНИЧЕНИЕ, и цена у него линейная. Каждая карточка — пять запросов к базе: долг
 * (читает ВСЕ приходы и оплаты поставщика, без предела), счётчик приходов без поставщика по всей
 * студии и по 50 закупок и оплат, которые этому экрану не нужны. Замер на тестовой базе (28.09, пустая
 * история): 10 поставщиков — ~40 мс, 50 — ~150 мс, 100 — ~300 мс, и растёт с историей каждого. Для
 * студии с десятком-другим поставщиков это незаметно; к сотне и с годом закупок экран станет вязким.
 * Лечится на API — долгом в ответе списка одним агрегатом, — а не здесь.
 */
export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  // Поиск — единственная дверь к поставщику за краем первой сотни: страниц у `GET /suppliers` нет.
  const q = (await searchParams).q?.trim() || undefined;
  const suppliers = await listSuppliers(q);
  const details = await Promise.all(suppliers.map((s) => getSupplier(s.id)));
  // Признак общий для всей студии (приход без поставщика не принадлежит никому), поэтому хватает любого
  // ответа. Поставщиков нет вовсе — значит, каждый приход, если он был, записан без поставщика.
  // Пустой ответ ПОИСКА не значит «поставщиков нет» — тогда о приходах без поставщика молчим, а не врём.
  const unattributed = details.length === 0 ? (q ? false : null) : details[0].hasUnattributedPurchases;
  const hitCap = suppliers.length === SUPPLIERS_CAP;

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Поставщики</h1>
          <div className="faint">
            У кого покупаем материалы и сколько им должны. Долг растёт с каждым приходом на склад и
            уменьшается оплатой.
            {hitCap && ' Показаны первые 100 по названию — остальных найдите поиском.'}
          </div>
          {(hitCap || q) && (
            <form method="get" className="row" style={{ marginTop: '.6rem', alignItems: 'flex-end' }}>
              <input
                name="q"
                defaultValue={q ?? ''}
                placeholder="название или телефон"
                aria-label="Найти поставщика"
                style={{ flex: '1 1 12rem' }}
              />
              <button type="submit" className="btn fixed">
                Найти
              </button>
              {q && (
                <Link href="/suppliers" className="btn fixed">
                  Все
                </Link>
              )}
            </form>
          )}
        </div>
        <div className="right">
          <SupplierButton label="＋ Поставщик" className="btn primary fixed" />
        </div>
      </header>

      {(unattributed === true || unattributed === null) && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            {unattributed ? (
              <>
                <b>Есть приходы без поставщика — долг по ним не считается.</b>
                Они записаны до того, как поставщика стали указывать, или его просто не выбрали. Эти деньги
                не попадают ни в чей долг. Новые приходы оформляйте с поставщиком — на складе, кнопка
                «Пришло».
              </>
            ) : (
              <>
                <b>Поставщиков пока нет — долг не считается.</b>
                Приходы на склад пока записываются без поставщика. Заведите поставщика здесь и выбирайте его в
                приходе на складе — тогда долг начнёт считаться.
              </>
            )}{' '}
            <Link href="/stock">На склад →</Link>
          </span>
        </div>
      )}

      {q && details.length === 0 && (
        <div className="empty">
          <p className="muted">По запросу «{q}» никого не нашли.</p>
        </div>
      )}

      {details.length > 0 && (
        <section className="card">
          <div className="card-b">
            <table className="wide">
              <thead>
                <tr>
                  <th>Поставщик</th>
                  <th>Контакт</th>
                  <th>Юрлица</th>
                  <th className="right">Расчёты</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {details.map((s) => {
                  const state = balanceState(s.balance);
                  const entities = s.legalEntities.length;
                  return (
                    <tr key={s.id} data-supplier-id={s.id}>
                      <td>
                        <Link href={`/suppliers/${s.id}`}>{s.name}</Link>
                        {!s.active && <div className="faint">не работаем</div>}
                      </td>
                      <td className="muted" data-l="Контакт">
                        {[s.contactPerson, s.phone].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="muted" data-l="Юрлица">
                        {entities === 0 ? 'нет' : `${entities} ${plural(entities, 'юрлицо', 'юрлица', 'юрлиц')}`}
                      </td>
                      <td className="num" data-l="Расчёты">
                        <span data-testid="supplier-balance" data-balance={s.balance}>
                          <RiskBadge risk={{ label: state.label, tone: BALANCE_TONE[state.kind] }} />
                        </span>
                      </td>
                      <td className="right">
                        <span className="row cellact">
                          <SupplierButton supplier={asSupplier(s)} label="Изменить" className="btn small fixed" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
