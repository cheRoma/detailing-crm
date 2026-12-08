export const DEFAULT_TZ = 'Europe/Moscow';

/** «14:30» in the studio's zone. */
export function hhmm(d: Date, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' }).format(d);
}

/** «15 марта, 14:30» in the studio's zone. */
export function dateTime(d: Date, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}
