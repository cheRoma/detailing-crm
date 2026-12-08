import { MasterStudioCutKind, Prisma } from '@prisma/client';
import { ItemParticipant, participantsOf } from '../reports/report-math';
import { masterRatesAt } from '../payroll/master-rates';

/** Private input for money readers; never a public order projection. */
export const payParticipant = { userId: true, sharePct: true, personalPercent: true } as const;

export const serviceCut = { masterStudioCutKind: true, masterStudioCutValue: true } as const;
export const washesForPay = {
  orderBy: { stage: 'asc' },
  select: {
    stage: true, masterId: true, price: true, performedAt: true, washServiceId: true,
    washService: { select: { name: true, ...serviceCut } },
    paySnapshot: { select: { ...serviceCut, personalPercent: true } },
  },
} satisfies Prisma.IncludedWashFindManyArgs;

type Wash = Prisma.IncludedWashGetPayload<{ select: typeof washesForPay.select }>;

export function washPayItems(washes: Wash[], delivered: boolean) {
  return washes.flatMap((wash) => {
    // A handback predating wash payroll has no historical rate. Keep the original payroll.
    const cut = delivered ? wash.paySnapshot : wash.washService;
    if (!cut) return [];
    return [{
      source: { kind: 'wash' as const, wash }, billed: false,
      serviceId: wash.washServiceId, service: wash.washService, price: wash.price, qty: 1,
      masterId: wash.masterId, masterStudioCutKind: cut.masterStudioCutKind, masterStudioCutValue: cut.masterStudioCutValue,
      masters: [{ userId: wash.masterId, sharePct: new Prisma.Decimal(100), personalPercent: wash.paySnapshot?.personalPercent ?? null }],
    }];
  });
}

type BilledWork = {
  price: Prisma.Decimal;
  qty: number;
  serviceId: string;
  masterId: string | null;
  masterStudioCutKind: MasterStudioCutKind | null;
  masterStudioCutValue: Prisma.Decimal | null;
  masters: Array<ItemParticipant & { personalPercent: Prisma.Decimal | null }>;
  service: { masterStudioCutKind: MasterStudioCutKind; masterStudioCutValue: Prisma.Decimal };
};

/** One ordered input for aggregate pay and its breakdown. Keep the source of each index for display. */
export function commissionItemsOf<T extends BilledWork>(order: { items: T[]; includedWashes: Wash[]; status: string }) {
  const billed = order.items.map((it) => {
    const stamped = it.masterStudioCutKind != null && it.masterStudioCutValue != null;
    return {
      source: { kind: 'item' as const, item: it },
      price: it.price,
      qty: it.qty,
      serviceId: it.serviceId,
      masterId: it.masterId,
      masterStudioCutKind: stamped ? it.masterStudioCutKind! : it.service.masterStudioCutKind,
      masterStudioCutValue: stamped ? it.masterStudioCutValue! : it.service.masterStudioCutValue,
      masters: it.masters,
    };
  });
  return [...billed, ...washPayItems(order.includedWashes, order.status === 'DELIVERED')];
}

/** Reports only read deliveries. Open cards additionally estimate what a handback today would pay,
 * including the single participant inherited from the item or order before materialisation. */
export async function orderCommissionItems<T extends BilledWork>(db: Prisma.TransactionClient, order: {
  orgId: string; status: string; masterId: string | null; items: T[]; includedWashes: Wash[];
}) {
  const items = commissionItemsOf(order);
  if (order.status === 'DELIVERED') return items;
  const people = items.map((it) => participantsOf(it, order.masterId));
  const ids = [...new Set(people.flatMap((line) => line.map((p) => p.userId)))];
  const rates = await masterRatesAt(db, order.orgId, ids, new Date());
  return items.map((it, i) => ({
    ...it, masters: people[i].map((p) => ({ ...p, personalPercent: rates.get(p.userId) ?? null })),
  }));
}

/** The legacy projection is a participant with the greatest share, or null if there is none. */
export async function recomputeItemMaster(tx: Prisma.TransactionClient, itemId: string): Promise<void> {
  const first = await tx.orderItemMaster.findFirst({
    where: { orderItemId: itemId },
    orderBy: [{ sharePct: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { userId: true },
  });
  await tx.orderItem.update({ where: { id: itemId }, data: { masterId: first?.userId ?? null } });
}
