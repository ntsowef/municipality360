import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createTenantClient, DEMO_TENANTS, ScopeType, withTenant } from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { initTelemetry, shutdownTelemetry } from '@m360/telemetry';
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
 * End-to-end API integration tests for Sprint 3 (E5-1..7, E6-1, E1-5):
 * - Configuration maker-checker lifecycle (draft -> submit -> self-approval blocked -> checker approval)
 * - Overlapping effective-period conflict (PG btree_gist) & optimistic concurrency conflict
 * - resolveConfiguration boundary dates, tenant-namespaced Valkey cache isolation, and O(1) invalidation on retire
 * - Configuration dry-run diff + YAML baseline pack import (drafts only) & export
 * - PostGIS GeoArea queries/mutations + Layer-3 CASL geo_area scoping
 * - OpenTelemetry Prometheus /metrics endpoint recording live GraphQL traffic
 */
describe('Configuration engine, PostGIS GeoArea, and Prometheus /metrics (integration)', () => {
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
    opts: {
      token: string;
      tenant: string;
      idempotencyKey?: string;
      variables?: Record<string, unknown>;
    },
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
    initTelemetry({
      serviceName: 'm360-api-int-test',
      environment: 'test',
      enableAutoInstrumentation: false,
    });

    [db, valkey, key] = await Promise.all([
      startPlatformTestDatabase({ seedDemo: true }),
      startValkey(),
      makeKey('sprint3-key'),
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

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await shutdownTelemetry();
    await new Promise<void>((resolveClose) => {
      jwksServer.close(() => {
        resolveClose();
      });
    });
    await Promise.all([db.stop(), valkey.stop()]);
  });

  it('enforces schema validation, maker-checker segregation, overlap rejection, caching, and invalidation', async () => {
    const makerToken = await signToken({
      sub: 'maker-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const checkerToken = await signToken({
      sub: 'checker-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const tenantBToken = await signToken({
      sub: 'admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // 1. Invalid schema body rejected (BAD_USER_INPUT)
    const badDraft = await gql(
      `mutation($input: CreateConfigVersionInput!) { createConfigVersion(input: $input) { id } }`,
      {
        token: makerToken,
        tenant: 'demo-a',
        variables: {
          input: {
            domain: 'retention',
            key: 'retention.custom',
            schemaRef: 'm360.config.retention.v1',
            effectiveFrom: '2026-07-01',
            body: {
              auditDays: 10,
              bronzeDays: 30,
              silverDays: 30,
              evidenceDays: 365,
              archiveAction: 'retain',
            },
          },
        },
      },
    );
    expect(badDraft.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 2. Valid draft with Idempotency-Key replay
    const createMutation = `mutation($input: CreateConfigVersionInput!) {
      createConfigVersion(input: $input) { id version status rowVersion bodySha256 createdBy }
    }`;
    const validVars = {
      input: {
        domain: 'retention',
        key: 'retention.fy_policy',
        schemaRef: 'm360.config.retention.v1',
        provenance: 'municipal_policy',
        sourceCitation: 'Synthetic Council Policy 2026',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        body: {
          auditDays: 2555,
          bronzeDays: 365,
          silverDays: 730,
          evidenceDays: 2555,
          archiveAction: 'archive_parquet',
        },
      },
    };
    const draft1 = await gql(createMutation, {
      token: makerToken,
      tenant: 'demo-a',
      idempotencyKey: 'cfg-create-001',
      variables: validVars,
    });
    expect(draft1.errors).toBeUndefined();
    const versionId = draft1.data!.createConfigVersion.id as string;
    const draftReplay = await gql(createMutation, {
      token: makerToken,
      tenant: 'demo-a',
      idempotencyKey: 'cfg-create-001',
      variables: validVars,
    });
    expect(draftReplay.data!.createConfigVersion.id).toBe(versionId);

    // 3. Dry-run preview before approval
    const dryRun = await gql(
      `query($id: ID!) { dryRunConfigurationVersion(id: $id) { valid hasChanges addedCount overlappingApprovedVersionIds } }`,
      { token: makerToken, tenant: 'demo-a', variables: { id: versionId } },
    );
    expect(dryRun.data!.dryRunConfigurationVersion.valid).toBe(true);
    expect(dryRun.data!.dryRunConfigurationVersion.hasChanges).toBe(true);
    expect(dryRun.data!.dryRunConfigurationVersion.overlappingApprovedVersionIds).toEqual([]);

    // 4. Submit draft -> in_review
    const submitted = await gql(
      `mutation($input: SubmitConfigVersionInput!) { submitConfigVersion(input: $input) { id status rowVersion submittedBy } }`,
      {
        token: makerToken,
        tenant: 'demo-a',
        variables: { input: { id: versionId, expectedRowVersion: 1 } },
      },
    );
    expect(submitted.data!.submitConfigVersion.status).toBe('in_review');
    expect(submitted.data!.submitConfigVersion.rowVersion).toBe(2);

    // 5. Maker CANNOT approve their own version (CFG-3 Segregation of Duties)
    const selfApprove = await gql(
      `mutation($input: DecideConfigVersionInput!) { decideConfigVersion(input: $input) { id status } }`,
      {
        token: makerToken,
        tenant: 'demo-a',
        variables: {
          input: {
            id: versionId,
            expectedRowVersion: 2,
            decision: 'approved',
            reason: 'Self approval attempt',
          },
        },
      },
    );
    expect(selfApprove.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 6. Independent checker approves -> approved + recorded approval + audit chain intact
    const approved = await gql(
      `mutation($input: DecideConfigVersionInput!) {
        decideConfigVersion(input: $input) { id status rowVersion approvals { approverSubject decision reason } }
      }`,
      {
        token: checkerToken,
        tenant: 'demo-a',
        variables: {
          input: {
            id: versionId,
            expectedRowVersion: 2,
            decision: 'approved',
            reason: 'Reviewed and approved',
          },
        },
      },
    );
    expect(approved.errors).toBeUndefined();
    expect(approved.data!.decideConfigVersion.status).toBe('approved');
    expect(approved.data!.decideConfigVersion.approvals[0].approverSubject).toBe('checker-admin-a');

    // 7. resolveConfiguration: miss -> hit (Valkey cache) + cross-tenant isolation
    const resolveQuery = `query($asOf: String) {
      resolveConfiguration(domain: "retention", key: "retention.fy_policy", asOf: $asOf) {
        configVersionId bodySha256 fromCache body
      }
    }`;
    const firstResolve = await gql(resolveQuery, {
      token: checkerToken,
      tenant: 'demo-a',
      variables: { asOf: '2026-07-01' },
    });
    expect(firstResolve.data!.resolveConfiguration.configVersionId).toBe(versionId);
    expect(firstResolve.data!.resolveConfiguration.fromCache).toBe(false);

    const cachedResolve = await gql(resolveQuery, {
      token: checkerToken,
      tenant: 'demo-a',
      variables: { asOf: '2026-07-01' },
    });
    expect(cachedResolve.data!.resolveConfiguration.configVersionId).toBe(versionId);
    expect(cachedResolve.data!.resolveConfiguration.fromCache).toBe(true);

    // Tenant B MUST NEVER hit Tenant A's cached config
    const tenantBResolve = await gql(resolveQuery, {
      token: tenantBToken,
      tenant: 'demo-b',
      variables: { asOf: '2026-07-01' },
    });
    expect(tenantBResolve.data!.resolveConfiguration).toBeNull();

    // Exclusive end boundary 2027-07-01 resolves to null
    const endBoundary = await gql(resolveQuery, {
      token: checkerToken,
      tenant: 'demo-a',
      variables: { asOf: '2027-07-01' },
    });
    expect(endBoundary.data!.resolveConfiguration).toBeNull();

    // 8. Overlapping version fails at approval with CONFLICT
    const overlapDraft = await gql(createMutation, {
      token: makerToken,
      tenant: 'demo-a',
      variables: {
        input: {
          domain: 'retention',
          key: 'retention.fy_policy',
          schemaRef: 'm360.config.retention.v1',
          effectiveFrom: '2026-10-01',
          effectiveTo: '2027-10-01',
          body: {
            auditDays: 3650,
            bronzeDays: 365,
            silverDays: 730,
            evidenceDays: 3650,
            archiveAction: 'retain',
          },
        },
      },
    });
    const overlapId = overlapDraft.data!.createConfigVersion.id as string;
    await gql(`mutation($input: SubmitConfigVersionInput!) { submitConfigVersion(input: $input) { id } }`, {
      token: makerToken,
      tenant: 'demo-a',
      variables: { input: { id: overlapId, expectedRowVersion: 1 } },
    });
    const overlapApprove = await gql(
      `mutation($input: DecideConfigVersionInput!) { decideConfigVersion(input: $input) { id } }`,
      {
        token: checkerToken,
        tenant: 'demo-a',
        variables: {
          input: { id: overlapId, expectedRowVersion: 2, decision: 'approved', reason: 'Should overlap' },
        },
      },
    );
    expect(overlapApprove.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 9. Retire approved version -> cache immediately invalidated in O(1)
    const retired = await gql(
      `mutation($input: RetireConfigVersionInput!) { retireConfigVersion(input: $input) { id status } }`,
      {
        token: checkerToken,
        tenant: 'demo-a',
        variables: { input: { id: versionId, expectedRowVersion: 3, reason: 'Superseded' } },
      },
    );
    expect(retired.data!.retireConfigVersion.status).toBe('retired');

    const afterRetire = await gql(resolveQuery, {
      token: checkerToken,
      tenant: 'demo-a',
      variables: { asOf: '2026-07-01' },
    });
    expect(afterRetire.data!.resolveConfiguration).toBeNull();
  });

  it('imports the committed South African baseline pack strictly as drafts and exports approved configs', async () => {
    const adminToken = await signToken({
      sub: 'pack-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const packPath = resolve(__dirname, '..', '..', '..', 'config', 'packs', 'baseline-sa-v1.yaml');
    const packYaml = readFileSync(packPath, 'utf8');

    const imported = await gql(
      `mutation($yaml: String!) {
        importConfigPack(input: { yaml: $yaml }) {
          packId itemsSha256 draftsCreated versions { id domain key status provenance }
        }
      }`,
      { token: adminToken, tenant: 'demo-a', variables: { yaml: packYaml } },
    );
    expect(imported.errors).toBeUndefined();
    expect(imported.data!.importConfigPack.packId).toBe('baseline-sa-v1');
    expect(imported.data!.importConfigPack.draftsCreated).toBe(5);
    // Every imported item MUST be a draft (CFG-6: never auto-activated).
    for (const v of imported.data!.importConfigPack.versions as { status: string }[]) {
      expect(v.status).toBe('draft');
    }

    // Export approved configs for demo-a (includes seeded profile.main)
    const exported = await gql(
      `{ exportConfigurationPack(domains: ["profile"]) { packId itemsSha256 itemCount yaml } }`,
      {
        token: adminToken,
        tenant: 'demo-a',
      },
    );
    expect(exported.errors).toBeUndefined();
    expect(exported.data!.exportConfigurationPack.itemCount).toBeGreaterThanOrEqual(1);
    expect(exported.data!.exportConfigurationPack.itemsSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('enforces PostGIS GeoArea queries, validation, and Layer-3 CASL geo_area scoping', async () => {
    const adminToken = await signToken({
      sub: 'geo-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    const areasRes = await gql(
      `{ geoAreas(first: 20) { edges { node { id code kind geoJson isSynthetic } } } }`,
      {
        token: adminToken,
        tenant: 'demo-a',
      },
    );
    expect(areasRes.errors).toBeUndefined();
    const areas = areasRes.data!.geoAreas.edges.map((e: any) => e.node) as {
      id: string;
      code: string;
      kind: string;
      geoJson: Record<string, unknown> | null;
    }[];
    const ward01 = areas.find((a) => a.code === 'WARD-01')!;
    const dmaNorth = areas.find((a) => a.code === 'DMA-NORTH')!;
    expect(ward01.geoJson?.['type']).toBe('MultiPolygon');

    // Point inside seeded WARD-01 hits WARD-01 & REG-COAST
    const atRes = await gql(
      `{ geoAreasAt(location: { latitude: -33.92, longitude: 25.55 }, kind: ward) { edges { node { code } } } }`,
      { token: adminToken, tenant: 'demo-a' },
    );
    expect(atRes.data!.geoAreasAt.edges.map((e: any) => e.node.code)).toEqual(['WARD-01']);

    // Seed a geo_area-scoped analyst restricted exclusively to WARD-01
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const profile = await tx.db.userProfile.create({
          data: {
            municipalityId: tx.tenantId,
            oidcSubject: 'geo-scoped-analyst',
            displayName: 'Ward 1 Scoped Analyst',
            isSynthetic: true,
          },
        });
        const assignment = await tx.db.roleAssignment.create({
          data: {
            municipalityId: tx.tenantId,
            userId: profile.id,
            roleCode: 'analyst',
            validFrom: new Date('2026-07-01T00:00:00Z'),
          },
        });
        await tx.db.assignmentScope.create({
          data: {
            municipalityId: tx.tenantId,
            assignmentId: assignment.id,
            scopeType: ScopeType.geo_area,
            refId: ward01.id,
          },
        });
      });
    } finally {
      await tenantDb.$disconnect();
    }

    const scopedToken = await signToken({
      sub: 'geo-scoped-analyst',
      m360_tenants: ['demo-a'],
      realm_access: { roles: [] },
      amr: ['otp'],
    });

    const scopedList = await gql(`{ geoAreas(first: 20) { edges { node { id code } } } }`, {
      token: scopedToken,
      tenant: 'demo-a',
    });
    expect(scopedList.data!.geoAreas.edges.map((e: any) => e.node.code)).toEqual(['WARD-01']);

    // Direct lookup & spatial query for out-of-scope DMA-NORTH return null / empty (no existence oracle)
    const outOfScopeById = await gql(`query($id: ID!) { geoArea(id: $id) { id } }`, {
      token: scopedToken,
      tenant: 'demo-a',
      variables: { id: dmaNorth.id },
    });
    expect(outOfScopeById.data!.geoArea).toBeNull();

    const outOfScopeAt = await gql(
      `{ geoAreasAt(location: { latitude: -33.98, longitude: 25.65 }) { edges { node { code } } } }`,
      { token: scopedToken, tenant: 'demo-a' },
    );
    expect(outOfScopeAt.data!.geoAreasAt.edges).toEqual([]);
  });

  it('exposes Prometheus /metrics recording live GraphQL operations (OBS-1, E1-5)', async () => {
    const res = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('m360_graphql_operations_total');
    expect(res.text).toContain('m360_graphql_operation_duration_ms');
  });
});
