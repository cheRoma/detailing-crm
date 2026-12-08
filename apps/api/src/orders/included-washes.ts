import { IncludedWashStage, OrderStatus, Prisma, VehicleClass } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { ORDER_CODES } from './order-error-codes';
import { lockPaidOrderReview } from './payroll-review-lock';
import { washesForPay } from './item-attribution';
import type { MarkIncludedWashDto } from './dto/mark-included-wash.dto';

const named = { select: { id: true, name: true } } as const;
const fact = {
  stage: true, vehicleClass: true, price: true, performedAt: true,
  washService: named, qualifyingService: named, master: named, actor: named,
} satisfies Prisma.IncludedWashSelect;

/** Only the desk card needs both the people on the mark and the payroll inputs. */
export const washesForCard = {
  orderBy: washesForPay.orderBy,
  select: {
    ...fact, ...washesForPay.select,
    washService: { select: { ...named.select, ...washesForPay.select.washService.select } },
  },
} satisfies Prisma.IncludedWashFindManyArgs;

type Fact = Prisma.IncludedWashGetPayload<{ select: typeof fact }>;
const idAndName = ({ id, name }: { id: string; name: string }) => ({ id, name });

function publicFact({ stage, vehicleClass, price, performedAt, washService, qualifyingService, master, actor }: Fact): Fact {
  return { stage, vehicleClass, price, performedAt, washService: idAndName(washService),
    qualifyingService: idAndName(qualifyingService), master: idAndName(master), actor: idAndName(actor) };
}

const qualifyingWork = (db: Prisma.TransactionClient, orgId: string, orderId: string) =>
  db.service.findFirst({
    where: { orgId, includesWrapWashes: true, orderItems: { some: { orderId } } },
    select: { id: true }, orderBy: { id: 'asc' },
  });

function washTariffs(db: Prisma.TransactionClient, orgId: string, vehicleClass: VehicleClass, stage?: IncludedWashStage) {
  return db.includedWashTariff.findMany({
    where: { orgId, stage },
    select: { stage: true, service: { select: {
      id: true, name: true, active: true, openPrice: true, prices: { where: { vehicleClass }, select: { price: true } },
    } } },
  });
}

type Tariff = Awaited<ReturnType<typeof washTariffs>>[number];

function resolveTariff(tariff: Tariff | undefined, vehicleClass: VehicleClass) {
  if (!tariff) return { reason: 'Для этого этапа не выбрана услуга мойки.' } as const;
  const { service } = tariff;
  if (!service.active || service.openPrice) {
    return { reason: `«${service.name}»: выберите действующую мойку с фиксированной ценой.` } as const;
  }
  const price = service.prices[0]?.price;
  if (price === undefined || price.isNegative()) {
    return { reason: `Заполните цену услуги «${service.name}» для класса ${vehicleClass} в прайсе.` } as const;
  }
  return { reason: null, price, serviceId: service.id };
}

export async function includedWashStages(
  db: Prisma.TransactionClient, order: { id: string; orgId: string; vehicleClass: VehicleClass; status: OrderStatus },
  facts: Fact[],
) {
  const work = await qualifyingWork(db, order.orgId, order.id);
  const open = !!work && order.status !== 'DELIVERED';
  const tariffs = open ? await washTariffs(db, order.orgId, order.vehicleClass) : [];
  return Object.values(IncludedWashStage).flatMap((stage) => {
    const marked = facts.find((row) => row.stage === stage);
    const completed = marked ? publicFact(marked) : null;
    if (!completed && !open) return [];
    const tariff = tariffs.find((row) => row.stage === stage);
    const reason = completed ? null : resolveTariff(tariff, order.vehicleClass).reason;
    const service = completed?.washService ?? tariff?.service;
    return [{
      stage, completed, available: !completed && reason === null, reason,
      washService: service ? { id: service.id, name: service.name } : null,
    }];
  });
}

export const WASH_EDIT_BLOCK = 'В заказе отмечена выполненная мойка: изменить класс или заменить список работ нельзя.';

