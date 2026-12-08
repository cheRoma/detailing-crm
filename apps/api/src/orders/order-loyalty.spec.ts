import 'reflect-metadata';
import { Prisma } from '@prisma/client';
import { validateSync } from 'class-validator';
import { CheckoutOrderDto } from './dto/checkout-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { deleteBlocker } from './order-removal';
import { OrdersService } from './orders.service';
import { applyAppendDiscount } from './order-discount';

describe('order loyalty inputs', () => {
  it.each(['0', '0.01', '400', '2400.00'])('accepts bonus as a money string: %s', (bonus) => {
    expect(validateSync(Object.assign(new CheckoutOrderDto(), { bonus, deliver: false }), {
      whitelist: true, forbidNonWhitelisted: true,
    })).toHaveLength(0);
  });

  it.each([-1, 1, '-1', '0.001', '1e2', 'NaN', ''])('rejects invalid bonus %p', (bonus) => {
    expect(validateSync(Object.assign(new CheckoutOrderDto(), { bonus, deliver: false }))).not.toHaveLength(0);
  });

  it.each([0, 5, 100])('accepts a whole-order discount of %i percent', (discountPct) => {
    expect(validateSync(Object.assign(new UpdateOrderDto(), { discountPct }), {
      whitelist: true, forbidNonWhitelisted: true,
    })).toHaveLength(0);
  });

  it.each([-1, 101, 0.5, null, '5'])('rejects invalid percent %p', (discountPct) => {
    expect(validateSync(Object.assign(new UpdateOrderDto(), { discountPct }))).not.toHaveLength(0);
  });

  it('rejects ambiguous discount units', () => {
    expect(validateSync(Object.assign(new UpdateOrderDto(), { discountPct: 5, discountAmount: 100 }))).not.toHaveLength(0);
  });
});

