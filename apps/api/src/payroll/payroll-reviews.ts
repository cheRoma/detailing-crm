import { Prisma } from '@prisma/client';
import { reconciliationCases, type ReconciliationCase } from '../reports/payroll-reconciliation';

// Once a line is excluded, it is no longer a second paid job in a third order.
// Retain the deciding pair itself so a changed price or assignee can reopen it.
export async function reviewableCases(db: Prisma.TransactionClient, orgId: string, cases: ReconciliationCase[]) {
  if (!cases.length) return [];
  const itemIds = cases.flatMap(c => c.orders.flatMap(o => o.itemId ? [o.itemId] : []));
  const answers = await db.payrollReview.findMany({
    where: { orgId, OR: [{ key: { in: cases.map(c => c.key) } }, { excludedItemId: { in: itemIds } }] },
    select: { key: true, version: true, decision: true, excludedItemId: true },
  });
  const byKey = new Map(answers.map(a => [a.key, a]));
  const excludedBy = new Map(answers.flatMap(a => a.excludedItemId ? [[a.excludedItemId, a.key] as const] : []));
  return cases.map(review => {
    const answer = byKey.get(review.key);
    const excludedElsewhere = review.orders.flatMap(o =>
      o.itemId && excludedBy.has(o.itemId) && excludedBy.get(o.itemId) !== review.key ? [o.itemId] : []);
    return { review, answer, excludedElsewhere };
  }).filter(c => !c.excludedElsewhere.length || c.answer?.excludedItemId);
}

export async function pendingReviews(db: Prisma.TransactionClient, orgId: string, start: Date, end: Date) {
  const cases = await reviewableCases(db, orgId, await reconciliationCases(db, orgId, start, end));
  return cases.filter(({ review, answer }) => answer?.version !== review.sourceVersion)
    .map(({ review, answer, excludedElsewhere }) => ({
      ...review,
      excludedItems: answer?.excludedItemId ? [...excludedElsewhere, answer.excludedItemId] : excludedElsewhere,
    }));
}

type ReviewOrder = ReconciliationCase['orders'][number];

export async function closedReviewAmounts(db: Prisma.TransactionClient, orgId: string, orders: ReviewOrder[]) {
  const dates = orders.flatMap(o => o.deliveredAt ? [o.deliveredAt] : []).sort();
  const people = [...new Set(orders.flatMap(o => Object.keys(o.amounts)))];
  const payouts = dates.length && people.length ? await db.payout.findMany({
    where: { orgId, userId: { in: people }, periodStart: { lte: new Date(dates[dates.length - 1]) },
      periodEnd: { gte: new Date(dates[0]) } },
    select: { userId: true, user: { select: { name: true } }, periodStart: true, periodEnd: true },
  }) : [];
  return (order: ReviewOrder) => {
    if (!order.deliveredAt) return [];
    const delivery = new Date(order.deliveredAt);
    return payouts.filter(p => p.periodStart <= delivery && delivery <= p.periodEnd && Number(order.amounts[p.userId]))
      .map(p => ({ name: p.user.name, amount: order.amounts[p.userId],
        from: p.periodStart.toISOString().slice(0, 10), to: p.periodEnd.toISOString().slice(0, 10) }));
  };
}

export async function employeeReviews(db: Prisma.TransactionClient, orgId: string, userId: string,
  cases: Awaited<ReturnType<typeof pendingReviews>>) {
  const relevant = cases.filter(c => c.affected.includes(userId));
  const closedAmountsOf = await closedReviewAmounts(db, orgId, relevant.flatMap(c => c.orders));
  return relevant.map(c => {
    const orders = c.orders.map(order => {
      const { amounts, conditionalAmounts, ...details } = order;
      return { ...details, amount: amounts[userId] ?? '0.00', conditionalAmount: conditionalAmounts?.[userId],
        currentlyExcluded: order.itemId !== null && c.excludedItems.includes(order.itemId), closedFor: closedAmountsOf(order) };
    });
    return { key: c.key, version: c.version, kind: c.kind, closed: orders.some(o => o.closedFor.length > 0), orders };
  });
}
