import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BookingsService } from './bookings.service';

/**
 * BookingsService.persistOpenPrices — the create/confirm/update-shared helper that writes
 * BookingServicePrice rows for open-price entries (spec 2026-07-24-open-price-services, Task 4).
 *
 * Tested directly (like OrdersService.priceItems in orders.service.spec.ts) rather than through the
 * full createByAdmin/confirmRequest/update orchestration: those methods wrap a $transaction plus
 * advisory-lock raw SQL, branch resolution and Telegram notification, which this repo has no existing
 * pattern for unit-mocking (only e2e exercises them, per apps/api/test/bookings*.e2e-spec.ts). The
 * helper itself is exactly the new logic — a mocked `tx` is enough to prove it end to end.
 */
describe('BookingsService.persistOpenPrices', () => {
  let tx: any;
  let service: BookingsService;
  const orgId = 'org1';
  const bookingId = 'booking1';

  const openSvc = { id: 'svc-open', orgId, name: 'Химчистка (по осмотру)', openPrice: true };
  const fixedSvc = { id: 'svc-fixed', orgId, name: 'Мойка', openPrice: false };

  beforeEach(() => {
    const all = [openSvc, fixedSvc];
    tx = {
      bookingServicePrice: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      service: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(all.filter((s) => where.id.in.includes(s.id))),
        ),
      },
    };
    // Заглушки на все зависимости конструктора: `persistOpenPrices` ходит только в переданный `tx`.
    service = new BookingsService({} as any, {} as any, {} as any, {} as any, {} as any);
  });

  it('stores an open-price amount for a service that is on the booking and open-price', async () => {
    await (service as any).persistOpenPrices(tx, orgId, bookingId, [openSvc.id, fixedSvc.id], [
      { serviceId: openSvc.id, price: 60000 },
    ]);
    expect(tx.bookingServicePrice.deleteMany).toHaveBeenCalledWith({ where: { bookingId } });
    expect(tx.bookingServicePrice.createMany).toHaveBeenCalledTimes(1);
    const data = tx.bookingServicePrice.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(1);
    expect(data[0].serviceId).toBe(openSvc.id);
    expect(data[0].bookingId).toBe(bookingId);
    expect(data[0].price.toString()).toBe('60000');
  });

  it('no openPrices entries → clears any prior rows and creates none', async () => {
    await (service as any).persistOpenPrices(tx, orgId, bookingId, [openSvc.id], undefined);
    expect(tx.bookingServicePrice.deleteMany).toHaveBeenCalledWith({ where: { bookingId } });
    expect(tx.bookingServicePrice.createMany).not.toHaveBeenCalled();
  });

  it('rejects an entry for a fixed-price service', async () => {
    await expect(
      (service as any).persistOpenPrices(tx, orgId, bookingId, [fixedSvc.id], [{ serviceId: fixedSvc.id, price: 10 }]),
    ).rejects.toThrow(BadRequestException);
    await expect(
      (service as any).persistOpenPrices(tx, orgId, bookingId, [fixedSvc.id], [{ serviceId: fixedSvc.id, price: 10 }]),
    ).rejects.toThrow(/фикс|прайс/i);
    expect(tx.bookingServicePrice.createMany).not.toHaveBeenCalled();
  });

  it('rejects an entry for a service not selected on this booking', async () => {
    await expect(
      (service as any).persistOpenPrices(tx, orgId, bookingId, [fixedSvc.id], [{ serviceId: openSvc.id, price: 100 }]),
    ).rejects.toThrow(/не выбрана/i);
  });

  it('rejects an entry for an unknown/foreign service id', async () => {
    await expect(
      (service as any).persistOpenPrices(tx, orgId, bookingId, ['ghost'], [{ serviceId: 'ghost', price: 100 }]),
    ).rejects.toThrow(NotFoundException);
  });

  // Codex P1: a booking must not be able to STORE a 0/negative amount in the first place — the DTO
  // @Min(0.01) blocks the HTTP path, but persistOpenPrices is the shared write path (create/confirm/
  // update) and must reject it independently, same as OrdersService.priceItems does.
  it('rejects an entry with a price of 0', async () => {
    await expect(
      (service as any).persistOpenPrices(tx, orgId, bookingId, [openSvc.id], [{ serviceId: openSvc.id, price: 0 }]),
    ).rejects.toThrow(/цену больше нуля/i);
    expect(tx.bookingServicePrice.createMany).not.toHaveBeenCalled();
  });

  it('rejects an entry with a negative price', async () => {
    await expect(
      (service as any).persistOpenPrices(tx, orgId, bookingId, [openSvc.id], [{ serviceId: openSvc.id, price: -5 }]),
    ).rejects.toThrow(/цену больше нуля/i);
  });

  it('a duplicate serviceId in the input keeps only the last entry', async () => {
    await (service as any).persistOpenPrices(tx, orgId, bookingId, [openSvc.id], [
      { serviceId: openSvc.id, price: 10000 },
      { serviceId: openSvc.id, price: 25000 },
    ]);
    const data = tx.bookingServicePrice.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(1);
    expect(data[0].price.toString()).toBe('25000');
  });
});

/**
 * ЧТО ИМЕННО ГЛУШИТ ПРИЕЗД, ОТКРЫВАЮЩИЙ ЗАКАЗ.
 *
 * `openOrderOnArrival` ловит `BadRequestException` и только его: это язык, которым
 * `createFromBooking` говорит «ещё рано» — нет машины, у услуги не названа цена, заказ уже есть.
 * Всё остальное означает настоящую поломку, и спрятать её за «ну, заказ не открылся» значило бы
 * потерять отказ базы или битые данные молча, оставив студию с записью, о которой система ничего
 * не знает.
 *
 * Различие резкое и держится одной строкой (`e instanceof BadRequestException`), поэтому проверяется
 * прямо — как `persistOpenPrices` выше и по той же причине: `changeStatus` вокруг него разворачивает
 * транзакцию с advisory-локом, а этот метод и есть всё новое поведение.
 */
describe('BookingsService.openOrderOnArrival', () => {
  const orgId = 'org1';
  const bookingId = 'booking1';
  const arrived = { id: bookingId, status: 'ARRIVED' } as any;

  const withOrders = (createFromBooking: jest.Mock) =>
    new BookingsService({} as any, {} as any, {} as any, { createFromBooking } as any, {} as any);

  it('«ещё рано» не ломает отметку: возвращает запись как есть', async () => {
    const createFromBooking = jest.fn().mockRejectedValue(new BadRequestException('Укажите машину'));
    const service = withOrders(createFromBooking);

    await expect((service as any).openOrderOnArrival(orgId, bookingId, arrived)).resolves.toBe(arrived);
    expect(createFromBooking).toHaveBeenCalledWith(orgId, bookingId, undefined, undefined);
  });

  it('настоящая поломка пробрасывается наружу, а не прячется', async () => {
    const boom = new Error('connection terminated');
    const service = withOrders(jest.fn().mockRejectedValue(boom));

    await expect((service as any).openOrderOnArrival(orgId, bookingId, arrived)).rejects.toBe(boom);
  });

  /** `NotFoundException` — тоже не «ещё рано»: записи нет, и молчать об этом нельзя. */
  it('NotFoundException не глушится', async () => {
    const service = withOrders(jest.fn().mockRejectedValue(new NotFoundException()));

    await expect((service as any).openOrderOnArrival(orgId, bookingId, arrived)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
