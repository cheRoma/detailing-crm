/**
 * How a stock figure is SPOKEN. Not `server-only`: the intake sheet is a client component and needs the
 * same words, and a second copy of these rules is how «5 бутылок» and «5 л» quietly become the same row.
 */

export interface PackedMaterial {
  unit: string;
  packSize: string | null;
  packUnit: string | null;
}

/** «3.750» → «3,75». Trailing zeros on a quantity are noise; a comma is how Russians write a decimal. */
export function qty(value: string | number): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n
    .toLocaleString('ru-RU', { maximumFractionDigits: 3 })
    .replace(/ /g, ' '); // thin space between thousands, like the money formatter
}

/**
 * The stock line, in BOTH languages: what the system spends and what the person sees on the shelf.
 *
 *   «3,75 л · 5 бутылок»
 *
 * Both, because either one alone is a trap. Litres alone and he cannot check the shelf; bottles alone
 * and he cannot understand a write-off of 250 ml. The pack figure is derived, never stored — one number
 * is the truth, the other is a courtesy.
 */
export function stockLine(value: string, m: PackedMaterial): string {
  const base = `${qty(value)} ${m.unit}`;
  if (!m.packSize || !m.packUnit) return base;

  const size = Number(m.packSize);
  if (!Number.isFinite(size) || size <= 0) return base;

  // Rounded like the figure itself: 0.3 / 0.1 is 2.9999999999999996, which would read «2,999… бутылки».
  const packs = Math.round((Number(value) / size) * 1000) / 1000;
  return `${base} · ${qty(packs)} ${pluralPack(packs, m.packUnit)}`;
}

/**
 * Whole packs and the rest, in consumption units. Rounded to 3 decimals both ways: 7.6 / 3.8 is
 * 1.9999999999999998 in a browser, and «1 бутылка + 3,8 л» for two full bottles would be a lie.
 */
export function splitPacks(stockQty: string, packSize: string): { full: number; rest: number } {
  const stock = Math.round(Number(stockQty) * 1000);
  const size = Math.round(Number(packSize) * 1000);
  if (!(stock > 0)) return { full: 0, rest: 0 };
  if (!(size > 0)) return { full: 0, rest: stock / 1000 };
  return { full: Math.floor(stock / size), rest: (stock % size) / 1000 };
}

/**
 * The shelf's answer to «сколько?»: «1 бутылка + 3 л», «2 бутылки», «0,5 л», «6 уп.», «нет», «не считали».
 * «не считали» is not «нет»: before the first count or intake the stock is unknown, and a zero would send
 * somebody to buy a bottle that is standing on the shelf.
 */
export function shelfStock(m: PackedMaterial & { stockQty: string; counted: boolean }): string {
  if (!m.counted) return 'не считали';
  if (!(Number(m.stockQty) > 0)) return 'нет';
  if (!m.packSize || !m.packUnit || !(Number(m.packSize) > 0)) return `${qty(m.stockQty)} ${m.unit}`;
  const { full, rest } = splitPacks(m.stockQty, m.packSize);
  const packs = full > 0 ? `${full} ${pluralPack(full, m.packUnit)}` : null;
  const open = rest > 0 ? `${qty(rest)} ${m.unit}` : null;
  return [packs, open].filter(Boolean).join(' + ');
}

/**
 * A quantity TYPED by a person, or null if it is not one: «1 234,5», «3.8», non-breaking spaces from a paste.
 * At most three decimals — what the API accepts and the shelf is kept in. No sign, no garbage; empty is
 * null too, and whether an empty field means 0 is the caller's call («в начатой» — yes, «сколько пришло» — no).
 */
export function parseQtyInput(raw: string): number | null {
  const v = raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(v)) return null;
  return Number(v);
}

/** «1,6 бутылки · » — how many packs `units` is, to one decimal; '' without a pack. Reports, not stock. */
export function packsApprox(units: string | number, m: PackedMaterial): string {
  const size = Number(m.packSize);
  if (!m.packSize || !m.packUnit || !(size > 0)) return '';
  const n = Math.round((Number(units) / size) * 10) / 10;
  return `${qty(n)}\u00a0${pluralPack(n, m.packUnit)} · `;
}

/** «бутылку» — for «Цена за 1 бутылку». Unknown packs keep their name in brackets: «Цена за 1 (туба)». */
const PACK_ACCUSATIVE: Record<string, string> = {
  бутылка: 'бутылку',
  канистра: 'канистру',
  банка: 'банку',
  упаковка: 'упаковку',
  пачка: 'пачку',
  флакон: 'флакон',
};

/**
 * The opening price per CONSUMPTION unit, in kopecks, exactly as the API will store it: a pack price is
 * divided by the pack and rounded to the kopeck half-up (`avg_cost` has two decimals); a unit price, or a
 * pack price of a pack-less item (its «pack» is its unit), is taken as is. Integers only — the pack has at
 * most three decimals, so ×1000 makes it whole, and half-up of a/b is ⌊(2a + b) / 2b⌋.
 * One rule for the sheet's «меньше копейки» check and for the shortage preview: 0n is what the API refuses.
 */
export function openingUnitCents(priceCents: bigint, m: PackedMaterial, basis: 'pack' | 'unit'): bigint {
  const packed = Boolean(m.packSize && m.packUnit && Number(m.packSize) > 0);
  if (basis === 'unit' || !packed) return priceCents;
  const a = priceCents * 1000n;
  const b = BigInt(Math.round(Number(m.packSize) * 1000));
  return (2n * a + b) / (2n * b);
}

/** «Цена за 1 бутылку, ₽», «Цена за 1 л, ₽», «Цена за 1 (туба), ₽». */
export function priceLabel(m: PackedMaterial): string {
  if (!m.packSize || !m.packUnit) return `Цена за 1 ${m.unit}, ₽`;
  const acc = PACK_ACCUSATIVE[m.packUnit.toLowerCase()];
  return acc ? `Цена за 1 ${acc}, ₽` : `Цена за 1 (${m.packUnit}), ₽`;
}

/**
 * «бутылка» → «бутылки»/«бутылок». Only the packs a Russian studio actually uses; anything else stays as-is.
 * A fractional count takes the genitive singular: «1,6 бутылки», «0,5 флакона».
 */
export function pluralPack(n: number, packUnit: string): string {
  const forms: Record<string, [string, string, string]> = {
    бутылка: ['бутылка', 'бутылки', 'бутылок'],
    канистра: ['канистра', 'канистры', 'канистр'],
    банка: ['банка', 'банки', 'банок'],
    упаковка: ['упаковка', 'упаковки', 'упаковок'],
    пачка: ['пачка', 'пачки', 'пачек'],
    флакон: ['флакон', 'флакона', 'флаконов'],
  };
  const f = forms[packUnit.toLowerCase()];
  if (!f) return packUnit;
  if (!Number.isInteger(n)) return f[1];

  const whole = Math.floor(Math.abs(n));
  const mod10 = whole % 10;
  const mod100 = whole % 100;
  if (mod10 === 1 && mod100 !== 11) return f[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return f[1];
  return f[2];
}

/** «1 бутылка = 0,75 л» — the sentence that stops «5» from meaning two different things. */
export function packHint(m: PackedMaterial): string | null {
  if (!m.packSize || !m.packUnit) return null;
  return `1 ${m.packUnit} = ${qty(m.packSize)} ${m.unit}`;
}

/** Below the threshold, and the threshold is set by hand — 0 means «don't warn me». */
export function isLow(stockQty: string, minQty: string): boolean {
  const min = Number(minQty);
  return min > 0 && Number(stockQty) < min;
}
