import { Prisma, VehicleClass } from '@prisma/client';

/** The five car classes the /zapis page offers, in the price screen's order. Labels live on the web. */
export const ONLINE_CLASSES: VehicleClass[] = ['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'];

/** How many FUTURE online bookings one phone may hold — the page's flood guard (a phone, not an IP). */
export const ONLINE_MAX_FUTURE_PER_PHONE = 2;

const PART_BOUNDS = {
  MORNING: { name: 'утро', from: 0, to: 13 * 60 },
  DAY: { name: 'день', from: 13 * 60, to: 17 * 60 },
  EVENING: { name: 'вечер', from: 17 * 60, to: 24 * 60 },
} as const;
const hourText = (min: number) => (min % 60 === 0 ? String(min / 60) : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`);

export type DayPart = keyof typeof PART_BOUNDS;

/**
 * The minutes a part of day covers under the studio hours: the fixed 13:00 / 17:00 cuts, bounded by opening and
 * closing (morning starts at opening, evening ends at closing). `null` — the hours leave this part no time, and
 * the request is refused. Mirrors `partsFor` on the /zapis page, which hides such a part.
 */
export function partWindow(part: DayPart, hours: { openMin: number; closeMin: number }): { from: number; to: number } | null {
  const b = PART_BOUNDS[part];
  const from = Math.max(b.from, hours.openMin);
  const to = Math.min(b.to, hours.closeMin);
  return to > from ? { from, to } : null;
}

/** Part of day for REQUEST bookings, in the studio's own words: «вечер (17–20)». */
export function partLabel(part: DayPart, hours: { openMin: number; closeMin: number }): string {
  const w = partWindow(part, hours);
  return w ? `${PART_BOUNDS[part].name} (${hourText(w.from)}–${hourText(w.to)})` : PART_BOUNDS[part].name;
}

/** What the page needs per service, priced for every class. A class with no price is `null`: not offered. */
export function catalogEntry(s: {
  id: string;
  name: string;
  category: string | null;
  durationMin: number;
  showcaseDescription: string | null;
  showcasePopular: boolean;
  showcaseImageKey: string | null;
  showcasePriceFrom: Prisma.Decimal | null;
  onlineBooking: 'OFF' | 'INSTANT' | 'REQUEST';
  openPrice: boolean;
  priceFrom: Prisma.Decimal | null;
  prices: Array<{ vehicleClass: VehicleClass; price: Prisma.Decimal }>;
}) {
  const byClass = new Map(s.prices.map((p) => [p.vehicleClass, p.price.toString()]));
  return {
    id: s.id,
    name: s.name,
    category: s.category,
    durationMin: s.durationMin,
    description: s.showcaseDescription,
    popular: s.showcasePopular,
    imageKey: s.showcaseImageKey,
    mode: s.onlineBooking as 'INSTANT' | 'REQUEST',
    openPrice: s.openPrice,
    priceFrom: (s.openPrice ? s.priceFrom : s.showcasePriceFrom)?.toString() ?? null,
    prices: Object.fromEntries(ONLINE_CLASSES.map((c) => [c, s.openPrice ? null : (byClass.get(c) ?? null)])) as Record<
      VehicleClass,
      string | null
    >,
  };
}

/** Splits «Toyota Camry» into make and model; one word is a make with no model (model is nullable). */
export function splitCarName(raw: string): { make: string; model: string | null } {
  const t = raw.replace(/\s+/g, ' ').trim();
  const i = t.indexOf(' ');
  return i < 0 ? { make: t, model: null } : { make: t.slice(0, i), model: t.slice(i + 1) };
}
/** How far ahead the public booking form offers times. */
export const SHOWCASE_HORIZON_DAYS = 14;
