import { apiGet } from './api';
import type { Bundle } from './bundle-types';
import { installedModules } from './installed-modules';

export async function listOrderBundles(): Promise<Bundle[]> {
  if (!(await installedModules()).bundles) return [];
  return apiGet<Bundle[]>('/bundles');
}
