import { installedModules } from '../installed-modules';
import { Injectable } from '@nestjs/common';
import { IncludedWashStage, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ACTIVE_MASTER } from '../users/active-master';
import { bookingsCount, futureSlotHoldingWhere, lockAllKindPools } from '../bookings/booking-rules';
import { CreateServiceDto, PriceEntryDto, SetNormsDto, UpdateServiceDto } from './dto/service.dto';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { SERVICE_CODES } from './service-error-codes';

function serviceInclude() {
  return { prices: true, norms: installedModules().stock && { include: { material: true } } };
}

function assertUniquePrices(prices: PriceEntryDto[]) {
  const classes = prices.map((p) => p.vehicleClass);
  if (new Set(classes).size !== classes.length) {
    throw badRequestWithCode('Duplicate vehicleClass in prices', SERVICE_CODES.DUPLICATE_VEHICLE_CLASS);
  }
}

// class-validator can't say «≤100 only when kind=PCT» with a static decorator, so the cap lives here.
// FIXED is a sum, not a percent, so it is never capped. `create` calls this on the incoming payload
// (always both fields); `update` calls it on the EFFECTIVE post-merge pair so a partial PATCH can't
// pair an incoming field with a stored one to sneak a PCT>100 config (which floors the pool to 0) past it.
function assertStudioCut(kind: 'PCT' | 'FIXED' | 'MASTER_FIXED' | undefined | null, value: number | undefined) {
  if (kind === 'PCT' && value != null && value > 100) {
    throw badRequestWithCode('studio cut percent must be ≤ 100', SERVICE_CODES.STUDIO_CUT_OVER_100);
  }
}

