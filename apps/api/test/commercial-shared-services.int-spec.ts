import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createTenantClient, DEMO_TENANTS, JobExecutionRepository, withTenant } from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { TenantObjectStorage, type TenantStorageOptions } from '@m360/storage';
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

function createInMemoryStorage(): TenantObjectStorage {
  const objects = new Map<string, Buffer>();
  const send = (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
    const name = cmd.constructor.name;
    if (name === 'HeadBucketCommand' || name === 'CreateBucketCommand') return Promise.resolve({});
    if (name === 'PutObjectCommand') {
      objects.set(String(cmd.input['Key']), Buffer.from(cmd.input['Body'] as Buffer));
      return Promise.resolve({});
    }
    if (name === 'GetObjectCommand') {
      const buf = objects.get(String(cmd.input['Key']));
      return Promise.resolve(
        buf
          ? {
              Body: {
                transformToByteArray: () => Promise.resolve(Uint8Array.from(buf)),
                transformToString: () => Promise.resolve(buf.toString('utf8')),
              },
            }
          : {},
      );
    }
    return Promise.resolve({});
  };
  return new TenantObjectStorage({
    bucket: 'm360-test-evidence',
    client: { send, destroy: () => undefined } as unknown as NonNullable<TenantStorageOptions['client']>,
  });
}

/**
 * End-to-end integration test for Phase 1 commercial entitlements & shared platform services:
 * - Product features, dependencies, licence status, feature entitlements, and backend guard enforcement
 * - Dynamic `me.permissions` & `me.licensedFeatures`
 * - Append-only security event logging (RBAC denials, entitlement denials, PII unmask)
 * - In-app & email notification management + outbox + preferences
 * - Document upload/download via `/api/v1/documents` with SHA-256 verification & cross-tenant blocking
 * - Job execution history query
 */
