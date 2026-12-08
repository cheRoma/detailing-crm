import { PhotoOrphanSweepCron } from './photo-orphan-sweep.cron';

it('pages until the bucket listing runs out of continuation tokens', async () => {
  const photos = {
    sweepOrphans: jest
      .fn()
      .mockResolvedValueOnce({ scanned: 1000, deleted: 3, skippedForeign: 900, continuationToken: 'tok-1' })
      .mockResolvedValueOnce({ scanned: 40, deleted: 1, skippedForeign: 10 }),
  };
  await new PhotoOrphanSweepCron(photos as any).sweep();
  expect(photos.sweepOrphans).toHaveBeenCalledTimes(2);
  expect(photos.sweepOrphans.mock.calls[1][1]).toBe('tok-1'); // second page carries the first page's token
});

it('stops after its page cap even if the token keeps coming back', async () => {
  const photos = {
    sweepOrphans: jest.fn().mockResolvedValue({ scanned: 1000, deleted: 0, skippedForeign: 1000, continuationToken: 'stuck' }),
  };
  await new PhotoOrphanSweepCron(photos as any).sweep();
  expect(photos.sweepOrphans).toHaveBeenCalledTimes(1000);
});

it('tick swallows a sweep failure instead of crashing the scheduler', async () => {
  const photos = { sweepOrphans: jest.fn().mockRejectedValue(new Error('bucket unreachable')) };
  await expect(new PhotoOrphanSweepCron(photos as any).tick()).resolves.toBeUndefined();
});
