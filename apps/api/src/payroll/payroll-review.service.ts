import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService, PAYROLL_REVIEWED } from '../audit/audit.service';
import { conflictWithCode } from '../common/coded-exception';
import { PrismaService } from '../prisma/prisma.service';
import { parseRange } from '../reports/report-math';
import { reconciliationCases } from '../reports/payroll-reconciliation';
import { ReconcilePayrollDto } from './dto/reconcile-payroll.dto';
import { PAYROLL_CODES } from './payroll-error-codes';
import { lockSettlement } from './settlement-lock';
import { closedReviewAmounts, reviewableCases } from './payroll-reviews';

function stale() {
  return conflictWithCode('Заказ или ответ по нему изменился. Откройте расчёт ещё раз.', PAYROLL_CODES.REVIEW_STALE);
}

@Injectable()
export class PayrollReviewService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  async resolve(orgId: string, actorId: string, dto: ReconcilePayrollDto) {
    const { start, end } = parseRange(dto.from, dto.to);
    // Locate the rows without trusting any client-supplied order id. The authoritative read
    // is after locking: booking edits lock the booking first, delivery locks order then settlement.
    const parts = dto.key.split(':');
    let ids: string[];
    if (parts[0] === 'duplicate' && parts.length === 3 && parts[1] !== parts[2]) {
      const items = await this.db.orderItem.findMany({
        where: { id: { in: parts.slice(1) }, order: { orgId } }, select: { orderId: true },
      });
      if (items.length !== 2) throw stale();
      ids = items.map(i => i.orderId);
    } else if (parts[0] === 'undelivered' && parts.length === 2) {
      ids = [parts[1]];
    } else {
      throw stale();
    }
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE org_id = ${orgId} AND order_id = ANY(${ids}::text[]) ORDER BY id FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM orders WHERE org_id = ${orgId} AND id = ANY(${ids}::text[]) ORDER BY id FOR NO KEY UPDATE`;
      await lockSettlement(tx, orgId, [], 'edit');
      const candidates = await reconciliationCases(tx, orgId, start, end, dto.key);
      const [found] = await reviewableCases(tx, orgId, candidates);
      if (!found) throw stale();
      const { review: current, answer: prior } = found;
      const replay = prior?.version === current.sourceVersion;
      if (!replay && current.version !== dto.version) throw stale();

      if ((current.kind === 'undelivered') !== (dto.decision === 'working') ||
        (dto.decision === 'keep') !== (dto.keepItemId != null)) {
        throw new BadRequestException('Выберите один из ответов для этого заказа.');
      }
      let excludedItemId: string | null = null;
      if (dto.decision === 'keep') {
        if (current.orders.length !== 2 || !current.orders.some(o => o.itemId === dto.keepItemId)) throw stale();
        excludedItemId = current.orders.find(o => o.itemId !== dto.keepItemId)?.itemId ?? null;
        if (!excludedItemId) throw stale();
        if (found.excludedElsewhere.includes(excludedItemId)) {
          throw new BadRequestException('Эта позиция уже исключена по другому заказу. Чтобы вернуть вторую в расчёт, подтвердите обе работы.');
        }
      }
      const where = { orgId_key: { orgId, key: current.key } };
      if (replay) {
        if (prior.decision !== dto.decision || prior.excludedItemId !== excludedItemId) throw stale();
        const event = await tx.activityLog.findFirst({
          where: { orgId, action: PAYROLL_REVIEWED, entityType: 'payroll', entityId: current.key },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { metadata: true },
        });
        const metadata = event?.metadata;
        if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw stale();
        if (dto.version !== current.version && dto.version !== metadata.version) throw stale();
        const recorded = metadata.closedFor;
        return { saved: true, closedFor: Array.isArray(recorded) ? recorded : [] };
      }
      const changed = current.orders.filter(o => o.itemId && excludedItemId !== (prior?.excludedItemId ?? null)
        && (o.itemId === excludedItemId || o.itemId === prior?.excludedItemId));
      const closedAmountsOf = await closedReviewAmounts(tx, orgId, changed);
      const closedFor = changed.flatMap(closedAmountsOf);
      const answer = { version: current.sourceVersion, actorId, decision: dto.decision, excludedItemId, decidedAt: new Date() };
      await tx.payrollReview.upsert({ where, create: { orgId, key: current.key, ...answer }, update: answer });
      await this.audit.record({
        orgId, userId: actorId, action: PAYROLL_REVIEWED, entityType: 'payroll', entityId: current.key, createdAt: answer.decidedAt,
        metadata: { kind: current.kind, version: current.version, sourceVersion: current.sourceVersion, decision: dto.decision, excludedItemId,
          from: dto.from, to: dto.to, affected: current.affected, closedFor,
          orders: current.orders.map(({ id, itemId, amounts, conditionalAmounts, visitAt, deliveredAt, cancelled }) =>
            ({ id, itemId, amounts, conditionalAmounts: conditionalAmounts ?? {}, visitAt, deliveredAt, cancelled,
              fullyPaidAtReview: current.kind === 'undelivered' ? true : null })) },
      }, tx);
      return { saved: true, closedFor };
    });
  }
}
