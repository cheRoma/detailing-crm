'use server';

import { revalidatePath } from 'next/cache';
import { ApiError, apiSend } from '@/lib/api';
import type { IncludedWashStage, Section, StudioCutKind } from '@/lib/service-types';
import type { VehicleClass } from '@/lib/references';

/**
 * Creating and editing a service — the price list, at last, without a developer.
 *
 * Errors come BACK as `{ error }` rather than redirecting: this screen is a sheet over a table, and
 * bouncing the admin to a URL with a query param would close the sheet they were filling in. The API's
 * refusal is the product («Duplicate vehicleClass in prices»), so it surfaces verbatim.
 */

export interface ServicePayload {
  name: string;
  category?: string;
  postKind?: 'WASH' | 'DETAILING';
  durationMin: number;
  /**
   * Место в списках выбора. `null` — это ЗНАЧЕНИЕ («снять номер»), а не «не прислали», поэтому тип
   * допускает null явно: `undefined` API проигнорирует и номер останется прежним.
   */
  sortOrder?: number | null;
  /**
   * Open-price services skip the class-price grid: the number is set at booking, not on the catalogue.
   * The API refuses a service that carries both a non-empty `prices` and `openPrice: true`.
   */
  openPrice?: boolean;
  /** A Decimal column on the API, like `showcasePriceFrom` — sent as a numeric string. Only meaningful when `openPrice` is set. */
  priceFrom?: string;
  /** A class with no price is a class the studio cannot sell this work to — so an omitted one is real. */
  prices: Array<{ vehicleClass: VehicleClass; price: number }>;
  inspectionSections: Section[];
  requiresDeliveryAct: boolean;
  workWarrantyMonths?: number;
  materialWarrantyMonths?: number;
  /**
   * How much the studio keeps off this work before the masters are split — a percent (`PCT`) or a flat
   * sum (`FIXED`). Required on create; the sheet always sends both, so they are not optional here.
   */
  masterStudioCutKind: StudioCutKind;
  masterStudioCutValue: number;
  /**
   * Telegram Mini App showcase fields — how the service reads on the client-facing card. All optional
   * and independently patchable on the API: an omitted key leaves the stored value alone, same as
   * `category` above. `showcaseImageKey` is filled by hand for now — see the note in `services-list.tsx`
   * on why there is no upload widget yet.
   */
  showcaseDescription?: string;
  showcaseImageKey?: string;
  /** A Decimal column on the API — sent as a numeric string, same as prices are read back. */
  showcasePriceFrom?: string;
  showcasePriceNote?: string;
  showcasePopular?: boolean;
  onlineBooking?: 'OFF' | 'INSTANT' | 'REQUEST';
  /**
   * THE VERSION THE SHEET WAS OPENED ON. Only an edit carries one — a create has nothing to be stale
   * against. The API refuses with 409 if the service moved while the sheet was open, which is the only
   * thing standing between two admins and a silently deleted price.
   */
  expectedUpdatedAt?: string;
}

/**
 * PATCH replaces the WHOLE price set (`deleteMany` + `create` on the API), so the sheet must always
 * send every price it wants to keep. That is not a quirk to work around — it is what makes «убрать
 * цену для внедорожника» expressible at all.
 */
async function run(work: () => Promise<unknown>): Promise<{ error: string } | void> {
  try {
    await work();
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  revalidatePath('/services');
  // The catalogue feeds the order and booking sheets. Change a price here and leave those caches
  // alone, and the next order is written at yesterday's price — the one number this screen exists to
  // fix would be the one number that did not change.
  revalidatePath('/orders');
  revalidatePath('/calendar');
  revalidatePath('/stock/norms');
}

/*
 * `async function`, not `const f = () => …`, and this is not a style preference: a `'use server'` file
 * may only export ASYNC FUNCTIONS. An arrow that merely returns a promise is not one, and Next refuses
 * to compile the module — which took the whole dev server's route compilation down with it, so every
 * spec that ran after this screen failed too and the cause looked like anything but a missing keyword.
 * (The rule is already written down in `lib/references.ts`. I read it and stepped on it anyway.)
 */

export async function createService(payload: ServicePayload): Promise<{ error: string } | void> {
  return run(() => apiSend('/services', 'POST', payload));
}

export async function updateService(id: string, payload: ServicePayload): Promise<{ error: string } | void> {
  return run(() => apiSend(`/services/${id}`, 'PATCH', payload));
}

/**
 * Archive, and un-archive. NOT delete, and there is no delete anywhere — a service that has ever been
 * sold is part of the history of every order that bought it. Archiving forbids only the NEXT choice
 * (`assertServicesActive`); the acts, the orders and the payroll that already name it are untouched.
 */
export async function setServiceActive(id: string, active: boolean): Promise<{ error: string } | void> {
  return run(() => apiSend(`/services/${id}`, 'PATCH', { active }));
}

export async function setWashTariff(stage: IncludedWashStage, serviceId: string | null) {
  return run(() => apiSend(`/services/included-washes/${encodeURIComponent(stage)}`, 'PUT', { serviceId }));
}

export async function setWrapEligibility(id: string, eligible: boolean) {
  return run(() => apiSend(`/services/${encodeURIComponent(id)}/wrap-eligibility`, 'PUT', { eligible }));
}
