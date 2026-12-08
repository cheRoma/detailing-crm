import { ConflictException } from '@nestjs/common';
import { MasterStudioCutKind, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { MasterCorrectionService } from './master-correction.service';

const dec = (value: number) => new Prisma.Decimal(value);
const split = (userId: string, pct: number) => ({ id: `part-${userId}`, userId, sharePct: dec(pct) });
const work = (id: string, masterId: string | null = null) => ({
  id, serviceId: id, masterId, price: dec(1000), qty: 1, _count: { payrollExclusions: 0 },
  masters: [] as ReturnType<typeof split>[],
  masterStudioCutKind: 'MASTER_FIXED' as MasterStudioCutKind | null,
  masterStudioCutValue: dec(200) as Prisma.Decimal | null,
  service: { name: id, masterStudioCutKind: 'PCT' as const, masterStudioCutValue: dec(90) },
});

/** Exercise the public service's actual money calculation. Only the order, staff and locks are faked. */
function preview(items: ReturnType<typeof work>[], manual: string[] = [], from: string | null = 'old') {
  const staff = [from, 'new'].filter((id) => id !== null).map((id) => ({ id, name: id, active: true, role: 'MASTER' }));
  const tx = {
    $queryRaw: jest.fn().mockResolvedValueOnce([{ id: 'order' }]).mockResolvedValueOnce(staff).mockResolvedValueOnce([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    order: { findFirstOrThrow: jest.fn().mockResolvedValue({
      masterId: from, status: 'DELIVERED', deliveredAt: new Date(0), items, includedWashes: [],
      expenses: manual.map((userId) => ({ id: userId, userId, kind: 'PAY', amount: dec(70) })),
    }) },
  };
  const db = { $transaction: (op: (client: typeof tx) => Promise<unknown>) => op(tx) };
  return new MasterCorrectionService(db as unknown as PrismaService, {} as AuditService)
    .preview('org', 'order', 'selected', { fromUserId: from, toUserId: 'new' });
}

describe('Master correction preview: transferred share and delivery rates', () => {
  it('can correct the real assignment on an excluded line without paying it or requiring its rate', async () => {
    const duplicate = { ...work('selected'), _count: { payrollExclusions: 1 }, masterStudioCutValue: null };
    await expect(preview([duplicate], ['old'])).resolves.toMatchObject({
      sharePct: '100.00', rows: [
        { userId: 'old', before: '0.00', after: '0.00' },
        { userId: 'new', before: '0.00', after: '0.00' },
      ],
    });
    await expect(preview([duplicate, work('kept', 'new')], ['old'])).resolves.toMatchObject({
      rows: [
        { userId: 'old', before: '70.00', after: '70.00' },
        { userId: 'new', before: '200.00', after: '200.00' },
      ],
    });
  });

  it('returns the share being transferred, not the merged recipient share', async () => {
    const line = { ...work('selected'), masters: [split('old', 25.75), split('new', 74.25)] };
    await expect(preview([line])).resolves.toMatchObject({ sharePct: '25.75' });
  });

  it('rejects an unassigned legacy line whose rate is needed only AFTER assignment', async () => {
    const line = { ...work('selected'), masterStudioCutKind: null, masterStudioCutValue: null };
    await expect(preview([line], [], null)).rejects.toBeInstanceOf(ConflictException);
  });

  it.each(['old', 'new'])('rejects a missing stamp on another line contributing to %s’s order total', async (who) => {
    const line = { ...work('Соседняя работа', who), masterStudioCutValue: null };
    await expect(preview([work('selected'), line])).rejects.toThrow(/Соседняя работа.*ставк.*выдач/);
  });

  it('does not need a rate for another participant, a zero share, free work, or manually paid work', async () => {
    const others = { ...work('other'), masters: [split('third', 100), split('new', 0)], masterStudioCutKind: null };
    const byHand = { ...work('manual', 'old'), masterStudioCutValue: null };
    const free = { ...work('free', 'new'), price: dec(0), masterStudioCutValue: null };
    await expect(preview([work('selected'), others, byHand, free], ['old'])).resolves.toMatchObject({
      rows: [
        { userId: 'old', manual: true, before: '70.00', after: '70.00' },
        { userId: 'new', manual: false, before: '0.00', after: '200.00' },
      ],
    });
  });

  it('can transfer an unstamped line when both people have fixed manual pay', async () => {
    await expect(preview([{ ...work('selected'), masterStudioCutValue: null }], ['old', 'new'])).resolves.toMatchObject({
      sharePct: '100.00',
      rows: [
        { userId: 'old', before: '70.00', after: '70.00' },
        { userId: 'new', before: '70.00', after: '70.00' },
      ],
    });
  });
});
