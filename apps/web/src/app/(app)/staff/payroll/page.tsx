import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { formatDate, money } from '@/lib/format';
import { getPayrollStatement, STATEMENT_REASON, statementDetailHref, statementRange, type StatementQuery } from '@/lib/payroll-statement';
import { readViewer } from '@/lib/session';
import styles from './statement.module.css';

export const metadata: Metadata = { title: 'Зарплатная ведомость' };
export const dynamic = 'force-dynamic';

const showMoney = (value: string | null) => value === null ? '—' : money(value);

export default async function PayrollStatementPage({ searchParams }: { searchParams: Promise<StatementQuery> }) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER') redirect('/today');
  const range = statementRange(await searchParams);
  let report;
  try {
    report = await getPayrollStatement(range);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 400)) throw error;
  }

  return (
    <main className="work">
      <Link href="/staff">← Сотрудники</Link>
      <h1>Зарплатная ведомость</h1>
      <form className={styles.period} method="get">
        <label>С<input type="date" name="from" defaultValue={range.from} required /></label>
        <label>По<input type="date" name="to" defaultValue={range.to} required /></label>
        <button className="btn" type="submit">Показать</button>
      </form>

      {!report ? (
        <p className="banner err" role="alert">Проверьте даты: укажите начало и конец периода по порядку.</p>
      ) : (
        <section aria-labelledby="statement-period">
          <h2 className="dr-s" id="statement-period">{formatDate(range.from)} — {formatDate(range.to)}</h2>
          {report.rows.length === 0 ? <p>Нет сотрудников за этот период.</p> : (
            <>
              <div className={styles.scroller} role="region" aria-labelledby="statement-period" tabIndex={0}>
                <table className={styles.sheet} aria-label="Расчёт по сотрудникам">
                  <thead>
                    <tr>
                      <th scope="col">Сотрудник</th>
                      {['Смены', 'Услуги', 'Стоимость работ', 'Заработал', 'Авансы', 'Выплачено', 'Осталось выплатить'].map((label) =>
                        <th scope="col" className="right" key={label}>{label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.userId}>
                        <th scope="row">
                          <Link prefetch={false} href={statementDetailHref(row.userId, range)}>{row.name}</Link>
                          {row.reviewCount > 0 && (
                            <small className={styles.note}>
                              <Link prefetch={false} href={`${statementDetailHref(row.userId, range)}#reviews`}>
                                Проверить: {row.reviewCount}
                              </Link>
                            </small>
                          )}
                          {!row.active && <small className={styles.note}>Не работает</small>}
                        </th>
                        <td className="num">{row.shiftsCount ?? '—'}</td>
                        <td className="num">{row.serviceCount}</td>
                        <td className="num">{money(row.worksTotal)}</td>
                        <td className="num">{showMoney(row.earned)}</td>
                        <td className="num">{showMoney(row.advance)}</td>
                        <td className="num">{showMoney(row.paid)}</td>
                        <td className="num">
                          <strong>{showMoney(row.remaining)}</strong>
                          {row.reason && <small className={styles.note}>{STATEMENT_REASON[row.reason]}</small>}
                          {row.accrualDiffersFromPayout && <small className={styles.note}>Расчёт изменился. Остаток указан по своду.</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="faint">Нажмите на имя, чтобы посмотреть расчёт. «Выплачено» показывает, сколько выдали по своду за выбранный период. Авансы указаны отдельно. Фактические часы CRM не записывает.</p>
            </>
          )}
        </section>
      )}
    </main>
  );
}
