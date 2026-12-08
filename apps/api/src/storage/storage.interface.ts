/**
 * Object storage, S3-compatible on purpose. We run our own MinIO today; renting a bucket later
 * (Yandex Object Storage, S3) must be an endpoint and a key, not a rewrite. A tenant who insists on
 * holding their own files gets the same driver with their own connection config.
 */
export interface StorageObject {
  /** Key inside the bucket, exactly as `put` received it. */
  key: string;
  lastModified: Date;
}

export interface StorageListPage {
  objects: StorageObject[];
  /** Present iff there is another page; pass it back in as-is to continue. */
  continuationToken?: string;
}

export interface ObjectStorage {
  /** Store bytes under a key. The key is opaque to callers — never a URL, never a path they build. */
  put(key: string, body: Buffer, contentType: string): Promise<void>;

  /**
   * Pages through every key under `prefix`, with each object's modification time. Used ONLY by the
   * orphan sweep (ADR-001's "Известный след"): every other caller in this codebase reaches an object
   * by the key stored in `photos.object_key`, never by listing the bucket — the bucket can hold keys
   * (`showcase/...`) that are not ours to enumerate freely.
   */
  list(prefix: string, continuationToken?: string): Promise<StorageListPage>;

  /**
   * A short-lived link the admin can paste into a messenger. Not a public bucket: a stranger's car
   * with its plate is personal data, and a guessable URL would expose it.
   */
  presignGet(key: string, ttlSeconds: number): Promise<string>;

  /**
   * Reads the bytes server-side. Used to proxy storefront photos through our own origin — the
   * bucket sits on a private docker network (`minio:9000`) that a visitor's browser can never
   * resolve, so a presigned URL to it is useless outside the cluster. Throws if the key is missing.
   */
  getObject(key: string): Promise<{ body: Buffer; contentType: string | null }>;

  /** Used by retention pruning. Deleting a key that is already gone must not throw. */
  delete(key: string): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
