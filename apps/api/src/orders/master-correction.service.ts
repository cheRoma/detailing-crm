import { Injectable } from '@nestjs/common';
import { OrderItem, Prisma, Role } from '@prisma/client';
import { AuditService, MASTER_CORRECTED, MasterCorrectionHistory } from '../audit/audit.service';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { findReplay, IdempotencyRequest, pruneExpired, recordOutcome, requestHash } from '../common/idempotency';
import { closedOrderPay, lockSettlement } from '../payroll/settlement-lock';
import { masterRatesAt } from '../payroll/master-rates';
import { PrismaService } from '../prisma/prisma.service';
import { ItemForCommission, ItemParticipant, orderPayByMaster, participantsOf, PayRow, payRowsOf } from '../reports/report-math';
import { ConfirmMasterCorrectionDto, PreviewMasterCorrectionDto } from './dto/master-correction.dto';
import { payParticipant, recomputeItemMaster, washesForPay, washPayItems } from './item-attribution';
import { payrollExclusionCount, payrollWork } from './payroll-work';
import { ORDER_CODES } from './order-error-codes';

const stalePreview = () => conflictWithCode(
  'Исполнители или начисления изменились. Откройте предпросмотр ещё раз.',
  ORDER_CODES.MASTER_CORRECTION_STALE,
);
const utcDay = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });

type DeliveredLine = Pick<OrderItem, 'masterId' | 'qty' | 'price' | 'masterStudioCutKind' | 'masterStudioCutValue'> & {
  masters: ItemParticipant[];
  service: { name: string };
};

/** Only lines contributing to an affected person's automatic pay need a delivery rate. The other
 * people's pay is unchanged, and a PAY row replaces that person's entire order commission. */
function payAtDelivery(lines: DeliveredLine[], orderMaster: string | null, automatic: Set<string>, payRows: PayRow[]) {
  const contributing: ItemForCommission[] = [];
  for (const line of lines) {
    if (line.price.isZero() || line.qty === 0) continue;
    const needed = participantsOf(line, orderMaster).some((p) => automatic.has(p.userId) && p.sharePct.gt(0));
    if (!needed) continue;
    const { masterStudioCutKind, masterStudioCutValue } = line;
    if (masterStudioCutKind === null || masterStudioCutValue === null) {
      throw conflictWithCode(
        `Для работы «${line.service.name}» не сохранилась ставка на дату выдачи. Исправление невозможно: начисление нельзя пересчитать точно.`,
        ORDER_CODES.MASTER_CORRECTION_RATE_MISSING,
      );
    }
    contributing.push({ ...line, masterStudioCutKind, masterStudioCutValue });
  }
  return orderPayByMaster(contributing, orderMaster, payRows);
}

