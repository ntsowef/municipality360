import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  CanonicalEntityType,
  createTenantClient,
  DataQualityRepository,
  DEMO_TENANTS,
  ValidationClassification,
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

function createInMemoryTenantStorage(): Partial<TenantObjectStorage> {
  const objects = new Map<string, Buffer>();
  return {
    bucket: 'm360-test-bronze',
    ensureBucket: () => Promise.resolve(),
    putBytes: (tenantId, category, relativeKey, payload) => {
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      const key = `tenants/${tenantId.toLowerCase()}/${category}/${relativeKey}`;
      objects.set(key, buf);
      return Promise.resolve({
        bucket: 'm360-test-bronze',
        key,
        sha256: 'b'.repeat(64),
        bytes: buf.byteLength,
      });
    },
    destroy: () => undefined,
  };
}

/**
 * Phase 3 Sprint 2 API Integration Suite:
 * - Schema Registry versioning, backward compatibility evaluation, and breaking-change guard
 * - Declarative Data Mapping creation, side-effect-free live preview/test, and version activation
 * - 8-dimension Data Quality rules, summary (`accuracyScore === null` when unverified)
 * - Rejected/Quarantined Record correction, controlled reprocessing into Canonical Silver, and dismissal
 * - Canonical ServiceRequest / WorkOrder / AssetReference / ServiceEvent queries + cross-tenant RLS isolation
 */
