import 'server-only';
import { apiGet } from './api';
import type { Service } from './service-types';

/**
 * The price list — the thing a studio changes most often, and the one thing it could not change
 * without a developer. `GET/POST/PATCH /services` have existed since the first backend plan; nothing
 * in the product ever called them.
 *
 * OWNER/ADMIN, matching the API. The catalogue is not a master's business, and fetching it for him
 * would 403 inside a Server Component — which is not a hidden section, it is a dead page.
 *
 * The SHAPES and the labels live next door in `service-types.ts`, and the split is load-bearing: the
 * edit sheet is a client component, and importing them from here would drag `server-only` into the
 * browser bundle. It did, and the page rendered nothing at all.
 */

export const listServices = () => apiGet<Service[]>('/services');

// Re-exported so a server component can reach for one import rather than two — the same courtesy
// `lib/bookings.ts` does for the calendar.
export {
  SECTION_LABELS,
  VEHICLE_CLASSES,
  duration,
  missingClasses,
  months,
  sortServices,
  type Section,
  type Service,
  type ServicePrice,
  type StudioCutKind,
} from './service-types';
