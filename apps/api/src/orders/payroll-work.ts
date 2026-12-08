import type { Prisma } from '@prisma/client';

export const countedItem = { payrollExclusions: { none: {} } } satisfies Prisma.OrderItemWhereInput;
export const countedOrder = {
  OR: [{ items: { none: {} } }, { items: { some: countedItem } }, { includedWashes: { some: {} } }],
} satisfies Prisma.OrderWhereInput;

// Mixed readers need the original billed lines as well as the subset used for wages.
// The count is private: no review, decision or author belongs in the order projection.
export const payrollExclusionCount = { select: { payrollExclusions: true } } as const;

/** In-memory counterpart of countedItem and countedOrder for readers that also need excluded lines. */
export function payrollWork<T extends { _count: { payrollExclusions: number } }>(billed: T[], washCount: number) {
  const items = billed.filter(item => item._count.payrollExclusions === 0);
  // An originally empty order can pay manual wages; a wholly excluded duplicate cannot.
  return { items, countsForPayroll: !billed.length || items.length > 0 || washCount > 0 };
}
