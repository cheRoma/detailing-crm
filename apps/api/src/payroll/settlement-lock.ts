import { Prisma } from '@prisma/client';

/** Closes may run together; an edit to delivered pay must serialize with every close (studio share
 * can belong to someone who did no work on the order). Always lock the org before the people. */
export async function lockSettlement(tx: Prisma.TransactionClient, orgId: string, people: string[], mode: 'close' | 'edit') {
  const orgKey = `payroll-close:${orgId}`;
  if (mode === 'close') await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${orgKey}))`;
  else await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${orgKey}))`;
  for (const id of [...new Set(people)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${orgId}:${id}`}))`;
  }
}

/** Call under the settlement lock. A payout is settled on creation, on the terms effective
 * at its start. Tracked work enters only its responsible administrator's studio-profit pool. */
export async function closedOrderPay(tx: Prisma.TransactionClient, orgId: string, deliveredAt: Date,
  affected: string[], studioBaseChanges: boolean, intake: { adminId: string | null } | null) {
  const [closed] = await tx.$queryRaw<Array<{ name: string; start: Date; end: Date }>>`
    SELECT u.name, p.period_start AS start, p.period_end AS end
    FROM payouts p JOIN users u ON u.id = p.user_id
    WHERE p.org_id = ${orgId} AND ${deliveredAt} BETWEEN p.period_start AND p.period_end
      AND (p.user_id = ANY(${affected}::text[]) OR (${studioBaseChanges} AND
        (u.role <> 'ADMIN' OR u.id = ${intake?.adminId ?? null} OR (${intake === null} AND u.legacy_admin_pool)) AND (
        SELECT profile.studio_profit_pct FROM payroll_profiles profile
        WHERE profile.user_id = p.user_id AND profile.effective_from <= p.period_start
        ORDER BY profile.effective_from DESC LIMIT 1
      ) > 0))
    ORDER BY (p.user_id = ANY(${affected}::text[])) DESC, p.user_id LIMIT 1`;
  return closed;
}
