import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { badRequestWithCode, notFoundWithCode } from '../common/coded-exception';
import { USER_CODES } from './user-error-codes';

// Never expose password/refresh hashes outside the service.
const SAFE_SELECT = {
  id: true, orgId: true, phone: true, name: true, role: true,
  tgId: true, active: true, createdAt: true,
  position: true, birthDate: true, hiredAt: true, photoId: true,
} as const;

/** «1990-05-17» → полночь UTC того же дня. Хвост после даты (если пришёл ISO с временем) отброшен. */
function calendarDay(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  list(orgId: string) {
    return this.prisma.user.findMany({ where: { orgId }, select: SAFE_SELECT, orderBy: { name: 'asc' } });
  }

  /** Одна карточка. `findFirst` с orgId, а не `findUnique` по id: чужой сотрудник должен НЕ НАХОДИТЬСЯ. */
  async getOne(orgId: string, id: string) {
    const user = await this.prisma.user.findFirst({ where: { id, orgId }, select: SAFE_SELECT });
    if (!user) throw notFoundWithCode('User not found', USER_CODES.NOT_FOUND);
    return user;
  }

  /**
   * Активные мастера для выбора.
   *
   * Без параметров — ровно `{ id, name }`, как было всегда: у маршрута есть живые вызывающие, и
   * менять форму ответа «заодно» нельзя.
   *
   * С параметрами добавляются ПОДСКАЗКИ, и обе — именно подсказки:
   *   · `canDo` говорит про НАШИ ДАННЫЕ, а не про человека. `false` означает «никто не отмечал», а
   *     не «не умеет», поэтому никто из списка не исчезает — умеющие просто встают выше.
   *   · `absence` говорит про РЕАЛЬНОСТЬ: человека в этот день нет. Он тоже остаётся в списке —
   *     назначить можно, интерфейс переспросит. Мастер выходит на день подменить, отпуск отмечают
   *     задним числом, а брони уже стоят.
   */
  async listMasters(orgId: string, opts: { serviceId?: string; on?: string } = {}) {
    const masters = await this.prisma.user.findMany({
      where: { orgId, role: 'MASTER', active: true },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    if (!opts.serviceId && !opts.on) return masters;

    const ids = masters.map((m) => m.id);

    const skilled = opts.serviceId
      ? new Set(
          (
            await this.prisma.masterSkill.findMany({
              where: { orgId, serviceId: opts.serviceId, userId: { in: ids } },
              select: { userId: true },
            })
          ).map((r) => r.userId),
        )
      : null;

    const away = new Map<string, { id: string; kind: string; startsOn: Date; endsOn: Date }>();
    if (opts.on) {
      const day = new Date(`${opts.on.slice(0, 10)}T00:00:00.000Z`);
      const rows = await this.prisma.absence.findMany({
        // Обе границы включительные — на границе стоит человек, которого либо ждут, либо нет.
        where: { orgId, userId: { in: ids }, startsOn: { lte: day }, endsOn: { gte: day } },
        select: { id: true, userId: true, kind: true, startsOn: true, endsOn: true },
        orderBy: { endsOn: 'desc' },
      });
      for (const r of rows)
        if (!away.has(r.userId)) away.set(r.userId, { id: r.id, kind: r.kind, startsOn: r.startsOn, endsOn: r.endsOn });
    }

    const decorated = masters.map((m) => ({
      ...m,
      ...(skilled ? { canDo: skilled.has(m.id) } : {}),
      ...(opts.on ? { absence: away.get(m.id) ?? null } : {}),
    }));

    // Сортировка — и есть подсказка: умеющие первыми, остальные по имени. Отсутствующих НЕ опускаем:
    // про них говорит ярлык и вопрос при сохранении, а перестановка списка под ногами того, кто уже
    // ищет глазами нужное имя, помогает меньше, чем мешает.
    if (!skilled) return decorated;
    return decorated.sort((a, b) => {
      const aCan = 'canDo' in a && a.canDo ? 0 : 1;
      const bCan = 'canDo' in b && b.canDo ? 0 : 1;
      return aCan !== bCan ? aCan - bCan : a.name.localeCompare(b.name, 'ru');
    });
  }

  async create(orgId: string, dto: CreateUserDto) {
    const { password, ...rest } = dto;
    return this.prisma.user.create({
      data: { ...rest, orgId, passwordHash: await argon2.hash(password) },
      select: SAFE_SELECT,
    });
  }

  /**
   * `actorId` is who is doing this, and it is here to guard the two ways an owner can lock himself out
   * of his own studio for good. Both are one-way doors: there is no «forgot password» in this system and
   * no second owner to let him back in — the only route home is a developer with database access.
   *
   *   1. Deactivating YOURSELF. One click, and the session you are holding is the last one you will get.
   *   2. Deactivating the LAST active owner. Same door, entered from the side: an owner may deactivate
   *      another owner, right up until there are none left.
   *
   * Enforced here rather than in the screen, because a rule that only lives in the UI is a rule that
   * holds until someone opens the API directly — and this one has no undo.
   */
  async update(orgId: string, id: string, dto: UpdateUserDto, actorId?: string, actorSessionId?: string) {
    const existing = await this.prisma.user.findFirst({ where: { id, orgId } });
    if (!existing) throw notFoundWithCode('Not Found', USER_CODES.NOT_FOUND);

    if (dto.active === false && existing.active) {
      if (actorId && id === actorId) {
        throw badRequestWithCode('You cannot deactivate yourself', USER_CODES.CANNOT_DEACTIVATE_SELF);
      }
      if (existing.role === 'OWNER') {
        const owners = await this.prisma.user.count({ where: { orgId, role: 'OWNER', active: true } });
        if (owners <= 1) {
          throw badRequestWithCode('The last active owner cannot be deactivated', USER_CODES.LAST_OWNER);
        }
      }
    }

    const { password, birthDate, hiredAt, ...rest } = dto;
    // A new password or a deactivation signs the person out everywhere — that is what changing a
    // password is FOR when a phone is lost. One exception: the device an owner changes his OWN password
    // from stays signed in, or the form would throw him out mid-save.
    const revoke = Boolean(password) || (dto.active === false && existing.active);
    const keep = id === actorId && actorSessionId ? actorSessionId : undefined;
    // Hashed before the transaction: argon2 is deliberately slow and must not hold it open.
    const passwordHash = password ? await argon2.hash(password) : undefined;
    return this.prisma.$transaction(async (tx) => {
      if (revoke) {
        // The same user-row lock `AuthService.login` takes before inserting a session — see there.
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
        await tx.authSession.deleteMany({ where: { userId: id, ...(keep ? { id: { not: keep } } : {}) } });
      }
      return tx.user.update({
        where: { id },
        data: {
          ...rest,
          ...(passwordHash ? { passwordHash } : {}),
          // Календарный день, а не момент. `new Date('1990-05-17')` — это полночь UTC, и колонка
          // `@db.Date` возьмёт из неё ровно ту дату; парсить с локальной зоной значило бы однажды
          // записать 16-е тому, кто родился 17-го.
          // `undefined` — не присылали, не трогаем. `null` — присылали пустое, стираем.
          ...(birthDate !== undefined ? { birthDate: birthDate === null ? null : calendarDay(birthDate) } : {}),
          ...(hiredAt !== undefined ? { hiredAt: hiredAt === null ? null : calendarDay(hiredAt) } : {}),
        },
        select: SAFE_SELECT,
      });
    });
  }
}
