import { BadRequestException, Injectable } from '@nestjs/common';
import { IncludedWashStage, OrderStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { vehicleTitle } from '../vehicles/vehicle-title';
import { monthBounds, weekBounds } from '../common/month';
import { payrollOrderChecks } from './payroll-order-checks';
import { employeeReviews, pendingReviews } from '../payroll/payroll-reviews';
import { BranchesService } from '../branches/branches.service';
import { orderTotals } from '../orders/order-math';
import { masterCanAccess } from '../orders/order-access';
import { ACTIVE_PAYMENT } from '../orders/active-payment';
import { avgCheck, ExpenseForPay, nonPayExpensesOf, orderPayByMaster, orderPayLinesByMaster, parseRange, participantsOf, payRowsOf, studioLeftOf, worksByMaster } from './report-math';
import { accrualDiffersFromPayout, isCalendarMonth, payrollBasis, statementReason, StatementPayout } from './payroll-statement';
import { commissionItemsOf, payParticipant, washesForPay } from '../orders/item-attribution';
import { countedItem, countedOrder, payrollExclusionCount, payrollWork } from '../orders/payroll-work';
import {
  nextYearVerdict,
  patentRunway,
  projectClose,
  psnLimitForYear,
  retroactiveBreach,
  vatThresholdForIncomeYear,
} from './tax-math';
import { taxYearOf, yearRangeUtc, zonedDateString } from './zoned-year';
import { badRequestWithCode, notFoundWithCode } from '../common/coded-exception';
import { REPORT_CODES } from './report-error-codes';
import { AdminOrderBase, adminStudioShare, shiftCounts, studioPercentage } from './admin-work';
import { COUNTER_DISCOUNT, CounterDiscountHistory } from '../audit/audit.service';
import { DiscountLogQueryDto } from './dto/discount-log-query.dto';

const ORDER_FOR_REPORT = {
  includedWashes: washesForPay,
  // `include` returns all scalar item fields (incl. the masterStudioCut* delivery stamp); the nested
  // `service` select is the live-cut fallback for a not-yet-delivered line.
  items: {
    orderBy: { id: 'asc' },
    include: {
      _count: payrollExclusionCount,
      masters: { select: payParticipant },
      service: { select: { masterStudioCutKind: true, masterStudioCutValue: true } },
    },
  },
  materials: true,
  expenses: { select: { kind: true, userId: true, amount: true } },
} satisfies Prisma.OrderInclude;

/** What every payroll reader loads of an order's «Расходы»: kind, payee, sum. */
const EXPENSES_FOR_PAY = { select: { kind: true, userId: true, amount: true } } as const;

interface PayrollViewOptions {
  viewerRole: Role;
  shifts?: number;
  ownerDetail?: boolean;
}

interface PayrollCalculationOptions {
  client?: Prisma.TransactionClient;
  includeSettled?: boolean;
  detailUserId?: string;
  userId?: string;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
  ) {}

  async discountLog(orgId: string, { cursor, limit = 50 }: DiscountLogQueryDto) {
    const where: Prisma.ActivityLogWhereInput = { orgId, entityType: 'orders', action: COUNTER_DISCOUNT };
    if (cursor !== undefined) {
      const last = await this.prisma.activityLog.findFirst({ where: { ...where, id: cursor }, select: { createdAt: true } });
      if (!last) throw new BadRequestException('Неизвестная страница журнала');
      where.OR = [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: cursor } }];
    }
    const events = await this.prisma.activityLog.findMany({
      where, take: limit + 1, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, createdAt: true, entityId: true, metadata: true },
    });
    const page = events.slice(0, limit);
    const orderIds = [...new Set(page.map(event => event.entityId).filter(id => id !== null))];
    const orders = orderIds.length ? await this.prisma.order.findMany({
      where: { orgId, id: { in: orderIds } }, select: { id: true },
    }) : [];
    const existingOrderIds = new Set(orders.map(order => order.id));
    const rows = page.map(({ id, createdAt, entityId, metadata }) => {
      const { authorName, clientName, fromAmount, toAmount, fromPct, toPct, reason } = metadata as CounterDiscountHistory;
      return {
        id, at: createdAt.toISOString(), orderId: entityId!, orderExists: entityId !== null && existingOrderIds.has(entityId),
        authorName, clientName, fromAmount, toAmount, fromPct, toPct, reason,
      };
    });
    return { rows, ...(events.length > limit && { nextCursor: rows[rows.length - 1].id }) };
  }

  /** Every master id referenced by a set of orders: order-level, per-item, and item participants. */
  private gatherMasterIds(
    orders: Array<{
      masterId: string | null;
      items: Array<{ masterId: string | null; masters: Array<{ userId: string }> }>;
      includedWashes: Array<{ masterId: string; paySnapshot: object | null }>;
      expenses?: ExpenseForPay[];
    }>,
  ): Set<string> {
    const ids = new Set<string>();
    for (const o of orders) {
      if (o.masterId) ids.add(o.masterId);
      for (const wash of o.includedWashes) {
        if (wash.paySnapshot) ids.add(wash.masterId);
      }
      // A «Зарплата» row may name someone who is on no line of the order — he is still paid by it.
      for (const r of payRowsOf(o.expenses ?? [])) ids.add(r.userId);
      for (const it of o.items) {
        if (it.masterId) ids.add(it.masterId);
        for (const p of it.masters) ids.add(p.userId);
      }
    }
    return ids;
  }

  async dashboard(orgId: string, from: string, to: string, branchId?: string) {
    const { start, end } = parseRange(from, to);
    await this.branches.assertQueryAllowed(orgId, branchId);
    // Every figure below (revenue, margin, byService, byMaster) is derived from this one read, so
    // scoping it here scopes the whole dashboard to the branch.
    const orders = await this.prisma.order.findMany({
      where: { orgId, status: 'DELIVERED', deliveredAt: { gte: start, lte: end }, ...(branchId ? { branchId } : {}) },
      include: ORDER_FOR_REPORT,
    });

    // Resolve the name of every effective master (item.masterId ?? order.masterId) referenced, for byMaster.
    const masterIds = this.gatherMasterIds(orders);
    const masters = await this.prisma.user.findMany({ where: { id: { in: [...masterIds] } }, select: { id: true, name: true } });
    const masterInfo = new Map(masters.map((m) => [m.id, m]));

    let revenue = new Prisma.Decimal(0);
    let materialsCost = new Prisma.Decimal(0);
    let commission = new Prisma.Decimal(0);
    let film = new Prisma.Decimal(0);
    let other = new Prisma.Decimal(0);
    const byServiceMap = new Map<string, { serviceId: string; qty: number; revenue: Prisma.Decimal }>();
    const byMasterMap = new Map<string, { masterId: string; orderCount: number; worksTotal: Prisma.Decimal; commission: Prisma.Decimal }>();

    for (const order of orders) {
      const { total } = orderTotals(order.items, order.discountAmount);
      const orderMaterialsCost = order.materials
        .reduce((s, m) => s.add(m.qty.mul(m.unitCost)), new Prisma.Decimal(0))
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      revenue = revenue.add(total.sub(order.bonusRedeemed));
      materialsCost = materialsCost.add(orderMaterialsCost);

      // Commission split by each item's effective master, rounded per (order, master) group. The studio
      // cut comes from the delivery stamp (these are DELIVERED orders), with the live service as a
      // type-safety fallback for the nullable stamp columns.
      const payroll = payrollWork(order.items, order.includedWashes.length);
      const perMaster = orderPayByMaster(commissionItemsOf({ ...order, items: payroll.items }), order.masterId,
        payroll.countsForPayroll ? payRowsOf(order.expenses) : []);
      if (payroll.items.length !== order.items.length) {
        // Work and order counts still describe the billed jobs and their actual assignees.
        for (const [id, works] of worksByMaster(commissionItemsOf(order), order.masterId)) {
          perMaster.set(id, { works, commission: perMaster.get(id)?.commission ?? new Prisma.Decimal(0) });
        }
      }
      const extra = nonPayExpensesOf(order.expenses);
      film = film.add(extra.film);
      other = other.add(extra.other);
      for (const [masterId, v] of perMaster) {
        commission = commission.add(v.commission);
        const e = byMasterMap.get(masterId) ?? { masterId, orderCount: 0, worksTotal: new Prisma.Decimal(0), commission: new Prisma.Decimal(0) };
        e.orderCount += 1;
        e.worksTotal = e.worksTotal.add(v.works);
        e.commission = e.commission.add(v.commission);
        byMasterMap.set(masterId, e);
      }

      for (const it of order.items) {
        const e = byServiceMap.get(it.serviceId) ?? { serviceId: it.serviceId, qty: 0, revenue: new Prisma.Decimal(0) };
        e.qty += it.qty;
        e.revenue = e.revenue.add(it.price.mul(it.qty));
        byServiceMap.set(it.serviceId, e);
      }
    }
    // «Осталось студии» за период — та же арифметика, что у заказа (`studioLeftOf`), сложенная по заказам.
    const margin = revenue.sub(materialsCost).sub(commission).sub(film).sub(other);

    // Resolve service names in one query.
    const serviceIds = [...byServiceMap.keys()];
    const services = await this.prisma.service.findMany({ where: { id: { in: serviceIds } }, select: { id: true, name: true } });
    const nameById = new Map(services.map((s) => [s.id, s.name]));

    // Post loading: booked minutes per post from slot-holding bookings in the window.
    const bookings = await this.prisma.booking.findMany({
      where: { orgId, status: { in: ['CONFIRMED', 'ARRIVED'] }, startsAt: { gte: start, lte: end }, postId: { not: null } },
      select: { postId: true, startsAt: true, endsAt: true },
    });
    const postMinutes = new Map<string, number>();
    for (const b of bookings) {
      if (!b.postId || !b.startsAt || !b.endsAt) continue;
      const mins = Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60000);
      postMinutes.set(b.postId, (postMinutes.get(b.postId) ?? 0) + mins);
    }
    const posts = await this.prisma.post.findMany({ where: { orgId }, select: { id: true, name: true } });

    return {
      orderCount: orders.length,
      revenue: revenue.toFixed(2),
      avgCheck: avgCheck(revenue, orders.length).toFixed(2),
      materialsCost: materialsCost.toFixed(2),
      commission: commission.toFixed(2),
      film: film.toFixed(2),
      otherExpenses: other.toFixed(2),
      margin: margin.toFixed(2),
      byService: [...byServiceMap.values()]
        .map((e) => ({ serviceId: e.serviceId, name: nameById.get(e.serviceId) ?? '', qty: e.qty, revenue: e.revenue.toFixed(2) }))
        .sort((a, b) => Number(b.revenue) - Number(a.revenue)),
      byMaster: [...byMasterMap.values()].map((e) => ({ masterId: e.masterId, name: masterInfo.get(e.masterId)?.name ?? '', orderCount: e.orderCount, worksTotal: e.worksTotal.toFixed(2), commission: e.commission.toFixed(2) })),
      postLoading: posts.map((p) => ({ postId: p.id, name: p.name, bookedMinutes: postMinutes.get(p.id) ?? 0 })),
    };
  }

  /**
   * КОМУ МЫ СЧИТАЕМ ДОЛЖНЫМИ. Заказы с немедленным расчётом, где работа закрыта, а платежи не покрыли
   * итог.
   *
   * «Работа закрыта» — это `READY` И `DELIVERED`, а не одна выдача. Прежде отчёт ждал нажатия
   * «Выдана», и до него студия не видела денег, которые ей должны: машина готова, клиент уехал,
   * деньги обещал завтра — а в отчёте пусто. Владелец жаловался ровно на это.
   *
   * `NEW` и `IN_PROGRESS` сюда не попадают намеренно: там ещё никто никому не должен. Цифра, в
   * которую падает каждая въехавшая машина, — это выручка в работе, а не долг, и звонить по ней
   * некому.
   *
   * `COMPANY_ACCOUNT` не попадает ни в каком статусе: у такого заказа платежей нет вовсе, деньги
   * идут по счёту, и остаток у него равен полной сумме всегда.
   */
  async debtors(orgId: string) {
    const orders = await this.prisma.order.findMany({
      where: { orgId, status: { in: ['READY', 'DELIVERED'] }, settlement: 'IMMEDIATE' },
      include: { items: true, payments: { where: ACTIVE_PAYMENT }, client: { select: { name: true } } },
      // ГОТОВЫЕ НАВЕРХУ, и это сказано вслух, а не оставлено на умолчание базы. У `READY`
      // `deliveredAt` пуст, а Postgres в `ORDER BY … DESC` кладёт `NULL` первыми — порядок вышел бы
      // правильный сам собой, но в денежном отчёте полагаться на такое нельзя. Машина, стоящая в
      // цеху прямо сейчас, — та, с которой и спрашивать.
      orderBy: { deliveredAt: { sort: 'desc', nulls: 'first' } },
    });
    // `clientId` rides along, and it is not decoration: the client screen has to ask «does THIS person
    // owe us anything», and answering that by matching on `clientName` would fuse two Ивановых into one
    // debtor and hand the studio a number about nobody. A name is not an identity.
    const result: Array<{
      orderId: string;
      clientId: string;
      clientName: string;
      status: OrderStatus;
      total: string;
      paid: string;
      bonusRedeemed?: string;
      remaining: string;
    }> = [];
    for (const order of orders) {
      const { total } = orderTotals(order.items, order.discountAmount);
      const paid = order.payments.reduce((s, p) => s.add(p.amount), new Prisma.Decimal(0));
      const remaining = total.sub(paid).sub(order.bonusRedeemed);
      if (remaining.gt(0)) {
        result.push({
          orderId: order.id,
          clientId: order.clientId,
          clientName: order.client.name,
          status: order.status,
          total: total.toFixed(2),
          paid: paid.toFixed(2),
          ...(order.bonusRedeemed.gt(0) && { bonusRedeemed: order.bonusRedeemed.toFixed(2) }),
          remaining: remaining.toFixed(2),
        });
      }
    }
    return result;
  }

  /**
   * Ghost-order alert: orders that never reached DELIVERED and have been open longer than `days`.
   * These sit outside every financial report (all of which filter status=DELIVERED), so a forgotten
   * or abandoned order silently hides revenue and consumed materials until someone looks here.
   */
  async stuckOrders(orgId: string, days: number) {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60_000);
    const orders = await this.prisma.order.findMany({
      where: { orgId, status: { not: 'DELIVERED' }, createdAt: { lt: cutoff } },
      include: { items: true, client: { select: { name: true } }, master: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const now = Date.now();
    return orders.map((o) => ({
      orderId: o.id,
      status: o.status,
      createdAt: o.createdAt.toISOString(),
      ageDays: Math.floor((now - o.createdAt.getTime()) / (24 * 60 * 60_000)),
      clientName: o.client.name,
      masterName: o.master?.name ?? null,
      total: orderTotals(o.items, o.discountAmount).total.toFixed(2),
    }));
  }

  /**
   * Enriched per-master payroll. Commission is the studio-cut pool payout: for each delivered line the
   * studio takes its cut (from the OrderItem stamp, else the live Service), and the remaining pool splits
   * by each participant's share — rounded once per (order, master). No per-master percentage is involved.
   * `components[]` is advisory UI metadata, NOT an enforcement gate. Salary contributes when
   * salaryUnit=PER_PERIOD (flat) or PER_SHIFT (rate × shiftsByUser[userId], defaulting to 0 shifts when
   * not supplied — e.g. the live report window). Adjustments summed while unsettled (payoutId null).
   */
  async payroll(orgId: string, from: string, to: string) {
    const { start, end } = parseRange(from, to);
    return this.computePayrollRows(orgId, start, end);
  }

  async payrollStatement(orgId: string, from: string, to: string) {
    const { start, end } = parseRange(from, to);
    const calendarMonth = isCalendarMonth(start, end);
    // A concurrent close stamps its adjustments in the same commit as its payout. Read both
    // on one snapshot so no advance disappears between the two queries.
    return this.prisma.$transaction(async (client) => {
      const payouts = await client.payout.findMany({
        where: { orgId, periodStart: { lte: end }, periodEnd: { gte: start } },
        select: { userId: true, periodStart: true, periodEnd: true, accrued: true, paid: true, shiftsCount: true },
      });
      const byUser = new Map<string, StatementPayout[]>();
      for (const payout of payouts) {
        const group = byUser.get(payout.userId) ?? [];
        group.push(payout);
        byUser.set(payout.userId, group);
      }
      const exact = new Map<string, StatementPayout>();
      for (const [id, group] of byUser) {
        if (payrollBasis(group, start, end) === 'payout') exact.set(id, group[0]);
      }
      const accruals = await this.payrollAccruals(orgId, start, end, new Map(), { client, statement: { exact } });
      const reviewCounts = new Map<string, number>();
      for (const review of await pendingReviews(client, orgId, start, end)) {
        for (const id of review.affected) reviewCounts.set(id, (reviewCounts.get(id) ?? 0) + 1);
      }
      const rows = accruals.filter(({ row, active, hasActivity }) =>
        active || hasActivity || byUser.has(row.masterId) || reviewCounts.has(row.masterId)
        || (calendarMonth && row.salaryUnit === 'PER_PERIOD' && new Prisma.Decimal(row.salary).gt(0)))
        .map(({ row, active, serviceCount, advanceInPeriod }) => {
          const userId = row.masterId;
          const payout = exact.get(userId);
          const basis = payout ? 'payout' : byUser.has(userId) ? 'split' : 'live';
          const reason = statementReason(basis, row, calendarMonth);
          const remaining = payout ? Prisma.Decimal.max(0, payout.accrued.sub(payout.paid)).toFixed(2)
            : reason ? null : Prisma.Decimal.max(0, row.net).toFixed(2);
          return {
            userId, name: row.name, active, serviceCount, worksTotal: row.worksTotal, reviewCount: reviewCounts.get(userId) ?? 0,
            shiftsCount: payout || row.trackedShifts ? row.shiftsCount : null,
            earned: reason ? null : row.earned, advance: advanceInPeriod,
            paid: basis === 'split' ? null : payout?.paid.toFixed(2) ?? '0.00', remaining, reason, basis,
            accrualDiffersFromPayout: accrualDiffersFromPayout(payout, row.net),
          };
        });
      return { rows };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async payrollStatementDetail(orgId: string, userId: string, from: string, to: string) {
    const { start, end } = parseRange(from, to);
    return this.prisma.$transaction(async (client) => {
      const report = await this.payrollForRange(orgId, userId, start, end, { viewerRole: 'OWNER', ownerDetail: true }, client);
      const reason = statementReason(report.basis, report, isCalendarMonth(start, end));
      const { name, lines, adjustments, settledPayouts, commission, studioShare, bonus, outsource, penalty } = report;
      const reviews = await employeeReviews(client, orgId, userId, await pendingReviews(client, orgId, start, end));
      return {
        name, lines, adjustments, settledPayouts, commission, reviews, salary: reason ? null : report.salary,
        studioShare, bonus, outsource, penalty, reason, accrualDiffersFromPayout: report.accrualDiffersFromPayout,
        ...('adminWork' in report && { adminWork: report.adminWork }),
      };
    }, { isolationLevel: 'RepeatableRead' });
  }

  /**
   * Опции существуют ради двух вызывающих, и обе — про то, чтобы деньги считались один раз и честно.
   *
   * `client` — транзакция вместо общего подключения. Закрытие свода обязано считать УЖЕ ПОД своим
   * advisory-локом: пока расчёт шёл до лока, аванс, заведённый параллельно, успевал не попасть в
   * сумму и попасть в пометку — то есть помечался выплаченным, не будучи выплачен. Лок в записи
   * корректировки помогал бы только если считающий его уже держит.
   *
   * `includeSettled` — считать и уже сведённые корректировки. Нужно ровно одному вопросу: «выросло
   * ли начисление ПОСЛЕ сведения месяца». Сравнивать свод с обычным пересчётом нельзя — тот сведённые
   * корректировки исключает, поэтому разошёлся бы на каждый аванс и кричал бы о новой работе там,
   * где её не было. Сравнивать надо сопоставимое.
   */
  async computePayrollRows(
    orgId: string,
    start: Date,
    end: Date,
    shiftsByUser: Map<string, number> = new Map(),
    opts: PayrollCalculationOptions = {},
  ) {
    return (await this.payrollAccruals(orgId, start, end, shiftsByUser, opts)).map(({ row }) => row);
  }

  private async payrollAccruals(
    orgId: string, start: Date, end: Date, shiftsByUser: Map<string, number>,
    opts: PayrollCalculationOptions & { statement?: { exact: ReadonlyMap<string, StatementPayout> } },
  ) {
    const db = opts.client ?? this.prisma;
    const { statement } = opts;
    const orders = await db.order.findMany({
      where: { orgId, status: 'DELIVERED', deliveredAt: { gte: start, lte: end }, ...countedOrder },
      orderBy: [{ deliveredAt: 'asc' }, { id: 'asc' }],
      // The stamp columns + live-service fallback feed the studio-cut pool; serviceId identifies the line.
      include: {
        includedWashes: washesForPay,
        items: {
          where: countedItem,
          orderBy: { id: 'asc' },
          select: {
            price: true,
            qty: true,
            masterId: true,
            serviceId: true,
            masterStudioCutKind: true,
            masterStudioCutValue: true,
            masters: { select: payParticipant },
            service: { select: { masterStudioCutKind: true, masterStudioCutValue: true } },
          },
        },
        expenses: EXPENSES_FOR_PAY,
        adminIntake: { select: { adminId: true } },
        materials: { select: { qty: true, unitCost: true } },
      },
    });
    const orderMasterIds = this.gatherMasterIds(orders);

    // Adjustments in the window, grouped by user. Only unsettled (payoutId=null) by default: once
    // Milestone C stamps payoutId on settled adjustments they must not be re-counted in overlapping
    // report windows (spec §5 — adjustments без payoutId попадают в ближайший OPEN-свод).
    // `includeSettled` снимает этот фильтр — см. док метода, это сравнение со сводом, а не отчёт.
    const adjustments = await db.payrollAdjustment.findMany({
      where: { orgId, ...(opts.includeSettled || statement ? {} : { payoutId: null }), createdAt: { gte: start, lte: end } },
      select: { userId: true, type: true, amount: true, payoutId: true },
    });
    const zeroAdj = () => ({ bonus: new Prisma.Decimal(0), advance: new Prisma.Decimal(0), penalty: new Prisma.Decimal(0), outsource: new Prisma.Decimal(0) });
    const adjByUser = new Map<string, ReturnType<typeof zeroAdj>>();
    const advancesInPeriod = new Map<string, Prisma.Decimal>();
    for (const a of adjustments) {
      if (statement) {
        // Money actually handed out on these dates remains visible even in a split window.
        if (a.type === 'ADVANCE') advancesInPeriod.set(a.userId, a.amount.add(advancesInPeriod.get(a.userId) ?? 0));
        // The payroll calculation itself uses the card's basis, including settled deductions
        // only for an exact payout. The informational advance column never enters net again.
        if (a.payoutId !== null && !statement.exact.has(a.userId)) continue;
      }
      const e = adjByUser.get(a.userId) ?? zeroAdj();
      if (a.type === 'BONUS') e.bonus = e.bonus.add(a.amount);
      else if (a.type === 'ADVANCE') e.advance = e.advance.add(a.amount);
      else if (a.type === 'PENALTY') e.penalty = e.penalty.add(a.amount);
      else if (a.type === 'OUTSOURCE') e.outsource = e.outsource.add(a.amount);
      adjByUser.set(a.userId, e);
    }

    // Profiles (org-wide): PER_PERIOD salary + advisory components.
    /**
     * Условия оплаты, ДЕЙСТВОВАВШИЕ В ЭТОМ ОКНЕ, а не сегодняшние.
     *
     * Берётся последняя версия, начавшаяся не позже начала окна. Пока условия были одной живой
     * строкой, оклад, поднятый первого августа, немедленно менял ещё не сведённый июль — и свести
     * июль значило бы выплатить не то, что было заработано. Закон проекта: денежный конфиг есть
     * снимок, а не текущее значение.
     *
     * Период, НАЧАВШИЙСЯ до смены условий и кончившийся после неё, считается по условиям, которые
     * действовали в его начале. Месячные окна через границу версий не ходят вовсе (`effectiveFrom`
     * — всегда первое число), так что это касается только сводов с явными датами.
     */
    const versions = await db.payrollProfile.findMany({
      where: { orgId, effectiveFrom: { lte: start } },
      orderBy: { effectiveFrom: 'asc' },
      select: { userId: true, salary: true, salaryUnit: true, components: true, studioProfitPct: true, effectiveFrom: true },
    });
    // Отсортировано по возрастанию ⇒ последняя запись в Map и есть действовавшая.
    const profByUser = new Map(versions.map((p) => [p.userId, p]));
    const profiles = [...profByUser.values()];
    // A configured salary belongs in the universe — even a PER_SHIFT profile, whose currency
    // contribution is 0 here but whose salaryUnit the UI still needs to surface. components[] is
    // advisory UI metadata only, not an enforcement gate (see method doc).
    const salariedIds = profiles.filter((p) => p.salary != null).map((p) => p.userId);

    // Universe membership only: a master PAID FOR this window (period overlaps [start,end]) must surface
    // as a row even with no earnings/adjustments/salary here — hence a net-0 row. This widens `universe`
    // but does NOT determine the paidUntil VALUE (that is global, computed below).
    const paidInWindow = statement ? [] : await db.payout.findMany({
      where: { orgId, status: 'PAID', periodStart: { lte: end }, periodEnd: { gte: start } },
      select: { userId: true },
    });

    // Universe = order masters ∪ adjustment users ∪ salaried-profile users ∪ paid-in-window users.
    // Тот, кто получает процент от «осталось студии» (администратор), — в своде, даже без единой работы.
    const studioShareIds = profiles.filter((p) => p.studioProfitPct != null).map((p) => p.userId);
    const universe = new Set<string>([
      ...(opts.userId ? [opts.userId] : []),
      ...orderMasterIds,
      ...adjByUser.keys(),
      ...salariedIds,
      ...studioShareIds,
      ...paidInWindow.map((p) => p.userId),
    ]);

    // paidUntil is a standing fact: the end of the contiguous-from-earliest run of PAID periods for this
    // master, across ALL time (never null just because a different month is viewed). Computed over the
    // FINAL universe.
    const paidRows = statement ? [] : await db.payout.findMany({
      where: { orgId, status: 'PAID', userId: { in: [...universe] } },
      select: { userId: true, periodStart: true, periodEnd: true },
    });
    // paidUntil = end of the contiguous-from-earliest run of PAID periods (stops at the first gap),
    // so a paid-but-with-an-unpaid-gap-before-it period does NOT falsely imply settlement.
    const paidByUser = new Map<string, Array<{ periodStart: Date; periodEnd: Date }>>();
    for (const p of paidRows) {
      const arr = paidByUser.get(p.userId) ?? [];
      arr.push({ periodStart: p.periodStart, periodEnd: p.periodEnd });
      paidByUser.set(p.userId, arr);
    }
    const paidUntilByUser = new Map<string, Date>();
    for (const [userId, periods] of paidByUser) {
      periods.sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
      let until = periods[0].periodEnd;
      for (let i = 1; i < periods.length; i++) {
        // close() stores inclusive UTC days: Sunday 23:59:59.999 and Monday 00:00 are adjacent.
        if (periods[i].periodStart.getTime() > until.getTime() + 1) break;
        if (periods[i].periodEnd > until) until = periods[i].periodEnd;
      }
      paidUntilByUser.set(userId, until);
    }

    const users = await db.user.findMany({ where: { orgId, ...(!statement && { id: { in: [...universe] } }) },
      orderBy: statement ? [{ name: 'asc' }, { id: 'asc' }] : undefined,
      select: { id: true, name: true, active: true, role: true, adminShiftsFrom: true, legacyAdminPool: true } });
    const userById = new Map(users.map((u) => [u.id, u]));
    const shifts = await db.adminShift.findMany({
      where: { orgId, day: { gte: start, lte: end } }, select: { adminId: true, day: true }, orderBy: { day: 'asc' },
    });
    const shiftDays = new Map<string, string[]>();
    for (const shift of shifts) {
      const days = shiftDays.get(shift.adminId) ?? [];
      days.push(shift.day.toISOString().slice(0, 10));
      shiftDays.set(shift.adminId, days);
    }


    let studioLeftTotal = new Prisma.Decimal(0);
    let legacyBase = new Prisma.Decimal(0);
    const ownBases = new Map<string, Prisma.Decimal>();
    const detailLines: (AdminOrderBase & { total: string; materialsCost: string; pay: string; film: string; other: string })[] = [];
    // Commission accrual per master over delivered orders.
    const acc = new Map<string, { orderCount: number; works: Prisma.Decimal; commission: Prisma.Decimal }>();
    const serviceCounts = new Map<string, number>();
    for (const o of orders) {
      // Round commission per (order, master) group (matches dashboard byMaster + GET /orders/:id/margin).
      const items = commissionItemsOf(o);
      if (statement) {
        for (const item of o.items) {
          for (const p of participantsOf(item, o.masterId)) {
            serviceCounts.set(p.userId, (serviceCounts.get(p.userId) ?? 0) + item.qty);
          }
        }
        // A recorded wash was performed even if it predates wash pay snapshots.
        for (const wash of o.includedWashes) {
          serviceCounts.set(wash.masterId, (serviceCounts.get(wash.masterId) ?? 0) + 1);
        }
      }
      const per = orderPayByMaster(items, o.masterId, payRowsOf(o.expenses));
      const pay = [...per.values()].reduce((s, v) => s.add(v.commission), new Prisma.Decimal(0));
      const materialsCost = o.materials
        .reduce((s, m) => s.add(m.qty.mul(m.unitCost)), new Prisma.Decimal(0))
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const { film, other } = nonPayExpensesOf(o.expenses);
      const total = orderTotals(o.items, o.discountAmount).total;
      const base = studioLeftOf({ total, materialsCost, pay, film, other });
      studioLeftTotal = studioLeftTotal.add(base);
      if (!o.adminIntake) legacyBase = legacyBase.add(base);
      else if (o.adminIntake.adminId !== null) {
        const id = o.adminIntake.adminId;
        ownBases.set(id, base.add(ownBases.get(id) ?? 0));
        if (id === opts.detailUserId) detailLines.push({
          id: o.id, day: zonedDateString(o.deliveredAt!, 'Europe/Moscow'), base,
          total: total.toFixed(2), materialsCost: materialsCost.toFixed(2), pay: pay.toFixed(2), film: film.toFixed(2), other: other.toFixed(2),
        });
      }
      for (const [m, v] of per) {
        const e = acc.get(m) ?? { orderCount: 0, works: new Prisma.Decimal(0), commission: new Prisma.Decimal(0) };
        e.orderCount += 1;
        e.works = e.works.add(v.works);
        e.commission = e.commission.add(v.commission);
        acc.set(m, e);
      }
    }

    const R2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const ids = statement ? users.map((u) => u.id) : [...universe];
    return ids.map((id) => {
      const a = acc.get(id) ?? { orderCount: 0, works: new Prisma.Decimal(0), commission: new Prisma.Decimal(0) };
      const prof = profByUser.get(id);
      const user = userById.get(id);
      const isAdmin = user?.role === 'ADMIN';
      const exactPayout = statement?.exact.get(id);
      const inputShifts = exactPayout?.shiftsCount ?? shiftsByUser.get(id);
      const counts = isAdmin
        ? shiftCounts(user.adminShiftsFrom, start, end, shiftDays.get(id) ?? [], inputShifts, !!opts.includeSettled || !!exactPayout)
        : null;
      const shiftsCount = counts ? counts.shiftsCount : inputShifts ?? null;
      let salary = new Prisma.Decimal(0);
      if (prof?.salary != null) {
        if (prof.salaryUnit === 'PER_PERIOD') salary = prof.salary;
        else if (prof.salaryUnit === 'PER_SHIFT') salary = prof.salary.mul(shiftsCount ?? 0);
      }
      const adj = adjByUser.get(id) ?? zeroAdj();
      // `earned` — начисленное ДО вычетов. Считается здесь, а не на витрине: это единственное место,
      // где складываются зарплатные деньги, и второе такое место разойдётся с этим в тот день, когда
      // в `net` добавится ещё одно слагаемое, а про витрину забудут.
      const legacy = user?.legacyAdminPool ? legacyBase : new Prisma.Decimal(0);
      const studioBase = isAdmin ? legacy.add(ownBases.get(id) ?? 0) : studioLeftTotal;
      const studioShare = studioPercentage(studioBase, prof?.studioProfitPct);
      const detail = isAdmin && id === opts.detailUserId ? adminStudioShare(legacy, detailLines, prof?.studioProfitPct) : null;
      const earned = a.commission.add(salary).add(adj.bonus).add(adj.outsource).add(studioShare);
      const net = earned.sub(adj.advance).sub(adj.penalty);
      const row = {
        masterId: id,
        name: userById.get(id)?.name ?? '',
        orderCount: a.orderCount,
        worksTotal: a.works.toFixed(2),
        commission: a.commission.toFixed(2),
        salary: R2(salary).toFixed(2),
        trackedShifts: counts?.trackedShifts ?? false,
        manualShiftsBefore: counts?.manualShiftsBefore ?? null,
        manualShifts: counts?.manualShifts ?? null,
        shiftsCount,
        ...(detail && { adminWork: { shiftDays: counts!.shiftDays, orders: detail.orders, legacyBase: detail.legacyBase, legacyAmount: detail.legacyAmount } }),
        /**
         * Единица — только когда есть что измерять. Снятый оклад оставляет в профиле прежний
         * `PER_SHIFT`, и витрина продолжала считать человека сменщиком: требовала число смен ради
         * оклада, которого больше нет, и не давала свести месяц. Нет оклада — нет и единицы.
         */
        salaryUnit: prof?.salary != null ? prof.salaryUnit : null,
        bonus: R2(adj.bonus).toFixed(2),
        advance: R2(adj.advance).toFixed(2),
        penalty: R2(adj.penalty).toFixed(2),
        outsource: R2(adj.outsource).toFixed(2),
        /** % от «осталось студии» за окно — администратору; 0.00, если процента нет. */
        studioShare: studioShare.toFixed(2),
        studioProfitPct: prof?.studioProfitPct?.toFixed(2) ?? null,
        studioLeft: prof?.studioProfitPct != null ? R2(studioBase).toFixed(2) : null,
        earned: R2(earned).toFixed(2),
        net: R2(net).toFixed(2),
        paidUntil: paidUntilByUser.get(id)?.toISOString().slice(0, 10) ?? null,
      };
      return {
        row, active: user?.active ?? false, serviceCount: serviceCounts.get(id) ?? 0,
        advanceInPeriod: advancesInPeriod.get(id)?.toFixed(2) ?? '0.00',
        hasActivity: acc.has(id) || serviceCounts.has(id) || adjByUser.has(id) || advancesInPeriod.has(id)
          || shiftDays.has(id) || ownBases.has(id) || !studioShare.isZero(),
      };
    });
  }

  /**
   * One person's month: the same row the payroll report computes, plus the lines it is made of.
   *
   * There is no second sum here. `commission`, `salary`, `earned`, `net` and the rest all come from
   * `computePayrollRows` — the one place that adds payroll money up — and `lines` is that
   * `commission` opened up.
   *
   * ДВЕ ЛОВУШКИ, из-за которых экран показал бы не те деньги, и обе закрыты полями ответа.
   *
   * 1. **Сведённый месяц.** Комиссия ПЕРЕСЧИТЫВАЕТСЯ каждый раз, поэтому `net` закрытого месяца —
   *    это «сколько начислилось бы, считай мы заново», а не «сколько выплатят». Выплачивают свод,
   *    поэтому есть `payable`, и ярлык «К выплате» обязан висеть на нём, и только на нём. Разбор при
   *    этом показывается ТОТ, ЧТО ВИДЕЛ СВОД (со сведёнными корректировками): иначе премия, вошедшая
   *    в выплату, пропадала бы из «Заработал», и выходило бы «заработал 10 000, к выплате 12 000» —
   *    разбор, не объясняющий итог. Если пересчёт разошёлся со сводом (в месяц дозакрыли работу),
   *    `accrualDiffersFromPayout` говорит это вслух — настоящее событие, а не шум.
   *
   * 2. **Оплата за смену.** `salary` у `PER_SHIFT` = ставка × число смен, а числа смен система не
   *    знает — его вводит владелец при сведении. Без `shifts` витрина показала бы ноль, а необратимое
   *    сведение начислило бы полную сумму: владелец увидел бы одно, а выплатил другое. Поэтому
   *    `shifts` приходит с экрана тем же числом, которое уйдёт в `close`.
   */
  async payrollForUser(orgId: string, userId: string, month: string, options: PayrollViewOptions) {
    const { start, end } = monthBounds(month);
    const report = await this.prisma.$transaction(client => this.payrollForRange(orgId, userId, start, end, options, client),
      { isolationLevel: 'RepeatableRead' });
    return { ...report, month };
  }


  async payrollForWeek(orgId: string, userId: string, week: string, options: PayrollViewOptions) {
    const { start, end } = weekBounds(week);
    const res = await this.prisma.$transaction(client => this.payrollForRange(orgId, userId, start, end, options, client),
      { isolationLevel: 'RepeatableRead' });
    /**
     * ОКЛАД В МЕСЯЦ НЕДЕЛЕЙ НЕ ИЗМЕРЯЕТСЯ. Расчёт окна кладёт оклад «за период» целиком в любое окно,
     * и неделя показала бы месячный оклад как недельный заработок. Итогов у такой недели нет — как у
     * `split`: прочерки и `monthlySalary`, чтобы экран отправил читателя в месяц. Работы и отметки
     * остаются: это факты о неделе. Неделя, закрытая своим сводом, показывает свод — он и есть ответ.
     */
    if (res.salaryUnit === 'PER_PERIOD' && res.basis !== 'payout') {
      return { ...res, week, earned: null, net: null, payable: null, monthlySalary: true };
    }
    return { ...res, week, monthlySalary: false };
  }

  async ownerPayrollForWeek(orgId: string, userId: string, week: string, shifts?: number) {
    const report = await this.payrollForWeek(orgId, userId, week, { viewerRole: 'OWNER', shifts, ownerDetail: true });
    return { ...report, orderChecks: await payrollOrderChecks(this.prisma, orgId, report.lines) };
  }

  private async payrollForRange(orgId: string, userId: string, start: Date, end: Date, { viewerRole, shifts, ownerDetail }: PayrollViewOptions,
    client: Prisma.TransactionClient) {
    const user = await client.user.findFirst({ where: { id: userId, orgId }, select: { name: true } });
    if (!user) throw notFoundWithCode('Сотрудник не найден', REPORT_CODES.USER_NOT_FOUND);

    // Свод за этот месяц, если он есть: нужен и для покрытия, и для числа смен ниже.
    const payouts = await client.payout.findMany({
      where: { orgId, userId, periodStart: { lte: end }, periodEnd: { gte: start } },
      select: { id: true, status: true, periodStart: true, periodEnd: true, accrued: true, paid: true, paidAt: true, shiftsCount: true },
      orderBy: { periodStart: 'asc' },
    });

    /**
     * ОСНОВАНИЕ РАСЧЁТА — одно из трёх, и смешивать их нельзя.
     *
     * `live` — сводов нет. Всё из пересчёта, «к выплате» = `net`, смены берутся из адреса страницы.
     *
     * `payout` — ровно ОДИН свод, и он равен месяцу. Показывается то, что видел свод: со сведёнными
     * корректировками и с тем числом смен, по которому платили. «К выплате» — сумма свода.
     *
     * `split` — любой другой набор сводов: недельные, на стык месяцев, две половины. Месячных
     * ИТОГОВ здесь не существует ни в каком виде, и остатком их назвать тоже нельзя: заказы не
     * помечаются сводом, поэтому месячная комиссия включает и работу, уже вошедшую в недельный свод.
     * Оклад «за период» при этом вошёл в КАЖДЫЙ свод, а пересчёт добавит его один раз. Поэтому
     * `earned`, `net` и `payable` здесь равны null: суммы живут в самих сводах, а на экране стоят
     * прочерки. Составляющие (`commission`, работы, корректировки) остаются — они факты о месяце, а
     * не обещание выплаты.
     *
     * Раньше эти основания смешивались, и выходили гибриды: смены брались из свода, а корректировки
     * — только открытые; или «Заработал 10 000» стояло рядом с «К выплате 20 000». Гибрид опаснее
     * прочерка: он выглядит как ответ.
     */
    const basis = payrollBasis(payouts, start, end);

    /**
     * Смены: у сведённого месяца — ТЕ, ПО КОТОРЫМ ПЛАТИЛИ, и адрес страницы их не перебивает.
     * Иначе устаревший `?shifts=` в ссылке пересчитал бы уже выплаченный месяц по другому числу.
     * У остальных оснований смены приходят только из запроса: у `split` они относятся к сводам, а не
     * к остатку.
     */
    const effectiveShifts = basis === 'payout' ? (payouts[0].shiftsCount ?? undefined) : shifts;
    // Смены передаются В РАСЧЁТ, а не приписываются к результату: это тот же вход, что у `close`.
    const shiftsByUser =
      effectiveShifts == null ? new Map<string, number>() : new Map([[userId, effectiveShifts]]);

    /**
     * Покрытие ВЫЧИСЛЯЕТСЯ, а не угадывается по одному своду, и считается ДО расчёта: от него
     * зависит, какие корректировки в расчёт брать.
     *
     * Два условия, и оба обязательны.
     *
     * Первое: ни один свод не должен ВЫСТУПАТЬ за месяц. Свод с 15 июня по 15 августа содержит июль
     * целиком, но его сумма — деньги трёх месяцев; подписать её «к выплате за июль» значило бы
     * завысить июль на чужие полтора.
     *
     * Второе: своды, лежащие ВНУТРИ месяца, должны замостить его без дыр. Месяц, закрытый двумя
     * половинами (1–15 и 16–31), покрыт не хуже, чем одним сводом, и объявлять его вечно частичным
     * — значит навсегда лишить владельца итоговой суммы за тот месяц. Границы стыкуются через
     * миллисекунду: свод кончается в 23:59:59.999, следующий начинается в 00:00:00.000.
     */
    const overhangs = payouts.some((p) => p.periodStart < start || p.periodEnd > end);
    const tiles = [...payouts].sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
    let cursor = start.getTime();
    for (const p of tiles) {
      if (p.periodStart.getTime() > cursor) break; // дыра — дальше мостить нечем
      cursor = Math.max(cursor, p.periodEnd.getTime() + 1);
    }
    const coversWholeMonth = !overhangs && payouts.length > 0 && cursor > end.getTime();
    const coverage: 'none' | 'full' | 'partial' =
      payouts.length === 0 ? 'none' : coversWholeMonth ? 'full' : 'partial';

    /**
     * У месяца, закрытого ОДНИМ сводом, расчёт берётся вместе со сведёнными корректировками.
     *
     * Обычный расчёт их исключает — и правильно, иначе они вычлись бы второй раз в открытом
     * периоде. Но у закрытого месяца это ломает главное обещание экрана: премия, вошедшая в свод,
     * пропадала из «Заработал», и получалось «заработал 10 000, к выплате 12 000» — разбор, который
     * не объясняет итог. Именно та порода вранья, ради которой всё это писалось.
     *
     * Двойного вычета не возникает: «К выплате» приходит из свода, а не отсюда.
     */
    const settledView = basis === 'payout';
    const rows = await this.computePayrollRows(orgId, start, end, shiftsByUser, {
      client, includeSettled: settledView, userId, detailUserId: ownerDetail ? userId : undefined,
    });
    const row = rows.find((r) => r.masterId === userId);
    const lines = await this.computePayrollLines(client, orgId, userId, start, end, viewerRole);

    /**
     * Авансы, бонусы, штрафы месяца — из ЭТОГО маршрута, а не из `GET /payroll/adjustments`.
     *
     * Тот отдаёт всё, что попало в окно, включая уже ушедшее в свод, а итоги считаются только по
     * незакрытому (`payoutId: null`). Экран, собранный из двух источников, разошёлся бы с самим собой
     * ровно в день закрытия месяца — и разошёлся бы молча. Здесь список и итог берутся из одного
     * окна, а `counted` прямо говорит, вошла ли строка в число сверху.
     */
    const adjustments = await client.payrollAdjustment.findMany({
      where: { orgId, userId, createdAt: { gte: start, lte: end } },
      select: { id: true, type: true, amount: true, note: true, createdAt: true, orderId: true, payoutId: true },
      orderBy: { createdAt: 'desc' },
    });

    const zero = {
      masterId: userId, name: user.name, orderCount: 0,
      worksTotal: '0.00', commission: '0.00', salary: '0.00', salaryUnit: null,
      bonus: '0.00', advance: '0.00', penalty: '0.00', outsource: '0.00',
      studioShare: '0.00', studioProfitPct: null as string | null, studioLeft: null as string | null,
      earned: '0.00', net: '0.00', paidUntil: null,
      trackedShifts: false, manualShiftsBefore: null, manualShifts: null, shiftsCount: null,
    };
    const r = row ?? zero;

    /**
     * «К выплате» — одно число, и у сведённого месяца это СВОД, а не пересчёт.
     *
     * После сведения корректировки уходят из расчёта, а комиссия считается заново, поэтому `net`
     * закрытого месяца отвечает на другой вопрос — «сколько начислилось бы сейчас». Выплачивают то,
     * что зафиксировано в своде.
     *
     * И «сведён» — это НЕ «есть пересекающийся свод». Свод мог быть выписан на неделю или лечь на
     * стык месяцев: тогда пересечение есть, а месяц закрыт лишь частью. Считать такой месяц закрытым
     * значило бы назвать «к выплате» деньги за одну неделю и спрятать остальные три. Поэтому
     * покрытие бывает трёх видов, и у частичного ЧЕСТНОГО единого числа не существует — там
     * `payable` равен null, и экран обязан отправить читателя в своды, а не показать правдоподобную
     * сумму.
     */
    const payoutAccrued = payouts.reduce((acc, p) => acc.add(p.accrued), new Prisma.Decimal(0));
    /**
     * «К выплате» существует ровно у двух оснований: у живого месяца это пересчёт, у месяца,
     * закрытого одним сводом, — сумма свода. У `split` его нет: сложить недельные своды и назвать
     * это месячной выплатой нельзя, а показать вместо них пересчёт — тем более. Прочерк честнее.
     */
    const payable = basis === 'live' ? new Prisma.Decimal(r.net) : basis === 'payout' ? payoutAccrued : null;
    /**
     * У `split` итогов нет — ни «заработал», ни «к выплате».
     *
     * Соблазн назвать месячный пересчёт «несведённым остатком» велик и ложен: заказы не носят метку
     * свода, поэтому работа, уже оплаченная недельным сводом, снова попала бы в это число. Экран
     * сказал бы «ещё не сведено» про деньги, которые человек получил. Прочерк — единственная
     * честная величина, а подробности читаются в сводах ниже.
     */
    const monthTotals = basis === 'split' ? null : { earned: r.earned, net: r.net };

    /**
     * Сопоставимый пересчёт: то же окно, те же смены, но со СВЕДЁННЫМИ корректировками — ровно то,
     * что видел свод в момент закрытия.
     *
     * Считается ТОЛЬКО когда свод один и равен месяцу. Месяц, закрытый двумя половинами, покрыт
     * целиком, но сравнивать его сумму с месячным пересчётом нельзя: оклад «за период» вошёл в
     * КАЖДЫЙ из двух сводов, а пересчёт добавит его один раз — расхождение возникнет само собой, и
     * экран объявит новой работой обычный порядок расчёта. Там, где сравнение бессмысленно, его
     * просто нет: молчание честнее ложной тревоги, под которую проводят разницу, которой не было.
     */
    // Второго пересчёта не нужно: у основания `payout` `r.net` уже посчитан со сведёнными
    // корректировками и теми же сменами, то есть ровно так, как считал свод.
    const comparableDiffers = basis === 'payout' && accrualDiffersFromPayout(payouts[0], r.net);

    return {
      ...r,
      userId,
      name: user.name,
      /** null при `split`: месячного итога там не существует, см. `monthTotals`. */
      earned: monthTotals?.earned ?? null,
      net: monthTotals?.net ?? null,
      /** Число смен, по которому посчитан оклад `PER_SHIFT`. null ⇒ не задано, оклад за смены = 0. */
      /** Смены, по которым посчитан оклад: из запроса, иначе из свода. null ⇒ не заданы. */
      shiftsCount: r.shiftsCount,
      /** 'none' — не сведён · 'full' — свод покрывает весь месяц · 'partial' — закрыт кусками. */
      coverage,
      /**
       * Откуда взяты числа выше: 'live' — пересчёт · 'payout' — один свод, равный месяцу ·
       * 'split' — своды есть, но месячной картины нет, показан НЕСВЕДЁННЫЙ остаток.
       */
      basis,
      settled: coverage === 'full',
      /** null при частичном покрытии: честного единого числа там нет, и выдумывать его нельзя. */
      payable: payable === null ? null : payable.toFixed(2),
      /**
       * Начисление выросло ПОСЛЕ сведения — например, машину задним числом отметили выданной.
       * Выплачен свод, а начислено с тех пор больше, и разницу кто-то должен провести.
       *
       * Сравнивается со `comparable`, а НЕ с `r.net`: обычный пересчёт исключает сведённые
       * корректировки, поэтому расходился бы со сводом ровно на каждый аванс — то есть кричал бы о
       * новой работе на любом закрытом месяце, где кому-то выдавали деньги вперёд. Тревога, которая
       * звенит всегда, хуже отсутствующей: под неё проводят разницу, которой нет.
       */
      accrualDiffersFromPayout: comparableDiffers,
      lines,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        type: a.type,
        amount: a.amount.toFixed(2),
        note: a.note,
        orderId: a.orderId,
        createdAt: a.createdAt.toISOString(),
        /**
         * Вошла ли строка в числа СВЕРХУ. У сведённого месяца показывается то, что видел свод, —
         * значит вошли все; у несведённого и частично сведённого — только незакрытые.
         */
        counted: settledView || a.payoutId === null,
      })),
      settledPayouts: payouts.map((p) => ({
        id: p.id,
        status: p.status,
        periodStart: p.periodStart.toISOString().slice(0, 10),
        periodEnd: p.periodEnd.toISOString().slice(0, 10),
        accrued: p.accrued.toFixed(2),
        paid: p.paid.toFixed(2),
        paidAt: p.paidAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * The `commission` of one master, opened up into the lines it is made of.
   *
   * This is not a second calculation. `commissionLinesByMaster` and `commissionByMaster` are both
   * derived from the same per-line contribution in report-math.ts, so the amounts here sum EXACTLY to
   * the `commission` the aggregate reports for the same window — a property held by a test, not by
   * care. Everything this method adds is naming: which order, which car, which service, which day.
   *
   * Only `commission` is broken down. Salary, bonuses, advances and penalties are not attributable to
   * a line of work — they are their own list on the screen, each with its own date.
   */
  private async computePayrollLines(client: Prisma.TransactionClient, orgId: string, masterId: string, start: Date, end: Date, viewerRole: Role) {
    const orders = await client.order.findMany({
      where: { orgId, status: 'DELIVERED', deliveredAt: { gte: start, lte: end }, ...countedOrder },
      orderBy: { deliveredAt: 'asc' },
      include: {
        includedWashes: washesForPay,
        vehicle: { select: { plate: true, make: true, model: true } },
        items: {
          orderBy: { id: 'asc' },
          select: {
            _count: payrollExclusionCount,
            price: true,
            qty: true,
            masterId: true,
            serviceId: true,
            masterStudioCutKind: true,
            masterStudioCutValue: true,
            masters: { select: payParticipant },
            service: { select: { name: true, masterStudioCutKind: true, masterStudioCutValue: true } },
            booking: { select: { startsAt: true } },
          },
        },
        bookings: { select: { startsAt: true } },
        expenses: EXPENSES_FOR_PAY,
      },
    });

    const out: Array<{
      orderId: string;
      canOpenOrder: boolean;
      deliveredAt: string;
      workedAt: string;
      stage?: IncludedWashStage;
      serviceName: string;
      plate: string | null;
      vehicle: string;
      amount: string;
    }> = [];
    for (const o of orders) {
      const payroll = payrollWork(o.items, o.includedWashes.length);
      const items = commissionItemsOf({ ...o, items: payroll.items });
      const lines = orderPayLinesByMaster(items, o.masterId, payRowsOf(o.expenses)).get(masterId);
      if (!lines) continue;
      // A MASTER can only request their own payroll. Earning from a wash or PAY never grants order access.
      const canOpenOrder = viewerRole !== 'MASTER' || masterCanAccess(o, masterId);
      // The order's own visit: its earliest booking, or when it was opened (a walk-in has no booking).
      const visitStarts = o.bookings.map((b) => b.startsAt).filter((d): d is Date => d !== null);
      const orderWorkedAt = visitStarts.length
        ? new Date(Math.min(...visitStarts.map((d) => d.getTime())))
        : o.createdAt;
      for (const l of lines) {
        // `null` = the sum was written for the whole order in «Расходы», not for one of its lines.
        const source = l.itemIndex === null ? null : items[l.itemIndex].source;
        const wash = source?.kind === 'wash' ? source.wash : null;
        const item = source?.kind === 'item' ? source.item : null;
        const serviceName = wash
          ? `${wash.washService.name} (${wash.stage === 'INTAKE' ? 'при приёме' : 'перед выдачей'})`
          : item?.service.name ?? 'По расходам заказа';
        out.push({
          orderId: o.id,
          canOpenOrder,
          // Every order here is DELIVERED, so deliveredAt is set; the guard keeps the type honest.
          deliveredAt: (o.deliveredAt ?? o.createdAt).toISOString(),
          /**
           * The day the work was DONE — the line's own booking, else the order's visit. Payroll still
           * counts by `deliveredAt` (a late hand-back must land in an unpaid week, never in a paid one);
           * this only names the work day, because on 19.11 a batch of late hand-backs put Monday's and
           * Wednesday's cars on Thursday and Slava read it as lost work (video 24.11).
           */
          workedAt: (wash?.performedAt ?? item?.booking?.startsAt ?? orderWorkedAt).toISOString(),
          ...(wash && { stage: wash.stage }),
          serviceName,
          plate: o.vehicle.plate,
          vehicle: vehicleTitle(o.vehicle),
          amount: l.amount.toFixed(2),
        });
      }
    }
    return out;
  }


  async patentRunway(orgId: string, growthPct = 0, now: Date = new Date()) {
    const org = await this.prisma.org.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } });
    const tz = org.timezone;

    // The regime in force TODAY, in the tenant's calendar. `effectiveFrom` is a DATE, so it must be
    // compared to the tenant's local date, not to a UTC instant: at 00:30 Moscow on 1 January a
    // profile effective that day is already in force, while `now` is still 31 December in UTC.
    const profile = await this.prisma.orgTaxProfile.findFirst({
      where: { orgId, effectiveFrom: { lte: new Date(`${zonedDateString(now, tz)}T00:00:00Z`) } },
      orderBy: { effectiveFrom: 'desc' },
      select: { regime: true, usnRatePct: true },
    });
    if (!profile) {
      throw badRequestWithCode('Tax profile is not configured for this organisation', REPORT_CODES.TAX_PROFILE_NOT_CONFIGURED);
    }

    const currentYear = taxYearOf(now, tz);
    const { start: yearStart, end: yearEnd } = yearRangeUtc(currentYear, tz);

    const incomeToDate = await this.cashIncomeBetween(orgId, yearStart, now);

    // Exactly one closed year is ever read: the prior-year test looks at `currentYear - 1`, and so
    // does the VAT threshold. Walking back to the first payment ever would mean one query per year
    // of history — unbounded, and decided by whatever date a backfilled payment happens to carry.
    const priorYear = currentYear - 1;
    const priorRange = yearRangeUtc(priorYear, tz);
    const incomeByYear = new Map<number, Prisma.Decimal>([
      [priorYear, await this.cashIncomeBetween(orgId, priorRange.start, priorRange.end)],
    ]);

    if (profile.regime !== 'PSN_WITH_USN') {
      // No patent, no runway. Say that plainly rather than returning a confident null-shaped answer.
      return {
        regime: profile.regime,
        basis: 'CASH' as const,
        patentApplicable: false,
        currentYear: { year: currentYear, incomeToDate: incomeToDate.toFixed(2) },
        vat: this.vatStatus(currentYear, incomeByYear),
        disclaimer: DISCLAIMER,
      };
    }

    const projectedCloseAmount = projectClose(
      incomeToDate,
      now.getTime() - yearStart.getTime(),
      yearEnd.getTime() - yearStart.getTime(),
    );

    const limit = psnLimitForYear(currentYear);
    const nextLimit = psnLimitForYear(currentYear + 1);

    const breach = retroactiveBreach({
      incomeToDate,
      projectedClose: projectedCloseAmount,
      limit,
      yearStart,
      yearEnd,
      now,
      patentStart: yearStart,
      timeZone: tz,
    });

    return {
      regime: profile.regime,
      usnRatePct: profile.usnRatePct?.toFixed(2) ?? null,
      basis: 'CASH' as const,
      patentApplicable: true,
      currentYear: {
        year: currentYear,
        incomeToDate: incomeToDate.toFixed(2),
        limit: limit.toFixed(2),
        projectedClose: projectedCloseAmount.toFixed(2),
        headroom: Prisma.Decimal.max(limit.minus(projectedCloseAmount), new Prisma.Decimal(0)).toFixed(2),
      },
      // (A) The prior-year test: next year's patent is decided by THIS year's closing number.
      nextYear: {
        year: currentYear + 1,
        limit: nextLimit.toFixed(2),
        verdict: nextYearVerdict(incomeToDate, projectedCloseAmount, nextLimit),
      },
      // (B) The retroactive one: blow this year's limit and the patent dies from the day it started.
      retroactiveRisk: breach,
      runway: patentRunway({ currentYear, incomeByYear, projectedClose: projectedCloseAmount, growthPct }),
      vat: this.vatStatus(currentYear, incomeByYear),
      assumptions: {
        growthPct,
        timezone: tz,
        projection: 'straight-line from the year to date; seasonality is not modelled',
        incomeBasis:
          'УСН + ПСН combined. ФНС public guidance counts ПСН income only, while 1С/Astral count both; ' +
          'we take the conservative reading, because warning early costs a phone call and warning late ' +
          'costs a retroactive recomputation.',
      },
      disclaimer: DISCLAIMER,
    };
  }

  /** VAT is a separate schedule from the patent limit, on the PREVIOUS year's income (ст. 145 НК РФ). */
  private vatStatus(currentYear: number, incomeByYear: ReadonlyMap<number, Prisma.Decimal>) {
    const priorYear = currentYear - 1;
    const priorIncome = incomeByYear.get(priorYear) ?? new Prisma.Decimal(0);
    const threshold = vatThresholdForIncomeYear(priorYear);
    return {
      priorYear,
      priorYearIncome: priorIncome.toFixed(2),
      threshold: threshold.toFixed(2),
      liable: priorIncome.gt(threshold),
    };
  }

  /**
   * Cash basis: the money that actually arrived in [from, to).
   *
   * An erroneous receipt was never income. Exclude it from its original period, even when the
   * owner discovered the mistake later. This writes no negative receipt in the correction period.
   */
  private async cashIncomeBetween(orgId: string, from: Date, to: Date): Promise<Prisma.Decimal> {
    const agg = await this.prisma.payment.aggregate({
      where: { orgId, ...ACTIVE_PAYMENT, paidAt: { gte: from, lt: to } },
      _sum: { amount: true },
    });
    return agg._sum.amount ?? new Prisma.Decimal(0);
  }
}

const DISCLAIMER =
  'Оценка по данным CRM, не бухгалтерский расчёт и не замена бухгалтеру. ' +
  'Лимит ПСН — п. 6 ст. 346.45 НК РФ (ред. 425-ФЗ); порог НДС — ст. 145 НК РФ. Проверено 2026-07-09.';
