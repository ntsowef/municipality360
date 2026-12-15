import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  createTenantClient,
  DEMO_TENANTS,
  DocumentCategory,
  DocumentRepository,
  ExportJobRepository,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { TenantObjectStorage } from '@m360/storage';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
import { TENANT_OBJECT_STORAGE } from '../src/infrastructure/storage.module';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

type GqlBody = {
  data?: Record<string, any> | null;
  errors?: { message: string; extensions: { code: string } }[];
};

interface TestKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: Record<string, unknown>;
}

async function makeKey(kid: string): Promise<TestKey> {
  const jose = await import('jose');
  const { publicKey, privateKey } = await jose.generateKeyPair('RS256');
  const publicJwk = (await jose.exportJWK(publicKey)) as Record<string, unknown>;
  publicJwk['kid'] = kid;
  publicJwk['alg'] = 'RS256';
  publicJwk['use'] = 'sig';
  return { kid, privateKey, publicJwk };
}

function createInMemoryTenantStorage(): Partial<TenantObjectStorage> & { store: Map<string, Buffer> } {
  const store = new Map<string, Buffer>();
  return {
    store,
    bucket: 'm360-test-bronze',
    ensureBucket: () => Promise.resolve(),
    putBytes: (tenantId, category, relativeKey, payload) => {
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      const key = `tenants/${tenantId.toLowerCase()}/${category}/${relativeKey}`;
      const sha256 = createHash('sha256').update(buf).digest('hex');
      store.set(key, buf);
      return Promise.resolve({
        bucket: 'm360-test-bronze',
        key,
        sha256,
        bytes: buf.byteLength,
      });
    },
    getBytesByTenantKey: (tenantId, key) => {
      if (!key.startsWith(`tenants/${tenantId.toLowerCase()}/`)) {
        return Promise.resolve(null);
      }
      return Promise.resolve(store.get(key) ?? null);
    },
    destroy: () => undefined,
  };
}

/**
 * Phase 3 Sprint 6 API Integration Suite — Integration Control Tower, Connect Operational Reports,
 * and Authenticated Tenant-Scoped SSE Event Stream:
 * - Unified §25 Integration Control Tower KPI query, multi-facet filtering, documented methodology,
 *   and strict separation of Synthetic vs Live operational data (`dataOrigin: live_only` vs `synthetic_only`).
 * - Idempotent Connect Operational Report requests (`requestConnectReport`, `connectReports`) and
 *   non-coercive `connect`-gated download (`GET /api/v1/connect/reports/:id/download`) with SHA-256 verification.
 * - Authenticated tenant-scoped real-time SSE stream (`GET /api/v1/connect/events/stream?once=true`).
 * - Strict cross-tenant isolation (`demo-b` sees zero `demo-a` KPIs, reports, downloads, or SSE events).
 */
