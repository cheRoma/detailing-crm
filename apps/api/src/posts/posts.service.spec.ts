import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import { PostsService } from './posts.service';

// #93: a post's kind and active flag are pool capacity and the type pinned bookings were validated
// for. The guard refuses a change that would strand future slot-holding bookings, under the same
// advisory locks the booking paths take.
describe('PostsService.update — pool guards (#93)', () => {
  let prisma: any;
  let tx: any;
  let posts: PostsService;
  const wash = { id: 'p1', orgId: 'org1', name: 'Мойка 1', kind: 'WASH', active: true };

  beforeEach(() => {
    tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      post: {
        findFirst: jest.fn().mockResolvedValue(wash),
        count: jest.fn().mockResolvedValue(1),
        update: jest.fn().mockResolvedValue({ ...wash }),
      },
      booking: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      org: { findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone: 'Europe/Moscow' }) },
    };
    prisma = {
      post: {
        findFirst: jest.fn().mockResolvedValue(wash),
        update: jest.fn().mockResolvedValue({ ...wash }),
      },
      $transaction: jest.fn((work: (t: unknown) => unknown) => work(tx)),
    };
    posts = new PostsService(prisma, {} as any);
  });

  it('a rename never enters the guarded transaction', async () => {
    await posts.update('org1', 'p1', { name: 'Мойка А' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.post.update).toHaveBeenCalledTimes(1);
  });

  it('a rename that re-sends unchanged kind/active does not write them back (Codex P2 on #148)', async () => {
    // `found` is read without a lock; echoing its kind/active would undo a guarded pool change
    // another request committed in between.
    await posts.update('org1', 'p1', { name: 'Мойка А', kind: 'WASH', active: true } as any);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    const data = prisma.post.update.mock.calls[0][0].data;
    expect(data).toEqual({ name: 'Мойка А' });
  });

  it('a kind change does not write back an echoed unchanged `active` (Codex P2 on #148)', async () => {
    // Another admin deactivated the post after this form was loaded; the echoed `active: true` must not
    // silently switch it back on.
    tx.post.findFirst.mockResolvedValueOnce({ ...wash, active: false });
    await posts.update('org1', 'p1', { kind: 'DETAILING', active: true } as any);
    const data = tx.post.update.mock.calls[0][0].data;
    expect(data).toEqual({ kind: 'DETAILING' });
  });

  it('refuses deactivation while future bookings are pinned to the post', async () => {
    tx.booking.count.mockResolvedValueOnce(2);
    const err = await posts.update('org1', 'p1', { active: false }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain('отключить пост «Мойка 1»');
    expect(err.message).toContain('2 записи');
    expect(tx.post.update).not.toHaveBeenCalled();
    // Post lock + both pool locks, before any read.
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    const where = tx.booking.count.mock.calls[0][0].where;
    expect(where).toMatchObject({ orgId: 'org1', postId: 'p1', status: { in: ['CONFIRMED', 'ARRIVED'] } });
    expect(where.endsAt.gt).toBeInstanceOf(Date);
  });

  it('refuses a kind change while future bookings are pinned to the post', async () => {
    tx.booking.count.mockResolvedValueOnce(1);
    const err = await posts.update('org1', 'p1', { kind: 'DETAILING' }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain('сменить тип поста');
    expect(err.message).toContain('1 запись');
    expect(tx.post.update).not.toHaveBeenCalled();
  });

  // Future bookings of the post's kind, as the pool rule reads them: hours relative to a month ahead.
  const H = 3600_000;
  const future = Date.now() + 30 * 24 * H;
  const slot = (startH: number, endH: number) => ({
    startsAt: new Date(future + startH * H),
    endsAt: new Date(future + endH * H),
  });

  it('refuses taking the LAST active post of a kind out of its pool while bookings of that kind lie ahead', async () => {
    tx.post.count.mockResolvedValue(0); // no other active wash post
    tx.booking.findMany.mockResolvedValue([slot(0, 1), slot(2, 3), slot(4, 5), slot(6, 7), slot(8, 9)]); // 5 floating washes
    const err = await posts.update('org1', 'p1', { active: false }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain('последний активный пост мойки');
    expect(err.message).toContain('5 записей');
    const where = tx.booking.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ orgId: 'org1', kind: 'WASH', status: { in: ['CONFIRMED', 'ARRIVED'] } });
    expect(where.endsAt.gt).toBeInstanceOf(Date);
    expect(tx.post.update).not.toHaveBeenCalled();
  });

  it('allows deactivating the last post of a kind when no bookings of that kind lie ahead', async () => {
    tx.post.count.mockResolvedValue(0);
    await posts.update('org1', 'p1', { active: false });
    expect(tx.post.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { active: false } });
  });

  it('allows deactivation when the posts left cover the peak of future bookings', async () => {
    tx.post.count.mockResolvedValue(1); // one wash post stays
    tx.booking.findMany.mockResolvedValue([slot(0, 1), slot(1, 2), slot(3, 4)]); // back-to-back: peak 1
    await posts.update('org1', 'p1', { active: false });
    expect(tx.post.update).toHaveBeenCalledTimes(1);
  });

  it('refuses leaving the pool when the posts left are fewer than the peak — even with none of it pinned here', async () => {
    tx.post.count.mockResolvedValue(1);
    tx.booking.findMany.mockResolvedValue([slot(0, 1), slot(0.5, 1.5), slot(5, 6)]); // peak 2 from +0.5h
    const err = await posts.update('org1', 'p1', { active: false }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain('Нельзя отключить пост «Мойка 1»');
    expect(err.message).toContain('2 записи мойки');
    expect(err.message).toContain('останется 1 пост мойки');
    expect(tx.post.update).not.toHaveBeenCalled();
  });

  it('refuses a kind change by the same pool rule, in the kind-change wording', async () => {
    tx.post.count.mockResolvedValue(2);
    tx.booking.findMany.mockResolvedValue([slot(0, 1), slot(0, 1), slot(0, 1)]);
    const err = await posts.update('org1', 'p1', { kind: 'DETAILING' }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain('Нельзя сменить тип поста «Мойка 1»');
    expect(err.message).toContain('3 записи мойки');
    expect(err.message).toContain('останется 2 поста мойки');
  });

  it('a kind change on an inactive post checks pinned bookings but not the pool it is not in', async () => {
    const inactive = { ...wash, active: false };
    prisma.post.findFirst.mockResolvedValue(inactive);
    tx.post.findFirst.mockResolvedValue(inactive);
    await posts.update('org1', 'p1', { kind: 'DETAILING' });
    expect(tx.booking.count).toHaveBeenCalledTimes(1);
    expect(tx.post.count).not.toHaveBeenCalled();
    expect(tx.booking.findMany).not.toHaveBeenCalled();
    expect(tx.post.update).toHaveBeenCalledTimes(1);
  });

  it('re-activating a post is never refused', async () => {
    const inactive = { ...wash, active: false };
    prisma.post.findFirst.mockResolvedValue(inactive);
    tx.post.findFirst.mockResolvedValue(inactive);
    await posts.update('org1', 'p1', { active: true });
    expect(tx.booking.count).not.toHaveBeenCalled();
    expect(tx.booking.findMany).not.toHaveBeenCalled();
    expect(tx.post.update).toHaveBeenCalledTimes(1);
  });
});
