import { Prisma } from '@prisma/client';

/** On a loaded order, check the lead and billed item assignments, just as masterOrderScope does. */
export function masterCanAccess(
  order: { masterId: string | null; items: Array<{ masterId: string | null; masters: Array<{ userId: string }> }> },
  userId: string,
) {
  return order.masterId === userId || order.items.some((i) => i.masterId === userId || i.masters.some((m) => m.userId === userId));
}

/**
 * Which orders a MASTER may see: the ones they lead, the ones where they are the master on an item,
 * and the ones where they are a split participant. Extracted so anything hanging off an order —
 * photos today, the acceptance act tomorrow — enforces the same rule instead of inventing a weaker one.
 */
export function masterOrderScope(userId: string): Prisma.OrderWhereInput {
  return {
    OR: [
      { masterId: userId },
      { items: { some: { masterId: userId } } },
      { items: { some: { masters: { some: { userId } } } } },
    ],
  };
}

/** Narrow an order lookup to what this viewer is allowed to touch. OWNER/ADMIN see the whole org. */
export function orderScopeFor(viewer: { role: string; userId: string }): Prisma.OrderWhereInput {
  return viewer.role === 'MASTER' ? masterOrderScope(viewer.userId) : {};
}