describe('Phase 3 Sprint 6 — Integration Control Tower, Reports & SSE Stream (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase | undefined;
  let valkey: StartedTestContainer | undefined;
  let jwksServer: Server | undefined;
  let key1: TestKey;
  let app: NestExpressApplication | undefined;
  const memStorage = createInMemoryTenantStorage();

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key1.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key1.privateKey);
  }

  async function gql(
    query: string,
    opts?: { token?: string; tenant?: string; variables?: Record<string, unknown>; idempotencyKey?: string },
  ): Promise<GqlBody> {
    const req = request(app!.getHttpServer()).post('/graphql').set('content-type', 'application/json');
    if (opts?.token) req.set('authorization', `Bearer ${opts.token}`);
    if (opts?.tenant) req.set('x-m360-tenant', opts.tenant);
    if (opts?.idempotencyKey) req.set('idempotency-key', opts.idempotencyKey);
    const res = await req.send({ query, variables: opts?.variables });
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key1 = await makeKey('connect-s6-k1');
    jwksServer = createServer((req, res) => {
      if (req.url === '/jwks') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [key1.publicJwk] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => {
      jwksServer!.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    const jwksPort = (jwksServer.address() as AddressInfo).port;

    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);

    process.env.M360_ENVIRONMENT = 'local';
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    process.env.PLATFORM_DATABASE_URL = db.appUrl;
    process.env.TENANT_POOL_DATABASE_URL = db.tenantAppUrl;
    process.env.VALKEY_HOST = valkey.getHost();
    process.env.VALKEY_PORT = String(valkey.getMappedPort(6379));
    process.env.VALKEY_PASSWORD = VALKEY_TEST_PASSWORD;
    process.env.OIDC_ISSUER_URL = ISSUER;
    process.env.OIDC_AUDIENCE = AUDIENCE;
    process.env.OIDC_JWKS_URI = `http://127.0.0.1:${jwksPort}/jwks`;
    process.env.MFA_DEV_BYPASS = 'false';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(memStorage)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true, logger: false });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await valkey?.stop();
    await db?.stop();
    await new Promise<void>((resolve) => {
      jwksServer?.close(() => {
        resolve();
      });
    });
  });

  it('serves the §25 Control Tower dashboard, Connect reports, SHA-256 downloads, and tenant-isolated SSE stream', async () => {
    const adminA = await signToken({
      sub: 'admin-s6-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'admin-s6-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const researchViewerA = await signToken({
      sub: 'rv-s6-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Unified §25 Integration Control Tower dashboard with calculation methodology & dataOrigin separation
    const ctAll = await gql(
      `query($filter: IntegrationControlTowerFilterInput) {
        integrationControlTower(filter: $filter) {
          dataOriginFilter
          containsSyntheticData
          containsLiveData
          registeredSourceSystems
          activeConnectors
          healthyConnectors
          degradedConnectors
          failedConnectors
          transactionsReceived
          transactionsProcessed
          rejectedRecords
          pendingTransactions
          reconciliationRatePct
          openExceptions
          criticalExceptions
          overdueExceptions
          awaitingVerificationExceptions
          slaTotalClocks
          slaCompliancePct
          activeEscalations
          floodSuppressedEscalations
          syntheticConnectorCount
          liveConnectorCount
          methodology { metricCode label formula sourceTables caveat }
          connectors { connectorId connectorCode effectiveHealthStatus isSynthetic }
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { filter: { dataOrigin: 'all' } } },
    );
    expect(ctAll.errors).toBeUndefined();
    const dashAll = ctAll.data!.integrationControlTower;
    expect(dashAll.registeredSourceSystems).toBeGreaterThanOrEqual(1);
    expect(dashAll.activeConnectors).toBeGreaterThanOrEqual(1);
    expect(dashAll.containsSyntheticData).toBe(true);
    expect(dashAll.methodology.length).toBeGreaterThanOrEqual(6);

    // Filtering strictly to `live_only` in a synthetic-only demo tenant cleanly yields 0 synthetic connectors
    const ctLive = await gql(
      `query {
        integrationControlTower(filter: { dataOrigin: live_only }) {
          dataOriginFilter
          containsSyntheticData
          registeredSourceSystems
          activeConnectors
          syntheticConnectorCount
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(ctLive.errors).toBeUndefined();
    expect(ctLive.data!.integrationControlTower.dataOriginFilter).toBe('live_only');
    expect(ctLive.data!.integrationControlTower.containsSyntheticData).toBe(false);
    expect(ctLive.data!.integrationControlTower.registeredSourceSystems).toBe(0);

    // Invalid date range rejected with BAD_USER_INPUT
    const ctBadDates = await gql(
      `query {
        integrationControlTower(filter: { periodStart: "2026-12-31T00:00:00Z", periodEnd: "2026-01-01T00:00:00Z" }) {
          registeredSourceSystems
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(ctBadDates.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 2. Request M360 Connect Executive Report with Idempotency-Key replay + conflict check
    const idemKey = `connect-rpt-${randomUUID()}`;
    const req1 = await gql(
      `mutation {
        requestConnectReport(input: { dataset: connect_control_tower_executive, format: xlsx }) {
          id dataset format status requestedBy downloadPath
        }
      }`,
      { token: adminA, tenant: 'demo-a', idempotencyKey: idemKey },
    );
    expect(req1.errors).toBeUndefined();
    const reportId: string = req1.data!.requestConnectReport.id;
    expect(req1.data!.requestConnectReport.dataset).toBe('connect_control_tower_executive');
    expect(req1.data!.requestConnectReport.status).toBe('queued');

    // Exact replay returns identical job id
    const reqReplay = await gql(
      `mutation {
        requestConnectReport(input: { dataset: connect_control_tower_executive, format: xlsx }) {
          id status
        }
      }`,
      { token: adminA, tenant: 'demo-a', idempotencyKey: idemKey },
    );
    expect(reqReplay.errors).toBeUndefined();
    expect(reqReplay.data!.requestConnectReport.id).toBe(reportId);

    // Different payload with same Idempotency-Key returns CONFLICT
    const reqConflict = await gql(
      `mutation {
        requestConnectReport(input: { dataset: connect_sla_compliance, format: csv }) {
          id
        }
      }`,
      { token: adminA, tenant: 'demo-a', idempotencyKey: idemKey },
    );
    expect(reqConflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Complete the export artifact in demo-a and verify authenticated download + cross-tenant block
    const demoATenant = DEMO_TENANTS.find((t) => t.slug === 'demo-a')!;
    const tenantDb = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 2 });
    try {
      const payload = Buffer.from('Metric,Value\r\nOpen Exceptions,3\r\n', 'utf8');
      const stored = await memStorage.putBytes!(
        demoATenant.id,
        'exports',
        `${reportId}.csv`,
        payload,
        'text/csv; charset=utf-8',
      );
      await withTenant(tenantDb, demoATenant.id, async (tx) => {
        const doc = await new DocumentRepository().create(tx, {
          category: DocumentCategory.export,
          filename: `m360-connect-exec-${reportId.slice(0, 8)}.csv`,
          contentType: 'text/csv; charset=utf-8',
          byteSize: stored.bytes,
          sha256: stored.sha256,
          storageKey: stored.key,
          entityType: 'ExportJob',
          entityId: reportId,
          uploadedBy: 'admin-s6-a',
          isSynthetic: true,
        });
        await new ExportJobRepository().markCompleted(tx, reportId, { documentId: doc.id, rowCount: 1 });
      });
    } finally {
      await tenantDb.$disconnect();
    }

    // List reports in demo-a shows downloadPath; demo-b sees zero demo-a reports!
    const listA = await gql('{ connectReports(first: 10) { edges { node { id status downloadPath } } } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(listA.errors).toBeUndefined();
    const foundA = listA.data!.connectReports.edges.find((e: any) => e.node.id === reportId);
    expect(foundA?.node.status).toBe('completed');
    expect(foundA?.node.downloadPath).toBe(`/api/v1/connect/reports/${reportId}/download`);

    const listB = await gql('{ connectReports(first: 10) { edges { node { id } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(listB.errors).toBeUndefined();
    expect(listB.data!.connectReports.edges.some((e: any) => e.node.id === reportId)).toBe(false);

    // Download via Connect-only endpoint succeeds for demo-a admin, 403 for research_viewer, 404 for demo-b
    const dlA = await request(app!.getHttpServer())
      .get(`/api/v1/connect/reports/${reportId}/download`)
      .set('authorization', `Bearer ${adminA}`)
      .set('x-m360-tenant', 'demo-a');
    expect(dlA.status).toBe(200);
    expect(dlA.headers['x-content-type-options']).toBe('nosniff');
    expect(dlA.headers['x-m360-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(dlA.text).toContain('Open Exceptions,3');

    const dlRv = await request(app!.getHttpServer())
      .get(`/api/v1/connect/reports/${reportId}/download`)
      .set('authorization', `Bearer ${researchViewerA}`)
      .set('x-m360-tenant', 'demo-a');
    expect(dlRv.status).toBe(403);

    const dlCross = await request(app!.getHttpServer())
      .get(`/api/v1/connect/reports/${reportId}/download`)
      .set('authorization', `Bearer ${adminB}`)
      .set('x-m360-tenant', 'demo-b');
    expect(dlCross.status).toBe(404);

    // 3. Authenticated Real-Time SSE Event Stream (`GET /api/v1/connect/events/stream?once=true`)
    const sseUnauth = await request(app!.getHttpServer()).get('/api/v1/connect/events/stream?once=true');
    expect(sseUnauth.status).toBe(401);

    const sseRv = await request(app!.getHttpServer())
      .get('/api/v1/connect/events/stream?once=true')
      .set('authorization', `Bearer ${researchViewerA}`)
      .set('x-m360-tenant', 'demo-a');
    expect(sseRv.status).toBe(403);

    const sseA = await request(app!.getHttpServer())
      .get('/api/v1/connect/events/stream?once=true')
      .set('authorization', `Bearer ${adminA}`)
      .set('x-m360-tenant', 'demo-a');
    expect(sseA.status).toBe(200);
    expect(sseA.headers['content-type']).toContain('text/event-stream');
    expect(sseA.text).toContain('event: connected');
    expect(sseA.text).toContain('"tenantSlug":"demo-a"');
    expect(sseA.text).toContain('connect.report_requested');
    expect(sseA.text).toContain(reportId);

    // Cross-tenant SSE isolation: demo-b receives zero demo-a events or IDs
    const sseB = await request(app!.getHttpServer())
      .get('/api/v1/connect/events/stream?once=true')
      .set('authorization', `Bearer ${adminB}`)
      .set('x-m360-tenant', 'demo-b');
    expect(sseB.status).toBe(200);
    expect(sseB.text).toContain('"tenantSlug":"demo-b"');
    expect(sseB.text).not.toContain(reportId);
  });
});
