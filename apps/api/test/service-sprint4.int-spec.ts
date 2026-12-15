import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AuditRepository, createTenantClient, DEMO_TENANTS, withTenant } from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { CryptoKey } from 'jose';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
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

/**
 * Phase 4B — Sprint 4 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 10 Sprint 4 GraphQL operations (`serviceOverview`, `serviceCategories`,
 *   `upsertServiceCategory`, `serviceStandards`, `upsertServiceStandard`, `serviceRoutingConfigs`,
 *   `upsertServiceRoutingConfig`, `serviceRequests`, `serviceRequestIntelligence`,
 *   `importSyntheticServiceBaseline`)
 * - Product entitlement enforcement (`demo-b` unlicensed for `service` -> FORBIDDEN)
 * - PostgreSQL `btree_gist` non-overlap constraint (`CONFLICT`) + AGENTS.md C9 councilResolutionRef guardrail
 * - Idempotency-Key replay & payload-conflict enforcement
 * - Zero-duplicate replay on `importSyntheticServiceBaseline`
 * - Detection of all 6 Service Request Intelligence classes (incorrect routing, spatial duplicate cluster,
 *   legitimate repeat complaint separated from duplicates, stale request, overdue incident, reopened)
 * - Forced-RLS isolation even after licensing `demo-b` for `service` & SHA-256 audit chain verification
 */
