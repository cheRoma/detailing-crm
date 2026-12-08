import { randomUUID } from 'node:crypto';
import { Prisma, VehicleClass } from '@prisma/client';
import type { OrderBundleInputDto } from '../orders/dto/create-order.dto';
import { ORDER_CODES } from '../orders/order-error-codes';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BundleItemDto, CreateBundleDto, UpdateBundleDto } from './dto/bundle.dto';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { BUNDLE_CODES } from './bundle-error-codes';

const INCLUDE = {
  items: { include: { prices: true, service: { select: { name: true } } }, orderBy: { position: 'asc' as const } },
};

/** Один и тот же класс кузова не может встречаться дважды у одного компонента. */
function assertUniquePrices(items: BundleItemDto[]) {
  for (const it of items) {
    const classes = it.prices.map((p) => p.vehicleClass);
    if (new Set(classes).size !== classes.length) {
      throw badRequestWithCode('Duplicate vehicleClass in bundle item prices', BUNDLE_CODES.DUPLICATE_VEHICLE_CLASS);
    }
  }
}

/** Одна услуга не может входить в комплекс дважды. */
function assertUniqueServices(items: BundleItemDto[]) {
  const ids = items.map((i) => i.serviceId);
  if (new Set(ids).size !== ids.length) {
    throw badRequestWithCode('Duplicate serviceId in bundle', BUNDLE_CODES.DUPLICATE_SERVICE);
  }
}

