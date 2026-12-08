import { badRequestWithCode } from './coded-exception';
import { COMMON_CODES } from './common-error-codes';

/**
 * Границы календарного месяца — теми же сутками, какими их режет всё остальное про деньги.
 *
 * ПОЧЕМУ UTC, А НЕ МОСКВА. Окно здесь обязано совпадать с `parseRange` (`/reports/payroll`,
 * дашборд) и, главное, с `PayoutService.close` — с тем, что человеку РЕАЛЬНО платят. Оба режут по
 * UTC-суткам. Витрина по Москве отличалась бы от свода на три часа с каждого края: заказ, выданный
 * 1 июля в 01:00 МСК, попал бы на экран «за июль», но не в июльскую выплату. Экран и касса,
 * считающие разные окна, — это и есть второе место, где складываются деньги, и оно всегда
 * расходится молча.
 *
 * Цена известна и записана: машина, выданная после 03:00 МСК первого числа… — нет, наоборот: выдача
 * в 00:00–03:00 МСК попадает в предыдущий месяц, потому что по UTC это ещё вчера. Студия работает
 * до 22:00, так что это край, а не будни. Правильнее было бы московское окно ВЕЗДЕ — и в закрытии
 * свода тоже, — но это отдельная работа по всему денежному стеку, а не по одной витрине.
 *
 * Последний день берётся у самого календаря (`Date.UTC(y, m + 1, 0)` — нулевой день СЛЕДУЮЩЕГО
 * месяца), а не константой 30 и не таблицей длин: 28/29/30/31 календарь знает сам, а любое наше
 * число об этом однажды соврёт.
 *
 * Мусорный месяц — отказ, а не пустое окно: границы с NaN отдали бы отчёт без единой строки, то есть
 * экран уверенно сказал бы «заработал 0». Ноль, которого не было, хуже ошибки — его не с чем сверить.
 */
export function monthBounds(month: string): { start: Date; end: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(month ?? '');
  if (!m) throw badRequestWithCode(`Месяц должен быть в формате ГГГГ-ММ, получено: ${month}`, COMMON_CODES.MONTH_BAD_FORMAT);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) throw badRequestWithCode(`Месяца ${m[2]} не существует`, COMMON_CODES.MONTH_OUT_OF_RANGE);
  const lastDay = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return {
    start: new Date(Date.UTC(y, mo, 1, 0, 0, 0, 0)),
    end: new Date(Date.UTC(y, mo, lastDay, 23, 59, 59, 999)),
  };
}

/** Границы месяца как даты `ГГГГ-ММ-ДД` — в том виде, в каком их принимают `close` и `/reports/payroll`. */
export function monthDays(month: string): { from: string; to: string } {
  const { start, end } = monthBounds(month);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}


export function weekBounds(week: string): { start: Date; end: Date } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(week ?? '');
  if (!m) throw badRequestWithCode(`Неделя — дата понедельника ГГГГ-ММ-ДД, получено: ${week}`, COMMON_CODES.WEEK_NOT_MONDAY);
  const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0));
  if (start.toISOString().slice(0, 10) !== week || start.getUTCDay() !== 1) {
    throw badRequestWithCode(`${week} — не понедельник`, COMMON_CODES.WEEK_NOT_MONDAY);
  }
  const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000 - 1);
  return { start, end };
}
