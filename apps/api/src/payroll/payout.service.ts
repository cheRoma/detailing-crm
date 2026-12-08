import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { monthBounds, monthDays, weekBounds } from '../common/month';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { PAYROLL_CODES } from './payroll-error-codes';
import { lockSettlement } from './settlement-lock';
import { employeeReviews, pendingReviews } from './payroll-reviews';
import type { ClosePayoutDto, CloseWeekDto } from './dto/close-payout.dto';

@Injectable()
export class PayoutService {
  constructor(private readonly prisma: PrismaService, private readonly reports: ReportsService) {}

  /**
   * Close a per-master payout. `accrued` snapshots the payroll report `net`, which is an ACCRUAL view:
   * commission and PER_PERIOD/PER_SHIFT salary are recomputed from delivered orders every window and are
   * NOT stamped or reduced after a payout closes (only adjustments carry payoutId). Settlement state is
   * read from `paidUntil` (last PAID periodEnd), so payout periods must be contiguous and non-overlapping.
   */
  async close(orgId: string, dto: ClosePayoutDto, kind: 'period' | 'week' = 'period') {
    const user = await this.prisma.user.findFirst({ where: { id: dto.userId, orgId } });
    if (!user) throw notFoundWithCode('User not found', PAYROLL_CODES.USER_NOT_FOUND);
    const start = new Date(`${dto.periodStart.slice(0, 10)}T00:00:00.000Z`);
    const end = new Date(`${dto.periodEnd.slice(0, 10)}T23:59:59.999Z`);
    if (end < start) throw badRequestWithCode('periodEnd before periodStart', PAYROLL_CODES.PERIOD_END_BEFORE_START);
    /**
     * ПЕРИОД НЕ МОЖЕТ КОНЧАТЬСЯ В БУДУЩЕМ, и это не придирка к календарю, а защита от замурованных
     * денег.
     *
     * Закрой владелец 1–31 июля двадцать восьмого числа — аванс, выданный двадцать девятого, получит
     * дату внутри уже закрытого периода. В свод он не вошёл (его тогда не было), пометить его некому,
     * а следующий свод его не подберёт: любой период, накрывающий ту дату, пересекается с этим и
     * будет отвергнут. Строка останется незакрытой навсегда — деньги, которые никогда не всплывут.
     *
     * Досрочный расчёт при увольнении это не отнимает: период закрывают по вчерашний день
     * включительно, а выданное сегодня становится авансом следующего периода — там ему и место.
     */
    if (end.getTime() > Date.now()) {
      throw badRequestWithCode(
        'Период не может кончаться в будущем: выданное после сведения попало бы внутрь закрытого периода и никуда бы не вошло. Закройте по вчерашний день включительно.',
        PAYROLL_CODES.PERIOD_IN_FUTURE,
      );
    }
    // Commission is recomputed (not stamped) each close, so overlapping periods would double-count it — forbid overlap.
    const overlap = await this.prisma.payout.findFirst({
      where: { orgId, userId: dto.userId, periodStart: { lte: end }, periodEnd: { gte: start } },
      select: { id: true },
    });
    if (overlap) throw conflictWithCode(
      'Payout period overlaps an existing payout for this master',
      PAYROLL_CODES.PERIOD_OVERLAP,
    );
    const shiftsByUser = dto.shiftsCount == null ? new Map<string, number>() : new Map([[dto.userId, dto.shiftsCount]]);
    try {
      return await this.prisma.$transaction(async (tx) => {
        /**
         * ЛОК БЕРЁТСЯ ПЕРВЫМ, и всё остальное считается под ним.
         *
         * Раньше сумма и список помечаемых строк читались ДО транзакции: аванс, заведённый в этот
         * промежуток, успевал не попасть в сумму и попасть в пометку — то есть помечался
         * выплаченным, не будучи выплачен, и больше не всплывал никогда. Тот же лок берёт запись
         * корректировки (`createAdjustment`), но толку от него ноль, пока считающий его не держит.
         * Теперь и расчёт, и выборка, и пометка — один снимок под одним локом.
         *
         * Лок на (орг, сотрудник): своды и авансы разным людям идут параллельно, как и раньше.
         */
        // Org-wide lock, SHARED: closes for different people still run in parallel, but «Расходы»
        // of an order (`OrdersService.setExpenses`) take it EXCLUSIVE — a close of anyone's period must
        // not commit between that edit's «no closed period covers this order» check and its write.
        // Always taken before the per-user lock, in both places: one order of acquisition, no cycle.
        await lockSettlement(tx, orgId, [dto.userId], 'close');
        // Re-check overlap INSIDE the lock (the pre-tx check is just a fast path).
        const overlapInTx = await tx.payout.findFirst({
          where: { orgId, userId: dto.userId, periodStart: { lte: end }, periodEnd: { gte: start } },
          select: { id: true },
        });
        if (overlapInTx) throw conflictWithCode(
          'Payout period overlaps an existing payout for this master',
          PAYROLL_CODES.PERIOD_OVERLAP,
        );

        /**
         * Гейт «за смену без числа смен» — ПОД ЛОКОМ, вплотную к расчёту.
         *
         * Пока он читал условия до транзакции, между проверкой и начислением помещалась чужая правка
         * условий: месяц становился «за смену», гейт этого уже не видел, а расчёт брал новый оклад со
         * `shiftsCount` = 0. Получался закрытый свод с нулевым окладом у человека, которому оклад
         * положен. Условия читаются те, что действовали В НАЧАЛЕ периода, и тем же клиентом, что
         * считает деньги.
         */
        const rows = await this.reports.computePayrollRows(orgId, start, end, shiftsByUser, { client: tx, userId: dto.userId });
        const row = rows.find((r) => r.masterId === dto.userId)!;
        if (kind === 'week' && row.salaryUnit === 'PER_PERIOD') {
          throw conflictWithCode('Monthly salary cannot be settled by week', PAYROLL_CODES.WEEK_MONTHLY_SALARY);
        }
        if (row.salaryUnit === 'PER_SHIFT' && !row.trackedShifts && dto.shiftsCount == null) {
          throw badRequestWithCode(
            'shiftsCount is required to close a shift-salaried master',
            PAYROLL_CODES.SHIFTS_COUNT_REQUIRED,
          );
        }

        if (dto.shiftsCount != null && row.trackedShifts) {
          throw badRequestWithCode('Смены администратора считаются по календарю', PAYROLL_CODES.SHIFTS_COUNT_INVALID);
        }
        const accrued = new Prisma.Decimal(row.net);
        const reviews = (await pendingReviews(tx, orgId, start, end)).filter(c => c.affected.includes(dto.userId));
        if (reviews.length) throw conflictWithCode(
          'Перед закрытием зарплаты проверьте спорные заказы в ведомости.', PAYROLL_CODES.REVIEW_REQUIRED,
          { reviews: await employeeReviews(tx, orgId, dto.userId, reviews), from: dto.periodStart, to: dto.periodEnd },
        );
        // Ровно те строки, что вошли в `accrued`: тот же снимок, тот же лок, тот же клиент.
        const toSettle = await tx.payrollAdjustment.findMany({
          where: { orgId, userId: dto.userId, payoutId: null, createdAt: { gte: start, lte: end } },
          select: { id: true },
        });

        const payout = await tx.payout.create({
          data: { orgId, userId: dto.userId, periodStart: start, periodEnd: end, shiftsCount: row.shiftsCount, accrued, status: 'OPEN' },
        });
        await tx.payrollAdjustment.updateMany({
          where: { id: { in: toSettle.map((a) => a.id) }, payoutId: null },
          data: { payoutId: payout.id },
        });
        return { ...payout, accrued: payout.accrued.toFixed(2), paid: payout.paid.toFixed(2) };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflictWithCode('Payout already closed for this period', PAYROLL_CODES.ALREADY_CLOSED);
      }
      throw e;
    }
  }

  async closeWeek(orgId: string, { userId, week, shiftsCount }: CloseWeekDto) {
    const { end } = weekBounds(week);
    return this.close(orgId, { userId, periodStart: week, periodEnd: end.toISOString().slice(0, 10), shiftsCount }, 'week');
  }

  /**
   * Закрыть календарный месяц. Границы берёт `monthBounds` — та же функция, по которой посчитана
   * витрина в карточке сотрудника. Отдельный вход существует ровно для этого: если бы даты периода
   * складывал веб, у месяца появилось бы два определения, и «к выплате» на экране разошлось бы с
   * начисленным в своде — молча и только в некоторые месяцы.
   */
  async closeMonth(orgId: string, dto: { userId: string; month: string; shiftsCount?: number }) {
    const { end } = monthBounds(dto.month);
    /**
     * Незакончённый месяц этот маршрут не закрывает.
     *
     * Свод пишется по последнее число включительно, поэтому июль, сведённый 28-го, оставляет работу
     * 29–31-го снаружи, а второй свод на июль уже не выписать — он пересечётся с первым. Деньги
     * остаются висеть расхождением, которое кто-то разбирает руками.
     *
     * Гейт стоит именно здесь, а не на общем `close`: «закрыть месяц» — про календарный месяц, и
     * незакончённый в это понятие не входит. Досрочный расчёт (увольнение, аванс за отработанное)
     * по-прежнему делается `close` с явными датами — там он осмыслен, и его никто не отнимал.
     */
    if (end.getTime() > Date.now()) {
      throw badRequestWithCode(
        `${dto.month} ещё не закончился. Свести месяц можно с 1-го числа следующего; если нужен расчёт за отработанную часть, закройте период явными датами.`,
        PAYROLL_CODES.MONTH_NOT_FINISHED,
      );
    }
    const { from, to } = monthDays(dto.month);
    return this.close(orgId, { userId: dto.userId, periodStart: from, periodEnd: to, shiftsCount: dto.shiftsCount });
  }

  async pay(orgId: string, id: string, dto: { paid: number; paidAt?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id, status FROM payouts WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw notFoundWithCode('Not Found', PAYROLL_CODES.NOT_FOUND);
      if (locked[0].status === 'PAID') throw badRequestWithCode('Payout already paid', PAYROLL_CODES.ALREADY_PAID);
      const updated = await tx.payout.update({
        where: { id },
        data: { paid: new Prisma.Decimal(dto.paid), status: 'PAID', paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date() },
      });
      return { ...updated, accrued: updated.accrued.toFixed(2), paid: updated.paid.toFixed(2) };
    });
  }

  async list(orgId: string, userId?: string) {
    const rows = await this.prisma.payout.findMany({ where: { orgId, ...(userId ? { userId } : {}) }, orderBy: { periodEnd: 'desc' } });
    return rows.map((p) => ({ ...p, accrued: p.accrued.toFixed(2), paid: p.paid.toFixed(2) }));
  }
}
