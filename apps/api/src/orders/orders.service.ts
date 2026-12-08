import { BundlesService } from '../bundles/bundles.service';
import { Inject, Optional, Injectable } from '@nestjs/common';
import { IncludedWashStage, OrderStatus, Prisma, VehicleClass } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertSingleRef } from '../common/single-ref';
import { badRequestWithCode, conflictWithCode, forbiddenWithCode, notFoundWithCode } from '../common/coded-exception';
import { ORDER_CODES } from './order-error-codes';
import { lockPaidOrderReview } from './payroll-review-lock';
import { ActsService } from '../acts/acts.service';
import { BranchesService } from '../branches/branches.service';
import type { LowStockItem } from '../materials/low-stock';
import { DeliveryStock } from '../materials/delivery-stock';
import { PhotosService } from '../photos/photos.service';
import { StudioNotifications } from '../common/studio-notifications';
import { masterCanAccess, orderScopeFor } from './order-access';
import { AuditService, DELIVERED_DISCOUNT, DeliveredDiscountHistory } from '../audit/audit.service';
import { CreateOrderDto, OrderBundleInputDto, OrderItemInputDto } from './dto/create-order.dto';
import { OpenOrderDto } from './dto/open-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { ClientRefDto, CreateWalkInDto, VehicleRefDto } from './dto/create-walk-in.dto';
import { normalizePlate } from '../vehicles/plate';
import { DeliveredDiscountDto, UpdateOrderDto } from './dto/update-order.dto';
import { DeliverOrderDto } from './dto/deliver-order.dto';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { CheckoutOrderDto } from './dto/checkout-order.dto';
import { MarkIncludedWashDto } from './dto/mark-included-wash.dto';
import { assertOrderTransition, orderTotals, paidStateOf } from './order-math';
import { computeReprice, storedPricePreview } from './reprice';
import { commissionLinesByMaster, nonPayExpensesOf, orderPayByMaster, participantsOf, payRowsOf, studioLeftOf } from '../reports/report-math';
import { SetOrderExpensesDto } from './dto/order-expenses.dto';
import { adminName, assertCurrentAdmin, intakeAdmin, requireActiveAdmin } from '../payroll/admin-intake';
import { SelectAdminDto } from '../payroll/dto/select-admin.dto';
import { findReplay, IdempotencyRequest, pruneExpired, recordOutcome } from '../common/idempotency';
import { firstBookingId, visitDay, visitLockKey } from './visit';
import { paidTwinsOf, paymentTwinLockKey } from './paid-twins';
import { deleteBlocker, isEndedBooking } from './order-removal';
import { guardWashEdits, includedWashStages, recordIncludedWash, washesForCard, WASH_EDIT_BLOCK } from './included-washes';
import { ACTIVE_PAYMENT } from './active-payment';
import { closedOrderPay, lockSettlement } from '../payroll/settlement-lock';
import { commissionItemsOf, orderCommissionItems, payParticipant, recomputeItemMaster, serviceCut, washesForPay } from './item-attribution';
import { countedItem, countedOrder, payrollExclusionCount, payrollWork } from './payroll-work';
import { masterRatesAt } from '../payroll/master-rates';
import { CLIENT_DETAILS_SELECT } from '../clients/client-details-select';
import { enabledFor, getOrderLoyalty, reconcileBonus, redeemBonus } from '../loyalty/loyalty-ledger';
import {
  applyAppendDiscount, DISCOUNT_REASON_THRESHOLD, discountReasonRequired, latestDiscountEvent,
  LockedDiscount, percentageDiscount, recordDiscountChange, worksSubtotal,
} from './order-discount';

const DETAIL_INCLUDE = {
  items: {
    include: {
      service: { select: { id: true, name: true, masterStudioCutKind: true, masterStudioCutValue: true } },
      masters: { select: { userId: true, sharePct: true, user: { select: { name: true } } } },
    },
  },
  materials: { include: { material: { select: { id: true, name: true, unit: true } } } },
  payments: { where: ACTIVE_PAYMENT },
  client: { select: CLIENT_DETAILS_SELECT },
  vehicle: true,
  master: { select: { id: true, name: true } },
  // Дом заметки к визиту, когда заказ открыт из брони. Наружу это поле не уходит — `withVisitNote()`
  // сворачивает его в `comment`, чтобы у экрана была ОДНА правда.
  // Записи визита (их может быть несколько). Первая по `firstBookingId` — дом заметки (Task 5 расширит).
  bookings: {
    select: { id: true, comment: true, startsAt: true, createdAt: true, master: { select: { name: true } } },
  },
} satisfies Prisma.OrderInclude;

const MASTER_ORDER_OMIT = { loyaltyMode: true, discountPct: true, discountPctNeedsApproval: true, bonusRedeemed: true } as const;
const intakeDetail = { select: { admin: { select: adminName } } } as const;

function canDeliverIfPaid(order: { status: OrderStatus; settlement: string }) {
  return (order.status === 'NEW' || order.status === 'IN_PROGRESS') && order.settlement === 'IMMEDIATE';
}

async function lockForAppend(tx: Prisma.TransactionClient, orgId: string, id: string) {
  const [order] = await tx.$queryRaw<Array<LockedDiscount & {
    status: OrderStatus; master_id: string | null; vehicle_class: VehicleClass; discount_at_delivery: Prisma.Decimal | null;
  }>>`
    SELECT status, master_id, vehicle_class, discount_amount, discount_pct, discount_pct_needs_approval, discount_at_delivery
    FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR NO KEY UPDATE`;
  return order;
}

/** Called only after locking the order. Both cash doors must use the same remainder. */
async function cashBalance(tx: Prisma.TransactionClient, orgId: string, id: string) {
  const order = await tx.order.findFirst({
    where: { id, orgId },
    select: {
      settlement: true, discountAmount: true, bonusRedeemed: true,
      items: { select: { price: true, qty: true } }, payments: { where: ACTIVE_PAYMENT, select: { amount: true } },
    },
  });
  if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
  if (order.settlement === 'COMPANY_ACCOUNT') {
    throw badRequestWithCode('Company-account orders are paid via invoice', ORDER_CODES.COMPANY_ACCOUNT_PAYS_BY_INVOICE);
  }
  const { total, worksTotal } = orderTotals(order.items, order.discountAmount);
  const covered = order.payments.reduce((s, p) => s.add(p.amount), order.bonusRedeemed);
  return { remaining: Prisma.Decimal.max(0, total.sub(covered)), worksTotal };
}

function responsibilityOf(admin: { id: string; name: string } | null) {
  return { responsibleAdminId: admin?.id ?? null, responsibleAdmin: admin };
}

