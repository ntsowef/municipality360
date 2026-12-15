import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  createPlatformClient,
  createTenantClient,
  DEMO_TENANTS,
  LicenceStatus,
  ScopeType,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import {
  computeWebhookSignature,
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '@m360/integration-sdk';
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

function createInMemoryTenantStorage(): {
  storage: Partial<TenantObjectStorage>;
  objects: Map<string, Buffer>;
} {
  const objects = new Map<string, Buffer>();
  const storage: Partial<TenantObjectStorage> = {
    bucket: 'm360-test-bronze',
    ensureBucket: () => Promise.resolve(),
    putBytes: (tenantId, category, relativeKey, payload) => {
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      const key = `tenants/${tenantId.toLowerCase()}/${category}/${relativeKey}`;
      objects.set(key, buf);
      return Promise.resolve({
        bucket: 'm360-test-bronze',
        key,
        sha256: 'a'.repeat(64),
        bytes: buf.byteLength,
      });
    },
    destroy: () => undefined,
  };
  return { storage, objects };
}

/**
 * Phase 3 Sprint 1 integration suite for M360 Connect:
 * - Source System Registry, domain governance & read-only enforcement
 * - Versioned Connector Configuration, secret-ref-only & SSRF validation
 * - Connection Testing & Integration Health monitoring
 * - Outbox-backed Synchronisation, Pause/Resume, and Controlled Replay
 * - HMAC-SHA256 Webhook Receiver + Replay Protection + SecurityEvent logging
 * - CSV / JSON Operational File Ingestion + Idempotency + Schema Drift
 * - Product Entitlement (`connect`) enforcement, cross-tenant RLS, and Layer-3 `source_system` CASL scoping
 */
describe('Phase 3 Sprint 1 — M360 Connect GraphQL, Webhooks, File Ingestion, Entitlements & Isolation (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';
  const WEBHOOK_SECRET = 'whsec_integration_test_secret_2026';

  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let jwksServer: Server;
  let key1: TestKey;
  let app: NestExpressApplication;
  let mockStorage: ReturnType<typeof createInMemoryTenantStorage>;

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key1.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'connect-test-user')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key1.privateKey);
  }

  async function gql(
    query: string,
    opts: { token: string; tenant: string; idempotencyKey?: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    let req = request(app.getHttpServer())
      .post('/graphql')
      .set('authorization', `Bearer ${opts.token}`)
      .set('x-m360-tenant', opts.tenant);
    if (opts.idempotencyKey) req = req.set('idempotency-key', opts.idempotencyKey);
    const res = await req.send({ query, variables: opts.variables }).expect(200);
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    [db, valkey, key1] = await Promise.all([
      startPlatformTestDatabase({ seedDemo: true }),
      startValkey(),
      makeKey('connect-key-1'),
    ]);

    jwksServer = createServer((req, res) => {
      if (req.url === '/protocol/openid-connect/certs') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [key1.publicJwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      jwksServer.listen(0, '127.0.0.1', resolve);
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
      M360_DEMO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });

    mockStorage = createInMemoryTenantStorage();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(mockStorage.storage)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => {
      jwksServer.close(() => {
        resolve();
      });
    });
    await valkey.stop();
    await db.stop();
  });

  it('registers source systems, enforces domain governance & read-only mode, and configures versioned connectors with secret-ref & SSRF guards', async () => {
    const opA = await signToken({
      sub: 'op-connect-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['integration_operator'] },
      amr: ['otp'],
    });

    // Reject reserved Municipal360 domain
    const badDomain = await gql(
      `mutation {
        registerSourceSystem(input: {
          code: "bad-exc-sys",
          name: "Bad Domain",
          category: erp,
          vendor: "Test",
          authoritativeDomains: ["exceptions"],
          integrationMethods: ["rest_api"]
        }) { id }
      }`,
      { token: opA, tenant: 'demo-a' },
    );
    expect(badDomain.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // Register valid synthetic billing system with Idempotency-Key
    const regQuery = `mutation($input: RegisterSourceSystemInput!) {
      registerSourceSystem(input: $input) {
        id code name category readOnlyMode isSynthetic version authoritativeDomains
      }
    }`;
    const regInput = {
      code: 'synth-billing',
      name: 'NMA Simulated Municipal Billing (Synthetic)',
      category: 'billing',
      vendor: 'Municipal360 Synthetic',
      environment: 'simulated',
      department: 'Revenue & Billing',
      authoritativeDomains: ['billing_accounts', 'invoices'],
      integrationMethods: ['rest_api', 'csv_file'],
      isSynthetic: true,
    };
    const r1 = await gql(regQuery, {
      token: opA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ss-billing-1',
      variables: { input: regInput },
    });
    expect(r1.errors).toBeUndefined();
    expect(r1.data!.registerSourceSystem.readOnlyMode).toBe(true);
    const ssId: string = r1.data!.registerSourceSystem.id;

    // Idempotent replay returns identical ID
    const r2 = await gql(regQuery, {
      token: opA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ss-billing-1',
      variables: { input: regInput },
    });
    expect(r2.data!.registerSourceSystem.id).toBe(ssId);

    // Reject inline credential in configJson
    const badSecret = await gql(
      `mutation($ssId: ID!) {
        registerConnector(input: {
          sourceSystemId: $ssId,
          code: "bad-cred-conn",
          name: "Bad Cred",
          connectorType: rest_api,
          targetEntity: "billing_account",
          allowedHosts: ["api.example.gov.za"],
          configJson: { baseUrl: "https://api.example.gov.za", endpointPath: "/v1", password: "leaked" }
        }) { id }
      }`,
      { token: opA, tenant: 'demo-a', variables: { ssId } },
    );
    expect(badSecret.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // Reject SSRF metadata IP in REST connector
    const badSsrf = await gql(
      `mutation($ssId: ID!) {
        registerConnector(input: {
          sourceSystemId: $ssId,
          code: "bad-ssrf-conn",
          name: "Bad SSRF",
          connectorType: rest_api,
          targetEntity: "billing_account",
          allowedHosts: ["169.254.169.254"],
          configJson: { baseUrl: "http://169.254.169.254", endpointPath: "/latest/meta-data" }
        }) { id }
      }`,
      { token: opA, tenant: 'demo-a', variables: { ssId } },
    );
    expect(badSsrf.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // Register valid JSON file connector & update its versioned configuration
    const connRes = await gql(
      `mutation($ssId: ID!) {
        registerConnector(input: {
          sourceSystemId: $ssId,
          code: "synth-billing-json",
          name: "Simulated Billing JSON Drop",
          connectorType: json_file,
          dataFormat: "json",
          targetEntity: "billing_account",
          configJson: { format: "json", idField: "account_no", entityType: "billing_account", isSynthetic: true }
        }) { id code version activeConfiguration { version configSha256 } }
      }`,
      { token: opA, tenant: 'demo-a', variables: { ssId } },
    );
    expect(connRes.errors).toBeUndefined();
    const connId: string = connRes.data!.registerConnector.id;
    const shaV1: string = connRes.data!.registerConnector.activeConfiguration.configSha256;

    const updated = await gql(
      `mutation($connId: ID!) {
        updateConnectorConfiguration(input: {
          connectorId: $connId,
          expectedVersion: 1,
          configJson: { format: "ndjson", idField: "account_no", entityType: "billing_account", isSynthetic: true },
          schedule: { cronExpression: "*/30 * * * *", timezone: "Africa/Johannesburg", syncMode: incremental, enabled: true }
        }) { id version activeConfiguration { version configSha256 } schedule { cronExpression enabled } }
      }`,
      { token: opA, tenant: 'demo-a', variables: { connId } },
    );
    expect(updated.errors).toBeUndefined();
    expect(updated.data!.updateConnectorConfiguration.activeConfiguration.version).toBe(2);
    expect(updated.data!.updateConnectorConfiguration.activeConfiguration.configSha256).not.toBe(shaV1);
    expect(updated.data!.updateConnectorConfiguration.schedule.enabled).toBe(true);

    // Test connection & start/pause/resume/retry synchronisation lifecycle
    const testRes = await gql(
      `mutation($id: ID!) { testConnector(connectorId: $id) { connected status latencyMs circuitState } }`,
      { token: opA, tenant: 'demo-a', variables: { id: connId } },
    );
    expect(testRes.errors).toBeUndefined();
    expect(testRes.data!.testConnector.connected).toBe(true);
    expect(testRes.data!.testConnector.status).toBe('healthy');

    // Start sync -> atomic queued SyncExecution + replay idempotency
    const sync1 = await gql(
      `mutation($id: ID!) {
        startSynchronization(input: { connectorId: $id, syncMode: incremental, idempotencyKey: "sync-int-001" }) {
          id status idempotencyKey triggerType
        }
      }`,
      { token: opA, tenant: 'demo-a', variables: { id: connId } },
    );
    expect(sync1.errors).toBeUndefined();
    const execId: string = sync1.data!.startSynchronization.id;

    const syncDup = await gql(
      `mutation($id: ID!) {
        startSynchronization(input: { connectorId: $id, syncMode: incremental, idempotencyKey: "sync-int-001" }) {
          id status
        }
      }`,
      { token: opA, tenant: 'demo-a', variables: { id: connId } },
    );
    expect(syncDup.data!.startSynchronization.id).toBe(execId);

    // Pause blocks sync, resume re-enables, retry links execution
    const paused = await gql(`mutation($id: ID!) { pauseSynchronization(connectorId: $id) { id status } }`, {
      token: opA,
      tenant: 'demo-a',
      variables: { id: connId },
    });
    expect(paused.data!.pauseSynchronization.status).toBe('paused');

    const blockedWhilePaused = await gql(
      `mutation($id: ID!) { startSynchronization(input: { connectorId: $id }) { id } }`,
      { token: opA, tenant: 'demo-a', variables: { id: connId } },
    );
    expect(blockedWhilePaused.errors?.[0]?.extensions.code).toBe('CONFLICT');

    await gql(`mutation($id: ID!) { resumeSynchronization(connectorId: $id) { id status } }`, {
      token: opA,
      tenant: 'demo-a',
      variables: { id: connId },
    });

    const retried = await gql(
      `mutation($execId: ID!) { retrySynchronization(executionId: $execId) { id triggerType attemptNumber replayedFromExecutionId } }`,
      { token: opA, tenant: 'demo-a', variables: { execId } },
    );
    expect(retried.errors).toBeUndefined();
    expect(retried.data!.retrySynchronization.triggerType).toBe('replay');
    expect(retried.data!.retrySynchronization.replayedFromExecutionId).toBe(execId);
  });

  it('verifies HMAC-SHA256 webhooks with replay protection and ingests CSV files idempotently with schema-drift detection', async () => {
    const opA = await signToken({
      sub: 'op-ingest-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['integration_operator'] },
      amr: ['otp'],
    });

    // 1. Webhook: invalid signature -> 401
    const payload = JSON.stringify({
      eventType: 'service_request.created',
      records: [
        { ticket_no: 'SYN-NMA-WH-100', department: 'Water', source_status: 'OPEN', is_synthetic: true },
      ],
    });
    const ts = Math.floor(Date.now() / 1000);
    await request(app.getHttpServer())
      .post('/api/v1/connect/hooks/demo-a/synth-crm-webhook')
      .set('content-type', 'application/json')
      .set(WEBHOOK_SIGNATURE_HEADER, 'sha256=' + '0'.repeat(64))
      .set(WEBHOOK_TIMESTAMP_HEADER, String(ts))
      .set(WEBHOOK_DELIVERY_ID_HEADER, 'wh-bad-sig-1')
      .send(payload)
      .expect(401);

    // 2. Webhook: valid HMAC signature -> 202 Accepted + Bronze object landed
    const validSig = computeWebhookSignature(WEBHOOK_SECRET, ts, payload);
    const whOk = await request(app.getHttpServer())
      .post('/api/v1/connect/hooks/demo-a/synth-crm-webhook')
      .set('content-type', 'application/json')
      .set(WEBHOOK_SIGNATURE_HEADER, validSig)
      .set(WEBHOOK_TIMESTAMP_HEADER, String(ts))
      .set(WEBHOOK_DELIVERY_ID_HEADER, 'wh-valid-001')
      .send(payload)
      .expect(202);
    expect(whOk.body.status).toBe('landed');
    expect(whOk.body.recordCount).toBe(1);
    expect(mockStorage.objects.has(whOk.body.bronzeStorageKey as string)).toBe(true);

    // 3. Webhook replay with identical delivery ID -> duplicate_ignored (zero duplicate records!)
    const whReplay = await request(app.getHttpServer())
      .post('/api/v1/connect/hooks/demo-a/synth-crm-webhook')
      .set('content-type', 'application/json')
      .set(WEBHOOK_SIGNATURE_HEADER, validSig)
      .set(WEBHOOK_TIMESTAMP_HEADER, String(ts))
      .set(WEBHOOK_DELIVERY_ID_HEADER, 'wh-valid-001')
      .send(payload)
      .expect(202);
    expect(whReplay.body.status).toBe('duplicate_ignored');
    expect(whReplay.body.eventId).toBe(whOk.body.eventId);

    // 4. CSV operational file ingestion + idempotent replay + schema drift detection
    const connList = await gql(
      '{ connectors(first: 20, connectorType: csv_file) { edges { node { id code } } } }',
      { token: opA, tenant: 'demo-a' },
    );
    const csvConnectorId: string = connList.data!.connectors.edges[0].node.id;

    const csvV1 =
      'ticket_no,department,priority,updated_on,is_synthetic\nSYN-CSV-1,Water,HIGH,2026-12-14T08:00:00Z,true\nSYN-CSV-2,Energy,LOW,2026-12-14T09:00:00Z,true\n';
    const csvUpload1 = await request(app.getHttpServer())
      .post('/api/v1/connect/ingest/file')
      .set('authorization', `Bearer ${opA}`)
      .set('x-m360-tenant', 'demo-a')
      .send({
        connectorId: csvConnectorId,
        format: 'csv',
        filename: 'nma-crm-extract.csv',
        content: csvV1,
      })
      .expect(201);
    expect(csvUpload1.body.recordsReceived).toBe(2);
    expect(csvUpload1.body.idempotentReplay).toBe(false);
    expect(csvUpload1.body.schemaDriftDetected).toBe(false);

    // Re-uploading identical CSV is idempotent (same executionId, 0 duplicates!)
    const csvUploadDup = await request(app.getHttpServer())
      .post('/api/v1/connect/ingest/file')
      .set('authorization', `Bearer ${opA}`)
      .set('x-m360-tenant', 'demo-a')
      .send({
        connectorId: csvConnectorId,
        format: 'csv',
        filename: 'nma-crm-extract.csv',
        content: csvV1,
      })
      .expect(201);
    expect(csvUploadDup.body.idempotentReplay).toBe(true);
    expect(csvUploadDup.body.executionId).toBe(csvUpload1.body.executionId);

    // Uploading CSV with an added column triggers schemaDriftDetected = true
    const csvV2 =
      'ticket_no,department,priority,updated_on,is_synthetic,new_channel\nSYN-CSV-3,Water,HIGH,2026-12-14T10:00:00Z,true,MOBILE\n';
    const csvDrift = await request(app.getHttpServer())
      .post('/api/v1/connect/ingest/file')
      .set('authorization', `Bearer ${opA}`)
      .set('x-m360-tenant', 'demo-a')
      .send({
        connectorId: csvConnectorId,
        format: 'csv',
        filename: 'nma-crm-extract-v2.csv',
        content: csvV2,
      })
      .expect(201);
    expect(csvDrift.body.schemaDriftDetected).toBe(true);
  });

  it('enforces cross-tenant RLS, Layer-3 source_system CASL scoping, and M360 Connect product entitlement revocation', async () => {
    const adminA = await signToken({
      sub: 'admin-iso-connect-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const adminB = await signToken({
      sub: 'admin-iso-connect-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // Cross-tenant isolation: demo-a's newly registered synth-billing is invisible to demo-b
    const ssA = await gql('{ sourceSystems(first: 20) { edges { node { id code } } } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    const crmA = ssA.data!.sourceSystems.edges.find((e: any) => e.node.code === 'synth-crm').node;
    const billingA = ssA.data!.sourceSystems.edges.find((e: any) => e.node.code === 'synth-billing').node;

    const probeB = await gql('query($id: ID!) { sourceSystem(id: $id) { id } }', {
      token: adminB,
      tenant: 'demo-b',
      variables: { id: billingA.id },
    });
    expect(probeB.data!.sourceSystem).toBeNull();

    // Layer-3 source_system CASL scoping inside demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const user = await tx.db.userProfile.create({
          data: {
            municipalityId: tx.tenantId,
            oidcSubject: 'scoped-connect-analyst',
            displayName: 'Scoped Connect Analyst',
            isSynthetic: true,
          },
        });
        const assign = await tx.db.roleAssignment.create({
          data: {
            municipalityId: tx.tenantId,
            userId: user.id,
            roleCode: 'analyst',
            validFrom: new Date('2026-07-01T00:00:00Z'),
          },
        });
        await tx.db.assignmentScope.create({
          data: {
            municipalityId: tx.tenantId,
            assignmentId: assign.id,
            scopeType: ScopeType.source_system,
            refId: crmA.id,
          },
        });
      });
    } finally {
      await tenantDb.$disconnect();
    }

    const scopedToken = await signToken({
      sub: 'scoped-connect-analyst',
      m360_tenants: ['demo-a'],
      realm_access: { roles: [] },
      amr: ['otp'],
    });
    const scopedList = await gql('{ sourceSystems(first: 20) { edges { node { id code } } } }', {
      token: scopedToken,
      tenant: 'demo-a',
    });
    expect(scopedList.errors).toBeUndefined();
    expect(scopedList.data!.sourceSystems.edges.map((e: any) => e.node.code)).toEqual(['synth-crm']);

    // Product entitlement check: suspending `connect` on demo-b blocks Connect GraphQL operations
    const platformDb = createPlatformClient({ connectionString: db.migratorUrl, poolMax: 1 });
    try {
      await platformDb.moduleEntitlement.updateMany({
        where: { tenantId: DEMO_TENANTS[1].id, moduleCode: 'connect' },
        data: { status: LicenceStatus.suspended },
      });

      const deniedHealth = await gql('{ integrationHealth { totalSourceSystems } }', {
        token: adminB,
        tenant: 'demo-b',
      });
      expect(deniedHealth.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    } finally {
      await platformDb.moduleEntitlement.updateMany({
        where: { tenantId: DEMO_TENANTS[1].id, moduleCode: 'connect' },
        data: { status: LicenceStatus.active },
      });
      await platformDb.$disconnect();
    }
  });
});
