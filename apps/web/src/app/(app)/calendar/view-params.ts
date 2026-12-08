import { moscowToday } from '@/lib/format';

const isDate = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export type CalendarViewMode = 'masters' | 'posts';

/**
 * The single place that decides "which day/range/view is shown" from the `date`/`days`/`view` query
 * params. The calendar page reads them from `searchParams` (server, `string | undefined`); the sidebar
 * mini-month reads them from `useSearchParams()` (client, `string | null`) — both shapes fit here, so
 * both resolve through the SAME rule. Two places computing this independently is how they drift apart.
 */
export function resolveCalendarView(params: {
  date?: string | null;
  days?: string | null;
  view?: string | null;
  showCancelled?: string | null;
}): { date: string; days: 1 | 7; view: CalendarViewMode; showCancelled: boolean } {
  const date = isDate(params.date) ? params.date : moscowToday();
  const days = params.days === '7' ? 7 : 1;
  const view = params.view === 'posts' ? 'posts' : 'masters';
  // Terminal bookings (cancelled / no-show) leave the operational grid by default — the slot is free.
  // Opt back in to see them for history.
  const showCancelled = params.showCancelled === '1';
  return { date, days, view, showCancelled };
}