/** What «Расходы» reads of an order: everything the pay split and «осталось студии» depend on. */
const ORDER_FOR_EXPENSES = {
  includedWashes: washesForPay,
  items: {
    orderBy: { id: 'asc' },
    include: {
      _count: payrollExclusionCount,
      masters: { select: payParticipant },
      service: { select: { masterStudioCutKind: true, masterStudioCutValue: true } },
    },
  },
  materials: true,
  expenses: { orderBy: { createdAt: 'asc' as const }, select: { id: true, kind: true, userId: true, amount: true, note: true } },
} satisfies Prisma.OrderInclude;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly branches: BranchesService,
    private readonly photos: PhotosService,
    private readonly acts: ActsService,
    @Optional() @Inject(StudioNotifications) private readonly notifications: StudioNotifications | undefined,
    @Optional() private readonly bundlePricing?: BundlesService,
    @Optional() private readonly stock?: DeliveryStock,
  ) {}

  /** Material unit cost is owner-only; strip it from order reads for other roles. */
  private stripCostForNonOwner<T extends { materials: Array<Record<string, unknown>> } | null>(order: T, role: string): T {
    if (!order || role === 'OWNER') return order;
    order.materials = order.materials.map(({ unitCost, ...rest }) => rest) as typeof order.materials;
    return order;
  }

  /**
   * A master gets to see their OWN attribution, never a coworker's. The item-master rows carry every
   * participant's name and share — payroll data the master list and payroll reports keep from a
   * MASTER — so on a MASTER read each item's masters are narrowed to that master's own row.
   */
  private stripCoworkerAttribution<
    T extends { items: Array<{ masters: Array<{ userId: string }> }> } | null,
  >(order: T, viewer: { role: string; userId: string }): T {
    if (!order || viewer.role !== 'MASTER') return order;
    for (const item of order.items) {
      item.masters = item.masters.filter((m) => m.userId === viewer.userId);
    }
    return order;
  }

  /**
   * Единственное место, где живёт знание «где правда» для заметки визита: заказ, открытый из брони,
   * читает и пишет `Booking.comment`; заказ без брони (walk-in) — свой `Order.comment`.
   *
   * Наружу уходит разрешённое значение в том же поле `comment`, а `booking` из ответа убирается: два
   * поля с одним смыслом на одном экране — это как раз то, как расходятся данные и то, что видит
   * человек.
   */
  private withVisitNote<
    T extends {
      comment: string | null;
      discountAtDelivery?: Prisma.Decimal | null;
      adminIntake?: { admin: { id: string; name: string } | null } | null;
      bookings?: Array<{ id: string; comment: string | null; startsAt: Date | null; createdAt: Date; master?: { name: string } | null }>;
    },
  >(order: T) {
    const { bookings = [], adminIntake, discountAtDelivery: _discountAtDelivery, ...rest } = order;
    const responsibility = adminIntake === undefined ? {} : responsibilityOf(adminIntake?.admin ?? null);
    if (bookings.length === 0) return { ...rest, ...responsibility, visitNotes: [] };
    const firstId = firstBookingId(bookings);
    const first = bookings.find((b) => b.id === firstId)!;
    const visitNotes = bookings
      .filter((b) => b.id !== firstId && b.comment)
      .sort((x, y) => (x.startsAt?.getTime() ?? 0) - (y.startsAt?.getTime() ?? 0))
      .map((b) => ({ bookingId: b.id, master: b.master?.name ?? null, comment: b.comment! }));
    return { ...rest, ...responsibility, comment: first.comment, visitNotes };
  }

  /**
   * Enforce that freshly SELECTED services are active. Only ever call this with
   * newly chosen serviceIds — never to re-validate an order's already-committed
   * items, or archiving a service would retroactively lock existing orders.
   */
  private async assertServicesActive(orgId: string, serviceIds: string[], db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<void> {
    const ids = [...new Set(serviceIds)];
    if (ids.length === 0) return;
    const n = await db.service.count({ where: { orgId, id: { in: ids }, active: true } });
    if (n !== ids.length) throw notFoundWithCode('Service not found or archived', ORDER_CODES.SERVICE_NOT_ACTIVE);
  }

  /** Enforce that freshly SELECTED masters are active MASTERs. Same rule: new selections only. */
  private async assertMastersActive(orgId: string, masterIds: Array<string | null | undefined>, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<void> {
    const ids = [...new Set(masterIds.filter(Boolean) as string[])];
    if (ids.length === 0) return;
    const n = await db.user.count({ where: { orgId, role: 'MASTER', active: true, id: { in: ids } } });
    if (n !== ids.length) throw notFoundWithCode('Master not found', ORDER_CODES.MASTER_NOT_FOUND);
  }

  /**
   * Every narrowing this list understands, in one place — so the page, the counts and the banner can
   * never disagree about what «the list» means.
   *
   * `vehicleId` turns it into ONE CAR'S HISTORY. Whatever else is asked, the master scope goes on top:
   * these clauses NARROW, they never widen. Filtering by a car, or paging into it, cannot become a way
   * for a MASTER to read a colleague's orders.
   */
  private listWhere(
    orgId: string,
    viewer: { role: string; userId: string },
    q: { branchId?: string; vehicleId?: string; clientId?: string; status?: OrderStatus },
  ): Prisma.OrderWhereInput {
    return {
      orgId,
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.vehicleId ? { vehicleId: q.vehicleId } : {}),
      // One CLIENT's history, as `vehicleId` is one CAR's. They are different questions and a detailing
      // studio asks both: a household has two cars, and a company has ten.
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...(q.status ? { status: q.status } : {}),
      // A master sees orders assigned to them, where they are the master on any item,
      // or where they are a split participant on any item.
      ...orderScopeFor(viewer),
    };
  }

  async list(orgId: string, viewer: { role: string; userId: string }, q: ListOrdersQueryDto) {
    await this.branches.assertQueryAllowed(orgId, q.branchId);
    const query = {
      where: this.listWhere(orgId, viewer, q),
      orderBy: { createdAt: 'desc' as const },
      take: q.limit ?? 100,
      skip: q.offset ?? 0,
    };
    const orders = viewer.role === 'MASTER'
      ? await this.prisma.order.findMany({ ...query, include: DETAIL_INCLUDE, omit: MASTER_ORDER_OMIT })
      : await this.prisma.order.findMany({ ...query, include: { ...DETAIL_INCLUDE, adminIntake: intakeDetail } });

    // Additive: one extra query for the whole page. Without it the list cannot answer the only
    // question it is opened to answer — which of these cars grew past what its owner signed — and
    // the admin has to open all hundred.
    const consent = await this.acts.consentSummaryForOrders(orgId, orders);
    return orders.map((o) => ({
      ...this.withVisitNote(this.stripCoworkerAttribution(this.stripCostForNonOwner(o, viewer.role), viewer)),
      actConsent: consent.get(o.id) ?? { has: false, stale: false },
    }));
  }

  /**
   * The state of the shop, which is NOT a property of the page you happen to be looking at.
   *
   * The status chips and the «согласие устарело» banner have to be true no matter which page is open —
   * otherwise paging turns them into a lie that moves. They used to be counted in the browser, over the
   * hundred orders it had fetched, which meant they were already a lie the day the studio wrote its
   * hundred-and-first order. So they are counted here, over everything, in one round trip.
   *
   * `staleActionable` is computed only over orders that are NOT delivered, and that is not an
   * optimisation — it is what the banner means. A car that has already left cannot have its consent
   * re-signed; the flag exists for cars still in the shop, and there are only ever a handful of those.
   * Counting the whole archive to answer a question about the yard would be both slower and wrong.
   */
  async summary(
    orgId: string,
    viewer: { role: string; userId: string },
    q: { branchId?: string; vehicleId?: string; clientId?: string },
  ) {
    await this.branches.assertQueryAllowed(orgId, q.branchId);
    const base = this.listWhere(orgId, viewer, q);

    const [grouped, active] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.order.findMany({
        where: { ...base, status: { not: 'DELIVERED' } },
        select: { id: true, discountAmount: true, discountAtDelivery: true, items: { select: { serviceId: true, price: true, qty: true } } },
      }),
    ]);

    const byStatus: Record<OrderStatus, number> = { NEW: 0, IN_PROGRESS: 0, READY: 0, DELIVERED: 0 };
    for (const g of grouped) byStatus[g.status] = g._count._all;

    const consent = await this.acts.consentSummaryForOrders(orgId, active);
    const staleActionable = active.filter((o) => consent.get(o.id)?.stale).length;

    return {
      total: Object.values(byStatus).reduce((a, b) => a + b, 0),
      byStatus,
      staleActionable,
    };
  }

  async getOne(orgId: string, id: string, viewer: { role: string; userId: string }) {
    const owner = viewer.role === 'OWNER';
    const include = {
      ...DETAIL_INCLUDE,
      items: {
        orderBy: { id: 'asc' },
        include: {
          ...DETAIL_INCLUDE.items.include,
          _count: viewer.role !== 'MASTER' && payrollExclusionCount,
          masters: { select: { ...DETAIL_INCLUDE.items.include.masters.select, personalPercent: viewer.role !== 'MASTER' } },
        },
      },
      payments: { where: owner ? undefined : ACTIVE_PAYMENT, orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] },
      _count: { select: { payments: true } },
    } satisfies Prisma.OrderInclude;
    const where = { id, orgId };
    const detail = viewer.role === 'MASTER'
      ? await this.prisma.order.findFirst({ where, include, omit: { ...MASTER_ORDER_OMIT, bonusRedeemed: false } })
      : await this.prisma.order.findFirst({ where, include: { ...include, adminIntake: intakeDetail, includedWashes: washesForCard } });
    if (!detail) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    const { _count, payments, bonusRedeemed, includedWashes, ...fields } = { includedWashes: [], ...detail };
    const order = { ...fields, payments: payments.filter((p) => !p.voidedAt) };
    if (viewer.role === 'MASTER' && !masterCanAccess(order, viewer.userId)) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    // ПОЧЕМУ НЕЛЬЗЯ ДОПИСАТЬ РАБОТЫ — ответом сервера, а не выводом экрана. Без этого поля кнопка на
    // карточке была бы видна всегда: админ набрал бы услуги и узнал бы правило из отказа. Ровно это
    // уже написано над `repricePreview` про смену класса — тот же случай, та же причина.
    //
    // ПРИЧИНА ОДНА, И ЭТО НЕ УПРОЩЕНИЕ. `appendItems` отказывает ещё и заказу на выставленном счёте
    // (409), но такого состояния не бывает: в счёт попадают ТОЛЬКО выданные заказы (`draftFor` и
    // `rebuild` выбирают `status: 'DELIVERED'`), а выданный заморожен и без счёта. Существующий тест
    // «an invoiced order cannot grow» это и показывает — он ждёт 400, не 409. Второе слово здесь было
    // бы причиной, которую никто никогда не прочтёт.
    const appendBlock = order.status === 'DELIVERED' ? 'DELIVERED' : null;
    const pay = await this.cardPay({ ...order, includedWashes }, viewer.role);
    const publicOrder = { ...order, items: order.items.map(({ _count, ...item }) => ({
      ...item, masters: item.masters.map(({ userId, sharePct, user }) => ({ userId, sharePct, user })),
    })) };
    // Почему нельзя удалить — тем же правилом, что проверяет `remove` под локом (кнопка не обещает того,
    // в чём API откажет). Мастеру не нужно: удаляют владелец и админ.
    const removeBlock = viewer.role === 'MASTER' ? null : await deleteBlocker(this.prisma, order.id, order.status);
    const paidTwins =
      viewer.role === 'MASTER' || order.status === 'DELIVERED' ? [] : await paidTwinsOf(this.prisma, orgId, order.id);
    return {
      ...this.withVisitNote(this.stripCoworkerAttribution(this.stripCostForNonOwner(publicOrder, viewer.role), viewer)),
      appendBlock,
      ...pay,
      deleteBlocker: removeBlock,
      paidTwins,
      ...(viewer.role !== 'MASTER' && { includedWashes: await includedWashStages(this.prisma, order, includedWashes) }),
      ...(viewer.role === 'MASTER' ? {
        canHandBackNow: order.masterId === viewer.userId && (order.status === 'READY' || (
          canDeliverIfPaid(order) && paidStateOf(order.items, order.discountAmount, order.payments, bonusRedeemed) === 'full'
        )),
      } : { bonusRedeemed }),
      ...((owner || viewer.role === 'ADMIN') && await getOrderLoyalty(this.prisma, orgId, id)),
      ...(viewer.role !== 'MASTER' && {
        hasPaymentHistory: _count.payments > 0,
        discountReasonThreshold: owner ? null : DISCOUNT_REASON_THRESHOLD.toFixed(2),
        discountLogActive: (await latestDiscountEvent(this.prisma, orgId, id))?.active ?? false,
      }),
      ...(owner && { voidedPayments: payments.filter((p) => p.voidedAt !== null) }),
      ...(viewer.role !== 'MASTER' && order.status === 'DELIVERED' && { deliveredDiscounts: await this.audit.deliveredDiscounts(orgId, id) }),
      ...(owner && { masterCorrections: order.status === 'DELIVERED' ? await this.audit.masterCorrections(orgId, id) : [] }),
    };
  }

  markIncludedWash(orgId: string, orderId: string, stage: IncludedWashStage, dto: MarkIncludedWashDto, actorId: string) {
    return this.prisma.$transaction((tx) => recordIncludedWash(tx, this.audit, orgId, orderId, stage, dto, actorId));
  }

  /** Manual pay is for the whole order. Show it once per person, alongside the other masters' payroll totals. */
  private async cardPay(
    order: Pick<Prisma.OrderGetPayload<{ include: typeof ORDER_FOR_EXPENSES }>, 'id' | 'orgId' | 'masterId' | 'status' | 'items' | 'includedWashes'>,
    role: string,
  ) {
    const where = { orgId: order.orgId, orderId: order.id, kind: 'PAY' as const };
    if (role !== 'OWNER' && role !== 'ADMIN') {
      const count = await this.prisma.orderExpense.count({ where: { ...where, order: countedOrder } });
      return { manualPay: count > 0, masterPay: [], itemMasterPay: [] };
    }
    const payroll = payrollWork(order.items, order.includedWashes.length);
    if (!payroll.countsForPayroll) return { manualPay: false, masterPay: [], itemMasterPay: [] };
    const owner = role === 'OWNER';
    const rows = await this.prisma.orderExpense.findMany({ where, select: { userId: true, amount: owner } });
    const items = await orderCommissionItems(this.prisma, { ...order, items: payroll.items });
    const shares = commissionLinesByMaster(items, order.masterId);
    const manual = new Map(rows.map((r) => [r.userId, r]));
    // Admins see the source for people assigned to the work, never expense-only staff or their salaries.
    const ids = new Set(shares.keys());
    const assigned = new Set(order.items.flatMap(it => participantsOf(it, order.masterId).map(p => p.userId)));
    for (const row of rows) {
      if (row.userId && (owner || assigned.has(row.userId))) ids.add(row.userId);
    }
    const people = await this.prisma.user.findMany({
      where: { orgId: order.orgId, id: { in: [...ids] } },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const masterPay = people.map(({ id: userId, name }) => {
      const row = manual.get(userId);
      if (row) return { userId, name, source: 'expenses' as const, amount: owner ? row.amount.toFixed(2) : null };
      const total = shares.get(userId)!.reduce((sum, line) => sum.add(line.amount), new Prisma.Decimal(0));
      return { userId, name, source: 'share' as const, amount: total.toFixed(2) };
    });
    const itemMasterPay = [...shares].flatMap(([userId, lines]) =>
      manual.has(userId) ? [] : lines.flatMap((line) => {
        const source = items[line.itemIndex!].source;
        return source.kind === 'item' ? [{ itemId: source.item.id, userId, amount: line.amount.toFixed(2) }] : [];
      }),
    );
    return { manualPay: rows.length > 0, masterPay, itemMasterPay };
  }


  async remove(orgId: string, id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.booking.findMany({ where: { orgId, orderId: id }, select: { id: true }, orderBy: { id: 'asc' } });
      const ids = before.map((b) => b.id);
      if (ids.length > 0) {
        try {
          await tx.$queryRaw`SELECT id FROM bookings WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE NOWAIT`;
        } catch (e) {
          // Raw-query failures arrive as P2010 with the Postgres code in `meta.code` (55P03 = lock_not_available).
          const pgCode = e instanceof Prisma.PrismaClientKnownRequestError && typeof e.meta?.code === 'string' ? e.meta.code : '';
          if (pgCode === '55P03' || (e instanceof Error && e.message.includes('could not obtain lock'))) {
            throw conflictWithCode('Заказ сейчас меняют — обновите страницу и повторите', ORDER_CODES.DELETE_RETRY);
          }
          throw e;
        }
        const first = await tx.booking.findFirst({
          where: { id: { in: ids }, vehicleId: { not: null }, startsAt: { not: null } },
          orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: { vehicleId: true, startsAt: true },
        });
        if (first?.vehicleId && first.startsAt) {
          const { day } = visitDay(first.startsAt);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${visitLockKey(orgId, first.vehicleId, day)}))`;
        }
      }
      const locked = await tx.$queryRaw<Array<LockedDiscount & { status: OrderStatus }>>`
        SELECT status, discount_amount, discount_pct, discount_pct_needs_approval FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      // Набор записей — ПОСЛЕ лока заказа: запись визита могла присоединиться, пока мы ждали.
      const after = await tx.booking.findMany({ where: { orderId: id }, select: { id: true }, orderBy: { id: 'asc' } });
      if (after.map((b) => b.id).join() !== ids.join()) {
        throw conflictWithCode('Заказ сейчас меняют — обновите страницу и повторите', ORDER_CODES.DELETE_RETRY);
      }
      const blocker = await deleteBlocker(tx, id, locked[0].status);
      if (blocker) throw conflictWithCode(`Заказ нельзя удалить: ${blocker}`, ORDER_CODES.NOT_DELETABLE);

      const snapshot = await this.removalSnapshot(tx, id);
      await recordDiscountChange(tx, this.audit, orgId, id, locked[0],
        { amount: new Prisma.Decimal(0), pct: null, previousSubtotal: new Prisma.Decimal(snapshot.subtotal) }, { userId: actorId });
      await tx.booking.updateMany({ where: { orderId: id }, data: { orderId: null } });
      await tx.order.delete({ where: { id } });
      await this.audit.record(
        { orgId, userId: actorId, action: 'ORDER_DELETED', entityType: 'orders', entityId: id, metadata: { ...snapshot, bookingIds: ids } },
        tx,
      );
      return { deleted: true, bookingIds: ids };
    });
  }


  async releaseEndedBooking(
    tx: Prisma.TransactionClient,
    orgId: string,
    booking: { id: string; orderId: string | null; vehicleId: string | null; startsAt: Date | null },
    actorId: string | null,
  ): Promise<void> {
    const orderId = booking.orderId;
    if (!orderId) return;
    if (booking.vehicleId && booking.startsAt) {
      const { day } = visitDay(booking.startsAt);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${visitLockKey(orgId, booking.vehicleId, day)}))`;
    }
    const linked = await tx.booking.findMany({ where: { orderId }, select: { id: true, status: true } });
    const others = linked.filter((b) => b.id !== booking.id);
    const dead = others.filter((b) => isEndedBooking(b.status)).map((b) => b.id).sort();
    const deadLocked =
      dead.length === 0
        ? 0
        : (await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM bookings WHERE id = ANY(${dead}::text[]) ORDER BY id FOR UPDATE SKIP LOCKED`).length;

    const locked = await tx.$queryRaw<Array<LockedDiscount & { status: OrderStatus }>>`
      SELECT status, discount_amount, discount_pct, discount_pct_needs_approval FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR NO KEY UPDATE`;
    if (locked.length === 0) return;
    // The booking status has already changed. Even when the order stays intact, this may be
    // its last live booking. Avoid blocking a payroll adjustment's FK while waiting for close.
    if (locked[0].status === 'DELIVERED') {
      await lockSettlement(tx, orgId, [], 'edit');
      return;
    }
    if (await lockPaidOrderReview(tx, orgId, orderId)) return;
    // Only the removal path needs to exclude new FK references before checking deleteBlocker.
    await tx.$executeRaw`SELECT id FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR UPDATE`;
    if (await deleteBlocker(tx, orderId, locked[0].status)) return;

    // Живые соседи — по состоянию ПОСЛЕ лока заказа (присоединиться к заказу можно только под ним).
    const live = (await tx.booking.findMany({ where: { orderId, id: { not: booking.id } }, select: { status: true } })).filter(
      (b) => !isEndedBooking(b.status),
    );
    const snapshot = await this.removalSnapshot(tx, orderId);
    const previousSubtotal = new Prisma.Decimal(snapshot.subtotal);
    const actor = actorId ? { userId: actorId } : undefined;

    if (live.length === 0) {
      // Строку мёртвой записи не досталось взять — её `order_id` не тронуть, а без этого заказ не удалить.
      if (deadLocked < dead.length) return;
      if (await recordDiscountChange(tx, this.audit, orgId, orderId, locked[0],
        { amount: new Prisma.Decimal(0), pct: null, previousSubtotal }, actor) === 'missing-reason') return;
      await tx.booking.updateMany({ where: { orderId }, data: { orderId: null } });
      await tx.order.delete({ where: { id: orderId } });
      if (actorId) {
        await this.audit.record(
          {
            orgId,
            userId: actorId,
            action: 'ORDER_DELETED_WITH_BOOKING',
            entityType: 'orders',
            entityId: orderId,
            metadata: { ...snapshot, bookingId: booking.id },
          },
          tx,
        );
      }
      return;
    }

    const removed = await tx.orderItem.findMany({ where: { orderId, bookingId: booking.id }, select: { price: true, qty: true } });
    const removedAmount = worksSubtotal(removed);
    const subtotal = previousSubtotal.sub(removedAmount);
    const discountBefore = locked[0].discount_amount;
    const discountAfter = locked[0].discount_pct === null
      ? Prisma.Decimal.min(discountBefore, subtotal)
      : percentageDiscount(subtotal, locked[0].discount_pct);
    if (!discountAfter.equals(discountBefore)) {
      if (await recordDiscountChange(tx, this.audit, orgId, orderId, locked[0],
        { amount: discountAfter, pct: locked[0].discount_pct, previousSubtotal, subtotal }, actor) === 'missing-reason') return;
      await tx.order.update({ where: { id: orderId }, data: { discountAmount: discountAfter } });
    }
    await tx.orderItem.deleteMany({ where: { orderId, bookingId: booking.id } });
    await tx.booking.update({ where: { id: booking.id }, data: { orderId: null } });
    if (actorId) {
      await this.audit.record(
        {
          orgId,
          userId: actorId,
          action: 'ORDER_BOOKING_LINES_REMOVED',
          entityType: 'orders',
          entityId: orderId,
          metadata: {
            bookingId: booking.id,
            removedLines: removed.length,
            removedAmount: removedAmount.toFixed(2),
            discountBefore: discountBefore.toFixed(2),
            discountAfter: discountAfter.toFixed(2),
          },
        },
        tx,
      );
    }
  }

  /** What the audit row keeps of a removed order: who it was for and what it said. */
  private async removalSnapshot(tx: Prisma.TransactionClient, orderId: string) {
    const o = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { clientId: true, vehicleId: true, status: true, discountAmount: true, items: { select: { price: true, qty: true } } },
    });
    const subtotal = o.items.reduce((s, it) => s.add(it.price.mul(it.qty)), new Prisma.Decimal(0));
    return {
      clientId: o.clientId,
      vehicleId: o.vehicleId,
      status: o.status,
      lines: o.items.length,
      subtotal: subtotal.toFixed(2),
      discount: o.discountAmount.toFixed(2),
    };
  }

  /**
   * Заметка визита на заказе. Пишет туда, где для ЭТОГО заказа правда (см. `withVisitNote`): есть
   * бронь — в бронь, нет — в заказ. Мастер вправе писать её на своём заказе; чужой заказ для него не
   * существует (404, как в `getOne`).
   *
   * ПРАВО ЗДЕСЬ ШИРЕ, ЧЕМ НА БРОНИ, И ЭТО НАМЕРЕННО (поднято Codex как несогласованность). У брони
   * мастер один — `masterId`; у заказа их может быть несколько, и `masterCanAccess` пускает того,
   * кто ведёт хотя бы одну позицию. Полировщик, работающий по этой машине вторым номером, заметку
   * пишет: он у машины. Что запись при этом уходит в бронь — не «доступ к чужой брони», а дом
   * заметки того же визита, который он и делает. Обратное — `PATCH /bookings/:id/comment` — ему
   * закрыто, потому что там он в записи не значится; зафиксировано тестом в `visit-note.e2e-spec`.
   *
   * Заказ после выдачи заморожен для денег и состава работ, но не для заметки: она ничего не
   * пересчитывает и нужна ровно тогда, когда машину отдают («вернётся в четверг за полировкой»).
   */
  async setComment(orgId: string, id: string, comment: string | null, viewer: { role: string; userId: string }) {
    const order = await this.prisma.order.findFirst({
      where: { id, orgId },
      select: {
        id: true,
        bookings: { select: { id: true, startsAt: true, createdAt: true } },
        masterId: true,
        items: { select: { masterId: true, masters: { select: { userId: true } } } },
      },
    });
    if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    if (viewer.role === 'MASTER' && !masterCanAccess(order, viewer.userId)) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);

    const bookingId = firstBookingId(order.bookings);
    if (bookingId) {
      await this.prisma.booking.update({ where: { id: bookingId }, data: { comment } });
    } else {
      await this.prisma.order.update({ where: { id }, data: { comment } });
    }
    return { id, comment };
  }

  async setResponsibleAdmin(orgId: string, id: string, { adminId, expectedAdminId }: SelectAdminDto) {
    return this.prisma.$transaction(async (tx) => {
      const [order] = await tx.$queryRaw<{ status: OrderStatus }[]>`
        SELECT status FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (!order) throw notFoundWithCode('Заказ не найден', ORDER_CODES.NOT_FOUND);
      if (order.status === 'DELIVERED') throw conflictWithCode('Заказ уже выдан', ORDER_CODES.DELIVERED_FROZEN);
      const current = await tx.adminIntake.findUnique({ where: { orderId: id }, ...intakeDetail });
      const currentId = current?.admin?.id ?? null;
      if (currentId === adminId) return { id, ...responsibilityOf(current?.admin ?? null) };
      assertCurrentAdmin(currentId, expectedAdminId);
      await lockPaidOrderReview(tx, orgId, id);
      if (adminId !== null) await requireActiveAdmin(tx, orgId, adminId);
      const intake = await tx.adminIntake.upsert({
        where: { orderId: id }, create: { orgId, orderId: id, adminId }, update: { adminId }, ...intakeDetail,
      });
      return { id, ...responsibilityOf(intake.admin) };
    });
  }

  async createWalkIn(orgId: string, dto: CreateOrderDto) {
    // Walk-in services and masters are chosen right now, so they must be active.
    await this.assertServicesActive(orgId, dto.items.map((i) => i.serviceId));
    await this.assertMastersActive(orgId, [dto.masterId, ...dto.items.map((i) => i.masterId)]);
    const branchId = await this.branches.resolveForWrite(orgId, dto.branchId);
    return this.prisma.$transaction((tx) => this.create(orgId, {
      clientId: dto.clientId,
      vehicleId: dto.vehicleId,
      masterId: dto.masterId ?? null,
      items: dto.items,
      bundles: dto.bundles ?? [],
      bookingId: null,
      branchId,
      adminId: dto.responsibleAdminId,
    }, tx));
  }

  /**
   * Open an order from an ARRIVED booking. Every open-price service the booking carries must resolve
   * to an amount before the order can be created: (a) `dto.openPrices` — the admin typing it in right
   * now, at open time — wins when given, else (b) the booking's own `BookingServicePrice` (an amount
   * already agreed when the booking was made). Neither present ⇒ 400, one message per unpriced
   * service, so the caller knows exactly what to ask the client. A fixed service is untouched: its
   * item carries no `price`, and `priceItems()` resolves it from the class matrix as always.
   */
  async createFromBooking(orgId: string, bookingId: string, dto?: OpenOrderDto, actorId?: string) {
    /**
     * ВСЁ, ЧТО ЧИТАЕТСЯ ДЛЯ ЗАКАЗА, ЧИТАЕТСЯ ПОД ЛОКОМ ЗАПИСИ.
     *
     * Без него запрет «машину нельзя подменить у записи с заказом» обходится встречным движением:
     * `PATCH /bookings/:id` берёт лок первым, видит, что заказа ещё НЕТ, меняет машину на B, а этот
     * метод, прочитавший состояние до лока, открывает заказ на машине A. Календарь показывал бы одну
     * машину, заказ и его документы — другую, и никакой ошибки при этом не произошло бы.
     *
     * Тот же лок, что берут `BookingsService.update` и `changeStatus`, поэтому конкурент ЖДЁТ, а не
     * проскакивает мимо.
     */
    return this.prisma.$transaction(async (tx) => this.openFromLockedBooking(tx, orgId, bookingId, dto, actorId));
  }

  private async openFromLockedBooking(
    tx: Prisma.TransactionClient,
    orgId: string,
    bookingId: string,
    dto?: OpenOrderDto,
    actorId?: string,
  ) {
    await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${bookingId} AND org_id = ${orgId} FOR UPDATE`;
    const booking = await tx.booking.findFirst({
      where: { id: bookingId, orgId },
      include: { order: { select: { id: true } }, openPrices: true, adminIntake: { select: { adminId: true } } },
    });
    if (!booking) throw notFoundWithCode('Booking not found', ORDER_CODES.BOOKING_NOT_FOUND);
    if (booking.status !== 'ARRIVED') throw badRequestWithCode('Booking must be ARRIVED to open an order', ORDER_CODES.BOOKING_NOT_ARRIVED);
    if (booking.order) throw badRequestWithCode('Booking already has an order', ORDER_CODES.BOOKING_HAS_ORDER);
    // ЕДИНСТВЕННОЕ место, где машина обязательна: у заказа `vehicleId` NOT NULL, и по классу этой
    // машины считаются цены всех строк. Сообщение называет недостающее по отдельности — админ читает
    // его стоя у машины, и «нет клиента или машины» заставило бы гадать, чего именно не хватает.
    if (!booking.clientId) throw badRequestWithCode('У записи нет клиента: заказ открыть нельзя', ORDER_CODES.BOOKING_NO_CLIENT);
    if (!booking.vehicleId) throw badRequestWithCode('Укажите машину: без неё заказ открыть нельзя', ORDER_CODES.BOOKING_NO_VEHICLE);

    // Resolved here, BEFORE priceItems(), so a missing amount reports the service by name — the
    // matrix-lookup path priceItems() falls through to for fixed services has no name to give.
    const services = await tx.service.findMany({
      where: { orgId, id: { in: booking.serviceIds } },
      select: { id: true, name: true, openPrice: true },
    });
    const svcById = new Map(services.map((s) => [s.id, s]));
    const bookingPriceBySvc = new Map(booking.openPrices.map((p) => [p.serviceId, p.price]));

    const items: OrderItemInputDto[] = booking.serviceIds.map((serviceId) => {
      const service = svcById.get(serviceId);
      // Unknown/archived service id: let priceItems()'s own existence check 404 it, same as before.
      if (!service || !service.openPrice) return { serviceId };

      const supplied = dto?.openPrices?.find((p) => p.serviceId === serviceId)?.price;
      if (supplied != null) return { serviceId, price: supplied };

      const fromBooking = bookingPriceBySvc.get(serviceId);
      if (fromBooking != null) return { serviceId, price: fromBooking.toNumber() };

      throw badRequestWithCode(`Услуга «${service.name}»: укажите цену перед открытием заказа`, ORDER_CODES.OPEN_PRICE_REQUIRED);
    });

    if (booking.startsAt) {
      const { day, start, end } = visitDay(booking.startsAt);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${visitLockKey(orgId, booking.vehicleId, day)}))`;
      // Читается ПОСЛЕ лока визита: близнец, открывший заказ, пока мы ждали, уже закоммичен и виден.
      // ВСЕ заказы визита, старые первыми: если старший не принимает строки (отправленный счёт, запись без
      // мастера — см. `joinVisitOrder`), пробуем следующий, а не открываем новый заказ на каждую запись
      // (Codex P2). Все кандидаты берутся под одним локом визита и в одном порядке — встречного захвата нет.
      const visitOrders = await tx.order.findMany({
        where: {
          orgId,
          status: { not: 'DELIVERED' },
          vehicleId: booking.vehicleId,
          clientId: booking.clientId,
          bookings: { some: { startsAt: { gte: start, lt: end }, status: { in: ['CONFIRMED', 'ARRIVED'] } } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      for (const visitOrder of visitOrders) {
        const joined = await this.joinVisitOrder(tx, orgId, visitOrder.id, booking, items, actorId);
        if (joined) return joined;
      }
    }

    return this.create(
      orgId,
      {
        clientId: booking.clientId,
        vehicleId: booking.vehicleId,
        masterId: booking.masterId,
        // A car may have arrived yesterday and its intake admin may since have left. Keep the
        // actual snapshot, including null; never use the shift on the future appointment date.
        adminId: dto?.responsibleAdminId,
        arrival: booking.adminIntake ?? null,
        items,
        bookingId: booking.id,
        // The order inherits the booking's branch. A branchless booking (site request that never got a
        // post) falls back to the default — ensureDefault, NOT resolveForWrite: the latter throws when
        // multi-branch is on, which would make such a booking impossible to open an order for.
        branchId: booking.branchId ?? (await this.branches.ensureDefault(orgId, tx)).id,
      },
      tx,
    );
  }

  /**
   * Дописать услуги записи в заказ её визита. Тело — как у `appendItems`, но без ключа повтора (повтор
   * упирается в BOOKING_HAS_ORDER на записи) и без проверки активности: из брони приходят услуги,
   * согласованные при записи, — тот же закон, что у `createFromBooking` (см. `create`).
   *
   * `null` — визит в этот заказ больше не принимает, и запись открывает свой: заказ выдали, пока ждали
   * лока, или он стоит на ОТПРАВЛЕННОМ счёте (сумма счёта уже у бухгалтера, расти ей нельзя). Отказ
   * здесь не годится: отметка «Прибыл» уже закоммичена, а `openOrderOnArrival` глушит только 400 —
   * 409 сделал бы саму отметку «ошибкой» при уже сменившемся статусе.
   *
   * A logged percentage may grow on a join only with an existing explanation and a real actor.
   * Otherwise this booking opens its own order. The line retains its source (`bookingId`).
   */
  private async joinVisitOrder(
    tx: Prisma.TransactionClient,
    orgId: string,
    orderId: string,
    booking: { id: string; masterId: string | null },
    items: OrderItemInputDto[],
    actorId?: string,
  ) {
    const locked = await lockForAppend(tx, orgId, orderId);
    if (!locked || locked.status === 'DELIVERED') return null;
    if (await this.sentInvoiceOf(tx, orderId)) return null;
    // Запись БЕЗ мастера в заказ с мастером не идёт: её строки остались бы без мастера, а зарплата у строки
    // без мастера падает на мастера заказа (`participantsOf`) — Андрею за мойку начислилась бы и чужая
    // оклейка. Такая запись открывает свой заказ, как до визитов; мастера ей назначат в карточке.
    if (!booking.masterId && locked.master_id) return null;
    // Та же проверка, что в `create`: мастер записи — существующий MASTER этой организации.
    if (booking.masterId) {
      const master = await tx.user.findFirst({ where: { id: booking.masterId, orgId, role: 'MASTER' } });
      if (!master) throw notFoundWithCode('Master not found', ORDER_CODES.MASTER_NOT_FOUND);
    }
    // Класс — из залоченной строки заказа: заказ считается по своему снимку, не по машине сегодня.
    const priced = await this.priceItems(orgId, locked.vehicle_class, items, booking.masterId, tx);
    if (!(await applyAppendDiscount(tx, this.audit, orgId, orderId, locked, priced, actorId ? { userId: actorId } : undefined))) return null;
    for (const it of priced) {
      await tx.orderItem.create({ data: { orderId, ...this.itemCreateData({ ...it, bookingId: booking.id }, orgId) } });
    }
    await tx.booking.update({ where: { id: booking.id }, data: { orderId } });
    await lockPaidOrderReview(tx, orgId, orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { ...DETAIL_INCLUDE, adminIntake: intakeDetail } });
    return this.withVisitNote(order);
  }

  /**
   * Shared creation: validates refs, prices items by size class, sets settlement from client type.
   * Ownership/existence only — active-service/active-master enforcement lives in the callers that
   * make a FRESH selection (createWalkIn/update); createFromBooking intentionally honours the
   * services/master committed at booking time even if one was archived since.
   */
  private async create(
    orgId: string,
    input: {
      clientId: string;
      vehicleId: string;
      masterId: string | null;
      items: OrderItemInputDto[];
      bundles?: OrderBundleInputDto[];
      bookingId: string | null;
      branchId: string;
      adminId?: string | null;
      arrival?: { adminId: string | null } | null;
    },
    db: Prisma.TransactionClient,
  ) {
    const [client, vehicle] = await Promise.all([
      db.client.findFirst({
        where: { id: input.clientId, orgId },
        select: { type: true, loyaltyMode: true, loyaltyDiscountPct: true, org: { select: { loyaltyStartedAt: true } } },
      }),
      db.vehicle.findFirst({ where: { id: input.vehicleId, orgId } }),
    ]);
    if (!client || !vehicle) throw notFoundWithCode('Client or vehicle not found', ORDER_CODES.CLIENT_OR_VEHICLE_NOT_FOUND);
    // The vehicle must belong to the same client — otherwise an order could bill
    // client A for work on client B's car.
    if (vehicle.clientId !== input.clientId) throw badRequestWithCode('Vehicle does not belong to this client', ORDER_CODES.VEHICLE_WRONG_CLIENT);
    if (input.masterId) {
      const master = await db.user.findFirst({ where: { id: input.masterId, orgId, role: 'MASTER' } });
      if (!master) throw notFoundWithCode('Master not found', ORDER_CODES.MASTER_NOT_FOUND);
    }

    const pricedItems = await this.priceItems(orgId, vehicle.vehicleClass, input.items, input.masterId, db);
    const bundleItems = await this.expandBundles(orgId, vehicle.vehicleClass, input.bundles ?? [], db);
    const allItems = [...pricedItems, ...bundleItems];
    if (allItems.length === 0) throw badRequestWithCode('Order needs at least one item', ORDER_CODES.NEEDS_ITEM);
    const settlement = client.type === 'COMPANY' ? 'COMPANY_ACCOUNT' : 'IMMEDIATE';
    const loyaltyMode = enabledFor(client, client.org, new Date()) ? client.loyaltyMode : null;
    const discountPct = loyaltyMode === 'DISCOUNT' ? client.loyaltyDiscountPct : null;
    const adminId = input.adminId === undefined && input.arrival !== undefined
      ? input.arrival?.adminId ?? null // A pre-rollout arrival has no evidence of who took the car.
      : await intakeAdmin(db, orgId, input.adminId);

    const order = await db.order.create({
      data: {
        orgId,
        branchId: input.branchId,
        adminIntake: { create: { orgId, adminId } },
        ...(input.bookingId ? { bookings: { connect: { id: input.bookingId } } } : {}),
        clientId: input.clientId,
        vehicleId: input.vehicleId,
        masterId: input.masterId,
        settlement,
        loyaltyMode,
        discountPct,
        discountAmount: discountPct === null ? new Prisma.Decimal(0) : percentageDiscount(worksSubtotal(allItems), discountPct),
        // The snapshot the order lives by from now on. Written ONLY here — this is the one place a
        // fresh order comes into existence, and pricedItems/bundleItems above are already priced by
        // this same class, so the snapshot matches what was actually charged.
        vehicleClass: vehicle.vehicleClass,
        // Строки из записи помнят её: так плитка и зарплата знают, чья это работа в заказе визита.
        items: { create: allItems.map((it) => this.itemCreateData({ ...it, bookingId: input.bookingId }, orgId)) },
      },
      include: { ...DETAIL_INCLUDE, adminIntake: intakeDetail },
    });
    return this.withVisitNote(order);
  }

  /**
   * Walk-in creation, but the client and/or car may be created in the same breath — one transaction
   * that either produces an order or leaves nothing behind. This is what the new-order modal calls:
   * the old three-call dance (create client, create vehicle, create order) could orphan a client or
   * car when a later step failed, and a resubmit then duplicated them. Here a failure rolls it all
   * back, so no orphan and no duplicate.
   */
  async createWalkInInline(orgId: string, dto: CreateWalkInDto) {
    const branchId = await this.branches.resolveForWrite(orgId, dto.branchId);

    return this.prisma.$transaction(async (tx) => {
      // Active checks run INSIDE the tx: a service or master archived between here and the write
      // would otherwise slip an inactive selection onto a committed order (priceItems skips `active`
      // on purpose, and create() only checks existence).
      await this.assertServicesActive(orgId, dto.items.map((i) => i.serviceId), tx);
      await this.assertMastersActive(orgId, [dto.masterId, ...dto.items.map((i) => i.masterId)], tx);

      const clientId = await this.resolveClient(tx, orgId, dto.client);
      const vehicleId = await this.resolveVehicle(tx, orgId, clientId, dto.vehicle);
      return this.create(
        orgId,
        {
          clientId,
          vehicleId,
          masterId: dto.masterId ?? null,
          adminId: dto.responsibleAdminId,
          items: dto.items,
          bundles: dto.bundles ?? [],
          bookingId: null,
          branchId,
        },
        tx,
      );
    });
  }

  /** An existing client (verified in-org) or a fresh one. A colliding phone is a clear conflict, not a silent adopt. */
  private async resolveClient(tx: Prisma.TransactionClient, orgId: string, ref: ClientRefDto): Promise<string> {
    assertSingleRef(ref, 'клиент');
    if (ref.id) {
      const existing = await tx.client.findFirst({ where: { id: ref.id, orgId }, select: { id: true } });
      if (!existing) throw notFoundWithCode('Client not found', ORDER_CODES.CLIENT_NOT_FOUND);
      return existing.id;
    }
    if (!ref.create) throw badRequestWithCode('Client must be an existing id or new client fields', ORDER_CODES.CLIENT_REF_INVALID);
    // Normalise like ClientsService: a blank/whitespace phone is NULL, not a value that would collide
    // on the (orgId, phone) unique with the next phone-less walk-in.
    const phone = ref.create.phone?.trim() || null;
    try {
      const created = await tx.client.create({
        data: { orgId, name: ref.create.name, phone, type: ref.create.type ?? 'INDIVIDUAL' },
        select: { id: true },
      });
      return created.id;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflictWithCode('A client with this phone already exists; pick them instead of creating a new one', ORDER_CODES.CLIENT_PHONE_DUPLICATE);
      }
      throw e;
    }
  }

  /** An existing car (verified in-org) or a fresh one attached to the resolved client. */
  private async resolveVehicle(tx: Prisma.TransactionClient, orgId: string, clientId: string, ref: VehicleRefDto): Promise<string> {
    assertSingleRef(ref, 'машина');
    if (ref.id) {
      const existing = await tx.vehicle.findFirst({ where: { id: ref.id, orgId }, select: { id: true } });
      if (!existing) throw notFoundWithCode('Vehicle not found', ORDER_CODES.VEHICLE_NOT_FOUND);
      return existing.id;
    }
    if (!ref.create) throw badRequestWithCode('Vehicle must be an existing id or new vehicle fields', ORDER_CODES.VEHICLE_REF_INVALID);
    const plate = ref.create.plate ?? null;
    const created = await tx.vehicle.create({
      data: {
        orgId,
        clientId,
        make: ref.create.make,
        // Как в `BookingsService.resolveVehicle`: пустая модель — это «не назвали», в базу идёт null.
        model: ref.create.model?.trim() || null,
        plate,
        // Derive like VehiclesService, or plate search (homoglyph-normalised) can't find this car.
        plateNormalized: normalizePlate(plate),
        vehicleClass: ref.create.vehicleClass ?? 'PASSENGER',
      },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * Append newly agreed work to an open order. This is the one value-changing edit that survives a
   * payment: it only ever GROWS the bill.
   *
   * Why it exists: prepayment is taken up front for non-returnable purchases (custom glass, colour
   * film) while extra work is agreed mid-job ("приехал покрасить спойлер — в процессе добавилась
   * химчистка и полировка"). `update()` freezes items once any payment exists, so without this the
   * two real flows cannot coexist.
   *
   * Why it is safe where `update()` is not: `update()` replaces the item set via deleteMany+create,
   * which can shrink revenue and destroys the priced-item history. This only creates rows. Removals,
   * re-pricing, discount growth and settlement changes stay frozen after a payment.
   */
  async appendItems(
    orgId: string,
    id: string,
    items: OrderItemInputDto[],
    viewer: { role: string; userId: string },
    idem?: IdempotencyRequest,
    discountReason?: string | null,
  ) {
    // ПОВТОР УЖЕ ПРОШЕДШЕГО ЗАПРОСА — раньше любых проверок. Работы дописаны; если заказ с тех пор
    // выдали, ответ «заказ выдан» сказал бы админу, что не дописаны.
    if (idem && (await findReplay(this.prisma, idem))) return this.getOne(orgId, id, viewer);
    // Зовётся РАДИ ПРОВЕРОК, а не ради значения: 404 на чужой заказ, 400 на выданный. Результат
    // больше не нужен — класс для цены берётся из строки, залоченной ниже, а не из этого чтения.
    await this.loadEditable(orgId, id);
    const applied = await this.prisma.$transaction(async (tx) => {
      // Lock and re-check: loadEditable's freeze check is unlocked, so a concurrent deliver() could
      // finalize the order between that check and these inserts and get work appended to a frozen order.
      const locked = await lockForAppend(tx, orgId, id);
      if (!locked) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      // Второй раз и ПОД ЛОКОМ: близнец, пришедший одновременно, ждал этого лока и проснулся после
      // коммита первого — его ключ уже виден, дописывать второй раз нечего.
      if (idem && (await findReplay(tx, idem))) return false;
      if (locked.status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ORDER_CODES.DELIVERED_FROZEN);

      await lockPaidOrderReview(tx, orgId, id);
      // Price and seed the default master from state read AFTER the lock, never from the pre-lock
      // read: update() can reassign order.masterId (the appended item would seed a 100%-share
      // participant for the wrong master, misattributing commission). The class comes from the SAME
      // locked row, not a fresh read of the vehicle — the order prices by its own snapshot, not by
      // whatever the vehicle says today.
      /**
       * АКТИВНОСТЬ ПРОВЕРЯЕТСЯ ПОД ЛОКОМ, а не до транзакции, и сами строки справочника при этом
       * ЗАПИРАЮТСЯ. `priceItems` намеренно не смотрит на `active` (заказ считается и по архивной
       * услуге, если она уже в нём), поэтому одной проверки мало: под READ COMMITTED услугу можно
       * снять с продажи между проверкой и вставкой, и она приросла бы к заказу как новая.
       *
       * `FOR SHARE`, а не `FOR UPDATE`: читать эти строки другим не мешаем, но UPDATE, которым услугу
       * архивируют, ждёт нашего коммита. Порядок захвата — заказ, потом справочник; путь архивации
       * берёт только справочник, так что встречной блокировки не выходит.
       */
      const serviceIds = [...new Set(items.map((i) => i.serviceId))];
      if (serviceIds.length > 0) {
        await tx.$executeRaw`SELECT id FROM services WHERE org_id = ${orgId} AND id = ANY(${serviceIds}::text[]) FOR SHARE`;
      }
      const masterIds = [...new Set(items.map((i) => i.masterId).filter(Boolean) as string[])];
      if (masterIds.length > 0) {
        await tx.$executeRaw`SELECT id FROM users WHERE org_id = ${orgId} AND id = ANY(${masterIds}::text[]) FOR SHARE`;
      }
      await this.assertServicesActive(orgId, serviceIds, tx);
      await this.assertMastersActive(orgId, masterIds, tx);

      const priced = await this.priceItems(orgId, locked.vehicle_class, items, locked.master_id, tx);

      // An invoiced order carries a snapshot of its total in InvoiceLine.amount. Growing the order
      // would under-bill the company by the appended amount, silently — unless the invoice is still a
      // draft, which is ours to re-price (POST /invoices/:id/rebuild). A SENT invoice is in the
      // client's hands: cancel it and issue a new one.
      if (await this.sentInvoiceOf(tx, id)) {
        throw conflictWithCode('Order is on a sent invoice — cancel it and issue a new one, or open a separate order', ORDER_CODES.SENT_INVOICE);
      }

      const itemIds: string[] = [];
      if (!(await applyAppendDiscount(tx, this.audit, orgId, id, locked, priced, viewer, discountReason))) {
        throw discountReasonRequired();
      }
      for (const it of priced) {
        itemIds.push((await tx.orderItem.create({ data: { orderId: id, ...this.itemCreateData(it, orgId) } })).id);
      }
      await this.audit.record(
        {
          orgId,
          userId: viewer.userId,
          action: 'ORDER_ITEMS_APPENDED',
          entityType: 'orders',
          entityId: id,
          metadata: { items: priced.map((it) => ({ serviceId: it.serviceId, qty: it.qty, price: it.price.toFixed(2) })) },
        },
        tx,
      );
      if (idem) await recordOutcome(tx, idem, { itemIds });
      return true;
    });
    if (applied && idem) await pruneExpired(this.prisma, orgId);
    return this.getOne(orgId, id, viewer);
  }

  /**
   * Same additive rule as appendItems(), but for a whole complex agreed after the order was opened
   * ("приехал на мойку — в процессе добавили полный комплекс"). Зовётся из карточки заказа: экран
   * «Добавить работы» появился 03.09.2026, до него у маршрута не было ни одного вызывающего.
   *
   * Sourcing from expandBundles() means no separate active-service/active-master check is needed
   * here — expandBundles already refuses an archived bundle (404) and its components carry no
   * masterId (see itemCreateData), same as a freshly created order's bundle expansion.
   */
  async appendComplex(
    orgId: string,
    id: string,
    bundleId: string,
    viewer: { role: string; userId: string },
    idem?: IdempotencyRequest,
    discountReason?: string | null,
  ) {
    // Ключ повтора — раньше проверок и ещё раз под локом, ровно как в `appendItems`.
    if (idem && (await findReplay(this.prisma, idem))) return this.getOne(orgId, id, viewer);
    // Ради проверок, не ради значения — см. `appendItems`.
    await this.loadEditable(orgId, id);
    const applied = await this.prisma.$transaction(async (tx) => {
      // Lock and re-check: loadEditable's freeze check is unlocked, so a concurrent deliver() could
      // finalize the order between that check and these inserts and get a complex appended to a
      // frozen order. Same race appendItems() guards against.
      const locked = await lockForAppend(tx, orgId, id);
      if (!locked) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      if (idem && (await findReplay(tx, idem))) return false;
      if (locked.status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ORDER_CODES.DELIVERED_FROZEN);

      await lockPaidOrderReview(tx, orgId, id);
      // Price from state read AFTER the lock, never from the pre-lock read — same reasoning as
      // appendItems(): the class comes from the SAME locked row, not a fresh read of the vehicle. No
      // race to guard against here: the order prices by its own snapshot, not by whatever the vehicle
      // says today.
      const priced = await this.expandBundles(orgId, locked.vehicle_class, [{ bundleId }], tx);

      // An invoiced order carries a snapshot of its total in InvoiceLine.amount. Growing the order
      // would under-bill the company by the appended amount, silently — unless the invoice is still a
      // draft, which is ours to re-price (POST /invoices/:id/rebuild). A SENT invoice is in the
      // client's hands: cancel it and issue a new one.
      if (await this.sentInvoiceOf(tx, id)) {
        throw conflictWithCode('Order is on a sent invoice — cancel it and issue a new one, or open a separate order', ORDER_CODES.SENT_INVOICE);
      }

      const itemIds: string[] = [];
      if (!(await applyAppendDiscount(tx, this.audit, orgId, id, locked, priced, viewer, discountReason))) {
        throw discountReasonRequired();
      }
      for (const it of priced) {
        itemIds.push((await tx.orderItem.create({ data: { orderId: id, ...this.itemCreateData(it, orgId) } })).id);
      }
      await this.audit.record(
        {
          orgId,
          userId: viewer.userId,
          action: 'ORDER_COMPLEX_APPENDED',
          entityType: 'orders',
          entityId: id,
          metadata: { bundleId, items: priced.map((it) => ({ serviceId: it.serviceId, qty: it.qty, price: it.price.toFixed(2) })) },
        },
        tx,
      );
      if (idem) await recordOutcome(tx, idem, { itemIds });
      return true;
    });
    if (applied && idem) await pruneExpired(this.prisma, orgId);
    return this.getOne(orgId, id, viewer);
  }

  /**
   * Поправить класс кузова и пересчитать заказ — ОДНОЙ операцией.
   *
   * Класс правится и у МАШИНЫ тоже: класс — её свойство, и следующая запись должна считаться верно.
   * Снимок заказа двигается вместе с ним, иначе экран покажет одно, а цены останутся от другого.
   * Раздельными вызовами существовало бы окно, в котором класс новый, а цены старые, — и экран в этом
   * окне уверенно врёт.
   */
  async changeVehicleClass(orgId: string, id: string, toClass: VehicleClass, viewer: { userId: string; role: string }, discountReason?: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{
        status: string; vehicle_id: string; vehicle_class: VehicleClass; bonus_redeemed: Prisma.Decimal; discount_pct: number | null;
        discount_pct_needs_approval: boolean; discount_amount: Prisma.Decimal;
      }>>`
        SELECT status, vehicle_id, vehicle_class, bonus_redeemed, discount_pct, discount_pct_needs_approval, discount_amount
        FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      if (locked[0].status === 'DELIVERED') throw badRequestWithCode('Выданный заказ изменить нельзя', ORDER_CODES.DELIVERED_FROZEN);
      await guardWashEdits(tx, id);

      // Деньги приняты — стоимость не двигается. Тот же закон, что у `update()`.
      const paid = await tx.payment.count({ where: { orderId: id } });
      if (paid > 0 || locked[0].bonus_redeemed.gt(0)) {
        throw badRequestWithCode(
          locked[0].bonus_redeemed.gt(0)
            ? 'По заказу списаны бонусы: класс менять нельзя. Заведите отдельный заказ на разницу.'
            : 'По заказу уже приняты деньги: класс менять нельзя. Заведите отдельный заказ на разницу.',
          ORDER_CODES.VEHICLE_CLASS_LOCKED_BY_PAYMENTS,
        );
      }
      // Счёт у клиента на руках несёт другую сумму. Правило дословно как в appendItems().
      if (await this.sentInvoiceOf(tx, id)) {
        throw conflictWithCode('Заказ в отправленном счёте — отмените счёт и выпишите новый', ORDER_CODES.SENT_INVOICE);
      }

      // ТОТ ЖЕ КЛАСС — НЕ ПЕРЕСЧЁТ, А ОТКАЗ. Иначе подтверждение «ничего не менять» переписало бы
      // застывшие цены заказа по НЫНЕШНЕМУ прайсу: подняли цену услуги на экране «Услуги», кто-то
      // выбрал прежний класс и нажал «Подтвердить» — и открытый заказ молча подорожал, хотя класс не
      // двигался. Ровно от этого снимок и защищает; у проекта есть отдельный тест «правка цены
      // обещает не трогать выписанные заказы». Плюс запись в аудит с одинаковыми `from` и `to` —
      // след события, которого не было.
      if (toClass === locked[0].vehicle_class) {
        throw badRequestWithCode('Класс тот же — менять нечего', ORDER_CODES.VEHICLE_CLASS_UNCHANGED);
      }

      const result = await computeReprice(tx, orgId, id, toClass);
      if (result.missing.length > 0) {
        throw badRequestWithCode(
          `Нет цены для класса у услуг: ${result.missing.join(', ')}. Заполните её в «Услугах».`,
          ORDER_CODES.VEHICLE_CLASS_MISSING_PRICES,
        );
      }

      const percent = locked[0].discount_pct;
      const discountAmount = percent === null ? undefined : percentageDiscount(new Prisma.Decimal(result.newItemsTotal), percent);
      if (await recordDiscountChange(tx, this.audit, orgId, id, locked[0], {
        amount: discountAmount ?? locked[0].discount_amount, pct: percent, reason: discountReason,
        previousSubtotal: new Prisma.Decimal(result.itemsTotal), subtotal: new Prisma.Decimal(result.newItemsTotal),
      }, viewer) === 'missing-reason') {
        throw discountReasonRequired();
      }
      for (const l of result.lines) {
        if (l.openPrice) continue;
        await tx.orderItem.update({ where: { id: l.itemId }, data: { price: new Prisma.Decimal(l.newPrice) } });
      }
      await tx.vehicle.update({ where: { id: locked[0].vehicle_id }, data: { vehicleClass: toClass } });
      await tx.order.update({ where: { id }, data: {
        vehicleClass: toClass, discountAmount,
      } });

      await this.audit.record(
        {
          orgId, userId: viewer.userId, action: 'ORDER_VEHICLE_CLASS_CHANGED',
          entityType: 'orders', entityId: id,
          metadata: { from: locked[0].vehicle_class, to: toClass, itemsTotal: result.itemsTotal, newItemsTotal: result.newItemsTotal },
        },
        tx,
      );

      return result;
    });
  }

  /**
   * Что будет, если сменить класс. Ничего не пишет — то же тело, другая дверь.
   *
   * Отдаёт и ПРИЧИНУ ОТКАЗА, если менять нельзя. Экран мог бы вывести её сам из статуса и платежей,
   * но не из счёта: состояние счёта в карточку заказа не приходит. Тогда кнопка была бы видна,
   * человек нажал бы и получил 409 — то есть узнал бы правило от ошибки, а не от экрана.
   */
  async repricePreview(orgId: string, id: string, toClass: VehicleClass) {
    const order = await this.prisma.order.findFirst({
      where: { id, orgId },
      select: { status: true, vehicleClass: true, bonusRedeemed: true, _count: { select: { payments: true, includedWashes: true } } },
    });
    if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);

    // Тот же класс — тоже причина отказа, и её надо назвать ЗДЕСЬ, а не только в `changeVehicleClass`.
    // Иначе панель показала бы «было 5 700 → станет 6 200» на неизменном классе — разницу, которую
    // создала правка прайса, а не выбор человека, — и предложила бы её подтвердить.
    let blocked: string | null = null;
    if (order.status === 'DELIVERED') blocked = 'Машина выдана — заказ заморожен';
    else if (order._count.includedWashes) blocked = WASH_EDIT_BLOCK;
    else if (order.bonusRedeemed.gt(0)) blocked = 'По заказу списаны бонусы';
    else if (order._count.payments) blocked = 'По заказу приняты деньги';
    else if (await this.sentInvoiceOf(this.prisma, id)) blocked = 'Заказ в отправленном счёте';
    else if (toClass === order.vehicleClass) blocked = 'Класс тот же — менять нечего';

    const result = order._count.includedWashes
      ? await storedPricePreview(this.prisma, orgId, id)
      : await this.prisma.$transaction((tx) => computeReprice(tx, orgId, id, toClass));
    return { ...result, blocked };
  }

  /**
   * Freeze each delivered item's warranty end dates from its service's terms.
   * Work and material run separately — wrapping is 12 months on the labour and 60 on the film.
   *
   * One set-based statement, not a loop: deliver() holds the claimed order row from the
   * READY->DELIVERED flip through the material FOR UPDATE loop, and an unbounded per-item update
   * would grow that critical section for nothing. Postgres clamps month arithmetic the way we want
   * (31 Jan + 1 month = 28 Feb).
   *
   * Accepted race: a service's terms can be edited between the claim and this statement, and the new
   * terms would be stamped. That is a millisecond-scale ambiguity over "the terms at handback", not
   * a rewrite of history — the stamp itself is immutable afterwards, which is the invariant that
   * matters (§0.5). Making it exact needs effective-dated terms; deferred, not forgotten.
   */
  private async stampWarranty(tx: Prisma.TransactionClient, orderId: string, deliveredAt: Date): Promise<void> {
    await tx.$executeRaw`
      UPDATE order_items oi
      SET work_warranty_until = CASE
            WHEN s.work_warranty_months IS NOT NULL
            THEN ${deliveredAt}::timestamp + make_interval(months => s.work_warranty_months)
          END,
          material_warranty_until = CASE
            WHEN s.material_warranty_months IS NOT NULL
            THEN ${deliveredAt}::timestamp + make_interval(months => s.material_warranty_months)
          END
      FROM services s
      WHERE oi.service_id = s.id
        AND oi.order_id = ${orderId}
        AND (s.work_warranty_months IS NOT NULL OR s.material_warranty_months IS NOT NULL)`;
  }

  /**
   * Freeze what a delivered order owes its masters. Two independent jobs on the same event:
   *
   * (a) MATERIALISE the participant set. An `OrderItem` only gets an `order_item_masters` row when the
   * item carries its own master; when the master sits on the ORDER, `participantsOf()` synthesises the
   * participant at read time and there is no row to stamp. The missing rows are materialised here at a
   * 100% share — otherwise every order attributed at the order level would keep reading today's
   * `order.masterId`, and the freeze would be a fiction. This writes ONLY userId + sharePct: who did
   * the work and in what proportion is what gets frozen; the split can't drift once the car is gone.
   *
   * (b) STAMP the studio cut onto each line. The studio's share of a service is a property of the LINE
   * (every participant on it splits the same post-cut pool), so it is frozen on `OrderItem`, copied
   * from the live `Service` at handback. Raising a service's cut tomorrow must not rewrite what a
   * master earned on a car already delivered (rule money-config-effective-dated). The stamp is what
   * `margin()`/payroll read afterwards; the live service is only consulted before delivery.
   *
   * `order.masterId` is read HERE, never passed in. `deliver()` loads the order before the atomic
   * claim, and a concurrent `update()` can reassign the master while the claim waits on its lock —
   * the pre-lock value would freeze the wrong person onto a closed order. `appendItems()` already
   * learned this ("seed the default master from state read AFTER the lock"); taking no parameter
   * makes the stale read unrepresentable rather than merely avoided. Personal percentages are a
   * separate participant stamp; they never replace the service stamp stored on the line.
   */
  private async stampStudioCut(tx: Prisma.TransactionClient, orgId: string, orderId: string, deliveredAt: Date): Promise<void> {
    const { masterId: orderMasterId, items, includedWashes } = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        masterId: true,
        items: { select: { id: true, serviceId: true, masterId: true, masters: { select: { userId: true } } } },
        includedWashes: { select: { stage: true, washServiceId: true, masterId: true } },
      },
    });

    // (a) Materialise order-level participants so the split is frozen, not re-read from order.masterId.
    const inherited = items.flatMap((item) => {
      const userId = item.masterId ?? orderMasterId;
      return !item.masters.length && userId ? [{ orgId, orderItemId: item.id, userId, sharePct: 100 }] : [];
    });
    if (inherited.length) await tx.orderItemMaster.createMany({ data: inherited });

    // Freeze the civil-day version even when a manual PAY row currently masks the automatic pay.
    // The original service terms remain on the line, including if the work has no recipient yet.
    const assigned = [...items.flatMap((it) => it.masters), ...inherited];
    const billedMasters = new Set(assigned.map((p) => p.userId));
    const allMasters = new Set([...billedMasters, ...includedWashes.map((w) => w.masterId)]);
    const rates = await masterRatesAt(tx, orgId, [...allMasters], deliveredAt);
    for (const userId of billedMasters) {
      const percent = rates.get(userId);
      if (percent != null) await tx.orderItemMaster.updateMany({
        where: { userId, orderItem: { orderId } }, data: { personalPercent: percent },
      });
    }

    // Read each service's terms once: a wash performed both as billed and as included work must
    // get the same cut even when a catalogue edit commits during handback.
    const billedServices = new Set(items.map((it) => it.serviceId));
    const serviceIds = new Set([...billedServices, ...includedWashes.map((w) => w.washServiceId)]);
    const services = await tx.service.findMany({ where: { orgId, id: { in: [...serviceIds] } }, select: { id: true, ...serviceCut } });
    const cuts = new Map(services.map(({ id, ...cut }) => [id, cut]));
    for (const serviceId of billedServices) {
      await tx.orderItem.updateMany({ where: { orderId, serviceId }, data: cuts.get(serviceId)! });
    }
    if (includedWashes.length) {
      await tx.includedWashPay.createMany({ data: includedWashes.map((w) => ({
        orderId, stage: w.stage, ...cuts.get(w.washServiceId)!, personalPercent: rates.get(w.masterId) ?? null,
      })) });
    }
  }

  /** Nested create payload for one priced item, seeding a 100%-share participant when it has a master. */
  private itemCreateData(
    it: {
      serviceId: string;
      price: Prisma.Decimal;
      qty: number;
      masterId: string | null;
      openPrice: boolean;
      bundleGroupId?: string;
      bundleName?: string;
      bundleId?: string;
      bookingId?: string | null;
    },
    orgId: string,
  ): Prisma.OrderItemUncheckedCreateWithoutOrderInput {
    return {
      serviceId: it.serviceId,
      ...(it.bookingId ? { bookingId: it.bookingId } : {}),
      price: it.price,
      qty: it.qty,
      masterId: it.masterId,
      openPrice: it.openPrice,
      ...(it.bundleGroupId ? { bundleGroupId: it.bundleGroupId, bundleName: it.bundleName, bundleId: it.bundleId } : {}),
      ...(it.masterId
        ? { masters: { create: [{ orgId, userId: it.masterId, sharePct: new Prisma.Decimal(100) }] } }
        : {}),
    };
  }

  private expandBundles(orgId: string, vehicleClass: VehicleClass, bundles: OrderBundleInputDto[], db: Prisma.TransactionClient) {
    if (!bundles.length) return [];
    if (!this.bundlePricing) throw notFoundWithCode('Bundle not found', ORDER_CODES.BUNDLE_NOT_FOUND);
    return this.bundlePricing.expandBundles(orgId, vehicleClass, bundles, db);
  }

  /** Resolve each item's snapshot price from ServicePrice for the vehicle's class. */
  private async priceItems(
    orgId: string,
    vehicleClass: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN',
    items: OrderItemInputDto[],
    defaultMasterId: string | null,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const serviceIds = [...new Set(items.map((i) => i.serviceId))];
    // Ownership/existence check only (no active filter): this re-prices committed items too, so
    // it must not reject an order whose service was archived after it was created. Active-service
    // enforcement happens in the fresh-selection callers.
    const services = await db.service.findMany({
      where: { orgId, id: { in: serviceIds } },
      include: { prices: true },
    });
    if (services.length !== serviceIds.length) throw notFoundWithCode('Service not found', ORDER_CODES.SERVICE_NOT_FOUND);
    const byId = new Map(services.map((s) => [s.id, s]));

    // Validate any explicit item masters belong to the org as MASTER before pricing (existence only).
    const explicitMasterIds = [...new Set(items.map((i) => i.masterId).filter(Boolean) as string[])];
    if (explicitMasterIds.length) {
      const n = await db.user.count({ where: { orgId, role: 'MASTER', id: { in: explicitMasterIds } } });
      if (n !== explicitMasterIds.length) throw notFoundWithCode('Item master not found', ORDER_CODES.ITEM_MASTER_NOT_FOUND);
    }

    return items.map((item) => {
      const service = byId.get(item.serviceId)!;
      // Open-price service: no per-class matrix — the amount is typed by a human and snapshotted
      // as-is. Re-pricing (order edit) resends the same `price` for a committed open line, so this
      // guard is correct on both the fresh-selection and edit paths; there is no stored fallback here.
      if (service.openPrice) {
        if (item.price == null || item.price <= 0) {
          throw badRequestWithCode(`Услуга «${service.name}»: укажите цену больше нуля (открытая цена)`, ORDER_CODES.OPEN_PRICE_MUST_BE_POSITIVE);
        }
        return {
          serviceId: item.serviceId,
          price: new Prisma.Decimal(item.price),
          qty: item.qty ?? 1,
          masterId: item.masterId ?? defaultMasterId,
          openPrice: true,
        };
      }
      if (item.price != null) {
        throw badRequestWithCode(`Услуга «${service.name}»: цена берётся из прайса, вручную не задаётся`, ORDER_CODES.PRICE_NOT_MANUAL);
      }
      const priceRow = service.prices.find((p) => p.vehicleClass === vehicleClass);
      if (!priceRow) {
        throw badRequestWithCode(`Service ${service.name} has no price for vehicle class ${vehicleClass}`, ORDER_CODES.NO_PRICE_FOR_CLASS);
      }
      return {
        serviceId: item.serviceId,
        price: priceRow.price,
        qty: item.qty ?? 1,
        masterId: item.masterId ?? defaultMasterId,
        openPrice: false,
      };
    });
  }

  /**
   * Счёт, который держит сумму этого заказа у клиента на руках, — или `null`, если такого нет.
   *
   * ОДНО МЕСТО НА ПЯТЕРЫХ ЧИТАТЕЛЕЙ: дописывание услуг, дописывание комплекса, смена класса кузова,
   * предпросмотр смены класса и карточка заказа спрашивали об этом каждый своей копией запроса. Копии
   * одного правила обязаны совпадать, а совпадали они только потому, что их писали подряд.
   *
   * ЧЕРНОВИК НЕ СЧИТАЕТСЯ: он наш, его можно пересобрать (`POST /invoices/:id/rebuild`). Отменённый
   * счёт — тоже: `cancel()` гасит свои строки (`active: false`), и живых у заказа не остаётся.
   */
  private async sentInvoiceOf(db: PrismaService | Prisma.TransactionClient, orderId: string) {
    const live = await db.invoiceLine.findFirst({
      where: { orderId, active: true },
      select: { invoice: { select: { id: true, status: true } } },
    });
    return live && live.invoice.status !== 'DRAFT' ? live.invoice : null;
  }

  private async loadEditable(orgId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, orgId },
      select: { status: true, bonusRedeemed: true, client: { select: { type: true } }, _count: { select: { payments: true } } },
    });
    if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    if (order.status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ORDER_CODES.DELIVERED_FROZEN);
    return order;
  }

  async setDeliveredDiscount(orgId: string, id: string, dto: DeliveredDiscountDto, viewer: { role: string; userId: string }) {
    return this.prisma.$transaction(async tx => {
      const locked = await lockForAppend(tx, orgId, id);
      if (!locked) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      if (locked.status !== 'DELIVERED') throw conflictWithCode('Order is not delivered', ORDER_CODES.DISCOUNT_DEBT_CHANGED);
      const { remaining, worksTotal } = await cashBalance(tx, orgId, id);
      if (remaining.isZero() || !remaining.eq(dto.expectedRemaining) || !locked.discount_amount.eq(dto.expectedDiscount)) {
        throw conflictWithCode('Debt has changed', ORDER_CODES.DISCOUNT_DEBT_CHANGED);
      }
      const pct = dto.discountPct ?? null;
      const amount = pct === null ? new Prisma.Decimal(dto.discountAmount ?? 0) : percentageDiscount(worksTotal, pct);
      const increase = amount.sub(locked.discount_amount);
      if (increase.lte(0) || increase.gt(remaining) || amount.gt(worksTotal)) {
        throw badRequestWithCode('Only outstanding debt may be discounted', ORDER_CODES.DISCOUNT_DEBT_LIMIT);
      }
      await lockSettlement(tx, orgId, [], 'edit');
      const payroll = await tx.order.findUniqueOrThrow({
        where: { id, orgId }, select: {
          deliveredAt: true, adminIntake: { select: { adminId: true } },
          items: { where: countedItem, select: { price: true, qty: true } },
        },
      });
      if (payroll.deliveredAt && worksSubtotal(payroll.items).gt(locked.discount_amount) &&
          await closedOrderPay(tx, orgId, payroll.deliveredAt, [], true, payroll.adminIntake)) {
        throw conflictWithCode('Studio share already settled', ORDER_CODES.DISCOUNT_PAY_CLOSED);
      }
      const result = await recordDiscountChange(tx, this.audit, orgId, id, locked, {
        amount, pct, reason: dto.discountReason, newTerms: true, previousSubtotal: worksTotal,
      }, viewer);
      if (result === 'missing-reason') throw discountReasonRequired();
      await tx.order.update({ where: { id }, data: {
        discountAmount: amount, discountPct: pct, discountPctNeedsApproval: pct !== null && viewer.role === 'ADMIN',
        discountAtDelivery: locked.discount_at_delivery ?? locked.discount_amount,
      } });
      const author = await tx.user.findUniqueOrThrow({ where: { orgId, id: viewer.userId }, select: { name: true } });
      const balance = remaining.sub(increase).toFixed(2);
      await this.audit.record({
        orgId, userId: viewer.userId, entityType: 'orders', entityId: id, action: DELIVERED_DISCOUNT, createdAt: new Date(),
        metadata: { from: locked.discount_amount.toFixed(2), to: amount.toFixed(2), remaining: balance, author: author.name } satisfies DeliveredDiscountHistory,
      }, tx);
      await reconcileBonus(tx, orgId, id);
      return { remaining: balance };
    });
  }

  async update(orgId: string, id: string, dto: UpdateOrderDto, viewer: { role: string; userId: string }) {
    const order = await this.loadEditable(orgId, id);

    // Once money has been taken, the order's value must not change: no shrinking the
    // item set / discount / settlement after a payment (that would silently drop revenue
    // and destroy the priced item history via deleteMany+create).
    const editsDiscount = dto.discountAmount !== undefined || dto.discountPct !== undefined;
    const touchesValue = dto.items !== undefined || editsDiscount || dto.discountReason !== undefined || dto.settlement !== undefined;
    if (touchesValue && (order._count.payments > 0 || order.bonusRedeemed.gt(0))) {
      throw badRequestWithCode(
        'Order has payments: items, discount and settlement are frozen. Use POST /orders/:id/items to append newly agreed work.',
        ORDER_CODES.PAYMENTS_FREEZE,
      );
    }
    // COMPANY_ACCOUNT is an invoice-settled mode — only valid for company clients.
    // Otherwise the order can neither be paid directly nor invoiced (dead-end).
    if (dto.settlement === 'COMPANY_ACCOUNT' && order.client.type !== 'COMPANY') {
      throw badRequestWithCode('COMPANY_ACCOUNT settlement requires a company client', ORDER_CODES.COMPANY_ACCOUNT_REQUIRES_COMPANY);
    }
    // The reassigned master and any freshly selected items/item-masters are new choices → must be active.
    await this.assertMastersActive(orgId, [dto.masterId]);
    if (dto.items) {
      await this.assertServicesActive(orgId, dto.items.map((i) => i.serviceId));
      await this.assertMastersActive(orgId, dto.items.map((i) => i.masterId));
    }
    let lostSplits: Array<{ serviceId: string; masters: Array<{ userId: string; sharePct: string }> }> = [];
    if (dto.items) {
      // Rebuilding the item set via deleteMany+create silently destroys any previously-set
      // N-way split (item-masters with >1 participant) — capture it before the tx so we can
      // audit the loss. Snapshot reflects pre-edit state, which is what we want to record.
      const existingItems = await this.prisma.orderItem.findMany({
        where: { orderId: id },
        include: { masters: { select: { userId: true, sharePct: true } } },
      });
      lostSplits = existingItems
        .filter((it) => it.masters.length > 1)
        .map((it) => ({
          serviceId: it.serviceId,
          masters: it.masters.map((m) => ({ userId: m.userId, sharePct: m.sharePct.toString() })),
        }));
    }
    // The discount diff-log is a financial-control record → keep it atomic with the update so the
    // value change and its audit row commit (or roll back) together, and a log failure can't leave a
    // changed discount with no record (nor 500 after an already-committed change).
    return this.prisma.$transaction(async (tx) => {
      // Authoritative re-check under a row lock: a concurrent addPayment/deliver must not slip
      // between the pre-tx loadEditable() check and this write (READ COMMITTED).
      // NOTE: the payments count is read as a SEPARATE statement after the lock is held, not as a
      // correlated subquery on the same locking SELECT — Postgres's EvalPlanQual only refreshes the
      // locked row's own columns when a FOR UPDATE has to wait, so a subquery joined into that same
      // statement can still observe the pre-wait snapshot and undercount concurrently-committed
      // payments. A follow-up statement gets a fresh READ COMMITTED snapshot instead.
      // ПОРЯДОК ЗАХВАТА «запись → заказ», как у переноса записи и открытия заказа визита: пересборка
      // вставляет строки со ссылкой на запись (FK берёт её FOR KEY SHARE), а перенос записи держит её
      // FOR UPDATE и ждёт заказ (Codex P2). Запись заказа берём ДО заказа.
      if (dto.items) {
        await tx.$executeRaw`SELECT id FROM bookings WHERE order_id = ${id} AND org_id = ${orgId} ORDER BY id FOR UPDATE`;
      }
      const locked = await tx.$queryRaw<Array<{
        status: string; vehicle_class: VehicleClass; master_id: string | null;
        discount_amount: Prisma.Decimal; discount_pct: number | null; discount_pct_needs_approval: boolean; bonus_redeemed: Prisma.Decimal;
      }>>`
        SELECT status, vehicle_class, master_id, discount_amount, discount_pct, discount_pct_needs_approval, bonus_redeemed
        FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      if (locked[0].status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ORDER_CODES.DELIVERED_FROZEN);
      if (touchesValue) {
        const paymentCount = await tx.$queryRaw<Array<{ count: bigint }>>`
          SELECT COUNT(*)::bigint AS count FROM payments WHERE order_id = ${id}`;
        if (Number(paymentCount[0].count) > 0 || locked[0].bonus_redeemed.gt(0)) {
          throw badRequestWithCode('Order has payments: items, discount and settlement are frozen', ORDER_CODES.PAYMENTS_FREEZE);
        }
      } else if (dto.masterId !== undefined && dto.masterId !== locked[0].master_id) {
        await lockPaidOrderReview(tx, orgId, id);
      }

      // Pricing MUST happen here, under the lock, against the class the locking SELECT just read —
      // not before the transaction opened. A concurrent PATCH /orders/:id/vehicle-class can commit its
      // new Order.vehicleClass snapshot in the window between loadEditable() and this lock; pricing off
      // the pre-tx `order.vehicleClass` would then rebuild the item set on the OLD class while the
      // order's own snapshot already reads the new one — exactly the two-prices-on-one-order split the
      // snapshot exists to prevent. `priced`/`itemsUpdate` are computed and consumed only inside this
      // callback so a value computed outside the lock can never reach the write.
      let itemsUpdate: Prisma.OrderUpdateInput['items'] | undefined;
      let subtotal: Prisma.Decimal | undefined;
      if (dto.items) {
        await guardWashEdits(tx, id);
        // Default new items to the master the order WILL have post-update, not the stale one.
        // undefined => keep order.masterId; explicit null => items default to null (order's master cleared).
        const effectiveDefaultMaster = dto.masterId !== undefined ? dto.masterId : locked[0].master_id;
        const priced = await this.priceItems(orgId, locked[0].vehicle_class, dto.items, effectiveDefaultMaster, tx);
        subtotal = worksSubtotal(priced);
        // ЗАКАЗ ВИЗИТА (несколько записей) строки целиком не пересобирает: в запросе строки без id, и
        // угадать, какой записи принадлежит каждая, нельзя — сумма молча переехала бы на чужую плитку
        // (`bookingTileValue`). Такие заказы правят дописыванием. Читается ПОД локом заказа: запись,
        // присоединившаяся, пока мы ждали, уже видна, и отказ случится до вставки строк с её FK.
        // Веб этим путём строки не шлёт вовсе — дверь остаётся для API.
        const linked = await tx.booking.findMany({ where: { orderId: id }, select: { id: true } });
        if (linked.length > 1) {
          throw conflictWithCode('A visit order with several bookings cannot replace its whole item list; append work instead', ORDER_CODES.VISIT_ITEMS_REBUILD);
        }
        const bookingId = linked[0]?.id ?? null;
        itemsUpdate = {
          deleteMany: {},
          create: priced.map((it) => this.itemCreateData({ ...it, bookingId }, orgId)),
        };
      }

      // An explicit ruble amount returns this order to a fixed discount, even if it equals today's
      // percentage in rubles. An item rebuild keeps the order's terms, never the client's live rate.
      const discountPct = dto.discountAmount !== undefined ? null : dto.discountPct ?? locked[0].discount_pct;
      let discountAmount = dto.discountAmount === undefined ? locked[0].discount_amount : new Prisma.Decimal(dto.discountAmount);
      if (discountPct !== null && (dto.items || dto.discountPct !== undefined)) {
        subtotal ??= worksSubtotal(await tx.orderItem.findMany({ where: { orderId: id }, select: { qty: true, price: true } }));
        discountAmount = percentageDiscount(subtotal, discountPct);
      }
      const newTerms = discountPct !== locked[0].discount_pct || (dto.discountAmount !== undefined && !discountAmount.equals(locked[0].discount_amount));
      const logResult = await recordDiscountChange(tx, this.audit, orgId, id, locked[0], {
        amount: discountAmount, pct: discountPct, reason: dto.discountReason, newTerms, subtotal,
        reasonOnly: dto.discountReason !== undefined && !editsDiscount && !dto.items,
      }, viewer);
      if (logResult === 'missing-reason') throw discountReasonRequired();
      let discountPctNeedsApproval = locked[0].discount_pct_needs_approval;
      if (discountPct === null) discountPctNeedsApproval = false;
      else if (newTerms) discountPctNeedsApproval = viewer.role === 'ADMIN';
      const discountChanged = !discountAmount.equals(locked[0].discount_amount) || discountPct !== locked[0].discount_pct ||
        discountPctNeedsApproval !== locked[0].discount_pct_needs_approval;
      const updated = await tx.order.update({
        where: { id },
        data: {
          ...(dto.masterId !== undefined ? { masterId: dto.masterId } : {}),
          ...(dto.settlement !== undefined ? { settlement: dto.settlement } : {}),
          ...(discountChanged && { discountAmount, discountPct, discountPctNeedsApproval }),
          ...(itemsUpdate ? { items: itemsUpdate } : {}),
        },
        include: DETAIL_INCLUDE,
      });
      if (discountChanged && logResult !== 'recorded') {
        await this.audit.record(
          {
            orgId,
            userId: viewer.userId,
            action: 'ORDER_DISCOUNT_SET',
            entityType: 'orders',
            entityId: id,
            metadata: {
              from: locked[0].discount_amount.toFixed(2), to: discountAmount.toFixed(2),
              fromPct: locked[0].discount_pct, toPct: discountPct,
            },
          },
          tx,
        );
      }
      if (lostSplits.length > 0) {
        await this.audit.record(
          {
            orgId,
            userId: viewer.userId,
            action: 'ORDER_ITEM_SPLITS_RESET',
            entityType: 'orders',
            entityId: id,
            metadata: { items: lostSplits },
          },
          tx,
        );
      }
      return updated;
    });
  }

  async changeStatus(orgId: string, id: string, next: OrderStatus, viewer: { role: string; userId: string }) {
    const order = await this.getOne(orgId, id, viewer); // getOne enforces master-owns-order
    assertOrderTransition(order.status, next);
    // Guard the write on the status we transition-validated: a concurrent change (e.g. a deliver()
    // claim flipping READY -> DELIVERED) must not be silently reverted by this stale-read update.
    await this.prisma.$transaction(async tx => {
      const res = await tx.order.updateMany({ where: { id, orgId, status: order.status }, data: { status: next } });
      if (res.count === 0) throw badRequestWithCode('Order status changed concurrently; retry', ORDER_CODES.STATUS_CONCURRENT_RETRY);
      await lockPaidOrderReview(tx, orgId, id);
    });
    // Car ready → tell the client (if they linked Telegram). Only on the actual transition into READY,
    // and fire-and-forget so a notification hiccup never fails the status change.
    if (next === 'READY') void this.notifications?.notifyOrderReady(id);
    return this.getOne(orgId, id, viewer);
  }

  async deliver(orgId: string, id: string, dto: DeliverOrderDto, viewer: { role: string; userId: string }) {
    // Filled inside the transaction, sent after it commits. A rollback discards it with everything
    // else, so an admin is never warned about a write-off that did not happen.
    //
    // It lives OUTSIDE the callback, which is safe only because Prisma does not retry an interactive
    // transaction — a P2034 deadlock surfaces to the caller instead. If anyone ever wraps this in a
    // retry, clear the array at the top of the callback: otherwise the second attempt appends to the
    // first one's entries and every crossed material is listed twice in the push.
    const lowStock: LowStockItem[] = [];

    const delivered = await this.prisma.$transaction(async (tx) => {
      await this.deliverInTx(tx, orgId, id, dto, viewer, lowStock);
      if (viewer.role === 'MASTER') {
        const order = await tx.order.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE, omit: MASTER_ORDER_OMIT });
        return this.stripCoworkerAttribution(this.stripCostForNonOwner(order, viewer.role), viewer);
      }
      const { adminIntake, ...order } = await tx.order.findUniqueOrThrow({
        where: { id }, include: { ...DETAIL_INCLUDE, adminIntake: intakeDetail },
      });
      return { ...this.stripCostForNonOwner(order, viewer.role), ...responsibilityOf(adminIntake?.admin ?? null) };
    });

    // One push per delivery, listing everything that crossed — not one per material. Fire-and-forget
    // and strictly post-commit, like notifyOrderReady: a Telegram outage must not roll back a delivery
    // the customer has already driven away from.
    if (this.stock) void this.notifications?.notifyLowStock(orgId, lowStock);
    return delivered;
  }

  /**
   * The whole hand-back inside a transaction the CALLER owns — `deliver()` and `checkout()` both go
   * through here, so the act gate, write-off, warranty and payroll freeze are one code path. It takes
   * the order's FOR UPDATE itself (re-entrant when the caller already holds it). `lowStock` is filled
   * for the caller to push AFTER its own commit.
   */
  private async deliverInTx(
    tx: Prisma.TransactionClient,
    orgId: string,
    id: string,
    dto: DeliverOrderDto,
    viewer: { role: string; userId: string },
    lowStock: LowStockItem[],
  ) {
    const hasOverride = !!(dto.materials && dto.materials.length > 0);
    // A masters' own delivery must write off by the norm — only OWNER/ADMIN may override the
    // consumed quantities, and even then the override is diff-logged against the norm below.
    if (hasOverride && viewer.role === 'MASTER') {
      throw forbiddenWithCode('Only owner/admin may override the material write-off', ORDER_CODES.MATERIAL_OVERRIDE_FORBIDDEN);
    }

    // Lock the order row FIRST and decide from what the lock returns. addPayment(), appendItems(),
    // appendComplex() and update() take FOR UPDATE on this same row, so the status, settlement,
    // discount, items and payments read below cannot move until this transaction ends — the "paid in
    // full" verdict is still true at the moment of the claim.
    const locked = await tx.$queryRaw<
      Array<{ status: OrderStatus; settlement: string; master_id: string | null; discount_amount: Prisma.Decimal; bonus_redeemed: Prisma.Decimal }>
    >`
      SELECT status, settlement, master_id, discount_amount, bonus_redeemed FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR NO KEY UPDATE`;
    if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    const row = locked[0];
    // Delivery triggers material write-off + freeze — keep it with the order's primary master
    // (or admin/owner). Item-masters get visibility and status moves, not finalization (audit #9).
    if (viewer.role === 'MASTER' && row.master_id !== viewer.userId) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);

    // Выдать можно ГОТОВЫЙ заказ — или открытый (NEW / IN_PROGRESS), оплаченный целиком (решение
    // 29.09: студия берёт деньги и отпускает машину, не проводя заказ через «Начать → Готов»).
    // Юрлицо (COMPANY_ACCOUNT) платежей не принимает и «оплаченным» не бывает — только через READY.
    if (canDeliverIfPaid(row)) {
      // Separate statements AFTER the lock, not a subquery on the locking SELECT: EvalPlanQual only
      // refreshes the locked row's own columns, a joined read could still see the pre-wait snapshot.
      const items = await tx.orderItem.findMany({ where: { orderId: id }, select: { price: true, qty: true } });
      const payments = await tx.payment.findMany({ where: { orderId: id, ...ACTIVE_PAYMENT }, select: { amount: true } });
      if (paidStateOf(items, row.discount_amount, payments, row.bonus_redeemed) !== 'full') {
        throw badRequestWithCode('Order is neither READY nor fully paid', ORDER_CODES.NOT_PAID_TO_DELIVER);
      }
    } else if (row.status !== 'READY') {
      throw badRequestWithCode('Order must be READY to deliver', ORDER_CODES.NOT_READY_TO_DELIVER);
    }

    // Claim the order on the status we just locked and judged. The row lock already serialises a
    // second concurrent deliver (it wakes up to DELIVERED and is refused above); the status guard
    // keeps the claim honest on its own, as it was before the lock existed.
    // A rate edit or settlement must see this delivery, or finish before its clock starts.
    // NO KEY UPDATE above allows concurrent payroll adjustments to FK-reference this order.
    await lockSettlement(tx, orgId, [], 'edit');
    const deliveredAt = new Date();
    const claim = await tx.order.updateMany({
      where: { id, orgId, status: row.status },
      data: { status: 'DELIVERED', deliveredAt },
    });
    if (claim.count === 0) throw badRequestWithCode('Order must be READY to deliver', ORDER_CODES.NOT_READY_TO_DELIVER);

    // The acceptance-act gate runs HERE, after the claim and before anything is written. The claim
    // holds this order's row lock, so the composition cannot move between the check and the write,
    // and a throw rolls the claim back. Checking before the claim would race appendItems().
    // No-op unless the tenant turned the policy on.
    await this.acts.assertDeliverable(tx, orgId, id);
    await reconcileBonus(tx, orgId, id);

    // The warranty clock starts when the customer drives away, so stamp it here, from the terms
    // in force today. A later edit of the service's terms must not re-cover a car already handed back.
    await this.stampWarranty(tx, id, deliveredAt);
    // The studio cut freezes on the same event, for the same reason: the earning becomes real when
    // the customer drives away. Raising a service's cut tomorrow must not rewrite what a master
    // earned today (Codex B#6; rule money-config-effective-dated). Also materialises the
    // participant set so an order-level master's split is frozen, not re-read from order.masterId.
    await this.stampStudioCut(tx, orgId, id, deliveredAt);
    // Photos must never leave delivery with a NULL clock: pruning skips NULLs, so they would be
    // kept forever. Stamped after the warranty, because retention is derived from it.
    await this.photos.stampRetention(tx, orgId, id, deliveredAt);
    if (this.stock) {
      await this.stock.writeOff(tx, orgId, id, dto.materials, viewer.userId, lowStock);
    } else if (hasOverride) {
      throw badRequestWithCode('Stock accounting is off', ORDER_CODES.STOCK_ACCOUNTING_OFF);
    }

    // Capture delivery photos if provided (master-supplied before/after evidence).
    if (dto.photos) await tx.order.update({ where: { id }, data: { photos: dto.photos } });
  }

  async margin(orgId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, orgId },
      include: {
        includedWashes: washesForPay,
        items: {
          include: {
            _count: payrollExclusionCount,
            masters: { select: payParticipant },
            // The live cut is only a fallback for a NOT-yet-delivered order; a delivered item carries
            // its own stamp and must never re-read the service (editing it would move a closed margin).
            service: { select: { masterStudioCutKind: true, masterStudioCutValue: true } },
          },
        },
        materials: true,
        expenses: { select: { kind: true, userId: true, amount: true } },
      },
    });
    if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    const { total } = orderTotals(order.items, order.discountAmount);
    const revenue = total.sub(order.bonusRedeemed);
    const materialsCost = order.materials
      .reduce((s, m) => s.add(m.qty.mul(m.unitCost)), new Prisma.Decimal(0))
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    // Commission = Σ over masters of round2(Σ line-pool × share/100), where line-pool = lineTotal
    // minus the studio's cut of that line. The cut comes from the OrderItem stamp once delivered
    // (frozen at handback), and from the live Service before that (a preview of today's terms).
    const payroll = payrollWork(order.items, order.includedWashes.length);
    const items = await orderCommissionItems(this.prisma, { ...order, items: payroll.items });
    const payRows = payroll.countsForPayroll ? payRowsOf(order.expenses) : [];
    const perMaster = orderPayByMaster(items, order.masterId, payRows);
    const commission = [...perMaster.values()].reduce((s, v) => s.add(v.commission), new Prisma.Decimal(0));
    const { film, other } = nonPayExpensesOf(order.expenses);

    const margin = studioLeftOf({ total: revenue, materialsCost, pay: commission, film, other });
    return {
      revenue: revenue.toFixed(2),
      materialsCost: materialsCost.toFixed(2),
      commission: commission.toFixed(2),
      film: film.toFixed(2),
      otherExpenses: other.toFixed(2),
      mode: payRows.length > 0 ? ('manual' as const) : ('auto' as const),
      margin: margin.toFixed(2),
    };
  }

  async voidPayment(orgId: string, orderId: string, paymentId: string, reason: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const [order] = await tx.$queryRaw<Array<{ settlement: string }>>`
        SELECT settlement FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);

      // Read after the lock so a concurrent retry sees the first owner's correction.
      const payment = await tx.payment.findFirst({
        where: { id: paymentId, orgId, orderId, invoiceId: null, amount: { gt: 0 } },
      });
      if (!payment) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      if (payment.voidedAt) return payment;
      if (order.settlement !== 'IMMEDIATE') {
        throw badRequestWithCode('Company-account orders are paid via invoice', ORDER_CODES.COMPANY_ACCOUNT_PAYS_BY_INVOICE);
      }
      const owner = await tx.user.findUniqueOrThrow({ where: { id: actorId, orgId }, select: { name: true } });
      await lockSettlement(tx, orgId, [], 'edit');
      const updated = await tx.payment.update({
        where: { id: paymentId, orgId, orderId },
        data: { voidedAt: new Date(), voidReason: reason, voidedByName: owner.name },
      });
      await this.audit.record({
        orgId, userId: actorId, action: 'ORDER_PAYMENT_VOIDED', entityType: 'orders', entityId: orderId,
        metadata: {
          paymentId, amount: payment.amount.toFixed(2), method: payment.method, paidAt: payment.paidAt.toISOString(), reason,
        },
      }, tx);
      await reconcileBonus(tx, orgId, orderId);
      return updated;
    });
  }

  async addPayment(orgId: string, id: string, dto: CreatePaymentDto, actorId: string, idem?: IdempotencyRequest) {
    const replay = idem && await findReplay(this.prisma, idem);
    if (replay) return replay.result;
    const result = await this.prisma.$transaction(async (tx) => {
      // Lock the order row so concurrent payments cannot jointly exceed the total.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      const concurrentReplay = idem && await findReplay(tx, idem);
      if (concurrentReplay) return concurrentReplay.result;
      const amount = new Prisma.Decimal(dto.amount);
      const { remaining } = await cashBalance(tx, orgId, id);
      if (amount.gt(remaining)) throw badRequestWithCode('Payment exceeds remaining balance', ORDER_CODES.PAYMENT_EXCEEDS_BALANCE, {
        remaining: remaining.toFixed(2),
      });

      await lockSettlement(tx, orgId, [], 'edit');
      await tx.payment.create({ data: { orgId, orderId: id, amount, method: dto.method } });
      await reconcileBonus(tx, orgId, id);
      await this.recordTwinPayment(tx, orgId, id, actorId, [{ amount, method: dto.method }]);
      const newRemaining = remaining.sub(amount);
      const outcome = { remaining: newRemaining.toFixed(2), paid: newRemaining.isZero() };
      if (idem) await recordOutcome(tx, idem, outcome);
      return outcome;
    });
    if (idem) await pruneExpired(this.prisma, orgId);
    return result;
  }

  /**
   * The booking sheet's one press (Slava, 20.11): cash and card for the visit and, optionally, the
   * hand-back — ONE transaction under the order's row lock. A refused hand-back rolls the money back
   * with it, so the sheet never shows «оплачено» next to a car that did not leave and a blind retry is
   * not a second payment. Keyed: same order of steps as appendItems (replay before checks → lock →
   * replay under the lock → work → record in the same transaction → prune after commit).
   */
  async checkout(
    orgId: string,
    id: string,
    dto: CheckoutOrderDto,
    viewer: { role: string; userId: string },
    idem: IdempotencyRequest,
  ) {
    if (await findReplay(this.prisma, idem)) return this.getOne(orgId, id, viewer);
    const cash = new Prisma.Decimal(dto.cash ?? 0);
    const card = new Prisma.Decimal(dto.card ?? 0);
    const bonus = new Prisma.Decimal(dto.bonus ?? 0);
    const money = cash.add(card);
    if (money.isZero() && bonus.isZero() && !dto.deliver) throw badRequestWithCode('Nothing to do', ORDER_CODES.CHECKOUT_EMPTY);

    const lowStock: LowStockItem[] = [];
    const applied = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM orders WHERE id = ${id} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      // Под локом ещё раз: близнец с тем же ключом ждал этого лока и видит коммит первого.
      if (await findReplay(tx, idem)) return false;

      if (money.gt(0)) {
        const { remaining } = await cashBalance(tx, orgId, id);
        if (money.add(bonus).gt(remaining)) {
          // Report spendable amounts before any tentative debit; the request writes nothing.
          const loyalty = bonus.gt(0) ? (await getOrderLoyalty(tx, orgId, id)).loyalty : null;
          throw badRequestWithCode('Payment exceeds remaining balance', ORDER_CODES.PAYMENT_EXCEEDS_BALANCE, {
            remaining: remaining.toFixed(2), ...(loyalty && { available: loyalty.available, maxRedeemable: loyalty.maxRedeemable }),
          });
        }
      }
      // Payment and redemption both change the review, even without hand-back. All three cash
      // paths lock order → settlement → customer ledger → (when applicable) twin-payment key.
      await lockSettlement(tx, orgId, [], 'edit');
      if (bonus.gt(0)) await redeemBonus(tx, orgId, id, bonus, viewer.userId);
      if (cash.gt(0)) await tx.payment.create({ data: { orgId, orderId: id, amount: cash, method: 'CASH' } });
      if (card.gt(0)) await tx.payment.create({ data: { orgId, orderId: id, amount: card, method: 'CARD' } });
      if (dto.deliver) await this.deliverInTx(tx, orgId, id, {}, viewer, lowStock);
      else await reconcileBonus(tx, orgId, id);
      // All payment paths take the vehicle's twin-payment lock after the customer's ledger lock.
      if (money.gt(0)) {
        await this.recordTwinPayment(tx, orgId, id, viewer.userId, [
          ...(cash.gt(0) ? [{ amount: cash, method: 'CASH' }] : []),
          ...(card.gt(0) ? [{ amount: card, method: 'CARD' }] : []),
        ]);
      }
      await recordOutcome(tx, idem, { delivered: dto.deliver });
      return true;
    });
    if (applied) {
      if (this.stock) void this.notifications?.notifyLowStock(orgId, lowStock);
      await pruneExpired(this.prisma, orgId);
    }
    return this.getOne(orgId, id, viewer);
  }

  /**
   * Оплата легла при живом оплаченном близнеце (`paidTwinsOf`) — след в журнале. Это не отказ: админ видел
   * предупреждение и подтвердил «другая работа», либо экран был открыт раньше, чем близнеца оплатили. По этому
   * следу недельная проверка зарплаты покажет кандидатов в двойники, а правка базы найдёт их без аудита вручную.
   */
  private async recordTwinPayment(
    tx: Prisma.TransactionClient,
    orgId: string,
    orderId: string,
    actorId: string,
    payments: Array<{ amount: Prisma.Decimal; method: string }>,
  ): Promise<void> {
    const { vehicleId } = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { vehicleId: true } });
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${paymentTwinLockKey(orgId, vehicleId)}))`;
    // Read AFTER the lock: a concurrent payment for the same car has committed by now and is visible.
    const twins = await paidTwinsOf(tx, orgId, orderId);
    if (twins.length === 0) return;
    await this.audit.record(
      {
        orgId,
        userId: actorId,
        action: 'ORDER_PAYMENT_TWIN',
        entityType: 'orders',
        entityId: orderId,
        metadata: {
          payments: payments.map((p) => ({ amount: p.amount.toFixed(2), method: p.method })),
          twins: twins.map((t) => ({ id: t.id, day: t.day, paid: t.paid })),
        },
      },
      tx,
    );
  }

  /** Replace the full participant set of one item (shares must sum to 100). Recomputes the projection. */
  async setItemMasters(
    orgId: string,
    orderId: string,
    itemId: string,
    masters: Array<{ userId: string; sharePct: number }>,
    viewer: { role: string; userId: string },
  ) {
    await this.loadEditable(orgId, orderId); // throws if delivered/not found
    const item = await this.prisma.orderItem.findFirst({ where: { id: itemId, orderId } });
    if (!item) throw notFoundWithCode('Item not found', ORDER_CODES.ITEM_NOT_FOUND);

    const ids = masters.map((m) => m.userId);
    if (new Set(ids).size !== ids.length) throw badRequestWithCode('Duplicate master in participants', ORDER_CODES.DUPLICATE_PARTICIPANT);
    const sum = masters.reduce((s, m) => s.add(new Prisma.Decimal(m.sharePct)), new Prisma.Decimal(0));
    if (!sum.equals(100)) throw badRequestWithCode('Shares must sum to 100', ORDER_CODES.SHARES_NOT_100);
    await this.assertMastersActive(orgId, ids); // fresh selection → active MASTERs only

    await this.prisma.$transaction(async (tx) => {
      // Lock the order row and re-check it isn't delivered inside the tx: the loadEditable() freeze
      // check above is unlocked, so a concurrent deliver() could finalize/freeze the order between
      // that check and this write (READ COMMITTED) and get an item's participants silently reassigned.
      const locked = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      if (locked[0].status === 'DELIVERED') throw badRequestWithCode('Delivered orders are frozen', ORDER_CODES.DELIVERED_FROZEN);
      await lockPaidOrderReview(tx, orgId, orderId);
      await tx.orderItemMaster.deleteMany({ where: { orderItemId: itemId } });
      // Sequential creates (not createMany) keep audit metadata order; createdAt is the shared tx timestamp — not a tie-break.
      for (const m of masters) {
        await tx.orderItemMaster.create({
          data: { orgId, orderItemId: itemId, userId: m.userId, sharePct: new Prisma.Decimal(m.sharePct) },
        });
      }
      await recomputeItemMaster(tx, itemId);
      await this.audit.record(
        {
          orgId,
          userId: viewer.userId,
          action: 'ORDER_ITEM_MASTERS_SET',
          entityType: 'order_items',
          entityId: itemId,
          metadata: { masters: masters.map((m) => ({ userId: m.userId, sharePct: m.sharePct })) },
        },
        tx,
      );
    });
    return this.getOne(orgId, orderId, viewer);
  }

  /** Legacy single-master assignment: now a 100%-share participant set. */
  async assignItemMaster(
    orgId: string,
    orderId: string,
    itemId: string,
    masterId: string,
    viewer: { role: string; userId: string },
  ) {
    return this.setItemMasters(orgId, orderId, itemId, [{ userId: masterId, sharePct: 100 }], viewer);
  }

  /**
   * «Расходы» заказа (спека 2026-11-19): строки, авторасчёт мастерам для подсказки, «осталось студии» и
   * заперт ли заказ сведённым периодом. Только OWNER — это зарплаты людей.
   */
  async getExpenses(orgId: string, orderId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const order = await db.order.findFirst({ where: { id: orderId, orgId }, include: ORDER_FOR_EXPENSES });
    if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
    const payroll = payrollWork(order.items, order.includedWashes.length);
    const items = await orderCommissionItems(db, { ...order, items: payroll.items });
    const auto = orderPayByMaster(items, order.masterId, []);
    const storedPayRows = payRowsOf(order.expenses);
    const payRows = payroll.countsForPayroll ? storedPayRows : [];
    const pay = [...orderPayByMaster(items, order.masterId, payRows).values()]
      .reduce((a, v) => a.add(v.commission), new Prisma.Decimal(0));
    const { film, other } = nonPayExpensesOf(order.expenses);
    const { total } = orderTotals(order.items, order.discountAmount);
    const revenue = total.sub(order.bonusRedeemed);
    const materialsCost = order.materials
      .reduce((a, m) => a.add(m.qty.mul(m.unitCost)), new Prisma.Decimal(0))
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const ids = [...new Set([...auto.keys(), ...storedPayRows.map((r) => r.userId)])];
    const names = new Map(
      (await db.user.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]),
    );
    return {
      orderId: order.id,
      status: order.status,
      countsForPayroll: payroll.countsForPayroll,
      mode: payRows.length > 0 ? ('manual' as const) : ('auto' as const),
      rows: order.expenses.map((e) => ({
        id: e.id,
        kind: e.kind,
        userId: e.userId,
        userName: e.userId ? (names.get(e.userId) ?? '') : null,
        amount: e.amount.toFixed(2),
        note: e.note,
      })),
      auto: [...auto.entries()].map(([userId, v]) => ({ userId, name: names.get(userId) ?? '', amount: v.commission.toFixed(2) })),
      total: revenue.toFixed(2),
      materialsCost: materialsCost.toFixed(2),
      pay: pay.toFixed(2),
      film: film.toFixed(2),
      otherExpenses: other.toFixed(2),
      studioLeft: studioLeftOf({ total: revenue, materialsCost, pay, film, other }).toFixed(2),
      locked: await this.expensesPeriodClosed(db, orgId, order.status, order.deliveredAt),
    };
  }

  /**
   * A delivered order whose delivery date lies inside ANY closed pay period is frozen for «Расходы»:
   * its PAY rows are someone's settled pay, and «осталось студии» feeds the administrator's percent.
   */
  private async expensesPeriodClosed(
    db: Prisma.TransactionClient | PrismaService,
    orgId: string,
    status: OrderStatus,
    deliveredAt: Date | null,
  ): Promise<boolean> {
    if (status !== 'DELIVERED' || !deliveredAt) return false;
    const hit = await db.payout.findFirst({
      where: { orgId, periodStart: { lte: deliveredAt }, periodEnd: { gte: deliveredAt } },
      select: { id: true },
    });
    return hit != null;
  }

  /**
   * Replace an order's «Расходы» wholesale. Locking order matters and mirrors payroll:
   * 1. `FOR UPDATE` the order row (serialises two owners editing the same order);
   * 2. re-read the order AFTER the lock (CLAUDE.md «читать состояние ПОСЛЕ захвата»);
   * 3. the per-user advisory locks `${orgId}:${userId}` that `PayoutService.close` takes — for everyone
   *    whose pay this edit can move (automatic participants ∪ old PAY ∪ new PAY), in sorted order;
   * 4. only then check that no closed period covers the delivery date.
   * A close racing this edit therefore either ran first (and the edit is refused) or runs after
   * (and counts the new rows) — never half of each.
   */
  async setExpenses(orgId: string, orderId: string, authorId: string, { rows, expectedRowIds }: SetOrderExpensesDto) {
    for (const r of rows) {
      if (r.kind === 'PAY' && !r.userId) throw badRequestWithCode('Choose who is paid', ORDER_CODES.EXPENSE_PAY_NEEDS_USER);
      if (r.kind !== 'PAY' && r.userId) throw badRequestWithCode('Only a salary row names a person', ORDER_CODES.EXPENSE_USER_ON_NON_PAY);
    }
    const payIds = rows.filter((r) => r.kind === 'PAY').map((r) => r.userId!);
    if (new Set(payIds).size !== payIds.length) {
      throw badRequestWithCode('One salary row per person', ORDER_CODES.EXPENSE_DUPLICATE_PAY);
    }

    return this.prisma.$transaction(async (tx) => {
      // NO KEY UPDATE, not UPDATE: it still serialises two edits of this order's «Расходы», but does not
      // block the FK check (KEY SHARE) of a payroll adjustment pointing at this order — which holds the
      // same per-user advisory lock we take next. With FOR UPDATE the two wait on each other (deadlock).
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM orders WHERE id = ${orderId} AND org_id = ${orgId} FOR NO KEY UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      const order = await tx.order.findFirst({ where: { id: orderId, orgId }, include: ORDER_FOR_EXPENSES });
      if (!order) throw notFoundWithCode('Not Found', ORDER_CODES.NOT_FOUND);
      // Each replacement creates fresh expense IDs. Compare sets, since display order is irrelevant.
      const expected = new Set(expectedRowIds);
      if (expected.size !== order.expenses.length || order.expenses.some((row) => !expected.has(row.id))) {
        throw conflictWithCode('Order expenses have changed', ORDER_CODES.EXPENSES_CHANGED);
      }

      if (payIds.length > 0) {
        const found = await tx.user.count({ where: { orgId, id: { in: payIds } } });
        if (found !== payIds.length) throw notFoundWithCode('Unknown staff member', ORDER_CODES.EXPENSE_USER_NOT_FOUND);
      }

      const affected = new Set<string>([
        ...orderPayByMaster(commissionItemsOf(order), order.masterId, []).keys(),
        ...payRowsOf(order.expenses).map((r) => r.userId),
        ...payIds,
      ]);
      // EXCLUSIVE org lock first (closes take it shared, also first) — see PayoutService.close.
      await lockSettlement(tx, orgId, [...affected], 'edit');
      if (await this.expensesPeriodClosed(tx, orgId, order.status, order.deliveredAt)) {
        throw conflictWithCode('The pay period of this order is already closed', ORDER_CODES.EXPENSES_PERIOD_CLOSED);
      }

      await tx.orderExpense.deleteMany({ where: { orderId } });
      if (rows.length > 0) {
        await tx.orderExpense.createMany({
          data: rows.map((r) => ({
            orgId,
            orderId,
            kind: r.kind,
            userId: r.kind === 'PAY' ? r.userId! : null,
            amount: new Prisma.Decimal(r.amount),
            note: r.note ?? null,
            createdById: authorId,
          })),
        });
      }
      return this.getExpenses(orgId, orderId, tx);
    });
  }
}
