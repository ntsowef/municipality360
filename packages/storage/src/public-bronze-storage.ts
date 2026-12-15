import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';

import {
  InvalidObjectKeyError,
  type StoredObjectReceipt,
  type TenantStorageOptions,
} from './tenant-storage.js';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._:-]+$/;

/**
 * Constructs an immutable public Bronze object key strictly under `bronze/public/mfa/...`
 * (docs/DATA_ENGINEERING.md §1, docs/MUNICIPAL_FINANCE_API.md §8).
 * Strictly isolated from tenant paths (`tenants/<tenantId>/...`).
 */
export function buildPublicMfaBronzeKey(cube: string, snapshotStamp: string, relativePath: string): string {
  const parts = [cube, snapshotStamp, ...relativePath.split('/')];
  if (
    !cube ||
    !snapshotStamp ||
    !relativePath ||
    relativePath.startsWith('/') ||
    relativePath.endsWith('/') ||
    relativePath.includes('\\')
  ) {
    throw new InvalidObjectKeyError(
      `Invalid public Bronze key inputs: "${cube}/${snapshotStamp}/${relativePath}".`,
    );
  }
  const sanitised: string[] = [];
  for (const rawSeg of parts) {
    const seg = rawSeg.replace(/:/g, '-');
    if (!seg || seg === '.' || seg === '..' || !SAFE_SEGMENT_RE.test(seg)) {
      throw new InvalidObjectKeyError(`Unsafe path segment "${rawSeg}" in public Bronze key.`);
    }
    sanitised.push(seg);
  }
  return `bronze/public/mfa/${sanitised.join('/')}`;
}

/**
 * Constructs a safe object key for authorised public municipal research documents strictly under
 * `bronze/public/research-documents/<scope>/<filename>` (Phase 2 Sprint 5 §16).
 */
export function buildPublicResearchDocumentKey(scope: string, filename: string): string {
  if (!scope || !filename || filename.includes('/') || filename.includes('\\')) {
    throw new InvalidObjectKeyError(`Invalid public research document key: "${scope}/${filename}".`);
  }
  const cleanScope = scope.trim().replace(/:/g, '-');
  const cleanName = filename.trim().replace(/:/g, '-');
  if (
    !cleanScope ||
    !cleanName ||
    cleanScope === '.' ||
    cleanScope === '..' ||
    cleanName === '.' ||
    cleanName === '..' ||
    !SAFE_SEGMENT_RE.test(cleanScope) ||
    !SAFE_SEGMENT_RE.test(cleanName)
  ) {
    throw new InvalidObjectKeyError(`Unsafe segment in research document key "${scope}/${filename}".`);
  }
  return `bronze/public/research-documents/${cleanScope}/${cleanName}`;
}

/**
 * Object-storage client for immutable public Municipal Finance API Bronze payloads (gzipped JSON + SHA-256).
 * Never touches tenant-prefixed objects.
 */
export class PublicBronzeStorage {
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

  /** Compresses a JSON payload with gzip, hashes the compressed object with SHA-256, and writes it once. */
  async putGzipJson(
    cube: string,
    snapshotStamp: string,
    relativePath: string,
    payload: unknown,
  ): Promise<StoredObjectReceipt> {
    const key = buildPublicMfaBronzeKey(cube, snapshotStamp, relativePath);
    const jsonBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
    const gzBuffer = await gzipAsync(jsonBuffer);
    const sha256 = createHash('sha256').update(gzBuffer).digest('hex');

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: gzBuffer,
        ContentType: 'application/json',
        ContentEncoding: 'gzip',
        Metadata: {
          'm360-layer': 'bronze-public',
          'm360-cube': cube,
          'm360-sha256': sha256,
        },
      }),
    );

    return { bucket: this.bucket, key, sha256, bytes: gzBuffer.byteLength };
  }

  /** Reads and gunzips a public Bronze object after verifying the prefix and optional expected SHA-256. */
  async getGzipJson<T = unknown>(fullKey: string, expectedSha256?: string): Promise<T | null> {
    if (!fullKey.startsWith('bronze/public/mfa/') || fullKey.includes('..') || fullKey.includes('\\')) {
      throw new InvalidObjectKeyError(
        `Refusing to read public Bronze key "${fullKey}" outside "bronze/public/mfa/".`,
      );
    }
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: fullKey }));
    if (!res.Body) return null;
    const rawBytes = Buffer.from(await res.Body.transformToByteArray());
    if (expectedSha256) {
      const actual = createHash('sha256').update(rawBytes).digest('hex');
      if (actual !== expectedSha256) {
        throw new Error(
          `Bronze object integrity mismatch for "${fullKey}": expected ${expectedSha256}, got ${actual}.`,
        );
      }
    }
    const jsonBuf = await gunzipAsync(rawBytes);
    return JSON.parse(jsonBuf.toString('utf8')) as T;
  }

  async listKeys(subPrefix = ''): Promise<string[]> {
    const prefix = subPrefix ? `bronze/public/mfa/${subPrefix.replace(/^\/+/, '')}` : 'bronze/public/mfa/';
    if (prefix.includes('..') || prefix.includes('\\')) {
      throw new InvalidObjectKeyError(`Unsafe public Bronze prefix "${subPrefix}".`);
    }
    const res = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        MaxKeys: 1000,
      }),
    );
    return (res.Contents ?? []).map((item) => item.Key).filter((k): k is string => typeof k === 'string');
  }

  /** Stores an authorised public municipal research document (PDF, Office, text) with SHA-256 checksum. */
  async putResearchDocumentBytes(
    scope: string,
    filename: string,
    body: Buffer | string,
    contentType: string,
  ): Promise<StoredObjectReceipt> {
    const key = buildPublicResearchDocumentKey(scope, filename);
    const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    const sha256 = createHash('sha256').update(buf).digest('hex');

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buf,
        ContentType: contentType,
        Metadata: {
          'm360-layer': 'public-research-document',
          'm360-sha256': sha256,
        },
      }),
    );

    return { bucket: this.bucket, key, sha256, bytes: buf.byteLength };
  }

  /** Reads an authorised public research document after enforcing prefix & optional SHA-256 verification. */
  async getResearchDocumentBytes(fullKey: string, expectedSha256?: string): Promise<Buffer | null> {
    if (
      !fullKey.startsWith('bronze/public/research-documents/') ||
      fullKey.includes('..') ||
      fullKey.includes('\\')
    ) {
      throw new InvalidObjectKeyError(
        `Refusing to read public research document "${fullKey}" outside "bronze/public/research-documents/".`,
      );
    }
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: fullKey }));
    if (!res.Body) return null;
    const rawBytes = Buffer.from(await res.Body.transformToByteArray());
    if (expectedSha256) {
      const actual = createHash('sha256').update(rawBytes).digest('hex');
      if (actual !== expectedSha256) {
        throw new Error(
          `Research document integrity mismatch for "${fullKey}": expected ${expectedSha256}, got ${actual}.`,
        );
      }
    }
    return rawBytes;
  }

  destroy(): void {
    this.client.destroy();
  }
}
