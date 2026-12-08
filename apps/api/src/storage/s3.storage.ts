import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ObjectStorage, StorageListPage } from './storage.interface';

/** S3's own page cap; also keeps one page's IN-clause DB check to a sane size. */
const LIST_PAGE_SIZE = 1000;

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** MinIO serves buckets as a path segment; real S3 uses a subdomain. */
  forcePathStyle: boolean;
}

/** Reads and validates S3 settings, failing at boot rather than at the first upload. */
export function s3ConfigFromEnv(env: NodeJS.ProcessEnv): S3Config {
  const required = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;
  const missing = required.filter((k) => !env[k]);
  if (missing.length > 0) {
    throw new Error(`STORAGE_DRIVER=s3 requires ${missing.join(', ')}`);
  }
  return {
    endpoint: env.S3_ENDPOINT!,
    region: env.S3_REGION ?? 'us-east-1',
    bucket: env.S3_BUCKET!,
    accessKeyId: env.S3_ACCESS_KEY_ID!,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
    forcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false',
  };
}

export class S3Storage implements ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly cfg: S3Config) {
    this.client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      forcePathStyle: cfg.forcePathStyle,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  presignGet(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }), {
      expiresIn: ttlSeconds,
    });
  }

  async getObject(key: string): Promise<{ body: Buffer; contentType: string | null }> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    // The SDK's Body is a stream mixin in Node — it ships its own buffering helper rather than
    // making every caller hand-roll a chunk collector.
    const body = await res.Body!.transformToByteArray();
    return { body: Buffer.from(body), contentType: res.ContentType ?? null };
  }

  async delete(key: string): Promise<void> {
    // S3 DELETE is idempotent: a missing key is a success, which is what pruning wants.
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }

  async list(prefix: string, continuationToken?: string): Promise<StorageListPage> {
    const res = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.cfg.bucket,
        Prefix: prefix || undefined,
        ContinuationToken: continuationToken,
        MaxKeys: LIST_PAGE_SIZE,
      }),
    );
    const objects = (res.Contents ?? [])
      .filter((o) => o.Key !== undefined && o.LastModified !== undefined)
      .map((o) => ({ key: o.Key!, lastModified: o.LastModified! }));
    return { objects, continuationToken: res.IsTruncated ? res.NextContinuationToken : undefined };
  }
}