describe('Phase 1 Commercial Entitlements & Shared Platform Services (API integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let jwksServer: Server;
  let key: TestKey;
  let app: NestExpressApplication;

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'test-sub')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key.privateKey);
  }

  async function gql(
    query: string,
    opts: { token?: string; tenant?: string; variables?: Record<string, unknown> } = {},
  ): Promise<GqlBody> {
    let req = request(app.getHttpServer()).post('/graphql');
    if (opts.token) req = req.set('authorization', `Bearer ${opts.token}`);
    if (opts.tenant) req = req.set('x-m360-tenant', opts.tenant);
    const res = await req.send({ query, variables: opts.variables }).expect(200);
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    [db, valkey, key] = await Promise.all([
      startPlatformTestDatabase({ seedDemo: true }),
      startValkey(),
      makeKey('p1-shared-key'),
    ]);

    jwksServer = createServer((req, res) => {
      if (req.url === '/protocol/openid-connect/certs') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [key.publicJwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolveListen) => {
      jwksServer.listen(0, '127.0.0.1', resolveListen);
    });
    const { port } = jwksServer.address() as AddressInfo;

    Object.assign(process.env, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      VALKEY_HOST: valkey.getHost(),
      VALKEY_PORT: String(valkey.getMappedPort(6379)),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      RATE_LIMIT_PER_MINUTE: '1000',
      OIDC_ISSUER_URL: ISSUER,
      OIDC_JWKS_URI: `http://127.0.0.1:${port}/protocol/openid-connect/certs`,
      OIDC_AUDIENCE: AUDIENCE,
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(createInMemoryStorage())
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolveClose) => {
      jwksServer.close(() => {
        resolveClose();
      });
    });
    await Promise.all([db.stop(), valkey.stop()]);
  });

  it('enforces product dependencies, feature entitlements, backend @RequireModule/@RequireFeature guard, and security event logging', async () => {
    const platformToken = await signToken({
      sub: 'plat-comm-1',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['otp'],
    });
    const opA = await signToken({
      sub: 'int-op-comm-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['integration_operator'] },
      amr: ['otp'],
    });
    const adminA = await signToken({
      sub: 'admin-comm-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // 1. Inspect seeded 12 products with features & dependencies (incl. M360 Indigent).
    const modsRes = await gql(
      '{ platformModules { edges { node { code name dependencies features { code name defaultEnabled } } } } }',
      { token: platformToken },
    );
    expect(modsRes.errors).toBeUndefined();
    expect(modsRes.data!.platformModules.edges).toHaveLength(12);
    const revNode = modsRes.data!.platformModules.edges.find((e: any) => e.node.code === 'revenue').node;
    expect(revNode.dependencies).toEqual(['connect']);
    expect(revNode.features.length).toBeGreaterThanOrEqual(4);
    const indNode = modsRes.data!.platformModules.edges.find((e: any) => e.node.code === 'indigent').node;
    expect(indNode.dependencies).toEqual([]);
    expect(indNode.features.length).toBeGreaterThanOrEqual(3);

    // 2. Verify `me` returns dynamic permissions and licensedFeatures.
    const meRes = await gql(
      '{ me { roles permissions licensedModules licensedFeatures activeTenant { slug licensedFeatures } } }',
      { token: opA, tenant: 'demo-a' },
    );
    expect(meRes.errors).toBeUndefined();
    expect(meRes.data!.me.permissions).toContain('dead_letter:replay');
    expect(meRes.data!.me.licensedFeatures).toContain('connect.connector_health');

    // 3. Operator CAN call deadLetterJobs while connect.connector_health is enabled.
    const dlqOk = await gql('{ deadLetterJobs(queue: domain_events, first: 5) { edges { node { id } } } }', {
      token: opA,
      tenant: 'demo-a',
    });
    expect(dlqOk.errors).toBeUndefined();

    // 4. Platform admin disables `connect.connector_health` feature on demo-a -> deadLetterJobs is immediately FORBIDDEN!
    const disableFeat = await gql(
      `mutation {
        setTenantFeatureEntitlement(input: {
          tenantId: "${DEMO_TENANTS[0].id}"
          featureCode: "connect.connector_health"
          enabled: false
        }) { id featureEntitlements { featureCode enabled } }
      }`,
      { token: platformToken },
    );
    expect(disableFeat.errors).toBeUndefined();

    const dlqBlocked = await gql(
      '{ deadLetterJobs(queue: domain_events, first: 5) { edges { node { id } } } }',
      { token: opA, tenant: 'demo-a' },
    );
    expect(dlqBlocked.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 5. Security event log captured the entitlement denial for demo-a!
    const secEvents = await gql(
      '{ securityEvents(category: entitlement, first: 10) { edges { node { eventType actor outcome resource severity } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(secEvents.errors).toBeUndefined();
    expect(
      secEvents.data!.securityEvents.edges.some(
        (e: any) => e.node.eventType === 'entitlement.feature_denied' && e.node.outcome === 'denied',
      ),
    ).toBe(true);

    // Re-enable feature to leave demo-a clean.
    await gql(
      `mutation {
        setTenantFeatureEntitlement(input: {
          tenantId: "${DEMO_TENANTS[0].id}"
          featureCode: "connect.connector_health"
          enabled: true
        }) { id }
      }`,
      { token: platformToken },
    );
  });

  it('supports notifications, secure REST document upload/download with cross-tenant isolation, and job execution history', async () => {
    const adminA = await signToken({
      sub: 'admin-shared-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const adminB = await signToken({
      sub: 'admin-shared-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // 1. Notifications: in-app + email + preferences + read state.
    const sentInApp = await gql(
      `mutation {
        sendNotification(input: {
          recipientSubject: "admin-shared-a"
          channel: in_app
          category: "governance"
          title: "Audit Ready"
          body: "Synthetic audit pack is ready for review."
        }) { id status channel title }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(sentInApp.errors).toBeUndefined();
    const notifId = sentInApp.data!.sendNotification.id as string;

    const sentEmail = await gql(
      `mutation {
        sendNotification(input: {
          recipientSubject: "admin-shared-a"
          recipientEmail: "demo-a-admin@synthetic.m360.invalid"
          channel: email
          category: "governance"
          title: "Email Alert"
          body: "Synthetic email dispatch queued via outbox."
        }) { id status channel }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(sentEmail.errors).toBeUndefined();
    expect(sentEmail.data!.sendNotification.status).toBe('pending');

    const unread = await gql('{ unreadNotificationCount }', { token: adminA, tenant: 'demo-a' });
    expect(unread.data!.unreadNotificationCount).toBe(1);

    await gql('mutation($id: ID!) { markNotificationRead(id: $id) { id status } }', {
      token: adminA,
      tenant: 'demo-a',
      variables: { id: notifId },
    });
    expect(
      (await gql('{ unreadNotificationCount }', { token: adminA, tenant: 'demo-a' })).data!
        .unreadNotificationCount,
    ).toBe(0);

    const pref = await gql(
      `mutation {
        updateNotificationPreference(input: { category: "governance", inAppEnabled: true, emailEnabled: false }) {
          category inAppEnabled emailEnabled
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(pref.data!.updateNotificationPreference).toEqual({
      category: 'governance',
      inAppEnabled: true,
      emailEnabled: false,
    });

    // 2. Documents: secure REST upload -> GraphQL list -> authenticated SHA-256 download -> cross-tenant 404 -> soft delete.
    const payloadText = 'Municipal360 synthetic evidence attachment content.';
    const uploadRes = await request(app.getHttpServer())
      .post('/api/v1/documents')
      .set('authorization', `Bearer ${adminA}`)
      .set('x-m360-tenant', 'demo-a')
      .send({
        category: 'evidence',
        filename: 'evidence-sample.txt',
        contentType: 'text/plain',
        contentBase64: Buffer.from(payloadText, 'utf8').toString('base64'),
        entityType: 'OrgUnit',
        entityId: 'unit-demo',
      })
      .expect(201);
    const docId = (uploadRes.body as { id: string }).id;
    expect((uploadRes.body as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/);

    // Tenant A downloads successfully with nosniff + attachment headers.
    const dlA = await request(app.getHttpServer())
      .get(`/api/v1/documents/${docId}/download`)
      .set('authorization', `Bearer ${adminA}`)
      .set('x-m360-tenant', 'demo-a')
      .expect(200);
    expect(dlA.text).toBe(payloadText);
    expect(dlA.headers['x-content-type-options']).toBe('nosniff');

    // Tenant B attempting to download Tenant A's document receives 404 (forced RLS + prefix isolation).
    await request(app.getHttpServer())
      .get(`/api/v1/documents/${docId}/download`)
      .set('authorization', `Bearer ${adminB}`)
      .set('x-m360-tenant', 'demo-b')
      .expect(404);

    // Controlled soft delete in GraphQL removes it from subsequent download.
    const delDoc = await gql(
      'mutation($id: ID!) { deleteDocument(input: { id: $id, expectedVersion: 1 }) { id deletedAt } }',
      { token: adminA, tenant: 'demo-a', variables: { id: docId } },
    );
    expect(delDoc.errors).toBeUndefined();
    expect(delDoc.data!.deleteDocument.deletedAt).not.toBeNull();
    await request(app.getHttpServer())
      .get(`/api/v1/documents/${docId}/download`)
      .set('authorization', `Bearer ${adminA}`)
      .set('x-m360-tenant', 'demo-a')
      .expect(404);

    // 3. Job execution history query returns demo-a jobs only.
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const jobRepo = new JobExecutionRepository();
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const started = await jobRepo.recordStart(tx, {
          queueName: 'domain-events',
          jobId: 'job-api-hist-1',
          jobName: 'domain.outbox_event',
          attempts: 1,
          correlationId: 'corr-api-hist',
        });
        await jobRepo.recordCompletion(tx, started.id, 18);
      });
    } finally {
      await tenantDb.$disconnect();
    }

    const jobsA = await gql(
      '{ jobExecutions(first: 10) { edges { node { queueName jobId status durationMs } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(jobsA.errors).toBeUndefined();
    expect(jobsA.data!.jobExecutions.edges[0].node).toMatchObject({
      queueName: 'domain-events',
      jobId: 'job-api-hist-1',
      status: 'completed',
      durationMs: 18,
    });

    const jobsB = await gql('{ jobExecutions(first: 10) { edges { node { id } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(jobsB.data!.jobExecutions.edges).toHaveLength(0);
  });
});
