import { Prisma } from '@prisma/client';

/** What the alert says about one material. */
export interface LowStockItem {
  name: string;
  unit: string;
  stockQty: Prisma.Decimal;
  minQty: Prisma.Decimal;
}

/**
 * Did this write-off push the material THROUGH its threshold?
 *
 * Edge-triggered on purpose: alerting on «is below» instead of «went below» would fire again on every
 * write-off for the rest of the day, and an alert that repeats is an alert that gets muted.
 *
 * The conditions mirror `MaterialsService.lowStock()` exactly (active, minQty > 0, strict `<`). If the
 * two ever disagree, the bot reports a material the admin cannot see on the low-stock screen.
 */
export function crossedBelow(m: {
  before: Prisma.Decimal;
  after: Prisma.Decimal;
  minQty: Prisma.Decimal;
  active: boolean;
}): boolean {
  if (!m.active || m.minQty.lte(0)) return false;
  return m.before.gte(m.minQty) && m.after.lt(m.minQty);
}