describe('Phase 4B Sprint 4 — M360 Service Catalogue, Standards, Routing & Request Intelligence (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'svc-s4-sub')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key.privateKey);
  }

  async function gql(
    query: string,
    opts: { token: string; tenant?: string; idempotencyKey?: string; variables?: Record<string, unknown> },
  ): Promise<GqlBody> {
    let req = request(app.getHttpServer())
      .post('/graphql')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({ query, variables: opts.variables });
    if (opts.tenant) req = req.set('X-M360-Tenant', opts.tenant);
    if (opts.idempotencyKey) req = req.set('Idempotency-Key', opts.idempotencyKey);
    const res = await req;
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key = await makeKey('svc-s4-key');
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [key.publicJwk] }));
    });
    await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
    const jwksPort = (jwksServer.address() as AddressInfo).port;

    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);

    Object.assign(process.env, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      M360_ENVIRONMENT: 'local',
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      VALKEY_HOST: valkey.getHost(),
      VALKEY_PORT: String(valkey.getMappedPort(6379)),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      RATE_LIMIT_PER_MINUTE: '1000',
      OIDC_ISSUER_URL: ISSUER,
      OIDC_AUDIENCE: AUDIENCE,
      OIDC_JWKS_URI: `http://127.0.0.1:${jwksPort}/jwks`,
      GRAPHQL_INTROSPECTION: 'false',
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication<NestExpressApplication>({ bufferLogs: true });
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
    await Promise.all([db.stop(), valkey.stop()]);
  });

  it('denies every M360 Service operation on demo-b where the service product is not licensed', async () => {
    const adminB = await signToken({
      sub: 'svc-s4-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const queries = [
      '{ serviceOverview { totalCategories } }',
      '{ serviceCategories { id code } }',
      '{ serviceStandards { id standardCode } }',
      '{ serviceRoutingConfigs { id routingCode } }',
      '{ serviceRequests(first: 5) { edges { node { id } } } }',
      '{ serviceRequestIntelligence { totalRequestsEvaluated } }',
    ];
    for (const q of queries) {
      const res = await gql(q, { token: adminB, tenant: 'demo-b' });
      expect(res.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    }
  });

  it('serves seeded Sprint 4 catalogue, standards, routing, canonical requests, and detects all 6 intelligence scenarios', async () => {
    const analystA = await signToken({
      sub: 'svc-s4-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });

    const ov = await gql(
      `{
        serviceOverview(asOf: "2026-11-15T10:00:00.000Z") {
          totalCategories parentCategories subcategories
          totalStandards activeStandards demonstrationStandards
          totalRoutingConfigs activeRoutingConfigs
          totalServiceRequests openBacklogCount resolvedRequestCount
          incorrectRoutingCount potentialDuplicateClusterCount potentialDuplicateRequestCount
          legitimateRepeatCount staleRequestCount overdueIncidentCount reopenedIncidentCount
          usesDemonstrationStandards hasSyntheticData
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(ov.errors).toBeUndefined();
    const o = ov.data!.serviceOverview;
    expect(o.totalCategories).toBe(16);
    expect(o.parentCategories).toBe(8);
    expect(o.subcategories).toBe(8);
    expect(o.activeStandards).toBe(8);
    expect(o.demonstrationStandards).toBe(8);
    expect(o.activeRoutingConfigs).toBe(6);
    expect(o.incorrectRoutingCount).toBeGreaterThanOrEqual(1);
    expect(o.potentialDuplicateClusterCount).toBeGreaterThanOrEqual(1);
    expect(o.legitimateRepeatCount).toBeGreaterThanOrEqual(1);
    expect(o.staleRequestCount).toBeGreaterThanOrEqual(1);
    expect(o.overdueIncidentCount).toBeGreaterThanOrEqual(1);
    expect(o.reopenedIncidentCount).toBeGreaterThanOrEqual(1);
    expect(o.usesDemonstrationStandards).toBe(true);
    expect(o.hasSyntheticData).toBe(true);

    // Intelligence report checks
    const intel = await gql(
      `{
        serviceRequestIntelligence(asOf: "2026-11-15T10:00:00.000Z") {
          totalRequestsEvaluated
          incorrectRoutingCount
          potentialDuplicateClusterCount
          legitimateRepeatCount
          ageingBuckets { bucket count }
          departmentSummaries { department totalRequests incorrectRoutingCount }
          wardSummaries { ward totalRequests potentialDuplicateCount legitimateRepeatCount }
          items {
            externalReference
            expectedDepartment
            indicators { indicatorType indicatorOnly clusterId relatedExternalRefs }
          }
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(intel.errors).toBeUndefined();
    const rep = intel.data!.serviceRequestIntelligence;
    const repeatItem = rep.items.find((i: any) => i.externalReference === 'SR-NMA-2026-4012');
    expect(repeatItem).toBeDefined();
    expect(repeatItem.indicators.map((x: any) => x.indicatorType)).toEqual(['legitimate_repeat_complaint']);
    expect(repeatItem.indicators[0].indicatorOnly).toBe(true);

    // Paginated canonical requests
    const reqPage = await gql(
      '{ serviceRequests(first: 5, openOnly: true) { edges { cursor node { id externalReference sourceSystemCode normalisedStatus } } pageInfo { hasNextPage endCursor } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(reqPage.errors).toBeUndefined();
    expect(reqPage.data!.serviceRequests.edges.length).toBe(5);
    expect(reqPage.data!.serviceRequests.pageInfo.hasNextPage).toBe(true);
  });

  it('enforces Idempotency-Key, C9 councilResolutionRef, btree_gist non-overlap, and zero-duplicate baseline replay', async () => {
    const adminA = await signToken({
      sub: 'svc-s4-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Idempotent UpsertServiceCategory + payload conflict detection
    const createCatMutation = `
      mutation ($code: String!, $name: String!) {
        upsertServiceCategory(input: {
          code: $code, name: $name, domain: water, parentCode: "WATER",
          defaultPriority: high, expectedRoutingDepartment: "Water & Sanitation Utility", isSynthetic: true
        }) { id code name parentCode version }
      }
    `;
    const c1 = await gql(createCatMutation, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s4-cat-idem-1',
      variables: { code: 'WATER-HYDRANT', name: 'Fire Hydrant Leak' },
    });
    expect(c1.errors).toBeUndefined();
    expect(c1.data!.upsertServiceCategory.code).toBe('WATER-HYDRANT');
    expect(c1.data!.upsertServiceCategory.parentCode).toBe('WATER');

    const c1Replay = await gql(createCatMutation, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s4-cat-idem-1',
      variables: { code: 'WATER-HYDRANT', name: 'Fire Hydrant Leak' },
    });
    expect(c1Replay.errors).toBeUndefined();
    expect(c1Replay.data!.upsertServiceCategory.id).toBe(c1.data!.upsertServiceCategory.id);

    const c1Conflict = await gql(createCatMutation, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s4-cat-idem-1',
      variables: { code: 'WATER-HYDRANT', name: 'Different Name' },
    });
    expect(c1Conflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 2. AGENTS.md C9: Official standard without councilResolutionRef rejected (BAD_USER_INPUT)
    const officialNoRef = await gql(
      `mutation {
        upsertServiceStandard(input: {
          standardCode: "STD-NO-REF", name: "Unverified Official", serviceCategoryCode: "WATER-HYDRANT",
          priority: high, acknowledgementTargetMinutes: 30, responseTargetMinutes: 120,
          resolutionTargetMinutes: 720, staleThresholdHours: 12, effectiveFrom: "2026-07-01",
          effectiveTo: "2027-07-01", isDemonstrationTarget: false, isSynthetic: true
        }) { id }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(officialNoRef.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 3. Official standard WITH councilResolutionRef accepted for FY26/27
    const stdOk = await gql(
      `mutation {
        upsertServiceStandard(input: {
          standardCode: "STD-HYDRANT-2627", name: "Hydrant Official FY26/27", serviceCategoryCode: "WATER-HYDRANT",
          priority: high, acknowledgementTargetMinutes: 30, responseTargetMinutes: 120,
          resolutionTargetMinutes: 720, staleThresholdHours: 12, effectiveFrom: "2026-07-01",
          effectiveTo: "2027-07-01", councilResolutionRef: "CR-2026/088", isDemonstrationTarget: false, isSynthetic: true
        }) { id standardCode isDemonstrationTarget councilResolutionRef standardSha256 }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(stdOk.errors).toBeUndefined();
    expect(stdOk.data!.upsertServiceStandard.isDemonstrationTarget).toBe(false);
    expect(stdOk.data!.upsertServiceStandard.councilResolutionRef).toBe('CR-2026/088');

    // 4. Overlapping active standard rejected (CONFLICT)
    const stdOverlap = await gql(
      `mutation {
        upsertServiceStandard(input: {
          standardCode: "STD-HYDRANT-OVERLAP", name: "Overlapping Hydrant", serviceCategoryCode: "WATER-HYDRANT",
          priority: high, acknowledgementTargetMinutes: 15, responseTargetMinutes: 60,
          resolutionTargetMinutes: 360, staleThresholdHours: 6, effectiveFrom: "2026-10-01",
          effectiveTo: "2027-03-01", isDemonstrationTarget: true, isSynthetic: true
        }) { id }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(stdOverlap.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 5. Upsert departmental routing config for WATER-HYDRANT
    const rteOk = await gql(
      `mutation {
        upsertServiceRoutingConfig(input: {
          routingCode: "RTE-HYDRANT-W1", serviceCategoryCode: "WATER-HYDRANT",
          geoAreaCode: "WARD-01", priority: high, orgUnitCode: "WATER-ENT",
          responsibleDepartment: "Water & Sanitation Utility", escalationOrgUnitCode: "INFRA-DIR",
          autoRouteGroup: "hydrant-crew-w1", isSynthetic: true
        }) { id routingCode geoAreaCode orgUnitCode escalationOrgUnitCode }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(rteOk.errors).toBeUndefined();
    expect(rteOk.data!.upsertServiceRoutingConfig.geoAreaCode).toBe('WARD-01');
    expect(rteOk.data!.upsertServiceRoutingConfig.escalationOrgUnitCode).toBe('INFRA-DIR');

    // 6. Zero-duplicate synthetic baseline replay via GraphQL mutation
    const replay = await gql(
      `mutation {
        importSyntheticServiceBaseline(input: { metroCode: "NMA", asOf: "2026-11-15T10:00:00.000Z" }) {
          metroCode categoriesImported standardsImported routingConfigsImported requestsImported isSynthetic
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data!.importSyntheticServiceBaseline.categoriesImported).toBe(16);
    expect(replay.data!.importSyntheticServiceBaseline.requestsImported).toBe(12);

    const catsAfter = await gql('{ serviceCategories { id code } }', { token: adminA, tenant: 'demo-a' });
    // 16 seeded + 1 WATER-HYDRANT = 17 (0 duplicates created on replay)
    expect(catsAfter.data!.serviceCategories.length).toBe(17);
  });

  it('enforces forced PostgreSQL RLS isolation after licensing demo-b for service and maintains a valid SHA-256 audit chain', async () => {
    // Grant demo-b a service licence through the control-plane entitlement API so we verify Layer-4 DB RLS directly!
    const platformAdmin = await signToken({
      sub: 'svc-s4-platform-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });
    const grantB = await gql(
      `mutation { grantTenantModuleEntitlement(input: { tenantId: "${DEMO_TENANTS[1].id}", moduleCode: "service", licenceRef: "LIC-SVC-S4-B" }) { id } }`,
      { token: platformAdmin },
    );
    expect(grantB.errors).toBeUndefined();

    const adminB = await signToken({
      sub: 'svc-s4-admin-b-rls',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const catsB = await gql('{ serviceCategories { id code } }', { token: adminB, tenant: 'demo-b' });
    expect(catsB.errors).toBeUndefined();
    expect(catsB.data!.serviceCategories).toHaveLength(0);

    const stdsB = await gql('{ serviceStandards { id standardCode } }', { token: adminB, tenant: 'demo-b' });
    expect(stdsB.errors).toBeUndefined();
    expect(stdsB.data!.serviceStandards).toHaveLength(0);

    const rtesB = await gql('{ serviceRoutingConfigs { id routingCode } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(rtesB.errors).toBeUndefined();
    expect(rtesB.data!.serviceRoutingConfigs).toHaveLength(0);

    // Verify demo-a audit hash chain integrity
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const chain = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) =>
        new AuditRepository().verifyChain(tx),
      );
      expect(chain.valid).toBe(true);
      expect(chain.checkedCount).toBeGreaterThanOrEqual(4);
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
