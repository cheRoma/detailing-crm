import { Prisma } from '@prisma/client';
import { zonedDateString } from '../reports/zoned-year';
import { DEFAULT_TZ } from '../common/studio-time';

/** Versions are DATEs, not UTC instants; 21:00 UTC already belongs to the next Moscow day. */
export async function masterRatesAt(db: Prisma.TransactionClient, orgId: string, userIds: string[], instant: Date) {
  const result = new Map<string, Prisma.Decimal | null>();
  if (!userIds.length) return result;
  const day = zonedDateString(instant, DEFAULT_TZ);
  const rows = await db.$queryRaw<{ userId: string; percent: Prisma.Decimal | null }[]>`
    SELECT DISTINCT ON (user_id) user_id AS "userId", percent FROM master_rates
    WHERE org_id = ${orgId} AND user_id = ANY(${userIds}::text[]) AND effective_from <= ${day}::date
    ORDER BY user_id, effective_from DESC`;
  for (const row of rows) result.set(row.userId, row.percent);
  return result;
}