async function lockOrder(tx: Prisma.TransactionClient, orgId: string, orderId: string) {
  // Like setExpenses: serialize edits but allow FK checks by concurrent payroll adjustments.
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR NO KEY UPDATE`;
  if (!found.length) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
}

async function assertPayOpen(tx: Prisma.TransactionClient, orgId: string, deliveredAt: Date, affected: string[], studioBaseChanges: boolean,
  intake: { adminId: string | null } | null) {
  const closed = await closedOrderPay(tx, orgId, deliveredAt, affected, studioBaseChanges, intake);
  if (closed) throw conflictWithCode(
    `${closed.name}: зарплата за период ${utcDay.format(closed.start)} — ${utcDay.format(closed.end)} уже сведена. Проведите корректировку в открытом периоде.`,
    ORDER_CODES.MASTER_CORRECTION_CLOSED,
  );
}

@Injectable()
export class MasterCorrectionService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async prepare(tx: Prisma.TransactionClient, orgId: string, orderId: string, itemId: string, { fromUserId, toUserId }: PreviewMasterCorrectionDto) {
    const affected = fromUserId === null ? [toUserId] : [fromUserId, toUserId];
    await lockSettlement(tx, orgId, affected, 'edit');
    const order = await tx.order.findFirstOrThrow({
      where: { id: orderId, orgId },
      select: {
        status: true, masterId: true, deliveredAt: true,
        adminIntake: { select: { adminId: true } },
        includedWashes: washesForPay,
        items: {
          orderBy: { id: 'asc' },
          select: {
            _count: payrollExclusionCount,
            id: true, price: true, qty: true, serviceId: true, masterId: true, masterStudioCutKind: true, masterStudioCutValue: true,
            masters: { orderBy: { userId: 'asc' }, select: { id: true, ...payParticipant } },
            service: { select: { name: true } },
          },
        },
        expenses: { where: { kind: 'PAY' }, orderBy: { userId: 'asc' }, select: { id: true, kind: true, userId: true, amount: true } },
      },
    });
    const index = order.items.findIndex((line) => line.id === itemId);
    if (index < 0) throw notFoundWithCode('Item not found', ORDER_CODES.ITEM_NOT_FOUND);
    if (order.status !== 'DELIVERED' || !order.deliveredAt) {
      throw conflictWithCode('Это исправление доступно только после выдачи заказа.', ORDER_CODES.MASTER_CORRECTION_INVALID);
    }
    if (fromUserId === toUserId) throw badRequestWithCode('Выберите другого исполнителя.', ORDER_CODES.MASTER_CORRECTION_INVALID);
    // The source may have left. The target must still be an active master at commit.
    const staff = await tx.$queryRaw<Array<{ id: string; name: string; active: boolean; role: Role }>>`
      SELECT id, name, active, role FROM users WHERE org_id = ${orgId} AND id = ANY(${affected}::text[])
      ORDER BY id FOR SHARE`;
    const recipient = staff.find((u) => u.id === toUserId);
    if (staff.length !== affected.length || !recipient?.active || recipient.role !== 'MASTER') {
      throw notFoundWithCode('Master not found', ORDER_CODES.MASTER_NOT_FOUND);
    }
    const beforeItems = order.items;
    const people = participantsOf(beforeItems[index], order.masterId);
    const former = people.find((p) => p.userId === fromUserId);
    if (fromUserId === null ? people.length > 0 : !former) throw stalePreview();
    const share = former?.sharePct ?? new Prisma.Decimal(100);
    const recipientPart = people.find((p) => p.userId === toUserId);
    const targetShare = share.add(recipientPart?.sharePct ?? 0);
    // A merge keeps the recipient's stamp (including NULL = service). A new recipient gets
    // their own terms on the handback day, never the former master's percentage or today's.
    let targetPercent = recipientPart?.personalPercent ?? null;
    if (!recipientPart && beforeItems[index].masterStudioCutKind === 'PCT') {
      targetPercent = (await masterRatesAt(tx, orgId, [toUserId], order.deliveredAt)).get(toUserId) ?? null;
    }
    const newPeople = people.filter((p) => p.userId !== fromUserId && p.userId !== toUserId);
    newPeople.push({ userId: toUserId, sharePct: targetShare, personalPercent: targetPercent });
    const payroll = payrollWork(beforeItems, order.includedWashes.length);
    const afterItems = payroll.items.map(line => line.id === itemId ? { ...line, masters: newPeople } : line);
    const payRows = payroll.countsForPayroll ? payRowsOf(order.expenses) : [];
    const manual = new Set(payRows.map((row) => row.userId));
    const automatic = new Set(affected.filter((id) => !manual.has(id)));
    const washes = washPayItems(order.includedWashes, true);
    const before = payAtDelivery([...payroll.items, ...washes], order.masterId, automatic, payRows);
    const after = payAtDelivery([...afterItems, ...washes], order.masterId, automatic, payRows);
    const rows = affected.map((userId) => ({
      userId,
      name: staff.find((u) => u.id === userId)!.name,
      before: before.get(userId)?.commission.toFixed(2) ?? '0.00',
      after: after.get(userId)?.commission.toFixed(2) ?? '0.00',
      manual: manual.has(userId),
    }));
    // The rest of the order is unchanged. Its studio base moves by the negative of this pay delta,
    // including single-kopeck differences from rounding after consolidation.
    const difference = rows.reduce((sum, r) => sum.add(r.after).sub(r.before), new Prisma.Decimal(0));
    await assertPayOpen(tx, orgId, order.deliveredAt, affected, !difference.isZero(), order.adminIntake);
    const work = order.items[index].service.name;
    const previewToken = requestHash({
      orgId, orderId, itemId, fromUserId, toUserId, deliveredAt: order.deliveredAt, work, orderMaster: order.masterId,
      // Row identities distinguish a tab opened before a replacement and its later reversal.
      lines: beforeItems,
      payRows: order.expenses, rows, targetPercent,
    });
    return { preview: { previewToken, sharePct: share.toFixed(2), rows }, work, targetShare, targetPercent };
  }

  preview(orgId: string, orderId: string, itemId: string, dto: PreviewMasterCorrectionDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockOrder(tx, orgId, orderId);
      return (await this.prepare(tx, orgId, orderId, itemId, dto)).preview;
    });
  }

  async confirm(orgId: string, orderId: string, itemId: string, dto: ConfirmMasterCorrectionDto, idem: IdempotencyRequest) {
    const replay = await findReplay(this.prisma, idem);
    if (replay) return replay.result;
    const result = await this.prisma.$transaction(async (tx) => {
      await lockOrder(tx, orgId, orderId);
      const twin = await findReplay(tx, idem);
      if (twin) return twin.result;
      const { preview, work, targetShare, targetPercent } = await this.prepare(tx, orgId, orderId, itemId, dto);
      if (preview.previewToken !== dto.previewToken) throw stalePreview();
      const { fromUserId, toUserId, reason } = dto;
      if (fromUserId !== null) await tx.orderItemMaster.deleteMany({ where: { orderItemId: itemId, userId: fromUserId } });
      await tx.orderItemMaster.upsert({
        where: { orderItemId_userId: { orderItemId: itemId, userId: toUserId } },
        create: { orgId, orderItemId: itemId, userId: toUserId, sharePct: targetShare, personalPercent: targetPercent },
        update: { sharePct: targetShare, personalPercent: targetPercent },
      });
      await recomputeItemMaster(tx, itemId);
      const author = await tx.user.findUniqueOrThrow({ where: { id: idem.userId }, select: { name: true } });
      const entry: MasterCorrectionHistory = {
        author: author.name, work, from: preview.rows.find((r) => r.userId === fromUserId)?.name ?? null,
        to: preview.rows.find((r) => r.userId === toUserId)!.name, sharePct: preview.sharePct, reason,
      };
      await this.audit.record({
        orgId, userId: idem.userId, action: MASTER_CORRECTED, entityType: 'orders', entityId: orderId,
        metadata: { ...entry, itemId, fromUserId, toUserId, rows: preview.rows },
      }, tx);
      const outcome = { corrected: true };
      await recordOutcome(tx, idem, outcome);
      return outcome;
    });
    await pruneExpired(this.prisma, orgId);
    return result;
  }
}
