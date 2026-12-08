import 'server-only';
import { apiGet } from './api';
import type { Material } from './stock';

/**
 * Consumption norms: what a job actually eats.
 *
 * This is the screen that makes the warehouse real. Everything else — intake, thresholds, the moving
 * average — has been working for weeks, and none of it mattered, because with no norms on file a
 * hand-over wrote off NOTHING. Stock never moved, «Материалы» on the dashboard read zero, and the margin
 * was flattering itself on every car that left the yard.
 *
 * The API already had both halves (`GET /services` returns norms, `PUT /services/:id/norms` replaces
 * them). What did not exist was a way for a human to use them.
 */

export interface Norm {
  materialId: string;
  qtyNorm: string;
  material: Pick<Material, 'id' | 'name' | 'unit'>;
}

export interface ServiceWithNorms {
  id: string;
  name: string;
  active: boolean;
  norms: Norm[];
}

/** The five dials, and the only thing the norm screen needs from the studio's settings. */
export interface VehicleFactors {
  factorPassenger: string;
  factorCrossover: string;
  factorSuv: string;
  factorPickup: string;
  factorVan: string;
}

export const listServicesWithNorms = () => apiGet<ServiceWithNorms[]>('/services');

/**
 * `/settings/vehicle-factors`, NOT `/settings` — the latter is owner-only and would 403 for the admin
 * who actually runs the warehouse, taking the whole page down with him. That failure mode has already
 * cost this project a week of a dead orders list; it does not get a second outing.
 */
export const getVehicleFactors = () => apiGet<VehicleFactors>('/settings/vehicle-factors');