describe('orders with bonus coverage', () => {
  it.each(['payment', 'void', 'checkout', 'bonus-only', 'bonus-and-delivery'] as const)(
    '%s takes the order and payroll locks before entering the customer ledger', async (path) => {
      const locks: string[] = [];
      const ledgerReached = new Error('stop at ledger lock');
      const tx = {
        $queryRaw: jest.fn(async (sql: TemplateStringsArray) => {
          if (sql.join('?').includes('FOR NO KEY UPDATE OF c')) {
            locks.push('ledger');
            throw ledgerReached;
          }
          locks.push('order');
          return [{ id: 'order', settlement: 'IMMEDIATE' }];
        }),
        $executeRaw: jest.fn(async (sql: TemplateStringsArray, key: string) => {
          if (sql.join('?').includes('pg_advisory_xact_lock(')) locks.push(key);
        }),
        order: { findFirst: jest.fn().mockResolvedValue({
          settlement: 'IMMEDIATE', items: [{ qty: 1, price: new Prisma.Decimal(100) }],
          discountAmount: new Prisma.Decimal(0), bonusRedeemed: new Prisma.Decimal(0), payments: [],
        }) },
        payment: {
          create: jest.fn(), update: jest.fn(),
          findFirst: jest.fn().mockResolvedValue({ amount: new Prisma.Decimal(100), method: 'CASH', paidAt: new Date() }),
        },
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Owner' }) },
        idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const prisma = { idempotencyKey: tx.idempotencyKey, $transaction: (fn: (db: typeof tx) => unknown) => fn(tx) };
      const orders = new OrdersService(prisma as never, { record: jest.fn() } as never, {} as never, {} as never, {} as never, {} as never);
      const viewer = { userId: 'owner', role: 'OWNER' };
      const idem = { orgId: 'org', userId: 'owner', key: 'checkout', scope: 'checkout', target: 'order', requestHash: 'hash' };
      let action: Promise<unknown>;
      if (path === 'payment') action = orders.addPayment('org', 'order', { method: 'CASH', amount: 100 }, 'owner');
      else if (path === 'void') action = orders.voidPayment('org', 'order', 'payment', 'duplicate', 'owner');
      else action = orders.checkout('org', 'order', {
        cash: path === 'checkout' ? 100 : 0, bonus: path === 'checkout' ? '0' : '100', deliver: path === 'bonus-and-delivery',
      }, viewer, idem);
      await expect(action).rejects.toBe(ledgerReached);
      expect(locks).toEqual(['order', 'payroll-close:org', 'ledger']);
    },
  );

  it('gives the primary master a hand-back decision for 2000 cash + 400 points on 2400, without exposing points', async () => {
    const prisma = {
      order: { findFirst: jest.fn().mockResolvedValue({
        id: 'order', orgId: 'org', masterId: 'master', status: 'NEW', settlement: 'IMMEDIATE', comment: null,
        items: [{ qty: 1, price: new Prisma.Decimal(2400), masters: [] }], materials: [],
        payments: [{ amount: new Prisma.Decimal(2000), voidedAt: null }], _count: { payments: 1 },
        discountAmount: new Prisma.Decimal(0), bonusRedeemed: new Prisma.Decimal(400),
      }) },
      orderExpense: { count: jest.fn().mockResolvedValue(0) },
    };
    const orders = new OrdersService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const detail = await orders.getOne('org', 'order', { userId: 'master', role: 'MASTER' });
    expect(detail).toHaveProperty('canHandBackNow', true);
    expect(detail).not.toHaveProperty('bonusRedeemed');
    expect(detail).not.toHaveProperty('loyalty');
    expect(detail).not.toHaveProperty('includedWashes');
    expect(prisma.order.findFirst.mock.calls[0][0].include).not.toHaveProperty('includedWashes');
  });
  it('keeps the order when its only financial history is a bonus operation', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ loyalty: true }]) };
    expect(await deleteBlocker(tx as unknown as Prisma.TransactionClient, 'order', 'NEW')).toMatch(/бонус/);
  });

  it('rejects a separate cash payment beyond the cash remainder', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'order' }]),
      order: { findFirst: jest.fn().mockResolvedValue({
        settlement: 'IMMEDIATE', items: [{ qty: 1, price: new Prisma.Decimal(2400) }],
        discountAmount: new Prisma.Decimal(0), payments: [], bonusRedeemed: new Prisma.Decimal(400),
      }) },
      payment: { create: jest.fn() },
    };
    const prisma = { $transaction: (fn: (db: typeof tx) => unknown) => fn(tx) };
    const orders = new OrdersService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    await expect(orders.addPayment('org', 'order', { method: 'CASH', amount: 2000.01 }, 'admin'))
      .rejects.toThrow('Payment exceeds remaining balance');
    expect(tx.payment.create).not.toHaveBeenCalled();
  });
});

describe('recalculating a saved discount after work changes', () => {
  const lines = [{ price: new Prisma.Decimal('0.05'), qty: 3 }, { price: new Prisma.Decimal('0.05'), qty: 2 }];
  const tx = {
    orderItem: { findMany: jest.fn().mockResolvedValue(lines) },
    order: { update: jest.fn() },
    activityLog: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const locked = { discount_amount: new Prisma.Decimal(0), discount_pct: 10, discount_pct_needs_approval: false };
  beforeEach(() => jest.clearAllMocks());

  it('rounds the percentage once across quantities and lines (0.25 × 10% = 0.03)', async () => {
    await applyAppendDiscount(tx as unknown as Prisma.TransactionClient, {} as never, 'org', 'order', locked, []);
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order' }, data: { discountAmount: new Prisma.Decimal('0.03') },
    });
  });

  it('keeps a legacy or explicitly fixed ruble amount intact', async () => {
    await applyAppendDiscount(tx as unknown as Prisma.TransactionClient, {} as never, 'org', 'order', { ...locked, discount_pct: null }, []);
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('lets an automatic join choose another order before an unexplained crossing', async () => {
    const result = await applyAppendDiscount(tx as unknown as Prisma.TransactionClient, {} as never, 'org', 'order',
      { ...locked, discount_pct_needs_approval: true }, [{ qty: 1, price: new Prisma.Decimal(12000) }]);
    expect(result).toBe(false);
    expect(tx.order.update).not.toHaveBeenCalled();
  });
});
