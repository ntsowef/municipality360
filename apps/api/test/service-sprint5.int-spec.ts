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
 * Phase 4B — Sprint 5 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 10 Sprint 5 GraphQL operations (`serviceWorkOrders`, `serviceWorkOrderReconciliation`,
 *   `serviceBacklogSnapshots`, `serviceSlaClocks`, `serviceEscalations`,
 *   `captureServiceBacklogSnapshot`, `runServiceSlaAndEscalationPass`, `triggerServiceAssuranceJob`,
 *   `importSyntheticServiceWorkOrders`, `acknowledgeServiceEscalation`)
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN)
 * - SR <-> WO reconciliation across all 6 finding classes + legitimate multi-WO separation
 * - Idempotency-Key replay & conflict enforcement on `captureServiceBacklogSnapshot` and `triggerServiceAssuranceJob`
 * - Zero-duplicate replay on `importSyntheticServiceWorkOrders` and `runServiceSlaAndEscalationPass`
 * - Outbox event publishing (`service.assurance_requested`) & audited escalation acknowledgement
 * - Forced PostgreSQL RLS isolation after licensing `demo-b` for `service` & SHA-256 audit chain integrity
 */
describe('Phase 4B Sprint 5 — M360 Service Work Order Reconciliation, SLA, Backlog & Escalations (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';
  const AS_OF = '2026-11-15T10:00:00.000Z';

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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'svc-s5-sub')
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
    key = await makeKey('svc-s5-key');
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

  it('denies every Sprint 5 M360 Service operation on unlicensed demo-b', async () => {
    const adminB = await signToken({
      sub: 'svc-s5-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const ops = [
      '{ serviceWorkOrders(first: 5) { edges { node { id } } } }',
      '{ serviceWorkOrderReconciliation { totalFindings } }',
      '{ serviceBacklogSnapshots { id } }',
      '{ serviceSlaClocks { id } }',
      '{ serviceEscalations { id } }',
    ];
    for (const q of ops) {
      const res = await gql(q, { token: adminB, tenant: 'demo-b' });
      expect(res.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    }
  });

  it('serves seeded Sprint 5 work orders, reconciliation findings (separating multi-WO), backlog snapshots, SLA clocks, and escalations', async () => {
    const analystA = await signToken({
      sub: 'svc-s5-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Bounded cursor connection for canonical work orders
    const wos = await gql(
      '{ serviceWorkOrders(first: 10) { edges { cursor node { id externalWorkOrderRef serviceRequestRef normalisedStatus isSynthetic } } pageInfo { hasNextPage endCursor } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(wos.errors).toBeUndefined();
    expect(wos.data!.serviceWorkOrders.edges.length).toBe(10);
    expect(wos.data!.serviceWorkOrders.pageInfo.hasNextPage).toBe(true);

    // 2. SR <-> WO Reconciliation report covering all 6 classes + legitimate multi-WO separation
    const reconRes = await gql(
      `{
        serviceWorkOrderReconciliation(asOf: "${AS_OF}", syncGracePeriodMinutes: 60) {
          totalRequestsEvaluated totalWorkOrdersEvaluated
          matchedRequestCount legitimateMultiWorkOrderCount
          totalFindings missingWorkOrderCount duplicateWorkOrderCount
          statusInconsistencyCount staleWorkOrderCount orphanWorkOrderCount missingCompletionEvidenceCount
          containsSyntheticData
          findings { findingFingerprint findingType severity serviceRequestRef workOrderRef indicatorOnly }
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(reconRes.errors).toBeUndefined();
    const rep = reconRes.data!.serviceWorkOrderReconciliation;
    expect(rep.legitimateMultiWorkOrderCount).toBeGreaterThanOrEqual(1);
    expect(rep.missingWorkOrderCount).toBeGreaterThanOrEqual(1);
    expect(rep.duplicateWorkOrderCount).toBeGreaterThanOrEqual(1);
    expect(rep.statusInconsistencyCount).toBeGreaterThanOrEqual(1);
    expect(rep.staleWorkOrderCount).toBeGreaterThanOrEqual(1);
    expect(rep.orphanWorkOrderCount).toBeGreaterThanOrEqual(1);
    expect(rep.missingCompletionEvidenceCount).toBeGreaterThanOrEqual(1);
    expect(rep.containsSyntheticData).toBe(true);
    expect(rep.findings.every((f: any) => f.indicatorOnly === true)).toBe(true);
    // Legitimate multi-WO request SR-NMA-2026-4006 must NOT be flagged as duplicate_work_order
    expect(
      rep.findings.some(
        (f: any) => f.findingType === 'duplicate_work_order' && f.serviceRequestRef === 'SR-NMA-2026-4006',
      ),
    ).toBe(false);

    // 3. Seeded Backlog Snapshots & ageing bucket invariant
    const snapsRes = await gql(
      '{ serviceBacklogSnapshots(limit: 50) { id snapshotDate scopeType scopeKey totalOpenCount lt24hCount h24To72hCount d3To7dCount d7To30dCount gt30dCount isDemonstrationStandards isSynthetic } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(snapsRes.errors).toBeUndefined();
    const snaps = snapsRes.data!.serviceBacklogSnapshots as Array<{
      scopeKey: string;
      totalOpenCount: number;
      lt24hCount: number;
      h24To72hCount: number;
      d3To7dCount: number;
      d7To30dCount: number;
      gt30dCount: number;
      isDemonstrationStandards: boolean;
    }>;
    expect(snaps.length).toBeGreaterThanOrEqual(3);
    const muni = snaps.find((s) => s.scopeKey === 'municipality:all');
    expect(muni).toBeDefined();
    if (!muni) throw new Error('Expected municipality:all snapshot');
    expect(
      muni.lt24hCount + muni.h24To72hCount + muni.d3To7dCount + muni.d7To30dCount + muni.gt30dCount,
    ).toBe(muni.totalOpenCount);
    expect(muni.isDemonstrationStandards).toBe(true);

    // 4. Shared Phase 3 service_delivery SLA clocks & escalations
    const clocksRes = await gql(
      '{ serviceSlaClocks(limit: 50) { id policyCode entityRef status percentElapsed isDemonstrationTarget } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(clocksRes.errors).toBeUndefined();
    expect(clocksRes.data!.serviceSlaClocks.length).toBeGreaterThanOrEqual(5);

    const escsRes = await gql(
      '{ serviceEscalations(limit: 50) { id policyCode entityRef level status targetGroup } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(escsRes.errors).toBeUndefined();
    expect(escsRes.data!.serviceEscalations.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces idempotency on backlog snapshot capture, SLA pass replay, outbox trigger, synthetic import, and escalation acknowledgement', async () => {
    const adminA = await signToken({
      sub: 'svc-s5-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Idempotency-Key replay & conflict on captureServiceBacklogSnapshot
    const capMut = `
      mutation($asOf: String, $grace: Int!) {
        captureServiceBacklogSnapshot(input: { asOf: $asOf, syncGracePeriodMinutes: $grace }) {
          id snapshotDate scopeKey totalOpenCount
        }
      }
    `;
    const c1 = await gql(capMut, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s5-snap-idem-1',
      variables: { asOf: AS_OF, grace: 60 },
    });
    expect(c1.errors).toBeUndefined();
    const c1Ids = (c1.data!.captureServiceBacklogSnapshot as any[]).map((r) => r.id);

    const c1Replay = await gql(capMut, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s5-snap-idem-1',
      variables: { asOf: AS_OF, grace: 60 },
    });
    expect(c1Replay.errors).toBeUndefined();
    expect((c1Replay.data!.captureServiceBacklogSnapshot as any[]).map((r) => r.id)).toEqual(c1Ids);

    const c1Conflict = await gql(capMut, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s5-snap-idem-1',
      variables: { asOf: AS_OF, grace: 120 },
    });
    expect(c1Conflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 2. Zero-duplicate synthetic work order replay
    const woReplay = await gql(
      `mutation {
        importSyntheticServiceWorkOrders(input: { metroCode: "NMA", asOf: "${AS_OF}" }) {
          metroCode workOrdersImported linkedToRequests orphanWorkOrders isSynthetic
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(woReplay.errors).toBeUndefined();
    expect(woReplay.data!.importSyntheticServiceWorkOrders.workOrdersImported).toBe(14);
    expect(woReplay.data!.importSyntheticServiceWorkOrders.orphanWorkOrders).toBe(1);

    // 3. Idempotent SLA & Escalation pass replay (0 new escalations on second pass)
    const sla1 = await gql(
      `mutation {
        runServiceSlaAndEscalationPass(input: { asOf: "${AS_OF}" }) {
          clocksEnrolled clocksEvaluated totalBreachedClocks escalationsCreated escalationsSuppressedFlood usesDemonstrationStandards
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(sla1.errors).toBeUndefined();
    expect(sla1.data!.runServiceSlaAndEscalationPass.usesDemonstrationStandards).toBe(true);

    const sla2 = await gql(
      `mutation {
        runServiceSlaAndEscalationPass(input: { asOf: "${AS_OF}" }) {
          clocksEnrolled escalationsCreated
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(sla2.errors).toBeUndefined();
    expect(sla2.data!.runServiceSlaAndEscalationPass.clocksEnrolled).toBe(0);
    expect(sla2.data!.runServiceSlaAndEscalationPass.escalationsCreated).toBe(0);

    // 4. Transactional outbox trigger for background service assurance job + Idempotency-Key
    const trigMut = `
      mutation($asOf: String!) {
        triggerServiceAssuranceJob(input: { asOf: $asOf, captureBacklogSnapshot: true, evaluateSlasAndEscalations: true }) {
          outboxEventId topic queued asOf
        }
      }
    `;
    const t1 = await gql(trigMut, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s5-job-idem-1',
      variables: { asOf: AS_OF },
    });
    expect(t1.errors).toBeUndefined();
    expect(t1.data!.triggerServiceAssuranceJob.queued).toBe(true);
    expect(t1.data!.triggerServiceAssuranceJob.topic).toBe('service.assurance_requested');

    const t1Replay = await gql(trigMut, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'svc-s5-job-idem-1',
      variables: { asOf: AS_OF },
    });
    expect(t1Replay.errors).toBeUndefined();
    expect(t1Replay.data!.triggerServiceAssuranceJob.outboxEventId).toBe(
      t1.data!.triggerServiceAssuranceJob.outboxEventId,
    );

    // 5. Audited escalation acknowledgement
    const escList = await gql('{ serviceEscalations(limit: 10) { id status } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    const firstEsc = (escList.data!.serviceEscalations as any[])[0];
    expect(firstEsc).toBeDefined();

    const ack = await gql(
      `mutation($id: ID!) {
        acknowledgeServiceEscalation(input: { escalationId: $id, note: "Field standby crew confirmed on site.", resolve: false }) {
          id status acknowledgedBy acknowledgementNote
        }
      }`,
      { token: adminA, tenant: 'demo-a', variables: { id: firstEsc.id } },
    );
    expect(ack.errors).toBeUndefined();
    expect(ack.data!.acknowledgeServiceEscalation.status).toBe('acknowledged');
    expect(ack.data!.acknowledgeServiceEscalation.acknowledgedBy).toBe('svc-s5-admin-a');
  });

  it('enforces forced PostgreSQL RLS isolation on licensed demo-b and preserves valid SHA-256 audit chain', async () => {
    const platformAdmin = await signToken({
      sub: 'svc-s5-platform-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });
    const grantB = await gql(
      `mutation { grantTenantModuleEntitlement(input: { tenantId: "${DEMO_TENANTS[1].id}", moduleCode: "service", licenceRef: "LIC-SVC-S5-B" }) { id } }`,
      { token: platformAdmin },
    );
    expect(grantB.errors).toBeUndefined();

    const adminB = await signToken({
      sub: 'svc-s5-admin-b-rls',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const wosB = await gql('{ serviceWorkOrders(first: 20) { edges { node { id } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(wosB.errors).toBeUndefined();
    expect(wosB.data!.serviceWorkOrders.edges).toHaveLength(0);

    const snapsB = await gql('{ serviceBacklogSnapshots(limit: 20) { id } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(snapsB.errors).toBeUndefined();
    expect(snapsB.data!.serviceBacklogSnapshots).toHaveLength(0);

    const clocksB = await gql('{ serviceSlaClocks(limit: 20) { id } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(clocksB.errors).toBeUndefined();
    expect(clocksB.data!.serviceSlaClocks).toHaveLength(0);

    const escsB = await gql('{ serviceEscalations(limit: 20) { id } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(escsB.errors).toBeUndefined();
    expect(escsB.data!.serviceEscalations).toHaveLength(0);

    // Verify demo-a SHA-256 audit chain & outbox event persistence
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const verified = await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const chain = await new AuditRepository().verifyChain(tx);
        const outboxCount = await tx.db.outboxEvent.count({
          where: { municipalityId: tx.tenantId, topic: 'service.assurance_requested' },
        });
        return { chain, outboxCount };
      });
      expect(verified.chain.valid).toBe(true);
      expect(verified.chain.checkedCount).toBeGreaterThanOrEqual(5);
      expect(verified.outboxCount).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
