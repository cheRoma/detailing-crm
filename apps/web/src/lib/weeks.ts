/**
 * Недели пн–вс — чистый модуль (без `server-only`): его читают и страница, и e2e-спеки.
 */
const MONTH_NAMES_OF = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];


const DAY_MS = 24 * 3600 * 1000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Понедельник недели, в которую попадает `now`. */
export function weekOf(now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return isoDay(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY_MS));
}

/** Прошедшая неделя — та, за которую платят в понедельник. */
export const lastWeek = (now: Date = new Date()) => shiftWeek(weekOf(now), -1);

export function shiftWeek(week: string, delta: number): string {
  return isoDay(new Date(Date.parse(`${week}T00:00:00Z`) + delta * 7 * DAY_MS));
}

/** Воскресенье недели. */
export const weekEnd = (week: string) => isoDay(new Date(Date.parse(`${week}T00:00:00Z`) + 6 * DAY_MS));

/** «17–23 ноября 2026», через границу месяца — «27 октября – 2 ноября 2026». */
export function formatWeek(week: string): string {
  const a = new Date(`${week}T00:00:00Z`);
  const b = new Date(`${weekEnd(week)}T00:00:00Z`);
  const ma = MONTH_NAMES_OF[a.getUTCMonth()];
  const mb = MONTH_NAMES_OF[b.getUTCMonth()];
  return ma === mb
    ? `${a.getUTCDate()}–${b.getUTCDate()} ${mb} ${b.getUTCFullYear()}`
    : `${a.getUTCDate()} ${ma} – ${b.getUTCDate()} ${mb} ${b.getUTCFullYear()}`;
}

/** Валидна ли неделя как параметр: настоящая дата и понедельник. Мусор не показываем. */
export const isWeek = (v: string | undefined): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  isoDay(new Date(`${v}T00:00:00Z`)) === v &&
  new Date(`${v}T00:00:00Z`).getUTCDay() === 1;

/** Смен за неделю — не больше семи (тот же потолок, что `WeekQueryDto`). */
export const MAX_WEEK_SHIFTS = 7;