describe('Phase 3 Sprint 2 — Schema Registry, Data Mapping, Canonical Silver & Data Quality API (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase | undefined;
  let valkey: StartedTestContainer | undefined;
  let jwksServer: Server | undefined;
  let key1: TestKey;
  let app: NestExpressApplication | undefined;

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
    opts: { token: string; tenant: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    const req = request(app!.getHttpServer())
      .post('/graphql')
      .set('Authorization', `Bearer ${opts.token}`)
      .set('X-M360-Tenant', opts.tenant);
    const res = await req.send({ query, variables: opts.variables });
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key1 = await makeKey('connect-s2-k1');
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [key1.publicJwk] }));
    });
    await new Promise<void>((resolve) => jwksServer!.listen(0, '127.0.0.1', resolve));
    const jwksPort = (jwksServer.address() as AddressInfo).port;

    [db, valkey] = await Promise.all([startPlatformTestDatabase(), startValkey()]);

    process.env.M360_ENVIRONMENT = 'local';
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    process.env.PLATFORM_DATABASE_URL = db.appUrl;
    process.env.TENANT_POOL_DATABASE_URL = db.tenantAppUrl;
    process.env.VALKEY_HOST = valkey.getHost();
    process.env.VALKEY_PORT = String(valkey.getMappedPort(6379));
    process.env.VALKEY_PASSWORD = VALKEY_TEST_PASSWORD;
    process.env.OIDC_ISSUER_URL = ISSUER;
    process.env.OIDC_JWKS_URI = `http://127.0.0.1:${jwksPort}/certs`;
    process.env.OIDC_AUDIENCE = AUDIENCE;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TENANT_OBJECT_STORAGE)
      .useValue(createInMemoryTenantStorage())
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (jwksServer) {
      await new Promise<void>((resolve) => {
        jwksServer?.close(() => {
          resolve();
        });
      });
    }
    await Promise.all([db?.stop(), valkey?.stop()]);
  });

  it('lists seeded schemas/mappings/DQ rules, enforces breaking schema guard, and previews mappings side-effect-free', async () => {
    const tokenA = await signToken({
      sub: 's2-eng-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['integration_operator'] },
      amr: ['pwd', 'otp'],
    });
    const tokenB = await signToken({
      sub: 's2-eng-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['integration_operator'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Seeded Sprint 2 schemas, mappings, and 12 DQ rules are present for demo-a
    const seeded = await gql(
      `{
        sourceSchemas(first: 10) { edges { node { id code activeVersionNumber versions { id versionNumber status } } } }
        mappingDefinitions(first: 10) { edges { node { id code targetEntity activeVersionNumber versions { id versionNumber status } } } }
        validationRules(first: 30) { edges { node { id code dimension targetEntity } } }
        dataQualitySummary { totalReports accuracyScore openRejectedRecords }
      }`,
      { token: tokenA, tenant: 'demo-a' },
    );
    expect(seeded.errors).toBeUndefined();
    const schemas = seeded.data!.sourceSchemas.edges.map((e: any) => e.node);
    const crmSchema = schemas.find((s: any) => s.code === 'synth-crm-service-request');
    expect(crmSchema).toBeDefined();
    expect(seeded.data!.validationRules.edges.length).toBeGreaterThanOrEqual(12);
    expect(seeded.data!.dataQualitySummary.accuracyScore).toBeNull();

    // 2. Create breaking schema version v2 (removing required `ticket_no`) → activation MUST be blocked unless overridden
    const createV2 = await gql(
      `mutation($input: CreateSchemaVersionInput!) {
        createSchemaVersion(input: $input) { id versionNumber status compatibilityReportJson }
      }`,
      {
        token: tokenA,
        tenant: 'demo-a',
        variables: {
          input: {
            sourceSchemaId: crmSchema.id,
            compatibilityMode: 'backward',
            fieldsJson: [
              {
                name: 'service_category',
                dataType: 'string',
                required: true,
                nullable: false,
                hasDefault: false,
              },
              {
                name: 'source_status',
                dataType: 'string',
                required: true,
                nullable: false,
                hasDefault: false,
              },
              {
                name: 'created_on',
                dataType: 'datetime',
                required: true,
                nullable: false,
                hasDefault: false,
              },
            ],
          },
        },
      },
    );
    expect(createV2.errors).toBeUndefined();
    const v2 = createV2.data!.createSchemaVersion;
    expect(v2.versionNumber).toBe(2);
    expect(v2.compatibilityReportJson.compatible).toBe(false);

    const blockedActivate = await gql(
      `mutation($id: ID!) { activateSchemaVersion(input: { schemaVersionId: $id }) { id status } }`,
      { token: tokenA, tenant: 'demo-a', variables: { id: v2.id } },
    );
    expect(blockedActivate.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 3. Preview seeded SynthCRM declarative mapping side-effect-free (converts SAST → UTC)
    const crmMapping = seeded
      .data!.mappingDefinitions.edges.map((e: any) => e.node)
      .find((m: any) => m.code === 'synth-crm-to-service-request');
    const preview = await gql(
      `query($input: MappingPreviewInput!) {
        mappingPreview(input: $input) { configValid totalRecords succeededCount failedCount rows { ok mappedRecord errors { code } } }
      }`,
      {
        token: tokenA,
        tenant: 'demo-a',
        variables: {
          input: {
            mappingVersionId: crmMapping.versions[0].id,
            sampleRecords: [
              {
                ticket_no: '  SYN-PREV-100  ',
                service_category: 'Water & Sanitation',
                source_status: 'IN_PROG',
                priority: 'P1',
                created_on: '2026-12-14T10:00:00',
                latitude: -33.9608,
                longitude: 25.6022,
              },
            ],
          },
        },
      },
    );
    expect(preview.errors).toBeUndefined();
    expect(preview.data!.mappingPreview.configValid).toBe(true);
    expect(preview.data!.mappingPreview.succeededCount).toBe(1);
    expect(preview.data!.mappingPreview.rows[0].mappedRecord.externalReference).toBe('SYN-PREV-100');
    expect(preview.data!.mappingPreview.rows[0].mappedRecord.normalisedStatus).toBe('in_progress');
    expect(preview.data!.mappingPreview.rows[0].mappedRecord.priority).toBe('critical');
    expect(preview.data!.mappingPreview.rows[0].mappedRecord.reportedAt).toBe('2026-12-14T08:00:00.000Z');

    // Verify preview wrote ZERO Silver records
    const silverBefore = await gql(`{ canonicalServiceRequests(first: 10) { edges { node { id } } } }`, {
      token: tokenA,
      tenant: 'demo-a',
    });
    expect(silverBefore.data!.canonicalServiceRequests.edges).toHaveLength(0);

    // 4. Cross-tenant isolation: tenant B cannot activate or preview tenant A's mapping/schema
    const crossPreview = await gql(
      `query($input: MappingPreviewInput!) { mappingPreview(input: $input) { configValid } }`,
      {
        token: tokenB,
        tenant: 'demo-b',
        variables: {
          input: { mappingVersionId: crmMapping.versions[0].id, sampleRecords: [{ ticket_no: 'X' }] },
        },
      },
    );
    expect(crossPreview.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
  });

  it('quarantines invalid records, reprocesses corrected payload into Canonical Silver, and enforces cross-tenant RLS', async () => {
    const tokenA = await signToken({
      sub: 's2-ops-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const tokenB = await signToken({
      sub: 's2-ops-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Seed a quarantined ServiceRequest in demo-a (bad Null Island coords [0, 0])
    const tenantDb = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 1 });
    let rejectedId = '';
    try {
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const crm = await tx.db.sourceSystem.findUniqueOrThrow({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-crm' } },
        });
        const dqRepo = new DataQualityRepository();
        await dqRepo.createRejectedRecordsBatch(tx, [
          {
            sourceSystemId: crm.id,
            targetEntity: CanonicalEntityType.service_request,
            sourceRecordRef: 'SYN-BAD-COORD-001',
            classification: ValidationClassification.quarantined,
            reasonCodes: ['DQ-SR-003'],
            validationEvidenceJson: { dimension: 'geographic_validity', lat: 0, lng: 0 },
            rawPayloadJson: {
              ticket_no: 'SYN-BAD-COORD-001',
              service_category: 'Water & Sanitation',
              source_status: 'OPEN',
              priority: 'HIGH',
              created_on: '2026-12-14T09:00:00',
              latitude: 0,
              longitude: 0,
            },
            isSynthetic: true,
          },
        ]);
        const list = await dqRepo.listRejectedRecords(tx, { limit: 10 });
        rejectedId = list[0]!.id;
      });
    } finally {
      await tenantDb.$disconnect();
    }

    // Tenant B cannot see or reprocess demo-a's rejected record
    const crossList = await gql(`{ rejectedRecords(first: 10) { edges { node { id } } } }`, {
      token: tokenB,
      tenant: 'demo-b',
    });
    expect(crossList.data!.rejectedRecords.edges).toHaveLength(0);

    // Attempt reprocessing with STILL invalid coordinates → stays open, attemptCount increments
    const failedReprocess = await gql(
      `mutation($input: ReprocessRejectedRecordInput!) {
        reprocessRejectedRecord(input: $input) { succeeded canonicalEntityId diagnostics record { status attemptCount } }
      }`,
      {
        token: tokenA,
        tenant: 'demo-a',
        variables: {
          input: {
            rejectedRecordId: rejectedId,
            correctedPayloadJson: {
              ticket_no: 'SYN-BAD-COORD-001',
              service_category: 'Water & Sanitation',
              source_status: 'OPEN',
              priority: 'HIGH',
              created_on: '2026-12-14T09:00:00',
              latitude: 0,
              longitude: 0,
            },
            correctionNote: 'First attempt still bad coords',
          },
        },
      },
    );
    expect(failedReprocess.errors).toBeUndefined();
    expect(failedReprocess.data!.reprocessRejectedRecord.succeeded).toBe(false);
    expect(failedReprocess.data!.reprocessRejectedRecord.record.status).toBe('open');
    expect(failedReprocess.data!.reprocessRejectedRecord.record.attemptCount).toBe(2);

    // Reprocess with valid Nelson Mandela Bay coordinates → promotes to CanonicalServiceRequest + records ServiceEvent
    const fixedReprocess = await gql(
      `mutation($input: ReprocessRejectedRecordInput!) {
        reprocessRejectedRecord(input: $input) { succeeded canonicalEntityId diagnostics record { status attemptCount reprocessedCanonicalId } }
      }`,
      {
        token: tokenA,
        tenant: 'demo-a',
        variables: {
          input: {
            rejectedRecordId: rejectedId,
            correctedPayloadJson: {
              ticket_no: 'SYN-BAD-COORD-001',
              service_category: 'Water & Sanitation',
              source_status: 'OPEN',
              priority: 'HIGH',
              created_on: '2026-12-14T09:00:00',
              latitude: -33.9608,
              longitude: 25.6022,
            },
            correctionNote: 'Corrected coordinates verified against NMA ward map',
          },
        },
      },
    );
    expect(fixedReprocess.errors).toBeUndefined();
    expect(fixedReprocess.data!.reprocessRejectedRecord.succeeded).toBe(true);
    expect(fixedReprocess.data!.reprocessRejectedRecord.record.status).toBe('reprocessed');
    expect(fixedReprocess.data!.reprocessRejectedRecord.canonicalEntityId).toBeTruthy();

    // Canonical Silver now contains the promoted ServiceRequest & ServiceEvent (and demo-b still has 0)
    const silverA = await gql(
      `{
        canonicalServiceRequests(first: 10) { edges { node { id externalReference normalisedStatus latitude longitude } } }
        canonicalServiceEvents(first: 10) { edges { node { id entityType eventType newStatus } } }
      }`,
      { token: tokenA, tenant: 'demo-a' },
    );
    expect(silverA.data!.canonicalServiceRequests.edges).toHaveLength(1);
    expect(silverA.data!.canonicalServiceRequests.edges[0].node.externalReference).toBe('SYN-BAD-COORD-001');
    expect(silverA.data!.canonicalServiceEvents.edges).toHaveLength(1);

    const silverB = await gql(`{ canonicalServiceRequests(first: 10) { edges { node { id } } } }`, {
      token: tokenB,
      tenant: 'demo-b',
    });
    expect(silverB.data!.canonicalServiceRequests.edges).toHaveLength(0);
  });
});
