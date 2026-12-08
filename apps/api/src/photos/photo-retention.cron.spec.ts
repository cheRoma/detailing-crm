import { PhotoRetentionCron } from './photo-retention.cron';

it('keeps pulling batches until a run comes back empty', async () => {
  const photos = {
    pruneExpired: jest
      .fn()
      .mockResolvedValueOnce({ scanned: 500, deleted: 500, cursor: { retainUntil: new Date('2020-01-01'), id: 'a' } })
      .mockResolvedValueOnce({ scanned: 37, deleted: 37, cursor: { retainUntil: new Date('2020-02-01'), id: 'b' } })
      .mockResolvedValueOnce({ scanned: 0, deleted: 0 }),
  };
  await new PhotoRetentionCron(photos as any).sweep();
  expect(photos.pruneExpired).toHaveBeenCalledTimes(3);
});

// The bug this guards against: treating "the batch deleted nothing" as "the queue is empty" wedges
// a run on the first batch of undeletable rows and never reaches the healthy photos behind them.
it('a batch where everything failed to delete does not stop the run — it advances past it', async () => {
  const stuckCursor = { retainUntil: new Date('2020-01-01'), id: 'stuck-last' };
  const photos = {
    pruneExpired: jest
      .fn()
      .mockResolvedValueOnce({ scanned: 500, deleted: 0, cursor: stuckCursor }) // whole batch undeletable
      .mockResolvedValueOnce({ scanned: 3, deleted: 3, cursor: { retainUntil: new Date('2020-02-01'), id: 'healthy-last' } })
      .mockResolvedValueOnce({ scanned: 0, deleted: 0 }),
  };
  await new PhotoRetentionCron(photos as any).sweep();
  expect(photos.pruneExpired).toHaveBeenCalledTimes(3);
  // The second call must carry the cursor the first (failed) batch returned — proof it moved past
  // those rows instead of re-selecting the exact same 500 next.
  expect(photos.pruneExpired.mock.calls[1][2]).toBe(stuckCursor);
});

it('stops after its batch cap even if photos keep coming due', async () => {
  const photos = { pruneExpired: jest.fn().mockResolvedValue({ scanned: 500, deleted: 500, cursor: { retainUntil: new Date(), id: 'x' } }) };
  await new PhotoRetentionCron(photos as any).sweep();
  expect(photos.pruneExpired).toHaveBeenCalledTimes(20);
});

it('tick swallows a sweep failure instead of crashing the scheduler', async () => {
  const photos = { pruneExpired: jest.fn().mockRejectedValue(new Error('db down')) };
  await expect(new PhotoRetentionCron(photos as any).tick()).resolves.toBeUndefined();
});
