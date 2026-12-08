import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { normalizePlate } from '../vehicles/plate';
import { endOfDayMoscow } from './moscow-day';
import { SmartgateService } from './smartgate.service';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { SMARTGATE_CODES } from './smartgate-error-codes';

/**
 * Выдача/отзыв гостевого пропуска SmartGate, привязанного к брони.
 *
 * Один активный (ISSUED/ARRIVED) пропуск на бронь — второй issue() до revoke() бьёт в 409,
 * а не тихо переиздаёт (иначе на шлагбауме окажется вторая запись на ту же машину).
 */
@Injectable()
export class GatePassService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly smartgate: SmartgateService,
    private readonly audit: AuditService,
  ) {}

  async issue(orgId: string, bookingId: string, viewer: { userId: string }) {
    if (!this.smartgate.enabled) throw new ServiceUnavailableException('Интеграция SmartGate не настроена');
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, orgId },
      include: { vehicle: true, client: { select: { name: true, phone: true } } },
    });
    if (!booking) throw notFoundWithCode('Not Found', SMARTGATE_CODES.BOOKING_NOT_FOUND);
    if (!booking.vehicleId || !booking.vehicle?.plate) throw badRequestWithCode('У машины нет госномера', SMARTGATE_CODES.PLATE_MISSING);
    if (!booking.startsAt) throw badRequestWithCode('У брони нет времени визита', SMARTGATE_CODES.VISIT_TIME_MISSING);

    const existing = await this.prisma.gatePass.findFirst({ where: { bookingId, status: { in: ['ISSUED', 'ARRIVED'] } } });
    if (existing) throw conflictWithCode('Пропуск уже выдан', SMARTGATE_CODES.PASS_ALREADY_ISSUED);

    const scheduleEnd = endOfDayMoscow(booking.startsAt);
    const smartgateVehicleId = await this.smartgate.issueVehicle({
      plate: booking.vehicle.plate,
      scheduleEndAt: Math.floor(scheduleEnd.getTime() / 1000),
      driver: booking.client?.name ?? '',
      driverPhone: booking.client?.phone ?? '',
      comment: `Бронь ${booking.startsAt.toISOString().slice(0, 10)}${booking.client?.name ? `, ${booking.client.name}` : ''}`,
    });

    const pass = await this.prisma.gatePass.create({
      data: {
        orgId,
        bookingId,
        vehicleId: booking.vehicleId,
        plate: booking.vehicle.plate,
        plateNormalized: normalizePlate(booking.vehicle.plate)!,
        smartgateVehicleId,
        scheduleEndAt: scheduleEnd,
        status: 'ISSUED',
        createdById: viewer.userId,
      },
    });
    await this.audit.record({
      orgId,
      userId: viewer.userId,
      action: 'GATE_PASS_ISSUED',
      entityType: 'bookings',
      entityId: bookingId,
      metadata: { plate: booking.vehicle.plate, smartgateVehicleId },
    });
    return pass;
  }

  async revoke(orgId: string, bookingId: string, viewer: { userId: string }) {
    const pass = await this.prisma.gatePass.findFirst({ where: { orgId, bookingId, status: { in: ['ISSUED', 'ARRIVED'] } } });
    if (!pass) throw notFoundWithCode('Активный пропуск не найден', SMARTGATE_CODES.PASS_NOT_FOUND);
    if (!this.smartgate.enabled) throw new ServiceUnavailableException('Интеграция SmartGate не настроена');
    await this.smartgate.revokeVehicle(pass.smartgateVehicleId);
    await this.prisma.gatePass.update({ where: { id: pass.id }, data: { status: 'CANCELLED' } });
    await this.audit.record({
      orgId,
      userId: viewer.userId,
      action: 'GATE_PASS_REVOKED',
      entityType: 'bookings',
      entityId: bookingId,
      metadata: { smartgateVehicleId: pass.smartgateVehicleId },
    });
  }
}
