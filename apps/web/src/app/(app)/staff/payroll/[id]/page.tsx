import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { formatDate, money } from '@/lib/format';
import { getStatementDetail, STATEMENT_REASON, statementRange, type StatementQuery } from '@/lib/payroll-statement';
import { readViewer } from '@/lib/session';
import { parseShifts } from '@/lib/payroll';
import { isWeek, weekEnd } from '@/lib/weeks';
import { translate } from '@/lib/messages';
import { SavedNotice } from '@/app/saved-notice';
import { PayrollAdjustments, PayrollPayouts, PayrollWorks } from '../../../payroll-month';
import { closeStatementPeriod } from './actions';
import { PayrollReviews } from './reviews';
import styles from '../statement.module.css';

export const metadata: Metadata = { title: 'Расчёт сотрудника' };
export const dynamic = 'force-dynamic';

export default async function PayrollDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<StatementQuery & {
    custom?: string; shifts?: string; saved?: string; error?: string; review?: string;
  }>;
}) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER') redirect('/today');
  const { id } = await params;
  const query = await searchParams;
  const range = statementRange(query);
  const back = `/staff/payroll?${new URLSearchParams(range)}`;
  let data;
  try {
    data = await getStatementDetail(id, range);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    if (error instanceof ApiError && error.status === 400) redirect(back);
    throw error;
  }
  const week = isWeek(range.from) && weekEnd(range.from) === range.to;
  const cardPeriod = new URLSearchParams(week ? { week: range.from } : { month: range.from.slice(0, 7) });
  const returnParams: Record<string, string> = {};
  const shifts = parseShifts(query.shifts);
  if (shifts !== undefined) {
    cardPeriod.set('shifts', String(shifts));
    returnParams.shifts = String(shifts);
  }
  if (query.custom === '1') returnParams.custom = '1';
  const reviews = data.reviews ?? [];
  const customClose = query.custom === '1' && Array.isArray(data.reviews) && !data.reason && !data.settledPayouts.length
    && range.to < new Date().toISOString().slice(0, 10);
  return (
    <main className="work">
      <Link href={back}>← К ведомости</Link>
      <h1>{data.name}</h1>
      <p>{formatDate(range.from)} — {formatDate(range.to)}</p>
      {query.error && <p className="banner err" role="alert">{query.error}</p>}
      {query.review === 'required' && (
        <p className="banner err" role="alert">{reviews.length
          ? translate('', 'PAYROLL_REVIEW_REQUIRED')
          : 'Период не закрыт. Спорные работы уже разобраны. Проверьте расчёт и повторите сведение.'}</p>
      )}
      {query.review === 'stale' && (
        <p className="banner stale" role="alert">{reviews.length
          ? translate('', 'PAYROLL_REVIEW_STALE') : 'Данные изменились. Спорных работ за эти даты больше нет.'}</p>
      )}
      {query.saved === 'payout' && <SavedNotice text="Период закрыт." />}
      {(query.saved === 'decision' || query.saved === 'check-payout') && (
        <SavedNotice text="Решение сохранено для всех участников работы." />
      )}
      {query.saved === 'check-payout' && (
        <p className="banner stale">Закрытый свод остался прежним. Проверьте разницу в начислениях и при необходимости внесите корректировку. Автоматического списания не было.</p>
      )}
      <PayrollReviews id={id} range={range} returnParams={returnParams} reviews={reviews} />
      <section className="card">
        <div className="card-b">
          <h2 className="dr-s" id="staff-works">За что начислено</h2>
          {data.reason && <p className="faint">{STATEMENT_REASON[data.reason]}. Итог за эти даты не рассчитан.</p>}
          {data.accrualDiffersFromPayout && <p>После сведения расчёт изменился. Остаток в ведомости взят из сохранённого свода.</p>}
          {data.lines.length ? (
            <div className={styles.scroller} role="region" aria-labelledby="staff-works" tabIndex={0}>
              <PayrollWorks data={data} totalLabel="Итого за работы" />
            </div>
          ) : <p className="faint">За выбранный период нет работ с начислением.</p>}
          {data.salary !== null && data.salary !== '0.00' && <p>Оклад: <strong>{money(data.salary)}</strong></p>}
          {data.adminWork && data.adminWork.shiftDays.length > 0 && (
            <p>Даты смен: {data.adminWork.shiftDays.map(formatDate).join(', ')}.</p>
          )}
          {data.studioShare !== '0.00' && <p>Процент от остатка студии: <strong>{money(data.studioShare)}</strong></p>}
          {data.adminWork && data.adminWork.legacyAmount !== '0.00' && (
            <p>В том числе по старым заказам без отметки приёмки: {money(data.adminWork.legacyAmount)}.</p>
          )}
          {data.adminWork && data.adminWork.orders.length > 0 && (
            <details>
              <summary>Заказы администратора ({data.adminWork.orders.length})</summary>
              <ul>{data.adminWork.orders.map((order) => (
                <li key={order.id}>
                  <Link href={`/orders/${order.id}`}>Заказ № {order.id.slice(-6)}</Link>
                  {' · '}{formatDate(order.day)}{' · '}{money(order.amount)}
                </li>
              ))}</ul>
            </details>
          )}
          <PayrollAdjustments data={data} empty="За выбранный период ничего не отмечено." />
          <PayrollPayouts data={data} empty="За выбранный период сводов нет." />
          {customClose && !reviews.length && (
            <form action={closeStatementPeriod.bind(null, id, range)}>
              <p>Свод зафиксирует начисления и вычеты за выбранные даты. Отменить сведение нельзя.</p>
              <button className="btn" type="submit">Свести период</button>
            </form>
          )}
        </div>
      </section>
      <p><Link href={`/staff/${encodeURIComponent(id)}?${cardPeriod}`}>Карточка сотрудника</Link></p>
    </main>
  );
}
