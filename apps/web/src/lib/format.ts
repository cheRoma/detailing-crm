/**
 * Money and moments, formatted the same way everywhere. Not act-specific and not order-specific:
 * the client signs one number and reads one date, and they must look identical on every screen.
 *
 * Pure — no `server-only`, no fetch. A client component may import this.
 */

/** Kopecks, as bigint. Money that has to be exact is never a float on the way to a person's eyes. */
export function money(value: string): string {
  const [whole, cents = '00'] = value.split('.');
  const spaced = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  // Non-breaking, both of them: «12 000 ₽» must never wrap between the digits or before the sign.
  return cents === '00' ? `${spaced} ₽` : `${spaced},${cents} ₽`;
}

/** Whole roubles: «3 240 ₽». For reports where kopecks are noise (the consumption report). */
export function moneyRounded(value: string | number): string {
  const n = Math.round(Number(value));
  return money(`${Number.isFinite(n) ? n : 0}.00`);
}

/**
 * Экспортированы, потому что «сколько ещё должен» считают ДВА экрана — карточка заказа и печатная
 * бумага, — и считать они обязаны одинаково. До этого копия жила прямо в `orders/[orderId]/page.tsx`;
 * вторая копия в документе означала бы, что лист и экран однажды разойдутся в копейке, и разойдутся
 * молча. Деньги здесь целочисленные (BigInt-копейки), потому что float до глаз человека не доживает —
 * это записанный закон проекта.
 */
export const toCents = (v: string): bigint => {
  // ЗНАК СНИМАЕТСЯ ДО РАЗБОРА, а не наследуется от целой части. Копейки прибавлялись всегда, поэтому
  // «-0.01» давало +1 («-0» это ноль), а «-1.50» — минус пятьдесят копеек вместо полутора рублей.
  // Сегодня отрицательных сумм в данных нет (API берёт только положительные платежи), но этой функцией
  // считают остаток карточка заказа, печатный документ и долг клиента: разойдись она с сервером — и
  // экран сказал бы «оплачено» там, где отчёт видит долг. Поймано Codex.
  const raw = v.trim();
  const negative = raw.startsWith('-');
  const [w, c = '0'] = (negative ? raw.slice(1) : raw).split('.');
  const magnitude = BigInt(w || '0') * 100n + BigInt(c.padEnd(2, '0').slice(0, 2));
  return negative ? -magnitude : magnitude;
};

/** Обратно в строку «1234.50». Отрицательное схлопывается в ноль: «должен минус двести» — не сумма. */
export const fromCents = (v: bigint): string => {
  const n = v < 0n ? 0n : v;
  return `${n / 100n}.${String(n % 100n).padStart(2, '0')}`;
};

/** A studio remainder can be negative, including by one kopeck after per-person rounding. */
export const moneyFromSignedCents = (v: bigint): string =>
  v < 0n ? `−${money(fromCents(-v))}` : money(fromCents(v));

/**
 * Сумма, НАБРАННАЯ человеком, — в копейки или `null`, если это не сумма. Разбор — тот же `toCents`,
 * что считает остатки: второй парсер денег (тем более `parseFloat`) однажды разошёлся бы с первым.
 *
 * Принимает то, что пишут руками по-русски: «1 234,50», «1234.5», неразрывные пробелы из копипасты.
 * Не принимает знак, больше двух знаков копеек и мусор — лучше не дать нажать кнопку, чем записать
 * «12,345» как двенадцать рублей тридцать четыре копейки.
 */
export function parseMoneyInput(raw: string): bigint | null {
  const v = raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return toCents(v);
}

/** Structural on purpose: the order list and the act screen fetch different shapes of the same order. */
export interface Priced {
  discountAmount: string;
  items: Array<{ price: string; qty: number }>;
}

/**
 * Works before the discount. The card prints it next to the discount and the total, so the three
 * numbers on screen come from one sum and always add up.
 */
export function orderSubtotal(order: Priced): string {
  return fromCents(order.items.reduce((acc, i) => acc + toCents(i.price) * BigInt(i.qty), 0n));
}

export function orderTotal(order: Priced): string {
  return fromCents(toCents(orderSubtotal(order)) - toCents(order.discountAmount));
}

