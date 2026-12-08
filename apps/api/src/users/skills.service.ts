import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { notFoundWithCode } from '../common/coded-exception';
import { USER_CODES } from './user-error-codes';

/**
 * Какие работы умеет мастер.
 *
 * Это ПОДСКАЗКА в момент выбора, а не право: пустой набор означает «никто не отметил», а не «не
 * умеет», и мешать работать на таком основании нельзя. Поэтому здесь нет ни одной проверки вида
 * «можно ли назначить» — её не существует ни здесь, ни где-либо ещё.
 */
@Injectable()
export class SkillsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(orgId: string, userId: string) {
    await this.ensureUser(orgId, userId);
    const rows = await this.prisma.masterSkill.findMany({
      where: { orgId, userId },
      select: { serviceId: true },
      orderBy: { serviceId: 'asc' },
    });
    return { serviceIds: rows.map((r) => r.serviceId) };
  }

  /**
   * Заменяет набор ЦЕЛИКОМ и в одной транзакции: снаружи это одно действие, и половина применённого
   * набора была бы состоянием, которого человек на экране не видел.
   */
  async set(orgId: string, userId: string, serviceIds: string[]) {
    await this.ensureUser(orgId, userId);

    const unique = [...new Set(serviceIds)];
    if (unique.length) {
      // Услуги ОБЯЗАНЫ быть свои. Молча отбросить чужую нельзя: тогда маршрут превратился бы в
      // проверку существования чужих id — принялось, значит такой id есть.
      const own = await this.prisma.service.count({ where: { orgId, id: { in: unique } } });
      // Чужая и выдуманная услуга отвечают одинаково: 404 (существование не выдаём).
      if (own !== unique.length) throw notFoundWithCode('Service not found', USER_CODES.SERVICE_NOT_FOUND);
    }

    await this.prisma.$transaction(async (tx) => {
      /**
       * Блокируем строку сотрудника: без неё два одновременных сохранения (две вкладки, владелец и
       * он же с телефона) могут ОБА удалить перед тем, как оба запишут, и в базе останется
       * объединение двух наборов — галочки, которых человек на экране не оставлял, при том что
       * маршрут обещает «набор заменяется целиком».
       *
       * ЧЕСТНО: воспроизвести это тестом не вышло — два запроса через один процесс Nest не
       * перекрываются настолько, даже начиная с пустого набора, где удалять нечего и блокировок
       * строк не возникает. Тест, который не может упасть, заявлял бы покрытие, которого нет,
       * поэтому его здесь нет, а замок есть: он стоит одну строку и выражает правило прямо.
       * Тот же замок, что при замене аватарки.
       */
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} AND org_id = ${orgId} FOR UPDATE`;
      await tx.masterSkill.deleteMany({ where: { orgId, userId } });
      if (unique.length) {
        await tx.masterSkill.createMany({ data: unique.map((serviceId) => ({ orgId, userId, serviceId })) });
      }
    });
    return this.get(orgId, userId);
  }

  /** `findFirst` с orgId, а не `findUnique` по id: чужой мастер должен НЕ НАХОДИТЬСЯ. */
  private async ensureUser(orgId: string, userId: string) {
    const user = await this.prisma.user.findFirst({ where: { id: userId, orgId }, select: { id: true } });
    if (!user) throw notFoundWithCode('User not found', USER_CODES.NOT_FOUND);
  }
}
