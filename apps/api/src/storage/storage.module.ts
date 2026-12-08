import { Global, Module } from '@nestjs/common';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FsStorage } from './fs.storage';
import { S3Storage, s3ConfigFromEnv } from './s3.storage';
import { OBJECT_STORAGE, ObjectStorage } from './storage.interface';

/**
 * `STORAGE_DRIVER=s3` in production (our MinIO now, a rented bucket later — ADR-001).
 * `STORAGE_DRIVER=fs` only for tests. Defaulting to `fs` would let a misconfigured production boot
 * quietly and write acceptance photos onto an ephemeral container disk, so `s3` is the default and
 * a missing S3 setting is a boot failure, not a first-upload failure.
 */
@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      useFactory: (): ObjectStorage => {
        const driver = process.env.STORAGE_DRIVER ?? 's3';
        if (driver === 'fs') {
          // A misconfigured production would serve non-expiring, unsigned links to personal data.
          if (process.env.NODE_ENV === 'production') {
            throw new Error('STORAGE_DRIVER=fs is test-only and refuses to run in production');
          }
          return new FsStorage(process.env.STORAGE_FS_DIR ?? join(tmpdir(), 'crm-photos'));
        }
        if (driver !== 's3') throw new Error(`Unknown STORAGE_DRIVER: ${driver}`);
        return new S3Storage(s3ConfigFromEnv(process.env));
      },
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