/**
 * What is still owed, in kopecks: the total after discount minus every payment. Negative means overpaid.
 * The card's «Остаток», the payment form's prefilled sum, the drawer and the «можно выдать» rule all
 * read THIS number, so the button that hands the car back and the line that says «Оплачено» can never
 * disagree about the same order.
 */
export function remainingCents(order: Priced & { payments: Array<{ amount: string }>; bonusRedeemed?: string }): bigint {
  return toCents(orderTotal(order)) - paidCents(order.payments) - toCents(order.bonusRedeemed ?? '0');
}

/** The order API rounds one whole-order percentage discount to the nearest kopeck. */
export function percentDiscountCents(subtotal: string, percent: number): bigint {
  return (toCents(subtotal) * BigInt(percent) + 50n) / 100n;
}

export function bonusPoints(amount: string): string {
  const cents = toCents(amount);
  const absolute = cents < 0n ? -cents : cents;
  const unit = absolute % 100n === 0n ? plural(Number(absolute / 100n), 'бонус', 'бонуса', 'бонусов') : 'бонуса';
  return `${cents < 0n ? '−' : ''}${money(fromCents(absolute)).replace(/ ₽$/, '')} ${unit}`;
}

export function paidCents(payments: Array<{ amount: string }>): bigint {
  return payments.reduce((sum, p) => sum + toCents(p.amount), 0n);
}

const MOSCOW = 'Europe/Moscow';

export function formatMoment(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: MOSCOW,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/**
 * «17.07.2026» — a bare calendar date, Moscow, no time. For a legal document's «от …» line (the
 * printed invoice, Task 9): the moment an invoice was ISSUED matters to the minute internally
 * (`issuedAt` is a full instant), but the document a person reads names only the day.
 */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: MOSCOW,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

/** For a list, where the year is noise and a hundred long dates are a wall. */
export function formatShortMoment(iso: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: MOSCOW,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

// --- calendar time helpers -----------------------------------------------------------------------
// The API stores UTC; the calendar is drawn in Moscow time (a fixed UTC+3, no DST since 2014).

function moscowHM(iso: string): { h: number; m: number } {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: MOSCOW,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return { h, m };
}

/** «10:30», Moscow time. */
export function formatTime(iso: string): string {
  const { h, m } = moscowHM(iso);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Minutes from Moscow midnight — how the grid positions a booking vertically. */
export function moscowMinutes(iso: string): number {
  const { h, m } = moscowHM(iso);
  return h * 60 + m;
}

/** «суббота, 12 июля» from a plain YYYY-MM-DD. */
export function formatDayHeading(dateStr: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: MOSCOW,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${dateStr}T12:00:00Z`));
}

/** Today in Moscow, as YYYY-MM-DD. */
export function moscowToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MOSCOW,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Today in UTC, as YYYY-MM-DD. The reports API parses `from`/`to` as UTC day bounds, so the
 * dashboard's date ranges are built from this (not `moscowToday`) to stay on the same window the
 * accrual actually sums — otherwise the boundaries would sit 3 hours off.
 */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * A Moscow wall-clock slot (a plain YYYY-MM-DD plus minutes from Moscow midnight) as a UTC ISO
 * instant — the inverse of `moscowMinutes`, for turning a clicked slot into a `startsAt` the API
 * stores. Moscow is a fixed UTC+3 (no DST since 2014), so the instant is simply (minutes − 180) UTC
 * minutes into that date; studio hours (minutes ≥ 480) never cross back over midnight.
 */
export function moscowSlotToIso(dateStr: string, minutes: number): string {
  const base = new Date(`${dateStr}T00:00:00Z`);
  base.setUTCMinutes(base.getUTCMinutes() + minutes - 180);
  return base.toISOString();
}

/** An instant → the day and minutes-of-day the studio's clock shows. Inverse of moscowSlotToIso. */
export function isoToMoscowSlot(iso: string): { date: string; minutes: number } {
  const msk = new Date(new Date(iso).getTime() + 180 * 60_000); // Moscow is UTC+3, no DST since 2014
  return {
    date: msk.toISOString().slice(0, 10),
    minutes: msk.getUTCHours() * 60 + msk.getUTCMinutes(),
  };
}

/** «08:30» from minutes-of-day. Pure arithmetic; no timezone. */
export function formatMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Shift a YYYY-MM-DD by whole days, staying a plain date. */
export function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** «1 заказ ждёт», «2 заказа ждут», «5 заказов ждут». */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = n % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}