@Injectable()
export class BundlesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Expand chosen bundles into their priced component lines. Each bundle's components share one fresh
   * `bundleGroupId` (so the UI can visually group them) and snapshot the bundle's name at selection time
   * (`bundleName`) — renaming the bundle later must not rewrite what an already-placed order shows.
   *
   * Payroll is untouched by design: every component becomes an ordinary OrderItem priced from its own
   * `ServiceBundleItemPrice` row, so `report-math.ts` pays each component's master from that component's
   * own base exactly as it would for a line entered by hand. No wash master ever needs a "-100%"
   * discount hack to be paid correctly — the wash component's price already IS the wash's base.
   */
  async expandBundles(
    orgId: string,
    vehicleClass: VehicleClass,
    bundles: OrderBundleInputDto[],
    db: Prisma.TransactionClient,
  ) {
    if (bundles.length === 0) return [];
    const ids = [...new Set(bundles.map((b) => b.bundleId))];
    // A freshly chosen bundle, same rule as assertServicesActive for a freshly chosen service — an
    // archived bundle must not be selectable into a NEW order. Its COMPONENT services are intentionally
    // NOT checked for active here: the bundle curates them, and archiving one component service must
    // not retroactively break every bundle that already contains it.
    const found = await db.serviceBundle.findMany({
      where: { orgId, id: { in: ids }, active: true },
      include: {
        items: { include: { prices: true, service: { select: { openPrice: true } } }, orderBy: { position: 'asc' } },
      },
    });
    if (found.length !== ids.length) throw notFoundWithCode('Bundle not found', ORDER_CODES.BUNDLE_NOT_FOUND);
    const byId = new Map(found.map((b) => [b.id, b]));

    const out: Array<{
      serviceId: string;
      price: Prisma.Decimal;
      qty: number;
      masterId: string | null;
      openPrice: boolean;
      bundleGroupId: string;
      bundleName: string;
      bundleId: string;
    }> = [];
    for (const req of bundles) {
      const bundle = byId.get(req.bundleId)!;
      if (bundle.items.length === 0) throw badRequestWithCode(`Комплекс ${bundle.name} пуст`, ORDER_CODES.BUNDLE_EMPTY);
      const groupId = randomUUID();
      for (const item of bundle.items) {
        // Defensive — bundles.service already forbids configuring an open-price service as a
        // component. This guards legacy/direct-DB data and a service flipped to open-price after
        // the bundle was configured.
        if (item.service.openPrice) {
          throw badRequestWithCode('Услуга с открытой ценой не может входить в комплекс', ORDER_CODES.BUNDLE_OPEN_PRICE_SERVICE);
        }
        const priceRow = item.prices.find((p) => p.vehicleClass === vehicleClass);
        if (!priceRow) {
          throw badRequestWithCode(
            `Комплекс ${bundle.name}: у компонента нет цены для класса ${vehicleClass}`,
            ORDER_CODES.BUNDLE_COMPONENT_NO_PRICE,
          );
        }
        out.push({
          serviceId: item.serviceId,
          price: priceRow.amount,
          qty: 1,
          masterId: null,
          // Bundle components can never be open-price — enforced above (`item.service.openPrice`
          // throws). The class-matrix price above IS the snapshot; there is no human-typed sum here.
          openPrice: false,
          bundleGroupId: groupId,
          bundleName: bundle.name,
          bundleId: bundle.id,
        });
      }
    }
    return out;
  }

  list(orgId: string) {
    return this.prisma.serviceBundle.findMany({ where: { orgId }, include: INCLUDE, orderBy: { name: 'asc' } });
  }

  private nestedItems(items: BundleItemDto[]) {
    return items.map((it, position) => ({
      serviceId: it.serviceId,
      position,
      prices: { create: it.prices.map((p) => ({ vehicleClass: p.vehicleClass, amount: p.amount })) },
    }));
  }

  async create(orgId: string, dto: CreateBundleDto) {
    assertUniquePrices(dto.items);
    assertUniqueServices(dto.items);
    await this.assertServicesOwned(orgId, dto.items.map((i) => i.serviceId));
    return this.prisma.serviceBundle.create({
      data: { orgId, name: dto.name, items: { create: this.nestedItems(dto.items) } },
      include: INCLUDE,
    });
  }

  async update(orgId: string, id: string, dto: UpdateBundleDto) {
    if (dto.items) {
      assertUniquePrices(dto.items);
      assertUniqueServices(dto.items);
      await this.assertServicesOwned(orgId, dto.items.map((i) => i.serviceId));
    }
    const current = await this.assertOwned(orgId, id);
    if (dto.expectedUpdatedAt && current.updatedAt.getTime() !== new Date(dto.expectedUpdatedAt).getTime()) {
      throw conflictWithCode(
        'Bundle was changed by someone else; reopen it to avoid overwriting their edit',
        BUNDLE_CODES.CHANGED_BY_SOMEONE_ELSE,
      );
    }
    // Заменяем весь набор компонентов, если он передан (как замена набора цен в services.update).
    return this.prisma.serviceBundle.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.items ? { items: { deleteMany: {}, create: this.nestedItems(dto.items) } } : {}),
        // @updatedAt не сдвинется, если меняются только вложенные items — штампуем вручную (как в services).
        updatedAt: new Date(),
      },
      include: INCLUDE,
    });
  }

  private async assertOwned(orgId: string, id: string) {
    const bundle = await this.prisma.serviceBundle.findFirst({ where: { id, orgId } });
    if (!bundle) throw notFoundWithCode('Not Found', BUNDLE_CODES.NOT_FOUND);
    return bundle;
  }

  private async assertServicesOwned(orgId: string, serviceIds: string[]) {
    const ids = [...new Set(serviceIds)];
    const services = await this.prisma.service.findMany({
      where: { orgId, id: { in: ids } },
      select: { id: true, openPrice: true },
    });
    if (services.length !== ids.length) throw notFoundWithCode('Service not found', BUNDLE_CODES.SERVICE_NOT_FOUND);
    // Bundle components price per class (ServiceBundleItemPrice); an open-price service has no
    // per-class price by definition, so it cannot coherently be a bundle component.
    if (services.some((s) => s.openPrice)) {
      throw badRequestWithCode('Услуга с открытой ценой не может входить в комплекс', BUNDLE_CODES.OPEN_PRICE_SERVICE);
    }
  }
}
