import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FsStorage } from './fs.storage';

// The orphan sweep deletes a page before it asks for the next one. An offset token would then point
// past keys that slid down into the gap; the token must name a position in the key order instead.
it('list pages by key, so deleting a page before the next call skips nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fs-storage-'));
  try {
    const storage = new FsStorage(dir, 3);
    const keys = Array.from({ length: 5 }, (_, i) => `org/orders/o/${String(i).padStart(4, '0')}`);
    for (const k of keys) await storage.put(k, Buffer.from('x'), 'image/jpeg');

    const first = await storage.list('');
    expect(first.objects).toHaveLength(3);
    expect(first.continuationToken).toBeDefined();
    for (const o of first.objects) await storage.delete(o.key);

    const second = await storage.list('', first.continuationToken);
    expect(second.objects.map((o) => o.key)).toEqual(keys.slice(3));
    expect(second.continuationToken).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
