import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getDashboard, getDebtors } from '@/lib/reports';
import { getTelegramLink } from '@/lib/telegram';
import { addDays, money, utcToday } from '@/lib/format';
import { readViewer } from '@/lib/session';

export const dynamic = 'force-dynamic'; // owner numbers must never be stale

// Rolling windows ending today, «за день / неделю / месяц». Built on UTC days because the reports API
// sums the accrual over UTC day bounds — matching it keeps the shown window and the numbers in step.
const RANGES = {
  day: { label: 'День', backDays: 0 },
  week: { label: 'Неделя', backDays: 6 },
  month: { label: 'Месяц', backDays: 29 },
} as const;
type RangeKey = keyof typeof RANGES;

const isRange = (s: string | undefined): s is RangeKey => s === 'day' || s === 'week' || s === 'month';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const viewer = await readViewer();
  // The dashboard is the owner's P&L — /reports is OWNER-only on the API, so mirror that here.
  if (viewer?.role !== 'OWNER') redirect('/today');

  const sp = await searchParams;
  const range: RangeKey = isRange(sp.range) ? sp.range : 'month';
  const to = utcToday();
  const from = addDays(to, -RANGES[range].backDays);

  const [data, debtors] = await Promise.all([getDashboard(from, to), getDebtors()]);
  // Telegram is optional — if the bot isn't configured on this deployment, the link endpoint 400s and
  // we simply don't show the onboarding card.
  const tgLink = await getTelegramLink()
    .then((r) => r.url)
    .catch(() => null);

  return (
    <main className="work">
      <header className="dashhead">
        <div>
          <h1>Дашборд</h1>
          {/* Says what this screen is FOR, and — just as usefully — what it is not for. The owner opens
              it to see how the period went; the studio's actual work lives one click away, and the
              screen points at it rather than pretending to be it. */}
          <div className="faint">
            Итоги периода. Что делать прямо сейчас — на{' '}
            <Link href="/today">экране «Сегодня»</Link>.
          </div>
          <p><Link href="/dashboard/discount-log">Журнал крупных скидок</Link></p>
        </div>
        <nav className="toolbar" aria-label="Период">
          {(Object.keys(RANGES) as RangeKey[]).map((k) => (
            <Link
              key={k}
              className="chip"
              href={`/dashboard?range=${k}`}
              aria-current={k === range ? 'page' : undefined}
            >
              {RANGES[k].label}
            </Link>
          ))}
        </nav>
      </header>

      <section className="kpis">
        <Kpi label="Выручка" value={money(data.revenue)} strong />
        <Kpi label="Заказов" value={String(data.orderCount)} />
        <Kpi label="Средний чек" value={money(data.avgCheck)} />
        <Kpi label="Маржа" value={money(data.margin)} strong />
        <Kpi label="Материалы" value={money(data.materialsCost)} />
        <Kpi label="Комиссия мастеров" value={money(data.commission)} />
        <Kpi label="Плёнка" value={money(data.film)} />
        <Kpi label="Прочие расходы" value={money(data.otherExpenses)} />
      </section>

      {tgLink && (
        <section className="card tgcard">
          <div className="card-b">
            <a className="btn small" href={tgLink} target="_blank" rel="noopener noreferrer">
              Привязать Telegram
            </a>
            <span className="faint">Уведомления о новых заявках придут в ваш Telegram.</span>
          </div>
        </section>
      )}

      <div className="dashgrid">
        <Card title="Выручка по услугам">
          {data.byService.length === 0 ? (
            <Empty />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Услуга</th>
                  <th className="right">Кол-во</th>
                  <th className="right">Выручка</th>
                </tr>
              </thead>
              <tbody>
                {data.byService.map((s) => (
                  <tr key={s.serviceId}>
                    <td>{s.name || '—'}</td>
                    <td className="right tnum">{s.qty}</td>
                    <td className="right tnum">{money(s.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="По мастерам">
          {data.byMaster.length === 0 ? (
            <Empty />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Мастер</th>
                  <th className="right">Заказов</th>
                  <th className="right">Работы</th>
                  <th className="right">Комиссия</th>
                </tr>
              </thead>
              <tbody>
                {data.byMaster.map((m) => (
                  <tr key={m.masterId}>
                    <td>{m.name || '—'}</td>
                    <td className="right tnum">{m.orderCount}</td>
                    <td className="right tnum">{money(m.worksTotal)}</td>
                    <td className="right tnum">{money(m.commission)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Загрузка постов">
          {data.postLoading.length === 0 ? (
            <Empty />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Пост</th>
                  <th className="right">Занято</th>
                </tr>
              </thead>
              <tbody>
                {data.postLoading.map((p) => (
                  <tr key={p.postId}>
                    <td>{p.name}</td>
                    <td className="right tnum">{formatHours(p.bookedMinutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title={`Должники${debtors.length ? ` (${debtors.length})` : ''}`}>
          {debtors.length === 0 ? (
            <p className="faint" style={{ margin: 0 }}>
              Долгов нет.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Клиент</th>
                  <th className="right">Оплачено</th>
                  <th className="right">Остаток</th>
                </tr>
              </thead>
              <tbody>
                {debtors.map((d) => (
                  <tr key={d.orderId}>
                    <td>
                      <Link href={`/orders/${d.orderId}`}>{d.clientName}</Link>
                    </td>
                    <td className="right tnum faint">{money(d.paid)}</td>
                    <td className="right tnum danger-text">{money(d.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </main>
  );
}

function Kpi({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="kpi">
      <div className="kpi-l">{label}</div>
      <div className={`kpi-v tnum${strong ? ' strong' : ''}`}>{value}</div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <div className="card-h">
        <h2>{title}</h2>
      </div>
      <div className="card-b">{children}</div>
    </section>
  );
}

function Empty() {
  return (
    <p className="faint" style={{ margin: 0 }}>
      Нет данных за период.
    </p>
  );
}

/** Booked minutes as «Nч Mм», the way a studio reads post load. */
function formatHours(minutes: number): string {
  if (minutes === 0) return '0 ч';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h ? `${h} ч ` : ''}${m ? `${m} мин` : ''}`.trim();
}
