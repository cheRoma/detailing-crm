import 'reflect-metadata';
import { Prisma } from '@prisma/client';
import { OrdersService } from './orders.service';

describe('OrdersService.getOne — included wash read consistency', () => {
  it.each(['OWNER', 'ADMIN'])('%s uses the same marks for stages and pay', async (role) => {
    // The order read sees no marks. A second read of the table would see a later commit.
    const db = {
      order: { findFirst: jest.fn().mockResolvedValue(null).mockResolvedValueOnce({
        id: 'order', orgId: 'org', status: 'READY', vehicleClass: 'SUV', masterId: null,
        items: [], includedWashes: [], payments: [], materials: [], _count: { payments: 0 },
      }) },
      includedWash: { findMany: jest.fn().mockResolvedValue([{ stage: 'INTAKE', washService: { id: 'wash', name: 'Wash' } }]) },
      service: { findFirst: jest.fn().mockResolvedValue({ id: 'wrap' }) },
      includedWashTariff: { findMany: jest.fn().mockResolvedValue([]) },
      activityLog: { findFirst: jest.fn().mockResolvedValue(null) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      orderExpense: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new OrdersService(db as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const card = await service.getOne('org', 'order', { role, userId: 'viewer' });
    expect(card.masterPay).toEqual([]);
    expect(card.includedWashes?.map((s) => s.completed)).toEqual([null, null]);
    expect(db.includedWash.findMany).not.toHaveBeenCalled();
    expect(db.order.findFirst.mock.calls[0][0].include.includedWashes).toBeTruthy();
  });
});

/**
 * priceItems() branching for open-price vs fixed services (spec 2026-07-24-open-price-services).
 * A fixed service resolves its price from the ServicePrice matrix by vehicle class; an open-price
 * service REQUIRES a manual amount from the item input and rejects the class matrix entirely.
 * A manual price on a FIXED service is rejected too — the price list can't be bypassed.
 */
describe('OrdersService.priceItems — open-price services', () => {
  let prisma: any;
  let service: OrdersService;
  const orgId = 'org1';

  const openSvc = { id: 'svc-open', orgId, name: 'Химчистка (по осмотру)', openPrice: true, prices: [] };
  const fixedSvc = {
    id: 'svc-fixed',
    orgId,
    name: 'Мойка',
    openPrice: false,
    prices: [{ id: 'p1', serviceId: 'svc-fixed', vehicleClass: 'PASSENGER', price: new Prisma.Decimal(1500) }],
  };

  beforeEach(() => {
    const all = [openSvc, fixedSvc];
    prisma = {
      service: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(all.filter((s) => where.id.in.includes(s.id))),
        ),
      },
      user: {
        count: jest.fn().mockResolvedValue(0),
      },
    };
    service = new OrdersService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any);
  });

  it('prices an open-price line from the item input, not the class matrix', async () => {
    const priced = await (service as any).priceItems(orgId, 'PASSENGER', [{ serviceId: openSvc.id, price: 55000 }], null, prisma);
    expect(priced[0].price.toString()).toBe('55000');
  });

  it('rejects an open-price line with no manual price', async () => {
    await expect((service as any).priceItems(orgId, 'PASSENGER', [{ serviceId: openSvc.id }], null, prisma)).rejects.toThrow(/цен/i);
  });

  // Codex P1: a supplied `0` is not `null`, so the old `item.price == null` guard let it through —
  // snapshotting a zero-priced line and a zero master commission.
  it('rejects an open-price line with a manual price of 0', async () => {
    await expect(
      (service as any).priceItems(orgId, 'PASSENGER', [{ serviceId: openSvc.id, price: 0 }], null, prisma),
    ).rejects.toThrow(/цену больше нуля/i);
  });

  it('rejects an open-price line with a negative manual price', async () => {
    await expect(
      (service as any).priceItems(orgId, 'PASSENGER', [{ serviceId: openSvc.id, price: -10 }], null, prisma),
    ).rejects.toThrow(/цену больше нуля/i);
  });

  it('rejects a manual price on a fixed service', async () => {
    await expect((service as any).priceItems(orgId, 'PASSENGER', [{ serviceId: fixedSvc.id, price: 10 }], null, prisma)).rejects.toThrow(
      /фикс|прайс/i,
    );
  });
});

/**
 * createFromBooking() (spec 2026-07-24-open-price-services, Task 5): opening an order from a booking
 * must carry forward the booking's already-agreed open-price amount, and must require one for any
 * open line that was never priced at booking time — instead of silently 400-ing deep inside
 * priceItems() with no service name attached.
 */