@Injectable()
export class ServicesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(orgId: string) {
    const rows = await this.prisma.service.findMany({
      where: { orgId },
      include: {
        ...serviceInclude(),
        includedWashTariffs: { select: { stage: true }, orderBy: { stage: 'asc' } },
        // /zapis: an INSTANT service nobody can do is hidden from clients; the screen says so (spec 2026-11-25-zapis-masters).
        _count: { select: { masterSkills: { where: { user: ACTIVE_MASTER } } } },
      },
      // Порядок в поиске — данные студии. `nulls: 'last'` обязателен: без него Postgres кладёт NULL
      // ПЕРВЫМИ на ASC, и услуги, про которые никто ничего не говорил, оказались бы выше названных.
      orderBy: [{ sortOrder: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
    });
    return rows.map(({ _count, ...s }) => ({ ...s, onlineMasters: _count.masterSkills }));
  }

  create(orgId: string, dto: CreateServiceDto) {
    const { prices, masterStudioCutKind, masterStudioCutValue, openPrice: openPriceDto, priceFrom, ...rest } = dto;
    // Open-price invariant: openPrice=true ⇒ the per-class matrix is ignored (no ServicePrice rows are
    // written, whatever the caller sent) and priceFrom is stored; openPrice=false ⇒ priceFrom is null.
    const openPrice = openPriceDto ?? false;
    if (!openPrice && prices) assertUniquePrices(prices);
    assertStudioCut(masterStudioCutKind, masterStudioCutValue);
    return this.prisma.service.create({
      data: {
        ...rest,
        orgId,
        // Explicit, not via `...rest`: these are the fields the product is paid by, and a Decimal column
        // takes a plain number fine through Prisma.
        masterStudioCutKind,
        masterStudioCutValue,
        openPrice,
        priceFrom: openPrice && priceFrom != null ? new Prisma.Decimal(priceFrom) : null,
        prices: !openPrice && prices ? { create: prices } : undefined,
      },
      include: serviceInclude(),
    });
  }

  /**
   * Editing a service REPLACES its whole price set, and that is deliberate: «убрать цену для
   * внедорожника» has to be expressible, and there is no other way to say it.
   *
   * It is also why this is the one endpoint in the product that checks a version. Replacing a SET on a
   * stale read does not overwrite the loser's data — it ERASES it. Admin A opens the sheet, admin B adds
   * a price for the SUV class, A edits the small-car price and saves: A's payload has no SUV price
   * because A never saw one, so B's price is deleted. Nobody is told. And a vanished price is a class of
   * car the studio can no longer take, which is exactly the failure the price screen exists to prevent.
   *
   * So a caller may send the version it read, and if the row has moved it is refused rather than
   * silently winning. Last-write-wins is acceptable for a scalar field somebody was looking at; it is
   * not acceptable for a collection they never saw.
   */
  async update(orgId: string, id: string, dto: UpdateServiceDto) {
    // Skip when the PATCH is turning openPrice on: the matrix is ignored either way, so duplicates in it
    // are not this service's problem.
    if (dto.prices && dto.openPrice !== true) assertUniquePrices(dto.prices);
    const current = await this.assertOwned(orgId, id);

    // Validate the EFFECTIVE (post-merge) cut, not just the incoming payload: a partial PATCH that sends
    // only the value (kind stays PCT from the stored row) or only the kind (value stays 300 from a stored
    // FIXED row) could otherwise slip a PCT>100 config through — which floors the master pool to 0 (silent
    // zero pay). Only touch the guard when the PATCH actually changes a cut field.
    if (dto.masterStudioCutKind !== undefined || dto.masterStudioCutValue !== undefined) {
      const effectiveKind = dto.masterStudioCutKind ?? current.masterStudioCutKind;
      const effectiveValue = dto.masterStudioCutValue ?? Number(current.masterStudioCutValue);
      assertStudioCut(effectiveKind, effectiveValue);
    }

    const { prices, expectedUpdatedAt, openPrice, priceFrom, ...rest } = dto;
    if (expectedUpdatedAt && current.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      // English, and translated by the web (`lib/messages.ts`) like everything else the admin sees. I
      // wrote this one in Russian and it worked — which is exactly the problem: it worked by bypassing
      // the layer that exists so the API has one language and the studio has another.
      throw conflictWithCode(
        'Service was changed by someone else; reopen it to avoid overwriting their edit',
        SERVICE_CODES.CHANGED_BY_SOMEONE_ELSE,
      );
    }

    if (openPrice !== undefined && openPrice !== current.openPrice) {
      const pending = await this.prisma.booking.findFirst({
        where: {
          orgId,
          serviceIds: { has: id },
          status: { in: ['REQUEST', 'CONFIRMED', 'ARRIVED'] },
          order: { is: null },
        },
        select: { id: true },
      });
      if (pending) {
        throw badRequestWithCode(
          'Нельзя сменить тип цены услуги: есть незакрытые записи с ней. Закройте или отмените их сначала.',
          SERVICE_CODES.PRICE_TYPE_HAS_OPEN_BOOKINGS,
        );
      }
    }

    // The open-price invariant (openPrice=true ⇒ clear the matrix, keep priceFrom; openPrice=false ⇒
    // priceFrom is null) only fires when the PATCH explicitly mentions `openPrice`. A PATCH that never
    // touches it must leave the service's current openPrice/priceFrom and price-set behaviour alone —
    // otherwise every unrelated edit (renaming a service, say) would silently flip it back off.
    const openPriceChanged = openPrice !== undefined;
    // Effective open state after this PATCH: explicit value wins, otherwise whatever is already stored.
    // A service that is (or becomes) open must NEVER get its matrix written — even when this PATCH also
    // sends `prices` (e.g. a stale client re-submitting a form) — that would break the empty-matrix
    // invariant an open-price service relies on.
    const effectiveOpenPrice = openPriceChanged ? openPrice : current.openPrice;
    const pricesUpdate = effectiveOpenPrice
      ? openPriceChanged
        ? { deleteMany: {}, create: [] } // flipping on this PATCH: drop any stored per-class rows
        : undefined // already open, staying open: matrix stays empty, incoming `prices` (if any) ignored
      : prices
        ? { deleteMany: {}, create: prices }
        : undefined;

    const write = (db: Prisma.TransactionClient | PrismaService, fields: typeof rest = rest) =>
      db.service.update({
        where: { id },
        data: {
          ...fields,
          ...(openPriceChanged
            ? { openPrice, priceFrom: openPrice && priceFrom != null ? new Prisma.Decimal(priceFrom) : null }
            : {}),
          // Replace the whole price set when prices are provided (or cleared by the invariant above).
          ...(pricesUpdate ? { prices: pricesUpdate } : {}),
          // STAMPED BY HAND, and it has to be. `@updatedAt` fires when Prisma writes the PARENT row — and
          // an edit that only touches `prices` is a nested write, so Prisma can leave the parent alone and
          // the version never moves. The guard above would then wave through the exact edit it exists to
          // catch: change a price, and the next stale sheet still thinks it is looking at the current one.
          // A price change IS a change to the service, so the row says so.
          updatedAt: new Date(),
        },
        include: serviceInclude(),
      });

    // Service.postKind decides which pool every booking of this service is counted in, and bookings
    // carry that decision denormalized as `Booking.kind` (#93). Changing it under future slot-holding
    // bookings would leave them counted in the wrong pool, so an ACTUAL change is refused while any
    // exist; the owner takes the service out of them, cancels them, or makes a new service instead.
    // The sheet always sends `postKind`, so an unchanged value must not even reach the check.
    //
    // Count and write share one transaction under BOTH pool locks — a booking holds the lock of the
    // pool it derived from this service, and it re-derives its type once it holds it
    // (`BookingsService.lockSlotForServices`), so neither side can slip past the other.
    //
    // An unchanged `postKind` is DROPPED from the write, not sent back: `current` was read before any
    // lock, so writing it back would silently revert a postKind change another request made — under the
    // locks, with the check — in the meantime, and strand the bookings that came after it.
    if (rest.postKind === undefined || rest.postKind === current.postKind) {
      const withoutPostKind = { ...rest };
      delete withoutPostKind.postKind;
      return write(this.prisma, withoutPostKind);
    }
    return this.prisma.$transaction(async (tx) => {
      await lockAllKindPools(tx, orgId);
      // Re-read under the locks: the pre-lock `current` may be stale. If the service already has the
      // requested kind, nothing moves between pools and there is nothing to refuse.
      const fresh = await tx.service.findFirst({ where: { id, orgId }, select: { postKind: true } });
      if (!fresh) throw notFoundWithCode('Not Found', SERVICE_CODES.NOT_FOUND);
      if (fresh.postKind === rest.postKind) return write(tx);
      const blocking = await tx.booking.count({
        where: { orgId, serviceIds: { has: id }, ...futureSlotHoldingWhere() },
      });
      if (blocking > 0) {
        throw conflictWithCode(
          `Нельзя сменить тип поста у услуги: впереди ${bookingsCount(blocking)} с ней. Уберите услугу из ` +
            `этих записей или отмените их — либо заведите новую услугу с нужным типом поста.`,
          SERVICE_CODES.POST_KIND_HAS_FUTURE_BOOKINGS,
        );
      }
      return write(tx);
    });
  }

  async setWashTariff(orgId: string, stage: IncludedWashStage, serviceId: string | null) {
    if (serviceId === null) {
      await this.prisma.includedWashTariff.deleteMany({ where: { orgId, stage } });
    } else {
      await this.prisma.$transaction(async (tx) => {
        // A concurrent archive or price-type edit must finish before validation, or after the selection.
        const [service] = await tx.$queryRaw<{ active: boolean; open_price: boolean }[]>`
          SELECT active, open_price FROM services WHERE org_id = ${orgId} AND id = ${serviceId} FOR SHARE`;
        if (!service) throw notFoundWithCode('Not Found', SERVICE_CODES.NOT_FOUND);
        // A price edit stamps this parent row. Use a new statement after the lock: a subquery
        // in the locking SELECT could see the old matrix after waiting for a concurrent edit.
        const priceRow = await tx.servicePrice.findFirst({
          where: { serviceId, price: { gte: 0 } }, select: { id: true },
        });
        if (!service.active || service.open_price || !priceRow) {
          throw badRequestWithCode(
            'Choose an active fixed-price service with a price for at least one vehicle class',
            SERVICE_CODES.WASH_TARIFF_UNAVAILABLE,
          );
        }
        await tx.includedWashTariff.upsert({
          where: { orgId_stage: { orgId, stage } },
          create: { orgId, stage, serviceId },
          update: { serviceId },
        });
      });
    }
    return { stage, serviceId };
  }

  async setWrapEligibility(orgId: string, id: string, eligible: boolean) {
    const updated = await this.prisma.service.updateMany({
      where: { id, orgId, ...(eligible && { active: true }) },
      data: { includesWrapWashes: eligible },
    });
    if (!updated.count) {
      await this.assertOwned(orgId, id);
      throw badRequestWithCode('Choose an active service', SERVICE_CODES.WRAP_SERVICE_ARCHIVED);
    }
    return { id, includesWrapWashes: eligible };
  }

  async setNorms(orgId: string, id: string, dto: SetNormsDto) {
    // Reject duplicates before the ownership count so a mismatch there always means 404.
    const materialIds = dto.norms.map((n) => n.materialId);
    if (new Set(materialIds).size !== materialIds.length) {
      throw badRequestWithCode('Duplicate materialId in norms', SERVICE_CODES.DUPLICATE_MATERIAL);
    }
    await this.assertOwned(orgId, id);
    // Materials must belong to the same org.
    const count = await this.prisma.material.count({
      where: { orgId, id: { in: dto.norms.map((n) => n.materialId) } },
    });
    if (count !== dto.norms.length) throw notFoundWithCode('Material not found', SERVICE_CODES.MATERIAL_NOT_FOUND);
    return this.prisma.service.update({
      where: { id },
      data: { norms: { deleteMany: {}, create: dto.norms } },
      include: serviceInclude(),
    });
  }

  /** Returns the row, because the version guard in `update` needs it — and reading it twice would race
      with the very edit it is there to catch. */
  private async assertOwned(orgId: string, id: string) {
    const service = await this.prisma.service.findFirst({ where: { id, orgId } });
    if (!service) throw notFoundWithCode('Not Found', SERVICE_CODES.NOT_FOUND);
    return service;
  }
}
