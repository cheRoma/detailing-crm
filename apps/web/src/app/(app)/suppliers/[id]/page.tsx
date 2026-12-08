import { installedModules } from '@/lib/installed-modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { RiskBadge } from '@/app/risk-badge';
import { ApiError } from '@/lib/api';
import { formatShortMoment, money } from '@/lib/format';
import { PAYMENT_LABELS } from '@/lib/orders';
import { readViewer } from '@/lib/session';
import { qty } from '@/lib/stock-format';
import { BALANCE_TONE, asSupplier, balanceState, signedMoney } from '@/lib/supplier-format';
import { type SupplierDetail, getSupplier } from '@/lib/suppliers';
import { LegalEntityButton, SupplierButton } from '../sheets';
import { SupplierPaymentForm } from './payment-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Поставщик' };

/**
 * Карточка поставщика: долг, из чего он сложился (закупки), чем гасился (оплаты), и юрлица, через
 * которые студия у него покупает.
 *
 * Долг — `balance` из `GET /suppliers/:id`, как есть. Закупки и оплаты ниже — последние 50 каждого
 * вида: они объясняют число, но НЕ складываются в него на экране (история глубже пятидесяти строк
 * всё равно входит в долг на API, и сумма видимых строк сказала бы неправду).
 */
export default async function SupplierCardPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await installedModules()).stock) notFound();
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const { id } = await params;
  let supplier: SupplierDetail;
  try {
    supplier = await getSupplier(id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  const state = balanceState(supplier.balance);
  const contact = [supplier.contactPerson, supplier.phone, supplier.email].filter(Boolean).join(' · ');

  return (
    <main className="work">
      <header className="workh">
        <div>
          <Link href="/suppliers" className="back">
            ← Все поставщики
          </Link>
          <h1>{supplier.name}</h1>
          <div className="carhead">
            <span data-testid="supplier-balance" data-balance={supplier.balance}>
              <RiskBadge risk={{ label: state.label, tone: BALANCE_TONE[state.kind] }} />
            </span>
            {contact && <span className="muted">{contact}</span>}
            {!supplier.active && <span className="faint">не работаем</span>}
          </div>
          {supplier.notes && <div className="faint" style={{ marginTop: '.3rem' }}>{supplier.notes}</div>}
        </div>
        <div className="right">
          <SupplierButton supplier={asSupplier(supplier)} label="Изменить" className="btn fixed" />
        </div>
      </header>

      {supplier.hasUnattributedPurchases && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>На складе есть приходы без поставщика — долг по ним не считается.</b>
            Если часть из них была у этого поставщика, его настоящий долг больше, чем здесь написано.
          </span>
        </div>
      )}

      <div className="rec">
        <div className="rec-main">
          <section className="card">
            <div className="card-h">
              <h2>Закупки</h2>
            </div>
            <div className="card-b">
              {supplier.recentPurchases.length === 0 ? (
                <p className="faint" style={{ margin: 0 }}>
                  Закупок у этого поставщика ещё нет. Они появятся, когда на складе оформят приход и выберут
                  его поставщиком.
                </p>
              ) : (
                <table className="wide" aria-label="Закупки">
                  <thead>
                    <tr>
                      <th>Когда</th>
                      <th>Материал</th>
                      <th className="right">Количество</th>
                      <th>Юрлицо</th>
                      <th className="right">Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {supplier.recentPurchases.map((m) => (
                      <tr key={m.id}>
                        <td>{formatShortMoment(m.createdAt)}</td>
                        <td data-l="Материал">
                          {m.material.name}
                          {m.type === 'INTAKE_CORRECTION' && <div className="faint">поправка прихода</div>}
                        </td>
                        <td className="num" data-l="Количество">
                          {qty(m.qty)} {m.material.unit}
                        </td>
                        <td className="muted" data-l="Юрлицо">
                          {m.legalEntity?.legalName ?? '—'}
                        </td>
                        <td className="num" data-l="Сумма">
                          {/* Строка накладной как есть. У старых приходов её нет — тогда два числа, из
                              которых API и считает долг, а не наше произведение. */}
                          {m.amount !== null
                            ? signedMoney(m.amount)
                            : `${qty(m.qty)} × ${money(m.unitPrice)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
          <section className="card">
            <div className="card-h">
              <h2>Оплаты</h2>
            </div>
            <div className="card-b">
              {supplier.recentPayments.length === 0 ? (
                <p className="faint" style={{ margin: 0 }}>
                  Оплат ещё не было.
                </p>
              ) : (
                <table className="wide">
                  <thead>
                    <tr>
                      <th>Когда</th>
                      <th>Способ</th>
                      <th>Заметка</th>
                      <th className="right">Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {supplier.recentPayments.map((p) => (
                      <tr key={p.id}>
                        <td>{formatShortMoment(p.paidAt)}</td>
                        <td className="muted" data-l="Способ">
                          {PAYMENT_LABELS[p.method] ?? p.method}
                        </td>
                        <td className="muted" data-l="Заметка">
                          {p.note ?? '—'}
                        </td>
                        <td className="num" data-l="Сумма">
                          {money(p.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <SupplierPaymentForm supplierId={supplier.id} />
            </div>
          </section>

        </div>

        <aside className="rec-rail">
          <section className="card">
            <div className="card-h">
              <h2>Юрлица</h2>
            </div>
            <div className="card-b">
              {supplier.legalEntities.length === 0 ? (
                <p className="faint" style={{ marginTop: 0 }}>
                  Юрлиц нет. Добавьте, если нужно знать, на какую фирму выписана накладная.
                </p>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 .8rem' }}>
                  {supplier.legalEntities.map((le) => (
                    <li key={le.id} style={{ padding: '.5rem 0', borderBottom: '1px solid var(--border)' }}>
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div>
                          <div>{le.legalName}</div>
                          <div className="faint">
                            {[le.inn && `ИНН ${le.inn}`, le.kpp && `КПП ${le.kpp}`].filter(Boolean).join(' · ') ||
                              'реквизиты не указаны'}
                          </div>
                          {le.paymentTerms && <div className="faint">{le.paymentTerms}</div>}
                          {!le.active && <div className="faint">не используем</div>}
                        </div>
                        <LegalEntityButton
                          supplierId={supplier.id}
                          entity={le}
                          label="Изменить"
                          className="btn small fixed"
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <LegalEntityButton supplierId={supplier.id} label="＋ Юрлицо" />
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
