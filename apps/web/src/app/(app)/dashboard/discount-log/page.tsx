import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { formatDate, formatTime, money } from '@/lib/format';
import { getDiscountLog } from '@/lib/reports';
import { readViewer } from '@/lib/session';

export const metadata: Metadata = { title: 'Журнал крупных скидок' };
export const dynamic = 'force-dynamic';

function amountLabel(amount: string, percent: number | null) {
  return percent == null ? money(amount) : `${money(amount)} (${percent} %)`;
}

export default async function DiscountLogPage({ searchParams }: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  if ((await readViewer())?.role !== 'OWNER') redirect('/today');
  const { cursor } = await searchParams;
  let report;
  try {
    report = await getDiscountLog(cursor);
  } catch (error) {
    if (cursor && error instanceof ApiError && (error.status === 400 || error.status === 404)) redirect('/dashboard/discount-log');
    throw error;
  }
  return (
    <main className="work">
      <Link href="/dashboard">← Дашборд</Link>
      <h1>Журнал крупных скидок</h1>
      <p className="faint">Разовые скидки со стойки и их изменения. Новые записи сверху.</p>
      {report.rows.length > 0 ? (
        <div className="card"><div className="card-b">
          <table className="wide" aria-label="Изменения разовых скидок">
            <thead><tr>
              <th scope="col">Дата, МСК</th><th scope="col">Кто изменил</th><th scope="col">Клиент и заказ</th>
              <th scope="col" className="right">Было</th><th scope="col" className="right">Стало</th><th scope="col">Причина</th>
            </tr></thead>
            <tbody>{report.rows.map((event) => (
              <tr key={event.id}>
                <td data-l="Дата, МСК"><time dateTime={event.at}>{formatDate(event.at)} {formatTime(event.at)}</time></td>
                <td data-l="Кто изменил">{event.authorName ?? 'Автоматически'}</td>
                <td data-l="Клиент и заказ"><span>{event.clientName}<br/>
                  {event.orderExists === false
                    ? <small>Заказ № {event.orderId.slice(-6)} удалён</small>
                    : <Link href={`/orders/${encodeURIComponent(event.orderId)}`}>Заказ № {event.orderId.slice(-6)}</Link>}
                </span></td>
                <td data-l="Было" className="num">{amountLabel(event.fromAmount, event.fromPct)}</td>
                <td data-l="Стало" className="num">{amountLabel(event.toAmount, event.toPct)}</td>
                <td data-l="Причина"><span style={{ overflowWrap: 'anywhere' }}>{event.reason ?? 'Не указана'}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div></div>
      ) : <p>В журнале пока нет записей.</p>}
      <nav aria-label="Страницы журнала" className="toolbar">
        {cursor && <Link href="/dashboard/discount-log">К последним записям</Link>}
        {report.nextCursor && <Link href={`/dashboard/discount-log?${new URLSearchParams({ cursor: report.nextCursor })}`}>Более ранние записи →</Link>}
      </nav>
    </main>
  );
}
