import { moscowMinutes } from '@/lib/format';

/**
 * The shape of the day grid: which hours it draws, how fine a slot is, and how tall one is on screen.
 * Pure numbers and pure functions — no 'use client', no 'server-only' — because the server draws the
 * grid, the booking sheet's time picker offers the slots, and the now-line has to land on the same
 * pixel.
 *
 * THE WINDOW IS PER DAY, NOT A CONSTANT (Slava, 19.10: «сетку с 10:00 до 21:00»). The grid opens on
 * the studio's working hours and STRETCHES to a booking outside them — 9 bookings since July started
 * before 10:00, and a grid that cut them off would hide the very car that is already on the post. So
 * every geometry helper takes the day's `GridWindow`, computed once by `windowFor` from that day's
 * bookings and handed down; a component that read a module constant would draw on a different ruler
 * than its neighbours.
 */
export interface GridWindow {
  openMin: number;
  closeMin: number;
}

/** What the grid shows on an ordinary day. The bot offers clients the same hours (API `availability`). */
export const DAY_WINDOW: GridWindow = { openMin: 10 * 60, closeMin: 21 * 60 };

/**
 * How far the grid may stretch, and what the booking sheet's time picker offers: an admin still books
 * the rare 09:30 by hand. The API refuses an explicit end past 22:00, so this is the same edge.
 */
export const OUTER_WINDOW: GridWindow = { openMin: 8 * 60, closeMin: 22 * 60 };

export const SLOT_MIN = 30;

/** Pixels per 30-minute slot. The whole vertical geometry of the grid derives from this one number. */
export const ROW_H = 44;

export const rowsOf = (w: GridWindow): number => (w.closeMin - w.openMin) / SLOT_MIN;

/** Every start time a window offers, in minutes from midnight. */
export const slotsOf = (w: GridWindow): number[] => Array.from({ length: rowsOf(w) }, (_, i) => w.openMin + i * SLOT_MIN);

/** The sheet's time picker: the outer window, so a booking outside working hours is still possible. */
export const SLOTS = slotsOf(OUTER_WINDOW);

/** Minutes-of-day → pixels from the top of a column. The single mapping; a card, a slot and the
 *  now-line all go through it, which is why they line up. */
export const topOf = (minutes: number, w: GridWindow): number => ((minutes - w.openMin) / SLOT_MIN) * ROW_H;

/** Is this minute inside the drawn window? Outside it, the grid simply has nowhere to put it. */
export const isOpen = (minutes: number, w: GridWindow): boolean => minutes >= w.openMin && minutes <= w.closeMin;

/**
 * The day's window: working hours, widened to whole hours around any booking that falls outside them,
 * but never past `OUTER_WINDOW`. A booking that runs past Moscow midnight (end before start once the
 * date is dropped) stretches the grid to its outer close, where its card is drawn to.
 */
export function windowFor(bookings: Array<{ startsAt: string | null; endsAt: string | null }>): GridWindow {
  let { openMin, closeMin } = DAY_WINDOW;
  for (const b of bookings) {
    if (!b.startsAt || !b.endsAt) continue;
    const start = moscowMinutes(b.startsAt);
    const rawEnd = moscowMinutes(b.endsAt);
    const end = rawEnd > start ? rawEnd : OUTER_WINDOW.closeMin;
    openMin = Math.min(openMin, Math.floor(start / 60) * 60);
    closeMin = Math.max(closeMin, Math.ceil(end / 60) * 60);
  }
  return {
    openMin: Math.max(openMin, OUTER_WINDOW.openMin),
    closeMin: Math.min(closeMin, OUTER_WINDOW.closeMin),
  };
}

/**
 * КУДА ВСТАНЕТ ЗАПИСЬ, КОТОРУЮ ВЕДУТ МЫШЬЮ. Обратная сторона `topOf`: тот кладёт минуты в пиксели,
 * эта берёт пройденные пиксели и возвращает новое начало.
 *
 * СЧИТАЕТ ДЕЛЬТУ, А НЕ ТОЧКУ. Старый перенос брал началом слот под курсором, и потому ошибался ровно
 * на то, за какое место взяли карточку: взял за середину двухчасовой брони — промахнулся на час.
 * Здесь точки захвата нет вовсе, поэтому промахнуться ею нельзя.
 *
 * Прилипает к сетке АБСОЛЮТНО, а не к исходной минуте: запись, стоящая на 10:15, после первого же
 * жеста встаёт на линию ряда. Один сдвиг выйдет длиннее заказанного (45 минут вместо 30), дальше всё
 * ходит по полчаса, как у соседей.
 *
 * Зажимается ТОЛЬКО НАЧАЛО и только границами СЕТКИ. Длительность сюда не приходит намеренно: бронь,
 * уходящая за закрытие по прайсу, законна, и подрезать её переносом значило бы молча отрезать работу.
 *
 * РОВНО НА ПОЛРЯДА `Math.round` не годится: он всегда тянет .5 вверх, то есть строго к более
 * позднему времени — независимо от того, куда на самом деле вели мышь. Потащили запись ВВЕРХ ровно
 * на полряда — она обязана прилипнуть к более РАННЕМУ ряду (тому, куда её вели), а не откатиться
 * туда, откуда взяли, только потому что `Math.round` голосует за большее число. Поэтому тай-брейк
 * берёт знак `dyPx`: вниз (`dyPx >= 0`) — половина уходит к более позднему ряду, вверх — к более
 * раннему.
 */
export function movedStartMin(startMin: number, dyPx: number, w: GridWindow): number {
  const raw = startMin + (dyPx / ROW_H) * SLOT_MIN;
  const div = raw / SLOT_MIN;
  const rounded = dyPx < 0 ? Math.ceil(div - 0.5) : Math.floor(div + 0.5);
  const snapped = rounded * SLOT_MIN;
  return Math.min(Math.max(snapped, w.openMin), w.closeMin - SLOT_MIN);
}
