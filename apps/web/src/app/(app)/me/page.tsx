import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readViewer } from '@/lib/session';
import Link from 'next/link';
import { getMyPayroll, getMyPayrollWeek, isMonth, isWeek, currentMonth } from '@/lib/payroll';
import { formatWeek, lastWeek, shiftWeek } from '@/lib/weeks';
import { PayrollMonthView } from '../payroll-month';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Мои деньги' };

/**
 * «Мои деньги» — единственный денежный экран, открытый мастеру.
 *
 * До него мастер не мог увидеть свою зарплату НИГДЕ: спрашивал у владельца и верил на слово. Всё
 * остальное про деньги ему по-прежнему закрыто, и правильно — чужая зарплата, маржа, долги студии не
 * его дело. Своя зарплата — его.
 *
 * Роль здесь не проверяется, и это не упущение: страница показывает того, кто её открыл. `GET
 * /me/payroll` берёт `userId` ИЗ ТОКЕНА и молча игнорирует любой в запросе — подставить чужой id
 * некуда. Поэтому экран одинаково честен и для владельца, и для администратора: каждый видит себя.
 *
 * Штрафы показаны наравне со всем: штраф, о котором человеку не сказали, хуже штрафа.
 */
export default async function MyMoneyPage({ searchParams }: { searchParams: Promise<{ month?: string; week?: string }> }) {
  const viewer = await readViewer();
  if (!viewer) redirect('/login?expired=1');

  const { month: monthParam, week: weekParam } = await searchParams;
  // Неделя — если в адресе понедельник (студия платит по неделям); иначе месяц. Мусор не шлём на API.
  const week = isWeek(weekParam) ? weekParam : null;
  const month = isMonth(monthParam) ? monthParam : currentMonth();
  const data = week ? await getMyPayrollWeek(week) : await getMyPayroll(month);

  return (
    <main className="work">
      <header style={{ marginBottom: '1rem' }}>
        <h1>Мои деньги</h1>
        {/* Имя названо вслух: экран, показывающий суммы, обязан говорить, ЧЬИ они. */}
        <div className="faint">{data.name}</div>
      </header>

      <section className="card">
        <div className="card-b">
          <div className="row" style={{ justifyContent: 'flex-end', marginBottom: '.4rem' }}>
            {week ? (
              <Link className="fixed" href={`?month=${week.slice(0, 7)}`}>
                По месяцам
              </Link>
            ) : (
              <Link className="fixed" href={`?week=${lastWeek()}`}>
                По неделям
              </Link>
            )}
          </div>
          {week ? (
            <PayrollMonthView
              period={{
                title: formatWeek(week),
                prevHref: `?week=${shiftWeek(week, -1)}`,
                nextHref: `?week=${shiftWeek(week, 1)}`,
                prevLabel: 'Предыдущая неделя',
                nextLabel: 'Следующая неделя',
                phrase: 'эту неделю',
                settledText: 'Неделя сведена.',
              }}
              data={data}
            />
          ) : (
            <PayrollMonthView month={month} data={data} />
          )}
          <p className="faint" style={{ marginBottom: 0 }}>
            Вопросы по суммам — к владельцу студии. Аванс и штраф отмечает он, здесь они только
            показаны.
          </p>
        </div>
      </section>
    </main>
  );
}
