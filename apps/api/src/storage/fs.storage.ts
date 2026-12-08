import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { ObjectStorage, StorageListPage, StorageObject } from './storage.interface';

/** Test-only driver, so pagination exists to keep the interface honest, not for real scale. */
const LIST_PAGE_SIZE = 1000;

/** This driver never persisted the upload's content-type (`put` ignores it) — good enough for a
 * test-only local disk, so `getObject` guesses from the extension instead of storing a sidecar. */
const EXT_CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Local-disk driver. Exists so the test suite stays hermetic — no MinIO container required to run
 * `npm run test:e2e`. It is NOT a production option: files would not survive a container rebuild and
 * `presignGet` returns an unsigned path, so anyone holding it can read the object forever.
 * ADR-001 says production uses the S3 driver.
 */
export class FsStorage implements ObjectStorage {
  // `pageSize` is S3's own cap by default; a test passes a small one to page through five files, not 1005.
  constructor(
    private readonly baseDir: string,
    private readonly pageSize: number = LIST_PAGE_SIZE,
  ) {}

  /** Keys come from our own code, but a traversal here would write outside the sandbox. Refuse. */
  private pathFor(key: string): string {
    const full = resolve(this.baseDir, key);
    const root = resolve(this.baseDir);
    if (full !== root && !full.startsWith(root + sep)) {
      throw new Error(`Refusing key that escapes the storage root: ${key}`);
    }
    return full;
  }

  async put(key: string, body: Buffer, _contentType: string): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }

  async presignGet(key: string, _ttlSeconds: number): Promise<string> {
    // Unsigned by nature. Prefixed so nothing mistakes it for a shareable link.
    // Same traversal guard as put/delete: a malformed key in the DB must not read outside the root.
    return `file://${this.pathFor(key)}`;
  }

  async getObject(key: string): Promise<{ body: Buffer; contentType: string | null }> {
    const body = await readFile(this.pathFor(key));
    return { body, contentType: EXT_CONTENT_TYPES[extname(key).toLowerCase()] ?? null };
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true }); // force: a missing key is a success
  }

  async list(prefix: string, continuationToken?: string): Promise<StorageListPage> {
    const all = (await this.walk(this.baseDir, ''))
      .filter((o) => o.key.startsWith(prefix))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)); // stable order = an unambiguous cursor
    // The token is the last key handed out, not an offset: the sweep deletes a page before asking for
    // the next one, and an offset into the shortened listing would skip keys (S3's token is stable too).
    const rest = continuationToken ? all.filter((o) => o.key > continuationToken) : all;
    const page = rest.slice(0, this.pageSize);
    return {
      objects: page,
      continuationToken: rest.length > page.length ? page[page.length - 1].key : undefined,
    };
  }

  private async walk(dir: string, relPrefix: string): Promise<StorageObject[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; // nothing uploaded yet
      throw e;
    }
    const results: StorageObject[] = [];
    for (const entry of entries) {
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...(await this.walk(full, rel)));
      } else {
        const info = await stat(full);
        results.push({ key: rel, lastModified: info.mtime });
      }
    }
    return results;
  }
}
