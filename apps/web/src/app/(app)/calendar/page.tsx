import Link from 'next/link';
import {
  CalendarBooking,
  getCalendar,
  getDaySummary,
  getRequestsCount,
  type DaySummary,
  isDimmed,
} from '@/lib/bookings';
import { addDays, formatDayHeading, formatTime, money, moscowToday } from '@/lib/format';
import { MasterRef, ServiceRef, listMasters, listPosts, listServices } from '@/lib/references';
import { readViewer } from '@/lib/session';
import { getAdminShift } from '@/lib/admin-shifts';
import { SavedAdminPicker } from '../admin-picker';
import { setAdminShift } from '../admin-actions';
import { AbsencesButton } from './absences-button';
import { masterLanes } from './master-lanes';
import { BookingLayer } from './booking-sheet';
import { CalColumn, ColumnKeyOf, DayGrid } from './day-grid';
import { windowFor } from './grid';
import { RequestsButton } from './requests-button';
import { resolveCalendarView } from './view-params';

export const dynamic = 'force-dynamic'; // the calendar must never be served stale

/** The unassigned lane's synthetic id — a booking with no master lands here, never a real user id. */
const NONE = '__none__';

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; days?: string; view?: string; showCancelled?: string }>;
}) {
  const sp = await searchParams;
  // Day-view lanes: masters (default) or posts. Preserved across every day-view nav link below.
  const { date, days, view, showCancelled } = resolveCalendarView(sp);

  const viewer = await readViewer();
  const isAdmin = viewer?.role === 'OWNER' || viewer?.role === 'ADMIN';

  // The API window is UTC midnight-to-midnight, but a Moscow day runs 21:00Z of the day before to
  // 21:00Z of the day itself — so fetch one UTC day earlier and one wider, then keep only the
  // bookings that actually fall on the Moscow day(s) shown. This catches an early-morning Moscow
  // booking (in the previous UTC day) and drops a next-day one that leaks into the UTC window.
  const fetched = await getCalendar(addDays(date, -1), days + 1);
  // Terminal bookings (cancelled / no-show) leave the operational grid by default: a client who did not
  // come no longer occupies the slot, and a cancelled card cannot be dragged or advanced, so on the grid
  // it only reads as a busy slot that is actually free. `showCancelled` opts them back in for history.
  const bookings = fetched.filter(
    (b) => b.startsAt && inMoscowRange(b.startsAt, date, days) && (showCancelled || !isDimmed(b)),
  );

  // Columns are posts. An admin sees the full list (including empty posts); a master can't read
  // /posts, so their columns are derived from the posts their own bookings sit on.
  const posts: Array<{ id: string; name: string; kind?: 'WASH' | 'DETAILING' }> = isAdmin
    ? (await listPosts())
        .filter((p) => p.active)
        .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'ru') : a.kind === 'WASH' ? -1 : 1))
    : distinctPosts(bookings);

  // Reference data + the incoming-requests count. Fetched for EVERY admin calendar view (day AND
  // week), not only the day view: the «Заявки» inbox now lives in the header and must be reachable —
  // with its confirm form's services/masters — from the week view too. A master's calendar stays a
  // pure read (no admin surfaces), so nothing extra is fetched for them.
  const isDayAdmin = isAdmin && days === 1;
  // Часы сетки на этот день: рабочие 10–21, растянутые до записи вне них — её машина уже на посту.
  const win = windowFor(bookings);
  // `on: date` — чтобы мастера приехали с отметкой об отсутствии на показанный день: из неё и пометка
  // в шапке колонки, и число на кнопке «Отсутствия». В недельном виде это отметка на ПЕРВЫЙ день
  // недели, и панель говорит про него же — иначе «кого нет» пришлось бы спрашивать про семь дней
  // сразу, а отвечать одним числом.
  const [services, masters, requests]: [ServiceRef[], MasterRef[], { count: number }] = isAdmin
    ? await Promise.all([listServices(), listMasters({ on: date }), getRequestsCount()])
    : [[], [], { count: 0 }];
  // Итог дня — только в дневном виде и только админу: деньги от мастера закрыты везде.
  const [summary, shift] = isDayAdmin ? await Promise.all([getDaySummary(date), getAdminShift(date)]) : [null, null];
  const awayCount = masters.filter((m) => m.absence).length;
  /**
   * БЕЗ ярлыков — то, что уезжает в листы брони и подтверждения заявки.
   *
   * Лист сам спрашивает подсказки на СВОЮ дату (`/api/masters?on=`), а этот список у него — запасной,
   * на время ответа. Пока он был без ярлыков, запасной вариант означал «просто без подписей». С
   * ярлыками показанного дня он стал означать другое: администратор переносит запись на следующую
   * неделю, а рядом с именем висит «отпуск до 07.08» от сегодняшней сетки — и предупреждение перед
   * назначением спрашивает про не тот день. Подсказка не о том дне хуже, чем никакой.
   */
  const plainMasters: MasterRef[] = masters.map((m) => ({ id: m.id, name: m.name }));

  // Master columns: /users/masters returns ACTIVE masters only. But a booking can be assigned to a
  // master who was later DEACTIVATED — masterKeyOf still points at that id, so without a column the
  // card would silently vanish from the admin day view (a «тихая порча» the project guards against).
  // Build the union: active masters first (preserving the /users/masters ordering), then any master
  // referenced by a shown booking but no longer active, then the «Не назначено» lane if needed.
  const activeIds = new Set(masters.map((m) => m.id));
  const extraMasters = new Map<string, { id: string; name: string }>();
  for (const b of bookings) if (b.master && !activeIds.has(b.master.id)) extraMasters.set(b.master.id, b.master);
  // Absent masters: no column when they have nothing booked that day, a dimmed one when they do.
  const { lanes, hidden: awayHidden } = masterLanes(masters, bookings);
  const masterCols: CalColumn[] = [
    ...lanes,
    ...[...extraMasters.values()],
    ...(bookings.some((b) => !b.master) ? [{ id: NONE, name: 'Не назначено' }] : []),
  ];
  const masterKeyOf: ColumnKeyOf = (b) => b.master?.id ?? NONE;

  // The masters view is an OWNER/ADMIN surface; a master (non-admin) keeps the posts-derived grid.
  const useMasters = isAdmin && view === 'masters';
  const columns: CalColumn[] = useMasters ? masterCols : posts;
  const keyOf: ColumnKeyOf = useMasters ? masterKeyOf : (b) => b.post?.id ?? null;
  const slotAttr: 'post' | 'master' = useMasters ? 'master' : 'post';
  const canCreate = isDayAdmin && columns.length > 0;
  // Empty-state guard, per view: no columns at all vs no posts. Keyed on masterCols (not `masters`) so
  // a day that has only an inactive-but-booked master, or only unassigned bookings, still draws its
  // grid instead of hiding those cards behind the «Мастеров нет» message.
  const emptyMsg = useMasters
    ? masterCols.length === 0
      ? awayHidden > 0
        ? 'Сегодня все мастера отсутствуют. Вернуть рабочий день — в «Отсутствиях».'
        : 'Мастеров нет — добавьте сотрудника-мастера, чтобы вести календарь по мастерам.'
      : null
    : posts.length === 0
      ? 'Постов нет — добавьте рабочий пост, чтобы вести календарь.'
      : null;

  const today = moscowToday();
  // Every day-view nav link carries the current view so the toggle survives navigation; the week
  // links carry it too (harmless — the toggle is hidden in the week view).
  const viewQ = `&view=${view}${showCancelled ? '&showCancelled=1' : ''}`;

  return (
    <main className="work">
      <header className="calhead">
        <div>
          <h1>Календарь</h1>
          <div className="faint" style={{ textTransform: 'capitalize' }}>
            {days === 1 ? formatDayHeading(date) : `Неделя с ${formatDayHeading(date)}`}
          </div>
          {summary && summary.bookings > 0 && <DayTotals summary={summary} />}
        </div>
        <div className="calnav">
          <Link className="btn small" href={`/calendar?date=${addDays(date, -days)}&days=${days}${viewQ}`}>
            ←
          </Link>
          <Link className="btn small" href={`/calendar?date=${today}&days=${days}${viewQ}`}>
            Сегодня
          </Link>
          <Link className="btn small" href={`/calendar?date=${addDays(date, days)}&days=${days}${viewQ}`}>
            →
          </Link>
          <span className="calnav-sep" />
          <Link className={`btn small ${days === 1 ? 'sel' : ''}`} href={`/calendar?date=${date}&days=1${viewQ}`}>
            День
          </Link>
          <Link className={`btn small ${days === 7 ? 'sel' : ''}`} href={`/calendar?date=${date}&days=7${viewQ}`}>
            Неделя
          </Link>
          {/* Reachable from BOTH day and week views — a request must never be invisible again. */}
          {isAdmin && (
            <>
              <span className="calnav-sep" />
              <RequestsButton
                posts={posts}
                services={services}
                masters={plainMasters}
                date={date}
                count={requests.count}
              />
              {/* Рядом с «Заявками» и по той же причине: и в дне, и в неделе. «Кого сегодня нет» —
                  вопрос утра, а не вопрос дневной сетки. */}
              <AbsencesButton masters={masters} date={date} awayCount={awayCount} />
            </>
          )}
          {days === 1 && isAdmin && (
            <>
              <span className="calnav-sep" />
              <Link
                className={`btn small ${view === 'masters' ? 'sel' : ''}`}
                href={`/calendar?date=${date}&days=1&view=masters${showCancelled ? '&showCancelled=1' : ''}`}
              >
                Мастера
              </Link>
              <Link
                className={`btn small ${view === 'posts' ? 'sel' : ''}`}
                href={`/calendar?date=${date}&days=1&view=posts${showCancelled ? '&showCancelled=1' : ''}`}
              >
                Посты
              </Link>
              <span className="calnav-sep" />
              {/* Terminal bookings are off the grid by default; this brings them back, dimmed, for history. */}
              <Link
                className={`btn small ${showCancelled ? 'sel' : ''}`}
                href={`/calendar?date=${date}&days=1&view=${view}${showCancelled ? '' : '&showCancelled=1'}`}
              >
                {showCancelled ? 'Скрыть отменённые' : 'Показать отменённые'}
              </Link>
            </>
          )}
        </div>
      </header>

      {shift && (
        <div style={{ maxWidth: '22rem', marginBottom: '.8rem' }}>
          <SavedAdminPicker key={date} label="Администратор на смене" empty="Смена не отмечена"
            current={shift.assignedAdmin}
            admins={shift.admins} notice="Смена сохранена"
            saveAction={viewer?.role === 'OWNER' ? setAdminShift.bind(null, date, shift.adminId) : undefined} />
        </div>
      )}
      {days === 1 ? (
        emptyMsg ? (
          <p className="faint">{emptyMsg}</p>
        ) : canCreate && shift ? (
          <BookingLayer
            posts={posts}
            services={services}
            masters={plainMasters}
            shift={shift}
            today={today}
            bookings={bookings}
            date={date}
            slotAttr={slotAttr}
            isAdmin={isAdmin}
          >
            <DayGrid
              columns={columns}
              keyOf={keyOf}
              slotAttr={slotAttr}
              bookings={bookings}
              date={date}
              win={win}
              interactive
              masterMenu={useMasters && isDayAdmin}
            />
          </BookingLayer>
        ) : (
          <DayGrid
            columns={columns}
            keyOf={keyOf}
            slotAttr={slotAttr}
            bookings={bookings}
            date={date}
            win={win}
            interactive={false}
          />
        )
      ) : (
        <WeekAgenda date={date} bookings={bookings} />
      )}
    </main>
  );
}