export async function guardWashEdits(tx: Prisma.TransactionClient, orderId: string) {
  if (await tx.includedWash.count({ where: { orderId } })) {
    throw conflictWithCode(WASH_EDIT_BLOCK, ORDER_CODES.INCLUDED_WASH_LOCKED);
  }
}

export async function recordIncludedWash(
  tx: Prisma.TransactionClient, audit: AuditService, orgId: string, orderId: string,
  stage: IncludedWashStage, { masterId, expectedWashServiceId }: MarkIncludedWashDto, actorId: string,
) {
  const [order] = await tx.$queryRaw<{ status: OrderStatus; vehicle_class: VehicleClass }[]>`
    SELECT status, vehicle_class FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR NO KEY UPDATE`;
  if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
  const prior = await tx.includedWash.findUnique({ where: { orderId_stage: { orderId, stage } }, select: fact });
  if (prior) {
    if (prior.master.id === masterId) return prior;
    throw conflictWithCode(`Мойка уже записана на ${prior.master.name}.`, ORDER_CODES.INCLUDED_WASH_TAKEN);
  }
  if (order.status === 'DELIVERED') throw conflictWithCode('Заказ выдан: отметить мойку нельзя.', ORDER_CODES.DELIVERED_FROZEN);
  await lockPaidOrderReview(tx, orgId, orderId);
  // Match the catalogue writer's order: service(s) before the stage choice. Price edits stamp
  // the service row. Read the matrix in a NEW statement after both locks, never from the lock's snapshot.
  const services = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM services WHERE org_id = ${orgId} AND (
      id IN (SELECT service_id FROM order_items WHERE order_id = ${orderId}) OR
      id IN (SELECT service_id FROM included_wash_tariffs WHERE org_id = ${orgId} AND stage = ${stage}::"IncludedWashStage")
    ) ORDER BY id FOR SHARE`;
  const [choice] = await tx.$queryRaw<{ service_id: string }[]>`
    SELECT service_id FROM included_wash_tariffs WHERE org_id = ${orgId} AND stage = ${stage}::"IncludedWashStage" FOR SHARE`;
  if ((expectedWashServiceId !== undefined && expectedWashServiceId !== choice?.service_id)
    || (choice && !services.some((row) => row.id === choice.service_id))) {
    throw conflictWithCode('Услуга мойки изменилась. Работа не записана.', ORDER_CODES.INCLUDED_WASH_UNAVAILABLE);
  }
  const work = await qualifyingWork(tx, orgId, orderId);
  if (!work) throw conflictWithCode('В заказе нет работы, включающей мойку.', ORDER_CODES.INCLUDED_WASH_UNAVAILABLE);
  const [tariff] = choice ? await washTariffs(tx, orgId, order.vehicle_class, stage) : [];
  const resolved = resolveTariff(tariff, order.vehicle_class);
  if (resolved.reason !== null) throw conflictWithCode(resolved.reason, ORDER_CODES.INCLUDED_WASH_UNAVAILABLE);

  // Same order as appendItems: the catalogue before staff.
  const [washer] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${masterId} AND org_id = ${orgId} AND active AND role = 'MASTER' FOR SHARE`;
  if (!washer) throw notFoundWithCode('Действующий мойщик не найден.', ORDER_CODES.MASTER_NOT_FOUND);

  const result = await tx.includedWash.create({
    data: { orderId, stage, orgId, washServiceId: resolved.serviceId, qualifyingServiceId: work.id,
      masterId, actorId, performedAt: new Date(), price: resolved.price, vehicleClass: order.vehicle_class },
    select: fact,
  });
  await audit.record({
    orgId, userId: actorId, action: 'ORDER_INCLUDED_WASH_RECORDED', entityType: 'orders', entityId: orderId,
    metadata: { stage, masterId, washServiceId: resolved.serviceId, qualifyingServiceId: work.id },
  }, tx);
  return result;
}