describe('OrdersService.createFromBooking — open-price amount', () => {
  let prisma: any;
  let service: OrdersService;
  const orgId = 'org1';
  const clientId = 'client1';
  const vehicleId = 'vehicle1';
  const bookingIdPriced = 'booking-priced';
  const bookingIdNoPrice = 'booking-nopriced';

  const openSvc = { id: 'svc-open', orgId, name: 'Химчистка (по осмотру)', openPrice: true, prices: [] };

  const bookingPriced = {
    id: bookingIdPriced,
    orgId,
    status: 'ARRIVED',
    clientId,
    vehicleId,
    masterId: null,
    branchId: 'branch1',
    serviceIds: [openSvc.id],
    order: null,
    openPrices: [{ id: 'bp1', bookingId: bookingIdPriced, serviceId: openSvc.id, price: new Prisma.Decimal(60000) }],
  };
  const bookingNoPrice = {
    id: bookingIdNoPrice,
    orgId,
    status: 'ARRIVED',
    clientId,
    vehicleId,
    masterId: null,
    branchId: 'branch1',
    serviceIds: [openSvc.id],
    order: null,
    openPrices: [] as Array<{ id: string; bookingId: string; serviceId: string; price: Prisma.Decimal }>,
  };
  const bookingIdZeroPrice = 'booking-zeropriced';
  const bookingZeroPrice = {
    id: bookingIdZeroPrice,
    orgId,
    status: 'ARRIVED',
    clientId,
    vehicleId,
    masterId: null,
    branchId: 'branch1',
    serviceIds: [openSvc.id],
    order: null,
    openPrices: [{ id: 'bp2', bookingId: bookingIdZeroPrice, serviceId: openSvc.id, price: new Prisma.Decimal(0) }],
  };

  beforeEach(() => {
    const bookings = [bookingPriced, bookingNoPrice, bookingZeroPrice];
    prisma = {
      booking: {
        findFirst: jest.fn().mockImplementation(({ where }: { where: { id: string; orgId: string } }) =>
          Promise.resolve(bookings.find((b) => b.id === where.id && b.orgId === where.orgId) ?? null),
        ),
      },
      service: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve([openSvc].filter((s) => where.id.in.includes(s.id))),
        ),
      },
      client: {
        findFirst: jest.fn().mockResolvedValue({
          id: clientId, orgId, type: 'INDIVIDUAL', org: { loyaltyStartedAt: null },
          loyaltyMode: 'BONUS', loyaltyDiscountPct: 0,
        }),
      },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: vehicleId, orgId, clientId, vehicleClass: 'PASSENGER' }),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
      },
      // Открытие заказа теперь идёт ПОД локом записи (в транзакции), поэтому мок обязан уметь и то и
      // другое: иначе тест «зелёный» ровно до тех пор, пока путь не начал брать лок — то есть до того
      // момента, ради которого лок и появился.
      $transaction: jest.fn().mockImplementation((fn: any) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(0),
      order: {
        create: jest.fn().mockImplementation(({ data }: { data: any }) =>
          Promise.resolve({
            id: 'order-created',
            ...data,
            // Как `include: { bookings }`: связь приходит списком записей, а не `{ connect }` из data.
            bookings: data.bookings?.connect
              ? [{ id: data.bookings.connect.id, comment: null, startsAt: null, createdAt: new Date(0), master: null }]
              : [],
            items: data.items.create.map((it: any, idx: number) => ({
              id: `item-${idx}`,
              serviceId: it.serviceId,
              price: it.price,
              qty: it.qty,
              masterId: it.masterId,
            })),
          }),
        ),
      },
    };
    service = new OrdersService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any);
  });

  it('createFromBooking carries the booking open-price into the order line', async () => {
    const order = await service.createFromBooking(orgId, bookingIdPriced);
    const line = order.items.find((i: any) => i.serviceId === openSvc.id);
    expect(line!.price.toString()).toBe('60000');
  });

  it.each([
    ['INDIVIDUAL', 'DISCOUNT', new Date(0), 'DISCOUNT', 10, '6000.00'],
    ['INDIVIDUAL', 'BONUS', new Date(0), 'BONUS', null, '0.00'],
    ['COMPANY', 'DISCOUNT', new Date(0), null, null, '0.00'],
    ['INDIVIDUAL', 'DISCOUNT', null, null, null, '0.00'],
  ] as const)('snapshots %s / %s at opening (launch %s)', async (type, mode, launch, expectedMode, pct, amount) => {
    prisma.client.findFirst.mockResolvedValue({
      type, loyaltyMode: mode, loyaltyDiscountPct: 10, org: { loyaltyStartedAt: launch },
    });
    const order = await service.createFromBooking(orgId, bookingIdPriced);
    expect(order).toMatchObject({ loyaltyMode: expectedMode, discountPct: pct });
    expect(prisma.order.create.mock.calls[0][0].data.discountAmount.toFixed(2)).toBe(amount);
  });

  it('createFromBooking with an unpriced open line rejects without a supplied amount', async () => {
    await expect(service.createFromBooking(orgId, bookingIdNoPrice)).rejects.toThrow(/укажите цену/i);
  });

  it('createFromBooking accepts a supplied amount for the unpriced open line', async () => {
    const order = await service.createFromBooking(orgId, bookingIdNoPrice, {
      openPrices: [{ serviceId: openSvc.id, price: 48000 }],
    });
    expect(order.items.find((i: any) => i.serviceId === openSvc.id)!.price.toString()).toBe('48000');
  });

  // Codex P1: a booking-stored 0 (e.g. from a client that predates the DTO @Min(0.01) tightening, or
  // legacy data) must not sail through — `fromBooking != null` is true for a Decimal(0), so it reaches
  // priceItems() and must be caught by the price<=0 guard there, not silently create a zero-priced line.
  it('createFromBooking rejects a booking-stored price of 0', async () => {
    await expect(service.createFromBooking(orgId, bookingIdZeroPrice)).rejects.toThrow(/цену больше нуля/i);
  });
});
