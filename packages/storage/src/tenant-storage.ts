import { createHash } from 'node:crypto';

import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';

export const TENANT_STORAGE_CATEGORIES = [
  'bronze',
  'evidence',
  'exports',
  'audit-anchors',
  'documents',
] as const;
export type TenantStorageCategory = (typeof TENANT_STORAGE_CATEGORIES)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_KEY_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

export class InvalidObjectKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidObjectKeyError';
  }
}

export interface TenantStorageOptions {
  bucket: string;
  endpoint?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  /** Optional pre-configured S3Client (used in unit tests). */
  client?: S3Client;
}

export interface StoredObjectReceipt {
  bucket: string;
  key: string;
  sha256: string;
  bytes: number;
}

export interface AuditChainAnchorPayload {
  anchorVersion: 1;
  tenantId: string;
  tenantSlug: string;
  anchoredDate: string;
  anchoredAt: string;
  chainValid: boolean;
  checkedCount: number;
  latestSeq: string;
  latestHash: string;
}

/**
 * Constructs a strictly tenant-prefixed S3 object key (`tenants/<tenantId>/<category>/<path>`, TEN-5).
 * Rejects non-UUID tenant IDs, unknown categories, leading/trailing slashes, backslashes, and `..`
 * segments so callers can never read or write another tenant's objects.
 */
export function buildTenantObjectKey(
  tenantId: string,
  category: TenantStorageCategory,
  relativeKey: string,
): string {
  if (!UUID_RE.test(tenantId)) {
    throw new InvalidObjectKeyError(`Invalid tenantId for object storage key: "${tenantId}".`);
  }
  if (!TENANT_STORAGE_CATEGORIES.includes(category)) {
    throw new InvalidObjectKeyError(`Unsupported tenant storage category: "${category}".`);
  }
  if (
    !relativeKey ||
    relativeKey.startsWith('/') ||
    relativeKey.endsWith('/') ||
    relativeKey.includes('\\')
  ) {
    throw new InvalidObjectKeyError(`Invalid relative object key: "${relativeKey}".`);
  }

  const segments = relativeKey.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || !SAFE_KEY_SEGMENT_RE.test(seg)) {
      throw new InvalidObjectKeyError(`Unsafe path segment "${seg}" in object key "${relativeKey}".`);
    }
  }
  return `tenants/${tenantId.toLowerCase()}/${category}/${segments.join('/')}`;
}

/**
 * Per-tenant S3 object-storage client enforcing `tenants/<tenantId>/<category>/...` prefix isolation
 * and SHA-256 content integrity metadata (E2-7, TEN-5, AUD-2).
 */
export class TenantObjectStorage {
  private readonly client: S3Client;
  readonly bucket: string;

  constructor(options: TenantStorageOptions) {
    this.bucket = options.bucket;
    if (options.client) {
      this.client = options.client;
      return;
    }

    const cfg: S3ClientConfig = {
      region: options.region ?? 'af-south-1',
      forcePathStyle: options.forcePathStyle ?? true,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      credentials: {
        // Local SeaweedFS runs unauthenticated on loopback; deployed environments inject scoped IAM credentials.
        accessKeyId: options.accessKeyId ?? 'm360-local',
        secretAccessKey: options.secretAccessKey ?? 'm360-local',
      },
    };
    this.client = new S3Client(cfg);
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }

  async putBytes(
    tenantId: string,
    category: TenantStorageCategory,
    relativeKey: string,
    payload: Buffer | Uint8Array | string,
    contentType = 'application/octet-stream',
  ): Promise<StoredObjectReceipt> {
    const key = buildTenantObjectKey(tenantId, category, relativeKey);
    const buffer = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
    const sha256 = createHash('sha256').update(buffer).digest('hex');

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        Metadata: {
          'm360-tenant-id': tenantId.toLowerCase(),
          'm360-sha256': sha256,
        },
      }),
    );

    return { bucket: this.bucket, key, sha256, bytes: buffer.byteLength };
  }

  async putJson(
    tenantId: string,
    category: TenantStorageCategory,
    relativeKey: string,
    body: unknown,
  ): Promise<StoredObjectReceipt> {
    return this.putBytes(tenantId, category, relativeKey, JSON.stringify(body, null, 2), 'application/json');
  }

  async getText(
    tenantId: string,
    category: TenantStorageCategory,
    relativeKey: string,
  ): Promise<string | null> {
    const key = buildTenantObjectKey(tenantId, category, relativeKey);
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) return null;
    return res.Body.transformToString('utf8');
  }

  async getBytes(
    tenantId: string,
    category: TenantStorageCategory,
    relativeKey: string,
  ): Promise<Buffer | null> {
    const key = buildTenantObjectKey(tenantId, category, relativeKey);
    return this.getBytesByTenantKey(tenantId, key);
  }

  /**
   * Reads object bytes only after verifying `fullKey` strictly sits inside `tenants/<tenantId>/` (TEN-5).
   * Prevents cross-tenant reads even when a caller supplies a persisted storage key.
   */
  async getBytesByTenantKey(tenantId: string, fullKey: string): Promise<Buffer | null> {
    if (!UUID_RE.test(tenantId)) {
      throw new InvalidObjectKeyError(`Invalid tenantId for object read: "${tenantId}".`);
    }
    const expectedPrefix = `tenants/${tenantId.toLowerCase()}/`;
    if (!fullKey.startsWith(expectedPrefix) || fullKey.includes('..')) {
      throw new InvalidObjectKeyError(
        `Refusing to read object key "${fullKey}" outside tenant prefix "${expectedPrefix}".`,
      );
    }
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: fullKey }));
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async deleteObject(tenantId: string, category: TenantStorageCategory, relativeKey: string): Promise<void> {
    const key = buildTenantObjectKey(tenantId, category, relativeKey);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async listKeys(tenantId: string, category: TenantStorageCategory, subPrefix?: string): Promise<string[]> {
    const base = subPrefix
      ? buildTenantObjectKey(tenantId, category, subPrefix)
      : `tenants/${tenantId.toLowerCase()}/${category}/`;
    const res = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: base,
        MaxKeys: 1000,
      }),
    );
    return (res.Contents ?? []).map((item) => item.Key).filter((k): k is string => typeof k === 'string');
  }

  /** Writes a daily cryptographic audit-chain anchor object for a single tenant (E4-2, AUD-2). */
  async writeAuditAnchor(anchor: AuditChainAnchorPayload): Promise<StoredObjectReceipt> {
    return this.putJson(anchor.tenantId, 'audit-anchors', `${anchor.anchoredDate}.json`, anchor);
  }

  destroy(): void {
    this.client.destroy();
  }
}
