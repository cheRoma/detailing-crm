import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';
import { normalizePlate } from './plate';
import { conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { VEHICLE_CODES } from './vehicle-error-codes';

/**
 * Поля машины, КОТОРЫЕ ПЕЧАТАЕТ акт приёмки (`act-render.ts`: заголовок и строка `.car`). Правка любого
 * из них меняет уже подписанный документ, поэтому именно они — и только они — заперты после
 * финализации. Добавляешь поле в рендер акта — добавь его сюда, иначе новая строка документа окажется
 * правимой задним числом.
 */
const PRINTED_ON_ACT = ['make', 'model', 'plate'] as const;

const touchesPrintedFields = (dto: UpdateVehicleDto): boolean =>
  PRINTED_ON_ACT.some((field) => dto[field] !== undefined);

/**
 * «Модели нет» имеет ОДНО представление в базе — `null`.
 *
 * Пустая строка приезжает сама собой: старая вкладка, форма, которая шлёт все поля, внешний клиент.
 * Инлайновые пути (`POST /bookings`, `POST /orders/walk-in`) приводят её к `null` у себя, и прямые
 * маршруты машины обязаны делать то же, иначе одно и то же состояние лежит в базе двумя способами —
 * и любой будущий `WHERE model IS NULL` начнёт врать.
 */
const normalizedModel = <T extends { model?: string | null }>(dto: T): { model?: string | null } =>
  // Три входа означают одно и то же: пустая строка, строка из пробелов и ЯВНЫЙ null (его шлёт карточка
  // записи, когда модель стирают, и `@IsOptional()` пропускает его мимо `@IsString()`). Отсутствие
  // поля — четвёртый случай и единственный, который значит «не трогай».
  dto.model === undefined ? {} : { model: dto.model?.trim() || null };

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `plate` searches by number, `clientId` filters by owner. A plate search returns the owner too:
   * the admin at the gate has a number and needs to know whose car just drove in.
   */
  list(orgId: string, clientId?: string, plate?: string) {
    const needle = normalizePlate(plate);
    return this.prisma.vehicle.findMany({
      where: {
        orgId,
        ...(clientId ? { clientId } : {}),
        // Partial numbers are the common case — the admin reads the last three digits off the gate
        // camera. `contains` cannot use the index; one org's fleet is small. Revisit at 100k cars.
        ...(needle ? { plateNormalized: { contains: needle } } : {}),
      },
      ...(needle ? { include: { client: { select: { id: true, name: true, phone: true } } } } : {}),
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(orgId: string, dto: CreateVehicleDto) {
    // Client must belong to the same org.
    const client = await this.prisma.client.findFirst({ where: { id: dto.clientId, orgId } });
    if (!client) throw notFoundWithCode('Client not found', VEHICLE_CODES.CLIENT_NOT_FOUND);
    return this.prisma.vehicle.create({
      data: { ...dto, ...normalizedModel(dto), orgId, plateNormalized: normalizePlate(dto.plate) },
    });
  }

  async update(orgId: string, id: string, dto: UpdateVehicleDto) {
    return this.prisma.$transaction(async (tx) => {
      /**
       * Строка машины захватывается ПЕРВОЙ, до чтения актов.
       *
       * `AcceptanceActsService.finalize` берёт этот же лок (сразу после лока заказа), поэтому
       * «есть ли подписанный акт» и «пишем новую марку» происходят под одним замком с финализацией.
       * Без него проверка читала бы состояние ДО захвата: акт финализируется в окне между чтением и
       * записью — и правка меняет документ, который в этот момент как раз подписали.
       */
      await tx.$executeRaw`SELECT id FROM vehicles WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      const vehicle = await tx.vehicle.findFirst({ where: { id, orgId }, select: { id: true } });
      if (!vehicle) throw notFoundWithCode('Not Found', VEHICLE_CODES.NOT_FOUND);
      /**
       * Машина, названная в ПОДПИСАННОМ акте, не правится.
       *
       * `AcceptanceAct` не хранит снимка машины — только `vehicleId`, — а марку, модель и номер печатает
       * из этой строки в момент рендера. Значит правка здесь меняет документ, который клиент уже
       * подписал, в обход триггера `acceptance_acts_freeze`: тот стережёт СТРОКИ акта, но не то, что акт
       * показывает.
       *
       * Запрет держится за то, ЧТО НАПЕЧАТАНО, а не за строку машины целиком (`PRINTED_ON_ACT`).
       * Дозаполнение модели он ловит — это такая же правка бумаги, как смена марки. А класс кузова на
       * акте не печатается ни разу: запрещать его правку значило бы, что вернувшейся машине с давним
       * актом нельзя поправить класс перед новой ценой — запрет там, где документу ничего не грозит.
       *
       * Выход из положения назван в самом сообщении: приехала другая машина — прицепить другую
       * (`PATCH /bookings/:id { vehicle }`), а не переписывать эту.
       */
      const signed = touchesPrintedFields(dto)
        ? await tx.acceptanceAct.findFirst({
            where: { orgId, vehicleId: id, finalizedAt: { not: null } },
            select: { id: true },
          })
        : null;
      if (signed) {
        throw conflictWithCode(
          'Эта машина уже в подписанном акте приёмки. Если приехала другая машина — прицепите её к записи, а не переписывайте эту.',
          VEHICLE_CODES.IN_SIGNED_ACT,
        );
      }
      return tx.vehicle.update({
        where: { id },
        // Re-derive only when the plate itself is edited: an unrelated PATCH must never recompute
        // (and possibly blank) a plate the caller never mentioned.
        data: {
          ...dto,
          ...normalizedModel(dto),
          ...(dto.plate !== undefined ? { plateNormalized: normalizePlate(dto.plate) } : {}),
        },
      });
    });
  }
}
