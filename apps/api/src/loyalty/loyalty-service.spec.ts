import { Prisma } from '@prisma/client';
import { validateSync } from 'class-validator';
import { AdjustLoyaltyDto, LoyaltyTermsDto } from './loyalty.dto';
import { LoyaltyService } from './loyalty.service';
import { PrismaService } from '../prisma/prisma.service';

const customer = {
  id: 'c', loyaltyMode: 'BONUS', loyaltyDiscountPct: 0, fullBonusRedemption: false, type: 'INDIVIDUAL',
  org: { loyaltyStartedAt: new Date(0) },
};
const grant = {
  id: 1n, createdAt: new Date(), expiresOn: new Date('2100-01-01Z'), orderId: null, grantId: null, amount: new Prisma.Decimal(5),
  actor: { name: 'Владелец' }, kind: 'CREDIT', reason: 'Перенос', operationId: 'g',
};
function setup() {
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'c' }]),
    $transaction: jest.fn().mockImplementation((fn: (db: object) => unknown) => fn(db)),
    client: { findFirst: jest.fn().mockResolvedValue(customer), update: jest.fn() },
    loyaltyEntry: { findMany: jest.fn().mockResolvedValue([grant]), create: jest.fn().mockResolvedValue({ operationId: 'new-id' }) },
    idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn(), deleteMany: jest.fn() },
  };
  return { db, service: new LoyaltyService(db as unknown as PrismaService) };
}

describe('client loyalty', () => {
  it('only changes to a discount once existing points are spent or expired', async () => {
    const { db, service } = setup();
    await expect(service.setTerms('s', 'c', { mode: 'DISCOUNT', discountPct: 10 })).rejects.toThrow(/остаток/i);
    expect(db.client.update).not.toHaveBeenCalled();
    db.loyaltyEntry.findMany.mockResolvedValue([{ ...grant, expiresOn: new Date(0) }]);
    await service.setTerms('s', 'c', { mode: 'DISCOUNT', discountPct: 10 });
    expect(db.client.update.mock.calls[0][0].data).toMatchObject({ loyaltyMode: 'DISCOUNT', loyaltyDiscountPct: 10 });
  });

  it('returns one signed history item per operation and the name of its author', async () => {
    const { db, service } = setup();
    const debit = { ...grant, kind: 'DEBIT', operationId: 'd', amount: new Prisma.Decimal(-1), expiresOn: null };
    db.loyaltyEntry.findMany.mockResolvedValue([grant, { ...grant, id: 2n, operationId: 'g2' },
      { ...debit, id: 3n, grantId: 1n }, { ...debit, id: 4n, grantId: 2n }]);
    const result = await service.get('s', 'c');
    expect(result.available).toBe('8.00');
    expect(result.history).toHaveLength(3);
    expect(result.history[0]).toMatchObject({ id: 'd', kind: 'DEBIT', amount: '-2.00', authorName: 'Владелец' });
    expect(db.client.findFirst.mock.calls[0][0].where).toEqual({ orgId: 's', id: 'c' });
  });

  it('requires a key and a real nonexpired date for manual credit; refuses a debit beyond the balance', async () => {
    const { service, db } = setup();
    const dto = { kind: 'CREDIT', amount: '1.50', reason: 'Перенос' } as const;
    await expect(service.adjust('s', 'c', 'u', dto, undefined)).rejects.toThrow(/Idempotency-Key/);
    for (const expiresOn of ['2100-02-29', '1999-01-01']) {
      await expect(service.adjust('s', 'c', 'u', { ...dto, expiresOn }, 'attempt-1')).rejects.toThrow(/срок/i);
    }
    await expect(service.adjust('s', 'c', 'u', { ...dto, kind: 'DEBIT', amount: '5.01' }, 'attempt-2'))
      .rejects.toThrow(/бонус/i);
    await service.adjust('s', 'c', 'u', { ...dto, expiresOn: '2100-12-31' }, 'attempt-3');
    expect(db.loyaltyEntry.create.mock.calls[0][0].data).toMatchObject({
      kind: 'CREDIT', amount: new Prisma.Decimal('1.5'), actorId: 'u', expiresOn: new Date('2100-12-31Z'),
    });
    expect(db.idempotencyKey.create).toHaveBeenCalledTimes(1);
  });

  it('rejects null settings and malformed amounts before they reach the money column', () => {
    for (const amount of [null, 1, '1e2', '1.001', '-1', '', '10000000000']) {
      expect(validateSync(Object.assign(new AdjustLoyaltyDto(), { kind: 'CREDIT', reason: 'r', amount }))).not.toHaveLength(0);
    }
    for (const dto of [{ mode: null }, { mode: 'BONUS', fullRedemption: null }, { mode: 'DISCOUNT', discountPct: 1.5 }]) {
      expect(validateSync(Object.assign(new LoyaltyTermsDto(), dto))).not.toHaveLength(0);
    }
  });
});
