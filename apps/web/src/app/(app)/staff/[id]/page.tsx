import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { listServices } from '@/lib/services';
import { groupServices, needsHeaders } from '@/lib/service-groups';
import { getStaffMember, getStaffSkills, listAbsences } from '@/lib/staff';
import { readViewer } from '@/lib/session';
import { formatDate, moscowToday } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/roles';
import { ABSENCE_KIND_LABELS } from '@/lib/roles';
import { cardStatementRange } from '@/lib/payroll-statement';
import {
  currentMonth,
  getMasterRates,
  getPayrollForUser,
  getPayrollForWeek,
  getPayrollProfile,
  isMonth,
  isWeek,
  MAX_WEEK_SHIFTS,
  parseShifts,
} from '@/lib/payroll';
import { addAbsence, removeAbsence, updateDetails, updateSkills, uploadPhoto } from './actions';
import { MoneySection, WeekMoneySection } from './money';
import { PayTermsSection } from './pay-terms';
import { MasterRateSection } from './master-rate';
import styles from '../payroll/statement.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Сотрудник' };

/**
 * Карточка одного сотрудника.
 *
 * Страница, а не боковая панель: внутри три разговора о разном — кто этот человек, что он умеет, когда
 * его нет. Панель рядом со списком годится для «посмотреть», а сюда заходят, чтобы завести данные.
 *
 * OWNER-only, как и `/users` на API. Отсутствия — единственное, что вправе отмечать и администратор,
 * и живут они поэтому на собственном маршруте: открыть админу эту страницу нельзя, рядом с ней
 * зарплаты. Его дверь — календарь.
 */
