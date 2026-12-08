import type { VehicleClass } from './references';

/**
 * Pure bundle shapes — no `server-only`, no fetch. Same split as `service-types.ts` beside
 * `services.ts`: the edit sheet is a client component, and pulling these out of a `server-only` file
 * would take the whole page down with it.
 */

export interface BundleItem {
  serviceId: string;
  service: { name: string };
  prices: Array<{ vehicleClass: VehicleClass; amount: string }>;
}

export interface Bundle {
  id: string;
  name: string;
  active: boolean;
  items: BundleItem[];
  updatedAt: string;
}

/** Цена комплекса клиенту по классу = сумма компонентов. */
export function bundleTotal(bundle: Bundle, cls: VehicleClass): number {
  return bundle.items.reduce((acc, it) => acc + Number(it.prices.find((p) => p.vehicleClass === cls)?.amount ?? 0), 0);
}

/**
 * true, если хотя бы у одного компонента комплекса нет цены для этого класса кузова. `bundleTotal`
 * treats that hole as 0 — fine for the /bundles catalogue, where the admin is fixing the hole and
 * seeing it summed as 0 is itself the signal. A caller pricing an order to a real client must not sum
 * a missing price into a real total — the API rejects it (`POST /orders/walk-in` 400s), so the modal
 * has to know BEFORE showing a number, not after the server says no.
 */
export function bundleMissingClass(bundle: Bundle, cls: VehicleClass): boolean {
  return bundle.items.some((it) => !it.prices.some((p) => p.vehicleClass === cls));
}

/** Active first, then by name — same rule the catalogue uses: an archived bundle is history. */
export const sortBundles = (bundles: Bundle[]): Bundle[] =>
  [...bundles].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'ru'));
