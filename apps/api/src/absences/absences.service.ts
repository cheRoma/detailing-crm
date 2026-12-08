import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAbsenceDto } from './dto/create-absence.dto';
import { ListAbsencesDto } from './dto/list-absences.dto';
import { badRequestWithCode, notFoundWithCode } from '../common/coded-exception';
import { ABSENCE_CODES } from './absence-error-codes';

/** «2026-08-10» → полночь UTC того же дня. Колонка `@db.Date` хранит именно день. */
function calendarDay(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

/**
 * Отсутствие — ФАКТ, который отмечает человек, а не вывод системы.
 *
 * Графика работы в проекте нет: ни смен, ни расписания, ни рабочих дней мастера. Поэтому прогул не от
 * чего отсчитывать — система не знает, что мастера ждали во вторник. Метку ставит тот, кто знал.
 *
 * И деньги отсюда НЕ двигаются. Прогул не выписывает штраф сам, отпуск не начисляет оплату сам:
 * связать даты с выплатами напрямую значит сделать так, что опечатка в дате меняет человеку зарплату.
 * Механизм штрафов существует отдельно, и нажимает его владелец.
 */
@Injectable()
export class AbsencesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(orgId: string, actorId: string, dto: CreateAbsenceDto) {
    const user = await this.prisma.user.findFirst({ where: { id: dto.userId, orgId }, select: { id: true } });
    if (!user) throw notFoundWithCode('User not found', ABSENCE_CODES.USER_NOT_FOUND);

    const startsOn = calendarDay(dto.startsOn);
    const endsOn = calendarDay(dto.endsOn);
    if (endsOn < startsOn) throw badRequestWithCode('endsOn is before startsOn', ABSENCE_CODES.ENDS_BEFORE_START);

    return this.prisma.absence.create({
      data: { orgId, userId: dto.userId, kind: dto.kind, startsOn, endsOn, note: dto.note ?? null, createdBy: actorId },
    });
  }

  list(orgId: string, q: ListAbsencesDto) {
    const on = q.on ? calendarDay(q.on) : null;
    return this.prisma.absence.findMany({
      where: {
        orgId,
        ...(q.userId ? { userId: q.userId } : {}),
        // ОБЕ границы включительные: `lte`/`gte`, а не строгие. На границе стоит человек, которого
        // либо ждут на работу, либо нет.
        ...(on ? { startsOn: { lte: on }, endsOn: { gte: on } } : {}),
      },
      orderBy: [{ startsOn: 'desc' }],
    });
  }

  async remove(orgId: string, id: string) {
    // `deleteMany` с orgId, а не `delete` по id: чужое отсутствие должно НЕ НАЙТИСЬ, а не удалиться.
    const { count } = await this.prisma.absence.deleteMany({ where: { id, orgId } });
    if (count === 0) throw notFoundWithCode('Absence not found', ABSENCE_CODES.NOT_FOUND);
    return { deleted: true };
  }
}
