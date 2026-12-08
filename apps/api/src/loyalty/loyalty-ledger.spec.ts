import { Prisma } from '@prisma/client';
import { getOrderLoyalty, reconcileBonus, redeemBonus } from './loyalty-ledger';

const d = (n: number) => new Prisma.Decimal(n);
const launch = new Date('2026-01-01T10:00:00Z');
const delivered = new Date('2026-01-31T12:00:00Z');
const order = {
  id: 'o', orgId: 's', clientId: 'c', loyaltyMode: 'BONUS', status: 'DELIVERED', deliveredAt: delivered,
  createdAt: launch, settlement: 'IMMEDIATE', items: [{ qty: 1, price: d(2400) }], payments: [{ amount: d(2000) }],
  bonusRedeemed: d(400), discountAmount: d(0),
  client: { type: 'INDIVIDUAL', loyaltyMode: 'BONUS', fullBonusRedemption: false }, org: { loyaltyStartedAt: launch },
};
function setup(data = order) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'c' }]),
    order: { findFirst: jest.fn().mockResolvedValue(data), update: jest.fn() },
    loyaltyEntry: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), createMany: jest.fn() },
  };
  return { tx, db: tx as unknown as Prisma.TransactionClient };
}

describe('order bonus ledger', () => {
  it('grants once, using only active cash and the original handback date', async () => {
    const { tx, db } = setup();
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create.mock.calls[0][0].data).toMatchObject({
      kind: 'EARN', amount: d(100), orderId: 'o', orgId: 's', clientId: 'c', expiresOn: new Date('2026-07-31Z'),
    });
    expect(tx.order.findFirst.mock.calls[0][0].select.payments.where).toEqual({ voidedAt: null });
    const earn = { id: 1n, kind: 'EARN', amount: d(100), grantId: null };
    tx.loyaltyEntry.findMany.mockResolvedValue([earn]);
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create).toHaveBeenCalledTimes(1);
    tx.order.findFirst.mockResolvedValue({ ...order, payments: [] });
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create.mock.calls[1][0].data).toMatchObject({ kind: 'REVERSE', amount: d(-100), grantId: 1n });
    tx.loyaltyEntry.findMany.mockResolvedValue([earn, { id: 2n, kind: 'REVERSE', amount: d(-100), grantId: 1n }]);
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create).toHaveBeenCalledTimes(2);
    tx.order.findFirst.mockResolvedValue(order);
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create.mock.calls[2][0].data).toMatchObject({ kind: 'EARN', amount: d(100), grantId: 1n, expiresOn: null });
  });

  it.each([
    { status: 'READY', deliveredAt: null }, { deliveredAt: new Date(+launch - 1) }, { org: { loyaltyStartedAt: null } },
    { client: { ...order.client, type: 'COMPANY' } }, { settlement: 'COMPANY_ACCOUNT' }, { loyaltyMode: 'DISCOUNT' },
    { client: { ...order.client, loyaltyMode: 'DISCOUNT' } }, { payments: [] }, { payments: [], bonusRedeemed: d(2400) },
  ])('skips ineligible earnings: %p', async override => {
    const { db, tx } = setup();
    tx.order.findFirst.mockResolvedValue({ ...order, ...override });
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create).not.toHaveBeenCalled();
  });

  it('reverses an existing lot after a type change, without re-crediting a company on repayment', async () => {
    const { tx, db } = setup();
    const companyOrder = { ...order, client: { ...order.client, type: 'COMPANY' } };
    tx.order.findFirst.mockResolvedValue({ ...companyOrder, payments: [] });
    const earned = { id: 5n, grantId: null, amount: d(100) };
    tx.loyaltyEntry.findMany.mockResolvedValue([earned]);
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create).toHaveBeenCalledWith({ data: expect.objectContaining({ grantId: 5n, amount: d(-100) }) });
    tx.loyaltyEntry.findMany.mockResolvedValue([earned, { id: 6n, grantId: 5n, amount: d(-100) }]);
    tx.order.findFirst.mockResolvedValue(companyOrder);
    await reconcileBonus(db, 's', 'o');
    expect(tx.loyaltyEntry.create).toHaveBeenCalledTimes(1);
  });

  it('uses the remaining cumulative cap, rounded down, and writes only the accepted allocations', async () => {
    const { tx, db } = setup();
    const row = { ...order, status: 'READY', deliveredAt: null, items: [{ qty: 1, price: d(2400.01) }], payments: [] };
    tx.order.findFirst.mockResolvedValue(row);
    tx.loyaltyEntry.findMany.mockResolvedValue([{
      id: 10n, grantId: null, amount: d(2000), expiresOn: new Date('2100-01-01Z'), createdAt: launch, orderId: null,
    }]);
    expect(await getOrderLoyalty(db, 's', 'o')).toEqual({
      clientBonusAvailable: '2000.00', loyalty: { mode: 'BONUS', available: '2000.00', maxRedeemable: '1280.00' },
    });
    await expect(redeemBonus(db, 's', 'o', d(1280.01), 'u')).rejects.toMatchObject({
      response: expect.objectContaining({ maxRedeemable: '1280.00', remaining: '2000.01' }),
    });
    expect(tx.loyaltyEntry.createMany).not.toHaveBeenCalled();
    await redeemBonus(db, 's', 'o', d(1280), 'u');
    expect(tx.loyaltyEntry.createMany.mock.calls[0][0].data).toEqual([expect.objectContaining({
      orgId: 's', clientId: 'c', orderId: 'o', grantId: 10n, kind: 'REDEEM', amount: d(-1280), actorId: 'u',
    })]);
    expect(tx.order.update.mock.calls[0][0].data.bonusRedeemed.increment.toString()).toBe('1280');
  });
});
