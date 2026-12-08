import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtPayload } from '../auth/auth.service';
import { badRequestWithCode, conflictWithCode } from '../common/coded-exception';
import { PrismaService } from '../prisma/prisma.service';
import { adminName, assertCurrentAdmin, lockShiftDay, requireActiveAdmin } from './admin-intake';
import { SelectAdminDto } from './dto/select-admin.dto';
import { PAYROLL_CODES } from './payroll-error-codes';
import { lockSettlement } from './settlement-lock';

function shiftDay(raw: string) {
  const date = new Date(`${raw}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== raw) {
    throw badRequestWithCode('Укажите дату смены в формате ГГГГ-ММ-ДД', PAYROLL_CODES.SHIFT_DATE_INVALID);
  }
  return date;
}

async function roster(db: Prisma.TransactionClient, orgId: string, day: Date) {
  const [admins, shift] = await Promise.all([
    db.user.findMany({ where: { orgId, active: true, role: 'ADMIN' }, select: adminName, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    db.adminShift.findUnique({ where: { orgId_day: { orgId, day } }, select: { admin: { select: adminName } } }),
  ]);
  return { day: day.toISOString().slice(0, 10), adminId: shift?.admin.id ?? null, assignedAdmin: shift?.admin ?? null, admins };
}

@Controller('admin-shifts')
@Roles('OWNER', 'ADMIN')
export class AdminShiftsController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  get(@CurrentUser() user: JwtPayload, @Query('day') raw: string) {
    return roster(this.db, user.orgId, shiftDay(raw));
  }

  @Put(':day')
  @Roles('OWNER')
  set(@CurrentUser() { orgId }: JwtPayload, @Param('day') raw: string, @Body() { adminId, expectedAdminId }: SelectAdminDto) {
    const day = shiftDay(raw);
    return this.db.$transaction(async (tx) => {
      await lockShiftDay(tx, orgId, raw);
      const where = { orgId_day: { orgId, day } };
      const previous = await tx.adminShift.findUnique({ where });
      if ((previous?.adminId ?? null) !== adminId) {
        assertCurrentAdmin(previous?.adminId ?? null, expectedAdminId);
        const affected = [previous?.adminId, adminId].filter((id): id is string => id != null);
        await lockSettlement(tx, orgId, affected, 'close');
        if (adminId !== null) await requireActiveAdmin(tx, orgId, adminId);
        const closed = await tx.payout.findFirst({
          where: { orgId, userId: { in: affected }, periodStart: { lte: day }, periodEnd: { gte: day } },
          select: { id: true },
        });
        if (closed) throw conflictWithCode('Зарплата за эту смену уже сведена', PAYROLL_CODES.PERIOD_SETTLED);
        if (adminId === null) await tx.adminShift.delete({ where });
        else await tx.adminShift.upsert({ where, create: { orgId, day, adminId }, update: { adminId } });
      }
      return roster(tx, orgId, day);
    });
  }
}
