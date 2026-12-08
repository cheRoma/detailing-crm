import 'server-only';
import { listMaterials } from '@/lib/stock';
import { asSupplier, toIntakeSupplier, type IntakeSupplier } from '@/lib/supplier-format';
import { SUPPLIERS_CAP, getSupplier, listSuppliers } from '@/lib/suppliers';

/**
 * What the «Пришло» sheet needs to offer a supplier: the org's suppliers and each item's default one.
 * OWNER/ADMIN only — the caller decides; the routes behind it refuse a master anyway.
 *
 * The default is not a hint: an intake without `supplierId` lands on it. So it is shown SELECTED in the
 * sheet, and every default is among the options even past the list's 100 cap or archived — otherwise the
 * screen would show one supplier while the debt went to another (same reason as the accounting page).
 */
export async function loadIntakeSuppliers(): Promise<{
  suppliers: IntakeSupplier[];
  defaults: Record<string, string>;
  /** The list hit the API's cap: the sheet offers a search, so anyone past the first hundred is reachable. */
  capped: boolean;
}> {
  const [suppliers, materials] = await Promise.all([listSuppliers(), listMaterials()]);
  const defaults: Record<string, string> = {};
  for (const m of materials) if (m.active && m.defaultSupplierId) defaults[m.id] = m.defaultSupplierId;
  const listed = new Set(suppliers.map((s) => s.id));
  const missing = [...new Set(Object.values(defaults))].filter((id) => !listed.has(id));
  const extra = await Promise.all(missing.map(async (id) => asSupplier(await getSupplier(id))));
  return {
    suppliers: [...suppliers, ...extra].map(toIntakeSupplier),
    defaults,
    capped: suppliers.length >= SUPPLIERS_CAP,
  };
}
