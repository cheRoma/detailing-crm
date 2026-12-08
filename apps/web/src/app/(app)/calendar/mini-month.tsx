'use client';

import { moscowToday } from '@/lib/format';

// Nominative month names for the header («Июль 2026»). Intl's ru-RU `month:'long'` yields the
// genitive «июля» (built for «15 июля»), which is wrong standing alone — so a plain local table.
const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const pad = (n: number): string => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`;

/** Weekday of the 1st, Monday-first (Mon=0…Sun=6). Noon-UTC anchor keeps it timezone-agnostic. */
function firstWeekday(year: number, month: number): number {
  const dow = new Date(`${iso(year, month, 1)}T12:00:00Z`).getUTCDay(); // 0=Sun…6=Sat
  return (dow + 6) % 7;
}

/** Days in a 1-based month, leap-years included (day 0 of the next month is this month's last). */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Сдвиг месяца в «YYYY-MM». Через общее число месяцев, иначе декабрь и январь съезжают на год. */
export const shiftMonth = (month: string, delta: number): string => {
  const [year, m] = month.split('-').map(Number);
  const total = year * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
};

/**
 * A desktop-only month grid for jumping to any day.
 *
 * ПОКАЗАННЫЙ МЕСЯЦ — ПРОП, а не строка запроса: стрелки листают календарик НА МЕСТЕ, и на складе или в
 * заказах человек остаётся там, где был. В календарь уводит только клик по ДНЮ — это единственное
 * действие, которое действительно значит «покажи мне тот день». (Раньше стрелка была ссылкой на
 * `?date=<1-е число>`, то есть переносила ещё и сетку.)
 *
 * `selected` — дни, которые сетка подсвечивает как выбранные: один в дневном виде календаря, вся
 * показанная неделя в недельном, ни одного вне календаря — там выбранного дня не существует, и
 * подсветка выдумала бы его.
 */
export function MiniMonth({
  month,
  selected,
  days,
  view,
  onMonth,
}: {
  month: string;
  selected: string[];
  days: number;
  view: string;
  onMonth: (month: string) => void;
}) {
  const [year, monthNo] = month.split('-').map(Number); // month is 1-based
  const today = moscowToday();
  const chosen = new Set(selected);

  const lead = firstWeekday(year, monthNo);
  const total = daysInMonth(year, monthNo);
  const blanks = Array.from({ length: lead }, (_, i) => i);
  const cells = Array.from({ length: total }, (_, i) => i + 1);

  const href = (cellIso: string) => `/calendar?date=${cellIso}&days=${days}&view=${view}`;

  return (
    <div className="minimonth">
      <div className="minimonth-h">
        <button
          type="button"
          className="minimonth-arr"
          aria-label="Предыдущий месяц"
          onClick={() => onMonth(shiftMonth(month, -1))}
        >
          ‹
        </button>
        <span className="minimonth-title">
          {MONTHS[monthNo - 1]} {year}
        </span>
        <button
          type="button"
          className="minimonth-arr"
          aria-label="Следующий месяц"
          onClick={() => onMonth(shiftMonth(month, 1))}
        >
          ›
        </button>
      </div>
      <div className="minimonth-grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="minimonth-wd">
            {w}
          </span>
        ))}
        {blanks.map((b) => (
          <span key={`b${b}`} className="minimonth-blank" />
        ))}
        {cells.map((d) => {
          const cellIso = iso(year, monthNo, d);
          const cls = ['minimonth-day', chosen.has(cellIso) ? 'sel' : '', cellIso === today ? 'today' : '']
            .filter(Boolean)
            .join(' ');
          return (
            /**
             * ОБЫЧНАЯ ССЫЛКА, А НЕ `next/link`, и это не небрежность.
             *
             * Сетка ставит до 31 ссылки, а виджет висит на КАЖДОМ экране приложения. Тридцать один
             * `Link` — это тридцать один узел, который клиентский роутер берёт на себя при гидратации
             * (плюс префетч `force-dynamic` календаря, то есть полный серверный рендер дня на каждую
             * ссылку во вьюпорте). Пока это происходит, клик по ЧУЖОЙ ссылке на странице может
             * пропасть: React уже перехватывает событие, а роутер ещё не готов. Ловилось это на
             * пагинации заказов — клик по «Вперёд →» не менял адрес секундами.
             *
             * Переход в календарь с другого экрана — разовое действие, и `force-dynamic` календарь всё
             * равно рендерится на сервере; выигрыш SPA-перехода тут близок к нулю, а цена — на каждой
             * странице. Обычная ссылка работает и до гидратации, и ничего не префетчит.
             */
            <a key={cellIso} className={cls} href={href(cellIso)}>
              {d}
            </a>
          );
        })}
      </div>
    </div>
  );
}
