import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service';

describe('Studio visit without optional modules', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let auth: { Authorization: string };
  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      jest.restoreAllMocks();
    }
  });

  beforeAll(async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      SMARTGATE_ENABLED: 'false',
      TELEGRAM_ENABLED: 'false',
      ONLINE_BOOKING_ENABLED: 'false',
      STOCK_ENABLED: 'false',
      BUNDLES_ENABLED: 'false',
    });
    // The application selects its controllers when first imported.
    const { createTestApp, resetDb, seedOrgWithUsers } = await import('./helpers');
    const started = await createTestApp();
    app = started.app;
    prisma = started.prisma;
    await resetDb(prisma);
    const seed = await seedOrgWithUsers(app, prisma);
    orgId = seed.orgId;
    auth = { Authorization: `Bearer ${seed.adminToken}` };
  });

  it('books a new customer, opens their order, takes one payment and hands back the car', async () => {
    const api = request(app.getHttpServer());
    await api.get('/health/modules').expect(200).expect({
      smartgate: false, telegram: false, onlineBooking: false, bundles: false, stock: false,
    });

    const post = await prisma.post.create({ data: { orgId, name: 'Пост' } });
    const service = await prisma.service.create({ data: {
      orgId, name: 'Мойка', durationMin: 60, masterStudioCutKind: 'PCT', masterStudioCutValue: 0,
      prices: { create: { vehicleClass: 'PASSENGER', price: 1000 } },
    } });
    const material = await prisma.material.create({ data: { orgId, name: 'Шампунь', unit: 'л', stockQty: 5 } });
    await prisma.serviceMaterial.create({ data: { serviceId: service.id, materialId: material.id, qtyNorm: 1 } });
    await api.get('/materials/shelf').set(auth).expect(404);
    await api.get('/suppliers').set(auth).expect(404);
    await api.put(`/services/${service.id}/norms`).set(auth).send({ norms: [] }).expect(404);
    const date = '2025-01-15';
    const booking = await api.post('/bookings').set(auth).send({
      client: { create: { name: 'Тестовый клиент' } },
      vehicle: { create: { make: 'Kia', vehicleClass: 'PASSENGER' } },
      startsAt: `${date}T09:00:00Z`, postId: post.id, serviceIds: [service.id],
    }).expect(201);
    expect(booking.body.status).toBe('CONFIRMED');
    const arrival = await api.patch(`/bookings/${booking.body.id}/status`).set(auth).send({ status: 'ARRIVED' }).expect(200);
    const orderId: string = arrival.body.order.id;
    await api.get('/bundles').set(auth).expect(404);
    await api.post(`/orders/${orderId}/complex`).set(auth).send({ bundleId: 'old' }).expect(404);
    const key = randomUUID();
    const checkout = () => api.post(`/orders/${orderId}/checkout`).set(auth).set('Idempotency-Key', key)
      .send({ card: 1000, deliver: true });
    expect((await checkout().expect(201)).body.status).toBe('DELIVERED');
    await checkout().expect(201);

    expect(await prisma.stockMove.count({ where: { materialId: material.id } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: material.id } })).stockQty.toString()).toBe('5');
    const calendar = await api.get(`/bookings/calendar?date=${date}&days=1`).set(auth).expect(200);
    expect(calendar.body).toEqual([expect.objectContaining({
      id: booking.body.id, order: expect.objectContaining({ id: orderId, paid: 'full' }),
    })]);
    expect(calendar.body[0]).not.toHaveProperty('gatePasses');
    const payments = await prisma.payment.findMany({ where: { orderId } });
    expect(payments.map(p => [p.method, p.amount.toFixed(2)])).toEqual([['CARD', '1000.00']]);
  });

  it('keeps previously sold bundle lines but rejects a new sale from the retained catalogue', async () => {
    const api = request(app.getHttpServer());
    const client = await prisma.client.create({ data: { orgId, name: 'Test' } });
    const vehicle = await prisma.vehicle.create({ data: { orgId, clientId: client.id, make: 'Test', vehicleClass: 'SUV' } });
    const service = await prisma.service.create({ data: {
      orgId, name: 'Работа', durationMin: 30, masterStudioCutKind: 'PCT', masterStudioCutValue: 0,
    } });
    const bundle = await prisma.serviceBundle.create({ data: {
      orgId, name: 'Новое название',
      items: { create: { serviceId: service.id, position: 0, prices: { create: { vehicleClass: 'SUV', amount: 900 } } } },
    } });
    const parties = { clientId: client.id, vehicleId: vehicle.id };
    const snapshot = { serviceId: service.id, bundleId: bundle.id, bundleGroupId: randomUUID(), bundleName: 'Старое название' };
    const order = await prisma.order.create({ data: {
      ...parties, orgId, vehicleClass: 'SUV', items: { create: { ...snapshot, price: 600, qty: 2 } },
    } });
    await api.post('/orders').set(auth).send({ ...parties, items: [], bundles: [{ bundleId: bundle.id }] }).expect(404);
    const card = await api.get(`/orders/${order.id}`).set(auth).expect(200);
    expect(card.body.items).toEqual([expect.objectContaining({ ...snapshot, price: '600', qty: 2 })]);
    await api.post(`/orders/${order.id}/checkout`).set(auth).set('Idempotency-Key', randomUUID())
      .send({ cash: 1200, deliver: true }).expect(201);
    expect(await prisma.order.count({ where: { clientId: client.id } })).toBe(1);
  });
});
