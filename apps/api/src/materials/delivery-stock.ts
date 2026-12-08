import { Injectable } from '@nestjs/common';
import { Prisma, VehicleClass } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { badRequestWithCode, notFoundWithCode } from '../common/coded-exception';
import type { DeliverMaterialDto } from '../orders/dto/deliver-order.dto';
import { ORDER_CODES } from '../orders/order-error-codes';
import { aggregateWriteoff, vehicleFactorOf } from '../orders/order-math';
import { crossedBelow, type LowStockItem } from './low-stock';
import { stockModeOf } from './shelf';

@Injectable()
export class DeliveryStock {
  constructor(private readonly audit: AuditService) {}

  /**
   * Norm-expected write-off per material for an order's items (materialId -> qty).
   *
   * Scaled by the CAR'S CLASS, because the same polish job on a Land Cruiser and on a Rio does not use the
   * same paste. The price has always known this; the norm did not, and the missing factor was silently
   * inflating margin on every big car that left the yard.
   */
  private async normConsumption(
    tx: Prisma.TransactionClient,
    orgId: string,
    vehicleClass: VehicleClass,
    items: Array<{ serviceId: string; qty: number }>,
  ): Promise<Map<string, Prisma.Decimal>> {
    const serviceIds = [...new Set(items.map((i) => i.serviceId))];
    const [norms, settings] = await Promise.all([
      tx.serviceMaterial.findMany({ where: { serviceId: { in: serviceIds } } }),
      tx.orgSettings.findUnique({
        where: { orgId },
        select: { factorPassenger: true, factorCrossover: true, factorSuv: true, factorPickup: true, factorVan: true },
      }),
    ]);
    const normsByService = new Map<string, Array<{ materialId: string; qtyNorm: Prisma.Decimal }>>();
    for (const n of norms) {
      const list = normsByService.get(n.serviceId) ?? [];
      list.push({ materialId: n.materialId, qtyNorm: n.qtyNorm });
      normsByService.set(n.serviceId, list);
    }
    return aggregateWriteoff(
      items.map((i) => ({ serviceId: i.serviceId, qty: i.qty })),
      normsByService,
      vehicleFactorOf(vehicleClass, settings),
    );
  }

