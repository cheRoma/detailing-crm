import type { VehicleClass } from './references';

/** The catalog fields the suggestion reads — a structural subset of `ZapisService` (zapis-app.tsx). */
export interface SuggestService {
  id: string;
  category: string | null;
  durationMin: number;
  mode: 'INSTANT' | 'REQUEST';
  openPrice: boolean;
  prices: Record<VehicleClass, string | null>;
}

/**
 * /zapis: the chosen INSTANT service has no time — which shorter ones of the same category to offer instead.
 * Same category only (a dry-clean is not a wash), INSTANT only (a request has no slot), priced for the class (the
 * same test as the services step), shorter than the chosen one; closest duration first, then catalog order; two max.
 * Whether they actually have time is the caller's job — through the same availability route as any booking.
 */
export function shorterAlternatives<T extends SuggestService>(catalog: T[], chosen: SuggestService, cls: VehicleClass, limit = 2): T[] {
  return catalog
    .map((s, i) => ({ s, i }))
    .filter(
      ({ s }) =>
        s.id !== chosen.id &&
        s.mode === 'INSTANT' &&
        s.category === chosen.category &&
        s.durationMin < chosen.durationMin &&
        (s.openPrice || s.prices[cls] !== null),
    )
    .sort((a, b) => b.s.durationMin - a.s.durationMin || a.i - b.i)
    .slice(0, limit)
    .map(({ s }) => s);
}
