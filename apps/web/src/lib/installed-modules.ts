import { publicGet } from './public-api';

export async function installedModules() {
  try {
    return await publicGet<{ smartgate: boolean; telegram: boolean; onlineBooking: boolean; bundles: boolean; stock: boolean }>('/health/modules');
  } catch {
    // Keep the rest of the public manual available during API downtime.
    return { smartgate: false, telegram: false, onlineBooking: false, bundles: false, stock: false };
  }
}
