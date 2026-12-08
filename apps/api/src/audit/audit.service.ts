import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueryLogDto } from './dto/query-log.dto';

export const MASTER_CORRECTED = 'ORDER_MASTER_CORRECTED';
export const COUNTER_DISCOUNT = 'ORDER_COUNTER_DISCOUNT';
export const DELIVERED_DISCOUNT = 'ORDER_DELIVERED_DISCOUNT';
export type DeliveredDiscountHistory = { from: string; to: string; remaining: string; author: string };
export const PAYROLL_REVIEWED = 'PAYROLL_REVIEWED';

export type CounterDiscountHistory = {
  active: boolean;
  authorName: string;
  clientId: string;
  clientName: string;
  fromAmount: string;
  toAmount: string;
  fromPct: number | null;
  toPct: number | null;
  reason: string | null;
};

export type MasterCorrectionHistory = {
  author: string;
  work: string;
  from: string | null;
  to: string;
  sharePct: string;
  reason: string;
};

/** A structured money/control audit event written explicitly by a service (not the interceptor). */
export interface AuditRecord {
  orgId: string;
  userId: string;
  action: string; // e.g. ORDER_DISCOUNT_SET, ORDER_MATERIAL_OVERRIDE, MATERIAL_ADJUST
  entityType: string;
  entityId?: string | null;
  createdAt?: Date;
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Append a targeted audit row capturing the actual VALUES of a sensitive mutation
   * (the generic interceptor logs only method/path/params, never the body). Pass a
   * transaction client to make the record atomic with the mutation it describes.
   */
  async record(entry: AuditRecord, tx?: Prisma.TransactionClient): Promise<void> {
    const db = tx ?? this.prisma;
    await db.activityLog.create({
      data: {
        orgId: entry.orgId,
        userId: entry.userId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        method: 'AUDIT', // synthetic: distinguishes explicit money-audit rows from HTTP-interceptor rows
        path: `audit:${entry.action}`,
        metadata: entry.metadata,
        createdAt: entry.createdAt,
      },
    });
  }

  async masterCorrections(orgId: string, orderId: string) {
    const events = await this.prisma.activityLog.findMany({
      where: { orgId, entityType: 'orders', entityId: orderId, action: MASTER_CORRECTED },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true, metadata: true },
    });
    return events.map(({ createdAt, metadata }) => {
      const { author, work, from, to, sharePct, reason } = metadata as MasterCorrectionHistory;
      return { at: createdAt.toISOString(), author, work, from, to, sharePct, reason };
    });
  }

  async deliveredDiscounts(orgId: string, orderId: string) {
    const rows = await this.prisma.activityLog.findMany({
      where: { orgId, entityType: 'orders', entityId: orderId, action: DELIVERED_DISCOUNT },
      select: { createdAt: true, metadata: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(({ createdAt, metadata }) => ({ at: createdAt.toISOString(), ...metadata as DeliveredDiscountHistory }));
  }

  list(orgId: string, q: QueryLogDto, role: string) {
    const where: Prisma.ActivityLogWhereInput = { orgId };
    if (role !== 'OWNER') where.action = { notIn: [MASTER_CORRECTED, COUNTER_DISCOUNT, PAYROLL_REVIEWED] };
    if (q.entityType) where.entityType = q.entityType;
    if (q.entityId) where.entityId = q.entityId;
    if (q.userId) where.userId = q.userId;
    if (q.from || q.to) {
      where.createdAt = {};
      if (q.from) where.createdAt.gte = new Date(`${q.from.slice(0, 10)}T00:00:00.000Z`);
      if (q.to) where.createdAt.lte = new Date(`${q.to.slice(0, 10)}T23:59:59.999Z`);
    }
    return this.prisma.activityLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
  }
}
