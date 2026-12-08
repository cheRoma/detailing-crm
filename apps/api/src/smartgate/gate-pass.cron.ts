import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePlate } from '../vehicles/plate';
import { SmartgateService } from './smartgate.service';

/**
 * Опрашивает SmartGate на предмет проездов и переводит выданные пропуска ISSUED → ARRIVED.
 *
 * Матчим по НОРМАЛИЗОВАННОМУ номеру с обеих сторон: наш `plateNormalized` уже нормализован при
 * выдаче, а `grz` с ворот приходит кириллицей и должен пройти через тот же `normalizePlate`,
 * иначе гомоглифы (М≠M) никогда не совпадут. Идемпотентно: выбираем только status:'ISSUED',
 * так что уже прибывший пропуск повторно не тронется.
 */
@Injectable()
export class GatePassCron {
  private readonly logger = new Logger(GatePassCron.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly smartgate: SmartgateService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async tick(): Promise<void> {
    if (!this.smartgate.enabled) return;
    try {
      await this.sweep();
    } catch (e) {
      this.logger.warn(`gate pass sweep failed: ${(e as Error).message}`);
    }
  }

  async sweep(): Promise<void> {
    const now = new Date();
    const active = await this.prisma.gatePass.findMany({ where: { status: 'ISSUED', scheduleEndAt: { gte: now } } });
    if (active.length === 0) return;

    const from = Math.floor(Math.min(...active.map((p) => p.createdAt.getTime())) / 1000);
    const to = Math.floor(now.getTime() / 1000);
    const arrivals = await this.smartgate.findArrivals(from, to);

    // нормализованный номер → самое раннее время проезда
    const seen = new Map<string, number>();
    for (const a of arrivals) {
      const norm = normalizePlate(a.grz);
      if (!norm) continue;
      const prev = seen.get(norm);
      if (prev === undefined || a.timestamp < prev) seen.set(norm, a.timestamp);
    }
    for (const p of active) {
      const ts = seen.get(p.plateNormalized);
      if (ts === undefined) continue;
      await this.prisma.gatePass.update({ where: { id: p.id }, data: { status: 'ARRIVED', arrivedAt: new Date(ts * 1000) } });
    }
  }
}