export default async function StaffMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; month?: string; week?: string; shifts?: string }>;
}) {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER') redirect('/today');

  const { id } = await params;
  const { error, month: monthParam, week: weekParam, shifts: shiftsParam } = await searchParams;
  // Неделя (пн–вс) — если в адресе понедельник; иначе месяц. Мусор не показываем и не шлём на API.
  const week = isWeek(weekParam) ? weekParam : null;
  // Условия оплаты показываются за месяц, в который попадает начало недели.
  const month = week ? week.slice(0, 7) : isMonth(monthParam) ? monthParam : currentMonth();
  // Число смен для оплаты «за смену». Разбор и потолок — там же, где потолок API (`parseShifts`):
  // значение, которое пропустил бы веб и отверг API, прилетело бы четырёхсоткой в `Promise.all`
  // ниже, а тамошний `catch` ловит только 404 — владелец увидел бы экран ошибки вместо карточки.
  const parsedShifts = parseShifts(shiftsParam);
  // У недели потолок свой — семь смен; больше API отвергнет, и страница упала бы вместо карточки.
  const shifts = week && parsedShifts != null && parsedShifts > MAX_WEEK_SHIFTS ? undefined : parsedShifts;

  let member;
  let skills;
  let absences;
  let services;
  let payroll;
  let payProfile;
  try {
    [member, skills, absences, services, payroll, payProfile] = await Promise.all([
      getStaffMember(id),
      getStaffSkills(id),
      listAbsences({ userId: id }),
      listServices(),
      week ? getPayrollForWeek(id, week, shifts) : getPayrollForUser(id, month, shifts),
      getPayrollProfile(id, month),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  /**
   * Байты идут через СВОЙ origin (`/api/staff-photo`), а не по подписанной ссылке напрямую: она
   * указывает на `S3_ENDPOINT`, то есть на приватное docker-имя `minio:9000`, которого в браузере
   * не существует. Проверено тестом: `<img>` рисовался, а `naturalWidth` оставался нулём.
   */
  const photoUrl = member.photoId ? `/api/staff-photo?id=${encodeURIComponent(member.photoId)}` : null;

  const skillSet = new Set(skills.serviceIds);
  // Архивные услуги не предлагаем: отмечать умение делать то, что студия больше не продаёт, незачем.
  const groups = groupServices(services.filter((s) => s.active), '');
  /**
   * День СТУДИИ, а не UTC. С 21:00 UTC в Москве уже завтра, и форма, заполненная по UTC, записала бы
   * вчерашний прогул: подсказка «его сегодня нет» не сработала бы ровно в тот день, ради которого
   * отметку и ставили. В проекте про это уже написано у `moscowToday` — берём его.
   */
  const today = moscowToday();
  const masterRates = member.role === 'MASTER' ? await getMasterRates(id) : null;
  const range = cardStatementRange(month, week);

  return (
    <main className="work">
      <header style={{ marginBottom: '1rem' }}>
        <Link href="/staff" className="faint">
          ← Все сотрудники
        </Link>
        <h1>{member.name}</h1>
        <div className="faint">
          {ROLE_LABELS[member.role]}
          {member.position ? ` · ${member.position}` : ''}
          {member.active ? '' : ' · отключён'}
        </div>
      </header>

      {error && (
        <div className="banner err" role="alert" style={{ marginBottom: '.8rem' }}>
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      <section className="card" style={{ marginBottom: '1rem' }} aria-label="Сведения">
        <div className="card-b">
          <h2 className="dr-s">Сведения</h2>

          <div className="row" style={{ alignItems: 'flex-start', gap: '1rem', marginBottom: '.8rem' }}>
            {photoUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element -- подписанная ссылка на MinIO:
                 `next/image` в этом контейнере обязан быть `unoptimized` (см. deploy/README), а
                 удалённый источник пришлось бы вносить в `remotePatterns` ради одной картинки. */
              <img
                src={photoUrl}
                alt={`Фото: ${member.name}`}
                width={96}
                height={96}
                style={{ objectFit: 'cover', borderRadius: '8px' }}
              />
            ) : (
              <div
                aria-hidden
                style={{
                  width: 96,
                  height: 96,
                  borderRadius: '8px',
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--bg-weak, #eee)',
                }}
                className="faint"
              >
                нет фото
              </div>
            )}
            <form action={uploadPhoto.bind(null, id)} style={{ display: 'flex', flexDirection: 'column', gap: '.4rem' }}>
              <label>
                Фотография
                <input type="file" name="file" accept="image/*" />
              </label>
              <button className="btn small fixed" type="submit" style={{ alignSelf: 'flex-start' }}>
                Загрузить
              </button>
            </form>
          </div>

          <form action={updateDetails.bind(null, id)} style={{ display: 'flex', flexDirection: 'column', gap: '.6rem' }}>
            <label>
              Должность
              <input name="position" defaultValue={member.position ?? ''} maxLength={120} />
              <small className="faint">
                Как его зовут в студии. Это не роль: роль решает, что он видит в системе.
              </small>
            </label>
            <div className="row">
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                Дата рождения
                <input type="date" name="birthDate" defaultValue={member.birthDate?.slice(0, 10) ?? ''} />
              </label>
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                Принят на работу
                <input type="date" name="hiredAt" defaultValue={member.hiredAt?.slice(0, 10) ?? ''} />
              </label>
            </div>
            <div className="faint">Телефон {member.phone} — он же логин. Меняется на списке сотрудников.</div>
            <button className="btn fixed" type="submit" style={{ alignSelf: 'flex-end' }}>
              Сохранить сведения
            </button>
          </form>
        </div>
      </section>

      <PayTermsSection userId={id} role={member.role} profile={payProfile} month={month} week={week} />
      {masterRates && <MasterRateSection userId={id} today={today} rates={masterRates.rates} />}

      {week ? (
        <WeekMoneySection userId={id} week={week} data={payroll} />
      ) : (
        <MoneySection userId={id} month={month} data={payroll} />
      )}
      <details className="card" style={{ marginBottom: '1rem', padding: '1rem' }}>
        <summary>Расчёт за другие даты</summary>
        <form className={styles.period} method="get" action={`/staff/payroll/${encodeURIComponent(id)}`} aria-label="Расчёт за другие даты">
          <input type="hidden" name="custom" value="1" />
          <label>С<input type="date" name="from" defaultValue={range.from} required /></label>
          <label>По<input type="date" name="to" defaultValue={range.to} required /></label>
          <button className="btn" type="submit">Показать расчёт</button>
        </form>
      </details>

      <section className="card" style={{ marginBottom: '1rem' }} aria-label="Что умеет">
        <div className="card-b">
          <h2 className="dr-s">Что умеет</h2>
          <p className="faint" style={{ marginTop: 0 }}>
            Отмеченное подсказывает при выборе мастера: такие встают выше и подписаны «умеет». Это
            подсказка, а не запрет — назначить можно кого угодно, и пустой список значит «никто не
            отмечал», а не «не умеет».
          </p>
          <form action={updateSkills.bind(null, id)}>
            {groups.map(([group, list]) => (
              <fieldset key={group} style={{ border: 0, padding: 0, margin: '0 0 .8rem' }}>
                {needsHeaders(groups) && <legend className="faint">{group}</legend>}
                {list.map((s) => (
                  /* Flex, not a bare inline box: the tick and the name of the service have to sit on
                     ONE line. A list where the reader has to guess which caption a tick belongs to is
                     worse than no list — he would mark the wrong man as able to do the work. */
                  <label
                    key={s.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '.5rem',
                      fontWeight: 400,
                      color: 'var(--text)',
                      marginBottom: '.15rem',
                    }}
                  >
                    <input type="checkbox" name="serviceIds" value={s.id} defaultChecked={skillSet.has(s.id)} />
                    <span>{s.name}</span>
                  </label>
                ))}
              </fieldset>
            ))}
            <button className="btn fixed" type="submit" style={{ alignSelf: 'flex-end' }}>
              Сохранить навыки
            </button>
          </form>
        </div>
      </section>

      {/* Именованные секции — не украшение: экран растёт, и «кнопка Отметить» перестаёт быть
          однозначной ровно тогда, когда рядом заводится вторая секция с похожей кнопкой. Имя даёт
          тесту (и человеку со скринридером) устойчивую границу. */}
      <section className="card" aria-label="Отсутствия">
        <div className="card-b">
          <h2 className="dr-s">Отсутствия</h2>
          <p className="faint" style={{ marginTop: 0 }}>
            Отпуск, больничный, прогул. В календаре такой мастер помечен в свои дни, и при назначении
            на них система переспросит.
          </p>

          <form action={addAbsence.bind(null, id)} style={{ display: 'flex', flexDirection: 'column', gap: '.6rem' }}>
            <div className="row">
              <label className="fixed" style={{ flex: '1 1 9rem' }}>
                Причина
                <select name="kind" defaultValue="VACATION">
                  {Object.entries(ABSENCE_KIND_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fixed" style={{ flex: '1 1 9rem' }}>
                С
                <input type="date" name="startsOn" defaultValue={today} required />
              </label>
              <label className="fixed" style={{ flex: '1 1 9rem' }}>
                По
                <input type="date" name="endsOn" />
                <small className="faint">Пусто — один день.</small>
              </label>
            </div>
            <label>
              Примечание
              <input name="note" maxLength={500} />
            </label>
            <button className="btn fixed" type="submit" style={{ alignSelf: 'flex-end' }}>
              Отметить
            </button>
          </form>

          {absences.length === 0 ? (
            <p className="faint">Отметок нет.</p>
          ) : (
            <ul className="plain" style={{ marginTop: '.8rem' }}>
              {absences.map((a) => (
                <li key={a.id} style={{ display: 'flex', gap: '.6rem', alignItems: 'baseline' }}>
                  <strong>{ABSENCE_KIND_LABELS[a.kind]}</strong>
                  {/* «03.08.2026», not «2026-08-03»: this line is read by the owner, and the rest of the
                      product has spoken Russian dates since the invoice. The day is stored at UTC
                      midnight, so rendering it in Moscow (+3) keeps the same calendar day. */}
                  <span className="num">
                    {formatDate(a.startsOn)}
                    {a.endsOn.slice(0, 10) === a.startsOn.slice(0, 10) ? '' : ` — ${formatDate(a.endsOn)}`}
                  </span>
                  {a.note && <span className="faint">{a.note}</span>}
                  <form action={removeAbsence.bind(null, id, a.id)} style={{ marginLeft: 'auto' }}>
                    <button className="btn small" type="submit">
                      Снять
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </main>
  );
}
