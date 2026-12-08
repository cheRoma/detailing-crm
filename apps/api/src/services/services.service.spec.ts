import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ServicesService } from './services.service';

// The PCT>100 guard lives in the service layer because class-validator cannot express
// "≤100 only when kind=PCT" with a static decorator. FIXED is a sum, not a percent, so it is
// never capped at 100.
describe('ServicesService — studio cut guard', () => {
  let prisma: any;
  let service: ServicesService;

  beforeEach(() => {
    prisma = {
      service: {
        create: jest.fn().mockResolvedValue({ id: 'svc1' }),
        update: jest.fn().mockResolvedValue({ id: 'svc1' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'svc1', orgId: 'org1', updatedAt: new Date() }),
      },
      // No pending booking by default; individual tests below override this to prove the block.
      booking: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    service = new ServicesService(prisma);
  });

  describe('create', () => {
    it('rejects PCT above 100', () => {
      // create() is synchronous — the guard throws before the Prisma promise is returned.
      expect(() =>
        service.create('org1', {
          name: 'Мойка',
          durationMin: 30,
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: 120,
        } as any),
      ).toThrow(BadRequestException);
      expect(prisma.service.create).not.toHaveBeenCalled();
    });

    it('passes the studio cut fields through to prisma.service.create data on a valid PCT', async () => {
      await service.create('org1', {
        name: 'Мойка',
        durationMin: 30,
        masterStudioCutKind: 'PCT',
        masterStudioCutValue: 50,
      } as any);
      expect(prisma.service.create).toHaveBeenCalledTimes(1);
      const data = prisma.service.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ masterStudioCutKind: 'PCT', masterStudioCutValue: 50 });
    });

    it('allows FIXED above 100 (a fixed sum is not a percent)', async () => {
      await service.create('org1', {
        name: 'Полировка',
        durationMin: 60,
        masterStudioCutKind: 'FIXED',
        masterStudioCutValue: 300,
      } as any);
      const data = prisma.service.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ masterStudioCutKind: 'FIXED', masterStudioCutValue: 300 });
    });
  });

  describe('update', () => {
    it('rejects PCT above 100 on update too', async () => {
      await expect(
        service.update('org1', 'svc1', {
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: 120,
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.service.update).not.toHaveBeenCalled();
    });

    it('passes the studio cut fields through to prisma.service.update data', async () => {
      await service.update('org1', 'svc1', {
        masterStudioCutKind: 'PCT',
        masterStudioCutValue: 40,
      } as any);
      const data = prisma.service.update.mock.calls[0][0].data;
      expect(data).toMatchObject({ masterStudioCutKind: 'PCT', masterStudioCutValue: 40 });
    });

    // A partial PATCH must be validated against the EFFECTIVE (post-merge) cut, not just the incoming
    // payload: a PCT>100 config silently floors the master pool to 0 (zero pay), so it must be rejected
    // even when only one of the two cut fields is sent and the other comes from the stored row.
    describe('effective studio-cut validation', () => {
      it('rejects value-only PATCH that makes a stored PCT service exceed 100', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(50),
        });
        await expect(
          service.update('org1', 'svc1', { masterStudioCutValue: 300 } as any),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.service.update).not.toHaveBeenCalled();
      });

      it('rejects kind-only PATCH that flips a stored FIXED-300 service to PCT', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'FIXED',
          masterStudioCutValue: new Prisma.Decimal(300),
        });
        await expect(
          service.update('org1', 'svc1', { masterStudioCutKind: 'PCT' } as any),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.service.update).not.toHaveBeenCalled();
      });

      it('allows a value-only PATCH that keeps a stored PCT service at ≤100', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(80),
        });
        await service.update('org1', 'svc1', { masterStudioCutValue: 40 } as any);
        expect(prisma.service.update).toHaveBeenCalledTimes(1);
      });

      it('does not touch the cut guard when the PATCH changes neither cut field', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(300), // an already-invalid stored row must not block an unrelated edit
        });
        await service.update('org1', 'svc1', { name: 'x' } as any);
        expect(prisma.service.update).toHaveBeenCalledTimes(1);
      });
    });
  });

  // openPrice=true ⇒ ignore/clear the per-class prices, store priceFrom. openPrice=false ⇒ priceFrom is
  // null. See spec 2026-07-24-open-price-services.
  describe('open-price invariant', () => {
    describe('create', () => {
      it('open-price service stores priceFrom and no per-class prices', async () => {
        prisma.service.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'svc1', ...data }));
        const created = await service.create('org1', {
          name: 'Оклейка кузова',
          durationMin: 60,
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: 50,
          openPrice: true,
          priceFrom: '40000',
          prices: [{ vehicleClass: 'PASSENGER', price: 999 }], // must be ignored
        } as any);
        expect(created.openPrice).toBe(true);
        expect(created.priceFrom?.toString()).toBe('40000');
        const data = prisma.service.create.mock.calls[0][0].data;
        expect(data.prices).toBeUndefined(); // no ServicePrice rows written for an open-price service
      });

      it('non-open-price service keeps priceFrom null and writes the price matrix as given', async () => {
        await service.create('org1', {
          name: 'Мойка',
          durationMin: 30,
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: 50,
          prices: [{ vehicleClass: 'PASSENGER', price: 500 }],
        } as any);
        const data = prisma.service.create.mock.calls[0][0].data;
        expect(data.openPrice).toBe(false);
        expect(data.priceFrom).toBeNull();
        expect(data.prices).toEqual({ create: [{ vehicleClass: 'PASSENGER', price: 500 }] });
      });
    });

    describe('update', () => {
      it('flipping openPrice to true clears any stored per-class prices and sets priceFrom', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(50),
          openPrice: false,
          priceFrom: null,
        });
        await service.update('org1', 'svc1', {
          openPrice: true,
          priceFrom: '40000',
          prices: [{ vehicleClass: 'PASSENGER', price: 999 }], // must be ignored
        } as any);
        const data = prisma.service.update.mock.calls[0][0].data;
        expect(data.openPrice).toBe(true);
        expect(data.priceFrom?.toString()).toBe('40000');
        expect(data.prices).toEqual({ deleteMany: {}, create: [] });
      });

      it('explicit openPrice=false clears priceFrom', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(50),
          openPrice: true,
          priceFrom: new Prisma.Decimal(40000),
        });
        await service.update('org1', 'svc1', { openPrice: false } as any);
        const data = prisma.service.update.mock.calls[0][0].data;
        expect(data.openPrice).toBe(false);
        expect(data.priceFrom).toBeNull();
      });

      it('omitted openPrice on a PATCH preserves the stored openPrice/priceFrom (no flip)', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(50),
          openPrice: true,
          priceFrom: new Prisma.Decimal(40000),
        });
        await service.update('org1', 'svc1', { name: 'x' } as any);
        const data = prisma.service.update.mock.calls[0][0].data;
        expect(data.openPrice).toBeUndefined();
        expect(data.priceFrom).toBeUndefined();
      });

      // Codex P2: a PATCH to an already-open service that sends `prices` but omits `openPrice` used to
      // recreate ServicePrice rows via the `prices ? {deleteMany:{}, create: prices} : undefined` branch,
      // breaking the empty-matrix invariant an open-price service relies on.
      it('PATCH with prices on an already-open service (openPrice omitted) writes no matrix', async () => {
        prisma.service.findFirst.mockResolvedValue({
          id: 'svc1',
          orgId: 'org1',
          updatedAt: new Date(),
          masterStudioCutKind: 'PCT',
          masterStudioCutValue: new Prisma.Decimal(50),
          openPrice: true,
          priceFrom: new Prisma.Decimal(40000),
        });
        await service.update('org1', 'svc1', {
          name: 'Оклейка кузова',
          prices: [{ vehicleClass: 'PASSENGER', price: 999 }],
        } as any);
        const data = prisma.service.update.mock.calls[0][0].data;
        expect(data.prices).toBeUndefined();
      });
    });
  });

  // Codex P1: toggling openPrice between when a booking is made and when the car arrives can silently
  // drop the agreed BookingServicePrice amount (open→fixed) or re-price a service typed with no amount
  // (fixed→open) inside createFromBooking. Block the ACTUAL flag flip while a non-terminal booking
  // (REQUEST/CONFIRMED/ARRIVED, no order yet) still references the service. See spec
  // 2026-07-24-open-price-services.
  describe('update — pending-booking toggle guard', () => {
    it('blocks flipping openPrice when a pending booking references the service', async () => {
      prisma.service.findFirst.mockResolvedValue({
        id: 'svc1',
        orgId: 'org1',
        updatedAt: new Date(),
        openPrice: false,
        priceFrom: null,
      });
      prisma.booking.findFirst.mockResolvedValue({ id: 'booking1' });

      await expect(service.update('org1', 'svc1', { openPrice: true } as any)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.service.update).not.toHaveBeenCalled();
      expect(prisma.booking.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            orgId: 'org1',
            serviceIds: { has: 'svc1' },
            status: { in: ['REQUEST', 'CONFIRMED', 'ARRIVED'] },
            order: { is: null },
          }),
        }),
      );
    });

    it('allows the same PATCH when no pending booking references the service', async () => {
      prisma.service.findFirst.mockResolvedValue({
        id: 'svc1',
        orgId: 'org1',
        updatedAt: new Date(),
        openPrice: false,
        priceFrom: null,
      });
      prisma.booking.findFirst.mockResolvedValue(null);

      await service.update('org1', 'svc1', { openPrice: true, priceFrom: '40000' } as any);
      expect(prisma.service.update).toHaveBeenCalledTimes(1);
    });

    it('does not check pending bookings on a no-op PATCH (openPrice omitted)', async () => {
      prisma.service.findFirst.mockResolvedValue({
        id: 'svc1',
        orgId: 'org1',
        updatedAt: new Date(),
        openPrice: true,
        priceFrom: new Prisma.Decimal(40000),
      });
      await service.update('org1', 'svc1', { name: 'x' } as any);
      expect(prisma.booking.findFirst).not.toHaveBeenCalled();
      expect(prisma.service.update).toHaveBeenCalledTimes(1);
    });

    it('does not check pending bookings when openPrice is sent equal to the current value', async () => {
      prisma.service.findFirst.mockResolvedValue({
        id: 'svc1',
        orgId: 'org1',
        updatedAt: new Date(),
        openPrice: true,
        priceFrom: new Prisma.Decimal(40000),
      });
      await service.update('org1', 'svc1', { openPrice: true, priceFrom: '50000' } as any);
      expect(prisma.booking.findFirst).not.toHaveBeenCalled();
      expect(prisma.service.update).toHaveBeenCalledTimes(1);
    });
  });

  // #93: Service.postKind names the pool every booking of the service is counted in. An ACTUAL change
  // is refused while future slot-holding bookings use the service; the count and the write share one
  // transaction under both pool locks.
  describe('update — postKind guard (#93)', () => {
    let tx: any;

    beforeEach(() => {
      tx = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        booking: { count: jest.fn().mockResolvedValue(0) },
        service: {
          findFirst: jest.fn().mockResolvedValue({ postKind: 'WASH' }),
          update: jest.fn().mockResolvedValue({ id: 'svc1' }),
        },
      };
      prisma.$transaction = jest.fn((work: (t: unknown) => unknown) => work(tx));
      prisma.service.findFirst.mockResolvedValue({
        id: 'svc1',
        orgId: 'org1',
        updatedAt: new Date(),
        openPrice: false,
        postKind: 'WASH',
      });
    });

    it('refuses a real postKind change while future slot-holding bookings use the service (409)', async () => {
      tx.booking.count.mockResolvedValue(3);
      const err = await service.update('org1', 'svc1', { postKind: 'DETAILING' } as any).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).toContain('3 записи');
      expect(tx.service.update).not.toHaveBeenCalled();
      expect(prisma.service.update).not.toHaveBeenCalled();
      // Both pool locks, before the count.
      expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
      const where = tx.booking.count.mock.calls[0][0].where;
      expect(where).toMatchObject({
        orgId: 'org1',
        serviceIds: { has: 'svc1' },
        status: { in: ['CONFIRMED', 'ARRIVED'] },
      });
      expect(where.endsAt.gt).toBeInstanceOf(Date);
    });

    it('writes the change inside the same transaction when nothing blocks it', async () => {
      await service.update('org1', 'svc1', { postKind: 'DETAILING' } as any);
      expect(tx.service.update).toHaveBeenCalledTimes(1);
      expect(tx.service.update.mock.calls[0][0].data).toMatchObject({ postKind: 'DETAILING' });
      expect(prisma.service.update).not.toHaveBeenCalled();
    });

    it('does not check or lock when postKind is sent unchanged (the sheet always sends it)', async () => {
      await service.update('org1', 'svc1', { postKind: 'WASH', name: 'Мойка' } as any);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.service.update).toHaveBeenCalledTimes(1);
    });

    it('drops an unchanged postKind from the write instead of sending the stale value back', async () => {
      // `current` is read without a lock. Writing its postKind back would revert a guarded change
      // another request committed in between (Codex P2 on #148).
      await service.update('org1', 'svc1', { postKind: 'WASH', name: 'Мойка' } as any);
      const data = prisma.service.update.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('postKind');
      expect(data).toMatchObject({ name: 'Мойка' });
    });

    it('re-reads under the locks: a service that already has the requested kind is written without a check', async () => {
      tx.service.findFirst.mockResolvedValue({ postKind: 'DETAILING' });
      tx.booking.count.mockResolvedValue(3);
      await service.update('org1', 'svc1', { postKind: 'DETAILING' } as any);
      expect(tx.booking.count).not.toHaveBeenCalled();
      expect(tx.service.update).toHaveBeenCalledTimes(1);
    });
  });
});