function WeekAgenda({ date, bookings }: { date: string; bookings: CalendarBooking[] }) {
  const timed = bookings.filter((b) => b.startsAt);
  return (
    <div className="calweek">
      {Array.from({ length: 7 }, (_, i) => {
        const day = addDays(date, i);
        const forDay = timed.filter((b) => sameMoscowDay(b.startsAt!, day)).sort((a, z) => a.startsAt!.localeCompare(z.startsAt!));
        return (
          <section className="card" key={day}>
            <div className="card-h">
              <h2 style={{ textTransform: 'capitalize' }}>{formatDayHeading(day)}</h2>
              <div className="right faint">{forDay.length}</div>
            </div>
            <div className="card-b">
              {forDay.length === 0 ? (
                <p className="faint" style={{ margin: 0 }}>
                  Записей нет.
                </p>
              ) : (
                <table>
                  <tbody>
                    {forDay.map((b) => (
                      <tr key={b.id} className={isDimmed(b) ? 'muted' : undefined}>
                        <td className="tnum" style={{ whiteSpace: 'nowrap' }}>
                          {formatTime(b.startsAt!)}
                        </td>
                        <td>{b.client?.name ?? 'Без клиента'}</td>
                        <td className="faint">{b.post?.name ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// --- helpers -------------------------------------------------------------------------------------

function distinctPosts(bookings: CalendarBooking[]): Array<{ id: string; name: string }> {
  const seen = new Map<string, { id: string; name: string }>();
  for (const b of bookings) if (b.post) seen.set(b.post.id, b.post);
  return [...seen.values()].sort((a, z) => a.name.localeCompare(z.name));
}

/** The Moscow calendar day (YYYY-MM-DD) a UTC ISO falls on. YYYY-MM-DD sorts chronologically. */
function moscowDayOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

const sameMoscowDay = (iso: string, dateStr: string): boolean => moscowDayOf(iso) === dateStr;

/** Is the booking on a Moscow day within the shown window [date, date+days)? */
const inMoscowRange = (iso: string, date: string, days: number): boolean => {
  const day = moscowDayOf(iso);
  return day >= date && day < addDays(date, days);
};


function DayTotals({ summary }: { summary: DaySummary }) {
  const rub = (v: string) => money(Number(v).toFixed(2).replace(/\.00$/, ''));
  return (
    <div className="daytotals tnum" aria-label="Итог дня">
      <span>
        Записи: {summary.approx ? '≈ ' : ''}
        <b>{rub(summary.total)}</b>
      </span>
      <span>
        Наличные: <b>{rub(summary.paidCash)}</b>
      </span>
      <span>
        Безнал: <b>{rub(summary.paidCashless)}</b>
      </span>
      <span>
        Оплачено: <b>{rub(summary.paidTotal)}</b>
      </span>
    </div>
  );
}