  async writeOff(tx: Prisma.TransactionClient, orgId: string, id: string, materials: DeliverMaterialDto[] | undefined,
    userId: string, lowStock: LowStockItem[]) {
    // Reload items AFTER the claim so a racing update() can't leave a stale item set behind for
    // the write-off computation (READ COMMITTED: the pre-claim snapshot could be mid-rewrite).
    const items = await tx.orderItem.findMany({ where: { orderId: id }, select: { serviceId: true, qty: true } });
    // И КЛАСС — ТОЖЕ ПОСЛЕ ЗАХВАТА, по той же причине, что и позиции. Смена класса могла
    // закоммититься между чтением заказа и захватом READY→DELIVERED: тогда цены и снимок уже
    // новые, а списание пошло бы по старому классу. Позиции перечитывались, а класс нет — ровно
    // та половинчатость, из которой получаются расхождения, которые никто не ищет.
    const claimed = await tx.order.findUniqueOrThrow({ where: { id }, select: { vehicleClass: true } });

    // By the order's own class snapshot, same as pricing. One rule for the whole order, no
    // exceptions: if the class was corrected but the order couldn't be repriced (money already on
    // it), the write-off norm must still match the class this order was actually priced by —
    // otherwise the paperwork, the money and the warehouse would each tell a different story.
    // Склад «Полка»: учёта расхода нет, списывать нечего и не по чему. Названное руками — отказ, а не
    // молчаливый выброс: человек ввёл цифры и должен узнать, что их никуда не записали. Отказ идёт после
    // захвата → DELIVERED — и откатывает его вместе со всем, что выше: заказ остаётся в прежнем статусе.
    // Режим читается той же транзакцией, что и списание: одно решение, одно чтение.
    const shelfMode =
      stockModeOf(await tx.orgSettings.findUnique({ where: { orgId }, select: { stockMode: true } })) === 'SHELF';
    if (shelfMode && materials?.length) {
      throw badRequestWithCode(
        'Stock accounting is off — consumption is not recorded on delivery',
        ORDER_CODES.STOCK_ACCOUNTING_OFF,
      );
    }
    // An empty norm makes the rest of delivery a no-op on the warehouse: no stock moves, no order
    // materials, no zero-cost audit, no low-stock push. Norms stay in the catalogue untouched — switching
    // back to ACCOUNTING resumes the write-off from the next delivery on.
    const norm = shelfMode
      ? new Map<string, Prisma.Decimal>()
      : await this.normConsumption(tx, orgId, claimed.vehicleClass, items);

    // Determine consumed quantities: explicit override or norm aggregation.
    let consumption: Array<{ materialId: string; qty: Prisma.Decimal }>;
    if (materials?.length) {
      const ids = materials.map((m) => m.materialId);
      const owned = await tx.material.count({ where: { orgId, id: { in: ids } } });
      if (owned !== new Set(ids).size) throw notFoundWithCode('Material not found', ORDER_CODES.MATERIAL_NOT_FOUND);
      consumption = materials.map((m) => ({ materialId: m.materialId, qty: new Prisma.Decimal(m.qty) }));

      // Diff-log every material where the override deviates from the norm (over/under-reporting is
      // the fraud vector). Atomic with the write-off so the record can't be dropped.
      const actualBy = new Map(consumption.map((c) => [c.materialId, c.qty]));
      const deviations: Array<{ materialId: string; norm: string; actual: string; delta: string }> = [];
      for (const materialId of new Set([...norm.keys(), ...actualBy.keys()])) {
        const normQty = norm.get(materialId) ?? new Prisma.Decimal(0);
        const actualQty = actualBy.get(materialId) ?? new Prisma.Decimal(0);
        if (!normQty.equals(actualQty)) {
          deviations.push({
            materialId,
            norm: normQty.toString(),
            actual: actualQty.toString(),
            delta: actualQty.sub(normQty).toString(),
          });
        }
      }
      if (deviations.length > 0) {
        await this.audit.record(
          { orgId, userId, action: 'ORDER_MATERIAL_OVERRIDE', entityType: 'orders', entityId: id, metadata: { deviations } },
          tx,
        );
      }
    } else {
      consumption = [...norm.entries()].map(([materialId, qty]) => ({ materialId, qty }));
    }

    // Lock materials in a deterministic order (by id) so two concurrent deliveries sharing
    // materials can never take FOR UPDATE locks in opposite orders and deadlock.
    consumption.sort((a, b) => a.materialId.localeCompare(b.materialId));

    // Write off each material under a row lock (avg cost snapshot), decrement stock (may go negative).
    // Track materials written off at zero cost (never costed via intake) — their write-off adds no
    // cost, so this order's margin is overstated. Flagged below for review.
    const zeroCost: Array<{ materialId: string; qty: string }> = [];
    for (const c of consumption) {
      // The threshold columns ride along on the lock we already take: reading min_qty/active in a
      // second, unlocked query could see a balance a concurrent delivery has since moved, and decide
      // the crossing from a number that was never written.
      const rows = await tx.$queryRaw<
        Array<{ stock_qty: unknown; avg_cost: unknown; min_qty: unknown; name: string; unit: string; active: boolean }>
      >`
        SELECT stock_qty, avg_cost, min_qty, name, unit, active
        FROM materials WHERE id = ${c.materialId} AND org_id = ${orgId} FOR UPDATE`;
      if (rows.length === 0) throw notFoundWithCode('Material not found', ORDER_CODES.MATERIAL_NOT_FOUND);
      const stockQty = new Prisma.Decimal(String(rows[0].stock_qty));
      const avgCost = new Prisma.Decimal(String(rows[0].avg_cost));
      if (avgCost.isZero() && c.qty.gt(0)) zeroCost.push({ materialId: c.materialId, qty: c.qty.toString() });
      await tx.stockMove.create({
        // Stamped after this material's row lock — the clock a count session uses — so a write-off that
        // waited on a count falls after that session, not at the start of its wait.
        data: {
          materialId: c.materialId,
          type: 'WRITE_OFF',
          qty: c.qty,
          unitPrice: avgCost,
          orderId: id,
          note: 'order delivery',
          createdAt: new Date(),
        },
      });
      await tx.orderMaterial.create({ data: { orderId: id, materialId: c.materialId, qty: c.qty, unitCost: avgCost } });
      // One `after`, computed once: the number we store and the number we announce must be the same
      // number, or the push contradicts the balance the admin opens the app to check.
      const after = stockQty.sub(c.qty);
      const minQty = new Prisma.Decimal(String(rows[0].min_qty));
      if (crossedBelow({ before: stockQty, after, minQty, active: rows[0].active })) {
        lowStock.push({ name: rows[0].name, unit: rows[0].unit, stockQty: after, minQty });
      }
      await tx.material.update({ where: { id: c.materialId }, data: { stockQty: after } });
    }
    if (zeroCost.length > 0) {
      await this.audit.record(
        { orgId, userId, action: 'ORDER_WRITEOFF_ZERO_COST', entityType: 'orders', entityId: id, metadata: { materials: zeroCost } },
        tx,
      );
    }
  }
}
