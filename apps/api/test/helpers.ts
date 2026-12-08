import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

export async function createTestApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

/** Deletes all rows in FK-safe order. */
export async function resetDb(prisma: PrismaService) {
  await prisma.$transaction([
    prisma.telegramLinkToken.deleteMany(),
    prisma.telegramNotification.deleteMany(),
    prisma.activityLog.deleteMany(),
    prisma.payrollReview.deleteMany(),
    prisma.idempotencyKey.deleteMany(),
    prisma.payrollAdjustment.deleteMany(),
    prisma.payout.deleteMany(),
    prisma.payrollProfile.deleteMany(),
    prisma.masterRate.deleteMany(),
    prisma.adminShift.deleteMany(),
    prisma.orgSettings.deleteMany(),
    prisma.orgTaxProfile.deleteMany(),
    prisma.payment.deleteMany(),
    // Loyalty movements are append-only. Reset the table before deleting their orders and clients.
    prisma.$executeRaw`TRUNCATE loyalty_entries`,
    prisma.$executeRaw`TRUNCATE included_wash_pay, included_washes`,
    prisma.invoiceLine.deleteMany(),
    prisma.invoice.deleteMany(),
    // A finalized act cannot be UPDATEd or DELETEd — that is enforced by a trigger, and it is the
    // whole point of the document. TRUNCATE is the one statement that does not fire row triggers,
    // so it is how a test database sheds them. `photos` joins the group because it carries FKs both
    // ways (act media, and the act's signature photo).
    prisma.$executeRawUnsafe(
      'TRUNCATE acceptance_act_views, acceptance_act_lines, vehicle_defects, acceptance_acts, photos CASCADE',
    ),
    prisma.orderMaterial.deleteMany(),
    prisma.orderExpense.deleteMany(),
    prisma.orderItemMaster.deleteMany(),
    prisma.orderItem.deleteMany(),
    prisma.stockCountLine.deleteMany(),
    prisma.stockMove.deleteMany(),
    // Count lines and moves point at the count session, so it goes after both.
    prisma.stockCount.deleteMany(),
    // Bookings point at their visit order (bookings.order_id, ON DELETE RESTRICT), so they go first.
    prisma.booking.deleteMany(),
    prisma.order.deleteMany(),
    prisma.serviceMaterial.deleteMany(),
    prisma.servicePrice.deleteMany(),
    // Bundle items reference services — must go before service.deleteMany(), or the FK refuses it.
    prisma.serviceBundleItemPrice.deleteMany(),
    prisma.serviceBundleItem.deleteMany(),
    prisma.serviceBundle.deleteMany(),
    prisma.service.deleteMany(),
    prisma.material.deleteMany(),
    prisma.supplierPayment.deleteMany(),
    prisma.supplierLegalEntity.deleteMany(),
    prisma.supplier.deleteMany(),
    prisma.vehicle.deleteMany(),
    prisma.client.deleteMany(),
    prisma.post.deleteMany(),
    prisma.user.deleteMany(),
    // After every row that points at a branch: the FK is ON DELETE RESTRICT on purpose, so a
    // branch can never be deleted out from under a delivered order's revenue attribution.
    prisma.branch.deleteMany(),
    prisma.org.deleteMany(),
  ]);
}

export interface SeededOrg {
  orgId: string;
  ownerToken: string;
  adminToken: string;
  masterToken: string;
}

/** Creates org + one user per role, returns access tokens via real login. */
export async function seedOrgWithUsers(app: INestApplication, prisma: PrismaService): Promise<SeededOrg> {
  const org = await prisma.org.create({ data: { name: 'Test Org', slug: 'test-org' } });
  const password = 'test-password-123';
  const hash = await argon2.hash(password);
  const mk = (phone: string, role: 'OWNER' | 'ADMIN' | 'MASTER') =>
    prisma.user.create({ data: { orgId: org.id, phone, passwordHash: hash, name: role, role } });
  await mk('+70000000001', 'OWNER');
  await mk('+70000000002', 'ADMIN');
  await mk('+70000000003', 'MASTER');

  const login = async (phone: string) => {
    const res = await request(app.getHttpServer()).post('/auth/login').send({ phone, password }).expect(201);
    return res.body.accessToken as string;
  };
  return {
    orgId: org.id,
    ownerToken: await login('+70000000001'),
    adminToken: await login('+70000000002'),
    masterToken: await login('+70000000003'),
  };
}
