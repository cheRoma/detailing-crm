'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { addDays, moscowToday } from '@/lib/format';
import { MiniMonth } from './mini-month';
import { resolveCalendarView } from './view-params';

/**
 * Календарик месяца в сайдбаре — НА ЛЮБОМ ЭКРАНЕ, а не только в календаре: для студии это главный
 * ориентир во времени, и ходить за ним на отдельную страницу они не должны.
 *
 * ДВЕ ДВЕРИ, И ЭТО НЕ ДУБЛЬ. `SidebarMiniMonth` живёт на `/calendar` и читает строку запроса — там
 * месяц следует за показанным днём. `TodayMiniMonth` стоит на всех остальных экранах и про строку
 * запроса НЕ ЗНАЕТ ВОВСЕ.
 *
 * Причина — цена `useSearchParams()`. Он требует границы `Suspense`, а граница в КОРНЕВОМ шелле
 * пересуспендивается на каждой навигации, меняющей query. Ловилось это как зависшая ссылка пагинации:
 * клик по «Вперёд →» проходил, а адрес не менялся секундами, и спека падала на `toHaveURL(/page=2/)`.
 * Один хук в шелле тормозит переход на КАЖДОЙ странице приложения — поэтому вне календаря его нет.
 */

/** Общее для обеих дверей: показанный месяц как состояние и правило, когда оно перестаёт действовать. */
function MonthInSidebar({
  anchor,
  selected,
  days,
  view,
}: {
  anchor: string;
  selected: string[];
  days: number;
  view: string;
}) {
  const pathname = usePathname();
  /**
   * Стрелки листают месяц НА МЕСТЕ; в календарь уводит только клик по дню. Пока человек не листал,
   * месяц следует за якорем — иначе, шагнув стрелкой «→» на следующий день, он видел бы в сайдбаре
   * месяц, пролистанный десять минут назад.
   *
   * СВЯЗКА «ГДЕ МЫ + МЕСЯЦ», А НЕ СБРОС ЭФФЕКТОМ: пролистанное хранится вместе с тем, где и на какой
   * день его пролистали, и перестаёт действовать само. `useEffect` с `setState` дал бы то же самое
   * вторым рендером — линт справедливо называет это каскадом.
   *
   * СТРАНИЦА В КЛЮЧЕ — не мелочь: виджет живёт в шелле и при переходе `/orders` → `/stock` НЕ
   * перемонтируется. Без неё октябрь, пролистанный в заказах, ехал бы за человеком по всему
   * приложению, хотя на новом экране взгляд начинается заново.
   */
  const scope = `${pathname}|${anchor}`;
  const [flipped, setFlipped] = useState<{ scope: string; month: string } | null>(null);
  const month = flipped?.scope === scope ? flipped.month : anchor.slice(0, 7);

  return (
    <MiniMonth
      month={month}
      selected={selected}
      days={days}
      view={view}
      onMonth={(next) => setFlipped({ scope, month: next })}
    />
  );
}

/**
 * Календарь: месяц следует за показанным днём, подсветка — за показанным окном (день или неделя).
 * Требует границы `Suspense` у вызывающего — из-за `useSearchParams()`.
 */
export function SidebarMiniMonth() {
  const searchParams = useSearchParams();
  const { date, days, view } = resolveCalendarView({
    date: searchParams.get('date'),
    days: searchParams.get('days'),
    view: searchParams.get('view'),
  });

  return (
    <MonthInSidebar
      anchor={date}
      selected={Array.from({ length: days }, (_, i) => addDays(date, i))}
      days={days}
      view={view}
    />
  );
}

/**
 * Все остальные экраны. Выбранного дня здесь не существует — подсветка остаётся одна, «сегодня»:
 * выдуманный «выбранный день» на складе врал бы о состоянии, которого нет.
 *
 * `days`/`view` — умолчания календаря: они уезжают в ссылку дня, по которой отсюда туда и переходят.
 */
export function TodayMiniMonth() {
  const { days, view } = resolveCalendarView({});
  return <MonthInSidebar anchor={moscowToday()} selected={[]} days={days} view={view} />;
}
