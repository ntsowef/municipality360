import type { S3Client } from '@aws-sdk/client-s3';

import {
  buildPublicMfaBronzeKey,
  buildTenantObjectKey,
  InvalidObjectKeyError,
  PublicBronzeStorage,
  TenantObjectStorage,
} from './index';

const TENANT_A = '019b1000-0000-7000-8000-000000000001';
const TENANT_B = '019b1000-0000-7000-8000-000000000002';

describe('@m360/storage (per-tenant S3 prefix enforcement & audit anchor, E2-7, E4-2)', () => {
  it('builds strictly tenant-prefixed keys and blocks path traversal or invalid IDs', () => {
    expect(buildTenantObjectKey(TENANT_A, 'audit-anchors', '2026-12-13.json')).toBe(
      `tenants/${TENANT_A}/audit-anchors/2026-12-13.json`,
    );
    expect(buildTenantObjectKey(TENANT_A, 'bronze', 'billing/2026/batch-01.json.gz')).toBe(
      `tenants/${TENANT_A}/bronze/billing/2026/batch-01.json.gz`,
    );

    expect(() => buildTenantObjectKey('not-a-uuid', 'bronze', 'a.json')).toThrow(InvalidObjectKeyError);
    expect(() => buildTenantObjectKey(TENANT_A, 'bronze', `../${TENANT_B}/secret.json`)).toThrow(
      InvalidObjectKeyError,
    );
    expect(() => buildTenantObjectKey(TENANT_A, 'bronze', '/etc/passwd')).toThrow(InvalidObjectKeyError);
    expect(() => buildTenantObjectKey(TENANT_A, 'bronze', 'a\\b.json')).toThrow(InvalidObjectKeyError);
    expect(() => buildTenantObjectKey(TENANT_A, 'bronze', 'a//b.json')).toThrow(InvalidObjectKeyError);
    expect(() => buildTenantObjectKey(TENANT_A, 'unknown-cat' as unknown as 'bronze', 'a.json')).toThrow(
      InvalidObjectKeyError,
    );
  });

  it('constructs a real S3Client with custom endpoint and supports Buffer uploads & subPrefix listing', async () => {
    const real = new TenantObjectStorage({
      bucket: 'm360-test',
      endpoint: 'http://127.0.0.1:36333',
      region: 'af-south-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      forcePathStyle: true,
    });
    real.destroy();

    const defaultClient = new TenantObjectStorage({ bucket: 'm360-default' });
    defaultClient.destroy();

    const store = new Map<string, string>();
    const send = jest.fn((cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand') return Promise.resolve({});
      if (name === 'PutObjectCommand') {
        store.set(String(cmd.input['Key']), (cmd.input['Body'] as Buffer).toString('utf8'));
        return Promise.resolve({});
      }
      if (name === 'ListObjectsV2Command') {
        const prefix = String(cmd.input['Prefix']);
        const Contents = [...store.keys()].filter((k) => k.startsWith(prefix)).map((Key) => ({ Key }));
        return Promise.resolve({ Contents });
      }
      return Promise.resolve({});
    });
    const storage = new TenantObjectStorage({
      bucket: 'm360-bronze',
      client: { send, destroy: jest.fn() } as unknown as S3Client,
    });
    await storage.ensureBucket();
    await storage.putBytes(TENANT_A, 'bronze', 'billing/raw.csv', Buffer.from('a,b\n1,2'));
    expect(await storage.listKeys(TENANT_A, 'bronze', 'billing')).toEqual([
      `tenants/${TENANT_A}/bronze/billing/raw.csv`,
    ]);
  });

  it('writes, reads, lists, and anchors audit digests strictly under the tenant prefix', async () => {
    const store = new Map<string, string>();
    const send = jest.fn((cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand') return Promise.reject(new Error('NoSuchBucket'));
      if (name === 'CreateBucketCommand') return Promise.resolve({});
      if (name === 'PutObjectCommand') {
        const key = String(cmd.input['Key']);
        const body = cmd.input['Body'] as Buffer;
        store.set(key, body.toString('utf8'));
        return Promise.resolve({});
      }
      if (name === 'GetObjectCommand') {
        const key = String(cmd.input['Key']);
        const text = store.get(key);
        return Promise.resolve(
          text !== undefined
            ? {
                Body: {
                  transformToString: () => Promise.resolve(text),
                  transformToByteArray: () => Promise.resolve(Uint8Array.from(Buffer.from(text, 'utf8'))),
                },
              }
            : {},
        );
      }
      if (name === 'DeleteObjectCommand') {
        store.delete(String(cmd.input['Key']));
        return Promise.resolve({});
      }
      if (name === 'ListObjectsV2Command') {
        const prefix = String(cmd.input['Prefix']);
        const Contents = [...store.keys()].filter((k) => k.startsWith(prefix)).map((Key) => ({ Key }));
        return Promise.resolve({ Contents });
      }
      return Promise.resolve({});
    });
    const fakeClient = { send, destroy: jest.fn() } as unknown as S3Client;

    const storage = new TenantObjectStorage({ bucket: 'm360-evidence', client: fakeClient });
    await storage.ensureBucket();

    const receipt = await storage.writeAuditAnchor({
      anchorVersion: 1,
      tenantId: TENANT_A,
      tenantSlug: 'demo-a',
      anchoredDate: '2026-12-13',
      anchoredAt: '2026-12-13T18:00:00Z',
      chainValid: true,
      checkedCount: 12,
      latestSeq: '12',
      latestHash: 'a'.repeat(64),
    });

    expect(receipt.key).toBe(`tenants/${TENANT_A}/audit-anchors/2026-12-13.json`);
    expect(receipt.sha256).toMatch(/^[0-9a-f]{64}$/);

    const readA = await storage.getText(TENANT_A, 'audit-anchors', '2026-12-13.json');
    expect(readA).toContain('"tenantSlug": "demo-a"');

    // Tenant B cannot see or read Tenant A's anchor
    expect(await storage.getText(TENANT_B, 'audit-anchors', '2026-12-13.json')).toBeNull();
    expect(await storage.listKeys(TENANT_B, 'audit-anchors')).toEqual([]);
    expect(await storage.listKeys(TENANT_A, 'audit-anchors')).toEqual([receipt.key]);

    // Document bytes read/delete and cross-tenant prefix guard
    const docReceipt = await storage.putBytes(
      TENANT_A,
      'documents',
      'report.txt',
      'hello-m360',
      'text/plain',
    );
    const bytes = await storage.getBytes(TENANT_A, 'documents', 'report.txt');
    expect(bytes?.toString('utf8')).toBe('hello-m360');
    await expect(storage.getBytesByTenantKey(TENANT_B, docReceipt.key)).rejects.toThrow(
      InvalidObjectKeyError,
    );
    await expect(storage.getBytesByTenantKey('not-a-uuid', docReceipt.key)).rejects.toThrow(
      InvalidObjectKeyError,
    );
    await storage.deleteObject(TENANT_A, 'documents', 'report.txt');
    expect(await storage.getBytes(TENANT_A, 'documents', 'report.txt')).toBeNull();

    storage.destroy();
  });

  it('writes, verifies SHA-256, and reads gzipped public Bronze JSON strictly under bronze/public/mfa/', async () => {
    expect(buildPublicMfaBronzeKey('incexp_v2', '2026-12-08T09:52', '2023/page-00001.json.gz')).toBe(
      'bronze/public/mfa/incexp_v2/2026-12-08T09-52/2023/page-00001.json.gz',
    );
    expect(() => buildPublicMfaBronzeKey('incexp_v2', '2026-12-08', '../secret.json.gz')).toThrow(
      InvalidObjectKeyError,
    );
    expect(() => buildPublicMfaBronzeKey('', '2026-12-08', 'p.json.gz')).toThrow(InvalidObjectKeyError);

    const store = new Map<string, Buffer>();
    const send = jest.fn((cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      if (name === 'HeadBucketCommand') return Promise.reject(new Error('NoSuchBucket'));
      if (name === 'CreateBucketCommand') return Promise.resolve({});
      if (name === 'PutObjectCommand') {
        store.set(String(cmd.input['Key']), Buffer.from(cmd.input['Body'] as Buffer));
        return Promise.resolve({});
      }
      if (name === 'GetObjectCommand') {
        const buf = store.get(String(cmd.input['Key']));
        return Promise.resolve(
          buf ? { Body: { transformToByteArray: () => Promise.resolve(Uint8Array.from(buf)) } } : {},
        );
      }
      if (name === 'ListObjectsV2Command') {
        const prefix = String(cmd.input['Prefix']);
        const Contents = [...store.keys()].filter((k) => k.startsWith(prefix)).map((Key) => ({ Key }));
        return Promise.resolve({ Contents });
      }
      return Promise.resolve({});
    });

    const bronze = new PublicBronzeStorage({
      bucket: 'm360-bronze',
      client: { send, destroy: jest.fn() } as unknown as S3Client,
    });
    await bronze.ensureBucket();
    const receipt = await bronze.putGzipJson('incexp_v2', '2026-12-08T09:52', '2023/page-00001.json.gz', {
      rows: [{ code: 'JHB', amount: 123 }],
    });
    expect(receipt.key).toBe('bronze/public/mfa/incexp_v2/2026-12-08T09-52/2023/page-00001.json.gz');
    expect(receipt.sha256).toMatch(/^[0-9a-f]{64}$/);

    const readBack = await bronze.getGzipJson<{ rows: { code: string; amount: number }[] }>(
      receipt.key,
      receipt.sha256,
    );
    expect(readBack).toEqual({ rows: [{ code: 'JHB', amount: 123 }] });
    await expect(bronze.getGzipJson(receipt.key, '0'.repeat(64))).rejects.toThrow(/integrity mismatch/i);
    await expect(bronze.getGzipJson(`tenants/${TENANT_A}/documents/a.txt`)).rejects.toThrow(
      InvalidObjectKeyError,
    );
    expect(await bronze.listKeys('incexp_v2')).toEqual([receipt.key]);
    await expect(bronze.listKeys('../tenants')).rejects.toThrow(InvalidObjectKeyError);

    // Public research document storage (Phase 2 Sprint 5 §16)
    const rdoc = await bronze.putResearchDocumentBytes(
      'JHB-2023',
      'idp-2023.txt',
      'IDP Page 1 text',
      'text/plain',
    );
    expect(rdoc.key).toBe('bronze/public/research-documents/JHB-2023/idp-2023.txt');
    const rdocRead = await bronze.getResearchDocumentBytes(rdoc.key, rdoc.sha256);
    expect(rdocRead?.toString('utf8')).toBe('IDP Page 1 text');
    await expect(bronze.getResearchDocumentBytes(rdoc.key, 'f'.repeat(64))).rejects.toThrow(
      /integrity mismatch/i,
    );
    await expect(bronze.getResearchDocumentBytes(`tenants/${TENANT_A}/documents/a.txt`)).rejects.toThrow(
      InvalidObjectKeyError,
    );
    await expect(bronze.putResearchDocumentBytes('../bad', 'x.pdf', 'x', 'application/pdf')).rejects.toThrow(
      InvalidObjectKeyError,
    );

    bronze.destroy();

    const realBronze = new PublicBronzeStorage({ bucket: 'm360-bronze', endpoint: 'http://127.0.0.1:36333' });
    realBronze.destroy();
  });
});
