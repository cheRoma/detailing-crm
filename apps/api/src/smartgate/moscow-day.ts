const MSK_OFFSET_MS = 3 * 60 * 60 * 1000; // Москва = UTC+3, без перехода на летнее время

/** Конец календарного дня по Москве для момента `d`, как UTC-Date (23:59:59 МСК). */
export function endOfDayMoscow(d: Date): Date {
  const msk = new Date(d.getTime() + MSK_OFFSET_MS);
  const y = msk.getUTCFullYear();
  const m = msk.getUTCMonth();
  const day = msk.getUTCDate();
  return new Date(Date.UTC(y, m, day, 23, 59, 59) - MSK_OFFSET_MS);
}
