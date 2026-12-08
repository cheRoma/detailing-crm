import { Injectable } from '@nestjs/common';
import { AdjustmentType, Prisma, SalaryUnit } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertProfileDto } from './dto/upsert-profile.dto';
import { monthBounds } from '../common/month';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { PAYROLL_CODES } from './payroll-error-codes';
import { MasterRateDto } from './dto/master-rate.dto';
import { lockSettlement } from './settlement-lock';
import { zonedDateString } from '../reports/zoned-year';
import { DEFAULT_TZ } from '../common/studio-time';

/**
 * Единый формат оклада во ВСЕХ ответах профиля: строка с копейками, `null` без оклада.
 *
 * Раньше действующий оклад отдавался голым Decimal (`"2500"`), а версии истории — уже `toFixed(2)`
 * (`"2500.00"`): один и тот же профиль отвечал двумя форматами в двух полях одного JSON.
 */
function formatSalary(salary: Prisma.Decimal | null | undefined): string | null {
  return salary?.toFixed(2) ?? null;
}

@Injectable()
export class PayrollConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async masterRates(orgId: string, userId: string, db: Prisma.TransactionClient = this.prisma) {
    const master = await db.user.findFirst({
      where: { orgId, id: userId, role: 'MASTER' },
      select: { masterRates: { orderBy: { effectiveFrom: 'desc' }, select: { effectiveFrom: true, percent: true } } },
    });
    if (!master) throw notFoundWithCode('Master not found', PAYROLL_CODES.USER_NOT_FOUND);
    return { rates: master.masterRates.map((r) => ({
      effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10), percent: r.percent?.toFixed(2) ?? null,
    })) };
  }

  async putMasterRate(orgId: string, userId: string, dto: MasterRateDto) {
    const effectiveFrom = new Date(dto.effectiveFrom);
    const key = { userId, effectiveFrom };
    return this.prisma.$transaction(async (tx) => {
      await lockSettlement(tx, orgId, [], 'edit');
      const masters = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE org_id = ${orgId} AND id = ${userId} AND role = 'MASTER' FOR SHARE`;
      if (!masters.length) throw notFoundWithCode('Master not found', PAYROLL_CODES.USER_NOT_FOUND);

      const existing = await tx.masterRate.findUnique({ where: { userId_effectiveFrom: key } });
      if (existing && (existing.percent?.toNumber() ?? null) === dto.percent) return this.masterRates(orgId, userId, tx);
      const today = zonedDateString(new Date(), DEFAULT_TZ);
      if (dto.effectiveFrom < today) {
        throw conflictWithCode('Нельзя менять ставку задним числом.', PAYROLL_CODES.MASTER_RATE_PAST);
      }
      // Today's rate applies from midnight, including to a future correction which assigns an
      // earlier delivery to this master. Once any car has left it is too late to change that day.
      if (dto.effectiveFrom === today) {
        const start = new Date(`${today}T00:00:00+03:00`);
        const delivered = await tx.order.findFirst({
          where: { orgId, status: 'DELIVERED', deliveredAt: { gte: start } }, select: { id: true },
        });
        if (delivered) throw conflictWithCode(
          'Сегодня в студии уже выдавали заказы. Назначьте ставку со следующего дня.', PAYROLL_CODES.MASTER_RATE_DAY_STARTED,
        );
        // A settled UTC day can cover the first three hours of a still-current Moscow day.
        const settled = await tx.payout.findFirst({ where: { orgId, userId, periodEnd: { gte: start } }, select: { id: true } });
        if (settled) throw conflictWithCode('Часть дня уже вошла в сведение зарплаты.', PAYROLL_CODES.PERIOD_SETTLED);
      }
      await tx.masterRate.upsert({
        where: { userId_effectiveFrom: key }, create: { ...key, orgId, percent: dto.percent }, update: { percent: dto.percent },
      });
      return this.masterRates(orgId, userId, tx);
    });
  }

  private async assertOrgUser(orgId: string, userId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, orgId } });
    if (!u) throw notFoundWithCode('User not found', PAYROLL_CODES.USER_NOT_FOUND);
  }

  /**
   * Условия оплаты. Незаведённый профиль отдаётся УМОЛЧАНИЕМ, а не пустотой.
   *
   * Раньше отсюда возвращался голый `null` — то есть ответ с пустым телом, на котором `res.json()`
   * в вебе падал с «Unexpected end of JSON input», и карточка любого сотрудника без профиля не
   * открывалась вовсе. А таких большинство: профиль заводят, только когда назначают оклад.
   *
   * И по смыслу это не отсутствие данных: «профиля нет» значит «оклада нет, только доля с работ»,
   * ровно то же, что `salary: null`. Тот же приём, что у `/settings` с ленивыми умолчаниями.
   */
  async getProfile(orgId: string, userId: string, month?: string) {
    await this.assertOrgUser(orgId, userId);
    const at = month ? monthBounds(month).start : new Date();
    const [inForce, history] = await Promise.all([
      this.prisma.payrollProfile.findFirst({
        where: { userId, effectiveFrom: { lte: at } },
        orderBy: { effectiveFrom: 'desc' },
      }),
      // Вся лента версий, новые сверху: изменение условий оплаты должно быть ВИДНО, а не только
      // подействовать. Иначе спор «мне обещали другой оклад» нечем разрешить.
      this.prisma.payrollProfile.findMany({
        where: { userId },
        orderBy: { effectiveFrom: 'desc' },
        select: { effectiveFrom: true, salary: true, salaryUnit: true, studioProfitPct: true },
      }),
    ]);
    return {
      userId,
      salary: formatSalary(inForce?.salary ?? null),
      // Единица без оклада ничего не значит — см. тот же приём в отчёте.
      salaryUnit: inForce?.salary != null ? inForce.salaryUnit : null,
      effectiveFrom: inForce?.effectiveFrom?.toISOString().slice(0, 7) ?? null,
      components: inForce?.components ?? [],
      studioProfitPct: inForce?.studioProfitPct?.toFixed(2) ?? null,
      history: history.map((h) => ({
        month: h.effectiveFrom.toISOString().slice(0, 7),
        salary: formatSalary(h.salary),
        salaryUnit: h.salary != null ? h.salaryUnit : null,
        studioProfitPct: h.studioProfitPct?.toFixed(2) ?? null,
      })),
    };
  }

  /**
   * Записать условия оплаты, действующие С УКАЗАННОГО МЕСЯЦА.
   *
   * Не правка «текущих условий», а новая версия: прошлое не переписывается. Пока строка была одна,
   * поднятый оклад менял ещё не сведённый прошлый месяц, и сведение выплатило бы не заработанное.
   *
   * Незаданные поля наследуются от версии, действовавшей ДО этого месяца, — чтобы «с августа платим
   * за смену, сумма прежняя» не требовало вводить сумму заново и не обнуляло её молча.
   *
   * `null` в окладе по-прежнему СНИМАЕТ его, и в новой версии это значит «с этого месяца — только
   * доля с работ». Единица при этом сбрасывается: у отсутствующего оклада её нет.
   */
  async upsertProfile(orgId: string, userId: string, dto: UpsertProfileDto) {
    await this.assertOrgUser(orgId, userId);
    const month = dto.month ?? new Date().toISOString().slice(0, 7);
    // `monthBounds` вызывается ради проверки формата: мусорный месяц обязан быть отказом.
    monthBounds(month);
    const effectiveFrom = new Date(`${month}-01T00:00:00.000Z`);

    /**
     * Всё дальнейшее — ПОД ТЕМ ЖЕ advisory-локом, что берут сведение и запись корректировки.
     *
     * Без него проверка «месяц не сведён» и запись условий разъезжаются со сведением: свод считает
     * март по старым условиям и создаёт выплату, а параллельная правка, не увидевшая ещё
     * незакоммиченный свод, пишет мартовским условиям другое значение. Март оказывается закрытым по
     * одним числам, а история условий утверждает другие — и разрешить этот спор нечем.
     */
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${orgId}:${userId}`}))`;
      return this.writeVersion(tx, orgId, userId, dto, { month, effectiveFrom });
    });
  }

  private async writeVersion(
    tx: Prisma.TransactionClient,
    orgId: string,
    userId: string,
    dto: UpsertProfileDto,
    win: { month: string; effectiveFrom: Date },
  ) {
    const { month, effectiveFrom } = win;
    /**
     * Защищается ВЕСЬ ОТРЕЗОК, на котором версия будет действовать, а не только её месяц.
     *
     * Версия действует с её месяца и ДО СЛЕДУЮЩЕЙ. Проверяй мы один месяц — закрыл владелец март,
     * потом вписал февральские условия: февраль не сведён, запись проходит, а март начинает читать
     * февральскую версию, потому что берёт последнюю, начавшуюся не позже его начала. Март
     * выплачен по одному, а история утверждает другое.
     *
     * Верхняя граница — начало следующей версии; если её нет, отрезок открыт вперёд, и достаточно
     * условия «свод кончился не раньше начала версии». Периода в будущем не бывает — `close` его
     * отвергает, — так что открытый вправо отрезок не запрещает ничего лишнего.
     */
    const next = await tx.payrollProfile.findFirst({
      where: { userId, effectiveFrom: { gt: effectiveFrom } },
      orderBy: { effectiveFrom: 'asc' },
      select: { effectiveFrom: true },
    });
    const settled = await tx.payout.findFirst({
      where: {
        orgId,
        userId,
        periodEnd: { gte: effectiveFrom },
        ...(next ? { periodStart: { lt: next.effectiveFrom } } : {}),
      },
      orderBy: { periodStart: 'asc' },
      select: { periodStart: true, periodEnd: true },
    });
    if (settled) {
      const from = settled.periodStart.toISOString().slice(0, 10);
      const to = settled.periodEnd.toISOString().slice(0, 10);
      throw badRequestWithCode(
        `Эти условия действовали бы на уже сведённый период ${from} — ${to}, а он оплачен. Задайте их с месяца после него, а разницу проведите премией или штрафом.`,
        PAYROLL_CODES.PERIOD_SETTLED,
      );
    }

    /**
     * Что донаследовать: САМУ ПРАВИМУЮ ВЕРСИЮ, если она уже есть, и только иначе — предыдущую.
     *
     * Без первого условия правка того же месяца наследовала бы от прошлого: «с этого месяца платим
     * за смену, сумма прежняя» стёрло бы сумму, потому что в прошлом месяце её могло не быть. Поле,
     * которого не касались, обнуляться не должно — тем более денежное.
     */
    const existing = await tx.payrollProfile.findUnique({
      where: { userId_effectiveFrom: { userId, effectiveFrom } },
    });
    const previous =
      existing ??
      (await tx.payrollProfile.findFirst({
        where: { userId, effectiveFrom: { lt: effectiveFrom } },
        orderBy: { effectiveFrom: 'desc' },
      }));

    /**
     * Донаследовать можно только В КОНЕЦ ленты.
     *
     * Унаследованное значение записывается НАВСЕГДА, а не пересчитывается при чтении. Значит версия,
     * вставленная ПЕРЕД уже существующими, замораживает у себя старое число: заведи владелец сентябрь
     * с одной лишь единицей оплаты, а потом июльскую прибавку — август платил бы по-новому, а
     * сентябрь навсегда остался бы на майской сумме. Поле, чей смысл зависит от порядка ввода, —
     * ловушка, поэтому здесь требуется назвать сумму явно.
     */
    if (dto.salary === undefined && !existing) {
      const later = await tx.payrollProfile.findFirst({
        where: { userId, effectiveFrom: { gt: effectiveFrom } },
        select: { effectiveFrom: true },
      });
      if (later) {
        throw badRequestWithCode(
          `Условия на ${month} задаются раньше уже заведённых (с ${later.effectiveFrom.toISOString().slice(0, 7)}), поэтому сумму оклада нужно указать явно — унаследованная застряла бы в будущих месяцах.`,
          PAYROLL_CODES.SALARY_MUST_BE_EXPLICIT,
        );
      }
    }

    // Тот же закон для процента от «осталось студии»: вставка перед уже заведёнными версиями обязана
    // назвать его явно (в том числе null), иначе итог зависел бы от порядка ввода. Двусмысленность есть
    // только там, где процент у человека вообще бывал: у того, у кого его нет ни в одной версии,
    // унаследованный null одинаков при любом порядке — от него не требуем.
    if (dto.studioProfitPct === undefined && !existing) {
      const later = await tx.payrollProfile.findFirst({
        where: { userId, effectiveFrom: { gt: effectiveFrom } },
        select: { effectiveFrom: true },
      });
      const everHadPct = later
        ? (await tx.payrollProfile.count({ where: { userId, studioProfitPct: { not: null } } })) > 0
        : false;
      if (later && everHadPct) {
        throw badRequestWithCode(
          `Условия на ${month} задаются раньше уже заведённых (с ${later.effectiveFrom.toISOString().slice(0, 7)}), поэтому процент от «осталось студии» нужно указать явно — пустым, если его нет.`,
          PAYROLL_CODES.STUDIO_PCT_MUST_BE_EXPLICIT,
        );
      }
    }

    const salary =
      dto.salary === undefined ? (previous?.salary ?? null) : dto.salary === null ? null : new Prisma.Decimal(dto.salary);
    const salaryUnit =
      salary === null ? SalaryUnit.PER_PERIOD : (dto.salaryUnit ?? previous?.salaryUnit ?? SalaryUnit.PER_PERIOD);
    const components = dto.components ?? previous?.components ?? [];
    const studioProfitPct =
      dto.studioProfitPct === undefined
        ? (previous?.studioProfitPct ?? null)
        : dto.studioProfitPct === null || dto.studioProfitPct === 0
          ? null
          : new Prisma.Decimal(dto.studioProfitPct);

    const saved = await tx.payrollProfile.upsert({
      where: { userId_effectiveFrom: { userId, effectiveFrom } },
      create: { orgId, userId, effectiveFrom, salary, salaryUnit, components, studioProfitPct },
      update: { salary, salaryUnit, components, studioProfitPct },
    });
    // Тот же вид, что и у GET: строка с копейками, а не голый Decimal из Prisma, и без единицы, когда
    // оклада нет — в базе она лежит как PER_PERIOD, но без оклада ничего не значит.
    return {
      ...saved,
      salary: formatSalary(saved.salary),
      salaryUnit: saved.salary != null ? saved.salaryUnit : null,
      studioProfitPct: saved.studioProfitPct?.toFixed(2) ?? null,
    };
  }

  async createAdjustment(orgId: string, dto: { userId: string; type: AdjustmentType; amount: number; orderId?: string; note?: string }) {
    await this.assertOrgUser(orgId, dto.userId);
    if (dto.orderId) {
      const order = await this.prisma.order.findFirst({ where: { id: dto.orderId, orgId } });
      if (!order) throw notFoundWithCode('Order not found', PAYROLL_CODES.ORDER_NOT_FOUND);
    }
    /**
     * ТОТ ЖЕ advisory-лок, что берёт `PayoutService.close`, — и только вместе с ним он работает.
     *
     * Свод читает корректировки, чтобы получить сумму, и помечает их `payoutId`. Пока запись аванса
     * и сведение могли идти одновременно, аванс успевал не попасть в сумму и попасть в пометку: он
     * помечался выплаченным, не будучи выплачен, и больше не всплывал никогда. Теперь обе операции
     * встают в очередь друг за другом по (орг, сотрудник) — авансы разным людям по-прежнему пишутся
     * параллельно. Лока здесь мало без того, что свод считает УЖЕ под ним (см. `close`).
     */
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${orgId}:${dto.userId}`}))`;
      /**
       * Время создания ставится ЯВНО и ПОСЛЕ лока.
       *
       * Умолчание колонки — `now()`, а это в Postgres момент НАЧАЛА транзакции. Запись, начатая до
       * того, как свод взял лок, и дождавшаяся его освобождения, получила бы дату внутри уже
       * закрытого периода: свод её не видел, пометить не мог, а будущие своды не подберут — их окно
       * начинается позже. Деньги повисли бы навсегда. Дата, взятая после лока, всегда позже свода.
       */
      return tx.payrollAdjustment.create({
        data: { orgId, userId: dto.userId, type: dto.type, amount: new Prisma.Decimal(dto.amount), orderId: dto.orderId, note: dto.note, createdAt: new Date() },
      });
    });
  }

  async listAdjustments(orgId: string, q: { userId?: string; from?: string; to?: string }) {
    const where: Prisma.PayrollAdjustmentWhereInput = { orgId };
    if (q.userId) where.userId = q.userId;
    if (q.from || q.to) {
      where.createdAt = {};
      if (q.from) where.createdAt.gte = new Date(`${q.from.slice(0, 10)}T00:00:00.000Z`);
      if (q.to) where.createdAt.lte = new Date(`${q.to.slice(0, 10)}T23:59:59.999Z`);
    }
    return this.prisma.payrollAdjustment.findMany({ where, orderBy: { createdAt: 'desc' } });
  }
}
