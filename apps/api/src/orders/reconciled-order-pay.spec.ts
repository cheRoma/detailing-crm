import { Prisma } from '@prisma/client';
import { ReportsService } from '../reports/reports.service';
import { OrdersService } from './orders.service';

const d = (n: number) => new Prisma.Decimal(n);
const work = (id: string, masterId: string, excluded: boolean) => ({
  id, masterId, serviceId: id, qty: 1, price: d(1000), masters: [],
  service: { name: id }, masterStudioCutKind: 'MASTER_FIXED', masterStudioCutValue: d(250),
  _count: { payrollExclusions: excluded ? 1 : 0 },
});
const wash = {
  stage: 'INTAKE', masterId: 'washer', washServiceId: 'wash', price: d(600),
  washService: { name: 'wash' }, paySnapshot: { masterStudioCutKind: 'MASTER_FIXED', masterStudioCutValue: d(100) },
};
const manual = { id: 'pay', kind: 'PAY', userId: 'wrapper', amount: d(350), note: null };
function readers(items: ReturnType<typeof work>[], includedWashes: typeof wash[] = []) {
  const expenses = [manual, { id: 'film', kind: 'FILM', userId: null, amount: d(20), note: null }];
  const detail = {
    id: 'order', orgId: 'org', status: 'DELIVERED', deliveredAt: new Date(0), masterId: null,
    discountAmount: d(50), bonusRedeemed: d(items.length ? 10 : 0), items, includedWashes,
    materials: [{ qty: d(2), unitCost: d(10) }], payments: [{ amount: d(120), voidedAt: null }],
    _count: { payments: 1 },
  };
  const order = { ...detail, expenses };
  const db = {
    order: { findMany: jest.fn().mockResolvedValue([order]), findFirst: jest.fn().mockResolvedValue(order) },
    user: { findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) => where.id.in.map(id => ({ id, name: id }))) },
    service: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    booking: { findMany: jest.fn().mockResolvedValue([]) }, post: { findMany: jest.fn().mockResolvedValue([]) },
    payout: { findFirst: jest.fn().mockResolvedValue(null) }, activityLog: { findFirst: jest.fn().mockResolvedValue(null) },
    orderExpense: { findMany: jest.fn().mockResolvedValue([manual]), count: jest.fn().mockResolvedValue(1) },
  };
  const reports = new ReportsService(db as never, { assertQueryAllowed: jest.fn() } as never);
  const audit = { masterCorrections: jest.fn().mockResolvedValue([]), deliveredDiscounts: jest.fn().mockResolvedValue([]) };
  const orders = new OrdersService(db as never, audit as never, {} as never, {} as never, {} as never, {} as never);
  return { db, detail, reports, orders };
}

describe('Order payroll exclusions', () => {
  const duplicate = work('duplicate', 'detailer', true);
  const kept = work('real', 'washer', false);

  it('keeps both billed services and their attribution on the dashboard while reducing wages and updating margin', async () => {
    const { reports } = readers([duplicate, kept]);
    const report = await reports.dashboard('org', '2026-01-01', '2026-01-31');
    expect(report).toMatchObject({
      revenue: '1940.00', materialsCost: '20.00', film: '20.00', commission: '600.00', margin: '1300.00',
      orderCount: 1, byService: [expect.objectContaining({ revenue: '1000.00' }), expect.objectContaining({ revenue: '1000.00' })],
    });
    expect(report.byMaster).toEqual(expect.arrayContaining([
      expect.objectContaining({ masterId: 'detailer', orderCount: 1, worksTotal: '1000.00', commission: '0.00' }),
      expect.objectContaining({ masterId: 'washer', worksTotal: '1000.00', commission: '250.00' }),
      expect.objectContaining({ masterId: 'wrapper', worksTotal: '0.00', commission: '350.00' }),
    ]));
  });

  it.each([
    { items: [duplicate], washes: [], countsForPayroll: false, commission: '0.00', margin: '900.00' },
    { items: [duplicate, kept], washes: [], countsForPayroll: true, commission: '600.00', margin: '1300.00' },
    { items: [duplicate], washes: [wash], countsForPayroll: true, commission: '450.00', margin: '450.00' },
    { items: [], washes: [], countsForPayroll: true, commission: '350.00', margin: '-390.00' },
  ])('expenses and margin both count $commission for $items.length billed items and $washes.length washes',
    async ({ items, washes, countsForPayroll, commission, margin }) => {
      const { orders } = readers(items, washes);
      const mode = countsForPayroll ? 'manual' : 'auto';
      expect(await orders.margin('org', 'order')).toMatchObject({ commission, margin, mode });
      const expenses = await orders.getExpenses('org', 'order');
      expect(expenses).toMatchObject({ countsForPayroll, pay: commission, studioLeft: margin, mode });
      // The editable manual expense remains exactly what was entered, even when it pays nothing.
      expect(expenses.rows[0]).toMatchObject({ userId: 'wrapper', userName: 'wrapper', amount: '350.00' });
    });

  it.each(['OWNER', 'ADMIN', 'MASTER'])('keeps billed lines on the %s card without exposing the review', async role => {
    const { orders, db, detail } = readers([duplicate, kept]);
    // getOrderLoyalty reads the order separately.
    db.order.findFirst.mockResolvedValueOnce(detail).mockResolvedValueOnce(null);
    const card = await orders.getOne('org', 'order', { role, userId: 'detailer' });
    expect(card.items.map(i => [i.id, i.masterId])).toEqual([['duplicate', 'detailer'], ['real', 'washer']]);
    expect(card.payments).toEqual(detail.payments);
    expect(JSON.stringify(card)).not.toContain('payrollExclusions');
    if (role === 'MASTER') {
      expect(db.order.findFirst.mock.calls[0][0].include.items.include._count).toBe(false);
      expect(db.orderExpense.findMany).not.toHaveBeenCalled();
      expect(card.masterPay).toEqual([]);
      expect(card.itemMasterPay).toEqual([]);
    } else {
      expect(card.itemMasterPay).toEqual([{ userId: 'washer', itemId: 'real', amount: '250.00' }]);
      expect(card.masterPay.some(p => p.userId === 'wrapper')).toBe(role === 'OWNER');
    }
  });

  it('does not present a stored manual amount as earnings on a wholly excluded card', async () => {
    const { orders, db, detail } = readers([duplicate]);
    db.order.findFirst.mockResolvedValueOnce(detail).mockResolvedValueOnce(null);
    await expect(orders.getOne('org', 'order', { role: 'OWNER', userId: 'owner' })).resolves.toMatchObject({
      manualPay: false, masterPay: [], itemMasterPay: [],
    });
  });

  it('retains the manual source for an admin when the payee is assigned only on the excluded line', async () => {
    const { orders, db, detail } = readers([work('duplicate', 'wrapper', true), kept]);
    db.order.findFirst.mockResolvedValueOnce(detail).mockResolvedValueOnce(null);
    const card = await orders.getOne('org', 'order', { role: 'ADMIN', userId: 'admin' });
    expect(card.masterPay).toContainEqual({ userId: 'wrapper', name: 'wrapper', source: 'expenses', amount: null });
  });
});
