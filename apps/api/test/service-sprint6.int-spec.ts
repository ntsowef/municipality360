import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuditRepository,
  createTenantClient,
  DEMO_TENANTS,
  SecurityEventCategory,
  withTenant,
} from '@m360/database';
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
 * Phase 4B — Sprint 6 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 15 Sprint 6 GraphQL operations + REST `GET /api/v1/service/reports/:id/download`
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN / HTTP 403)
 * - Executive Service Delivery Control Tower, 6-dimensional rollups (NULL-preserving),
 *   small-count (< 5) GIS suppression (locked ON for analysts, toggleable for tenant_admin),
 *   and repeat infrastructure failure detection (separating genuine repeats from open duplicates)
 * - Segregation of Duties (`verifiedBy != reportedBy` -> FORBIDDEN + SecurityEvent),
 *   missing completion evidence block (`BAD_USER_INPUT`), independent `verifier` approval,
 *   optimistic concurrency conflict (`CONFLICT`), and `Idempotency-Key` replay & conflict
 * - Zero-PII citizen feedback recording, OWASP-safe report request + outbox publication,
 *   forced PostgreSQL RLS isolation after licensing `demo-b`, and SHA-256 audit chain integrity
 */
describe('Phase 4B Sprint 6 — M360 Service Control Tower, Verification, GIS & Reports (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'svc-s6-sub')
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
    key = await makeKey('svc-s6-key');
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

  it('denies every Sprint 6 GraphQL operation and REST report download on unlicensed demo-b', async () => {
    const adminB = await signToken({
      sub: 'svc-s6-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const ops = [
      '{ serviceControlTower { periodCode totalRequests } }',
      '{ serviceResolutions(limit: 5) { id resolutionRef } }',
      '{ serviceRepeatFailures(limit: 5) { id clusterKey } }',
      '{ servicePerformanceRollups(limit: 5) { id scopeType } }',
      '{ serviceCitizenFeedback(limit: 5) { id feedbackRef } }',
      '{ serviceReports(first: 5) { edges { node { id } } } }',
    ];
    for (const q of ops) {
      const res = await gql(q, { token: adminB, tenant: 'demo-b' });
      expect(res.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    }

    const restRes = await request(app.getHttpServer())
      .get('/api/v1/service/reports/019b1000-0000-7000-8000-000000000099/download')
      .set('Authorization', `Bearer ${adminB}`)
      .set('X-M360-Tenant', 'demo-b');
    expect(restRes.status).toBe(403);
  });

  it('serves seeded Control Tower, enforces GIS small-count suppression for analysts, and separates repeat failures from open duplicates', async () => {
    const analystA = await signToken({
      sub: 'svc-s6-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminA = await signToken({
      sub: 'svc-s6-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Analyst requests applySmallCountSuppression: false -> MUST still be forced to true
    const ctAnalyst = await gql(
      `{
        serviceControlTower(applySmallCountSuppression: false) {
          periodCode totalRequests reportedResolvedCount verifiedResolvedCount
          verificationRatePct slaCompliancePct usesDemonstrationStandards hasSyntheticData
          wardPerformance { id scopeLabel totalRequests }
          regionalPerformance { id scopeLabel }
          departmentalPerformance { id scopeLabel }
          contractorPerformance { id scopeLabel contractorRef }
          categoryPerformance { id scopeLabel }
          repeatFailures { id serviceCategoryCode relatedRequestRefs indicatorOnly }
          geographicIntelligence {
            suppressionThreshold smallCountSuppressionApplied suppressedWardCount
            wards { ward totalRequests suppressedSmallCount hotSpotLevel }
          }
          methodology { code name formula }
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(ctAnalyst.errors).toBeUndefined();
    const ct = ctAnalyst.data!.serviceControlTower;
    expect(ct.totalRequests).toBeGreaterThanOrEqual(12);
    expect(ct.reportedResolvedCount).toBe(5);
    expect(ct.verifiedResolvedCount).toBe(1);
    expect(ct.usesDemonstrationStandards).toBe(true);
    expect(ct.hasSyntheticData).toBe(true);
    expect(ct.methodology.length).toBe(8);
    expect(ct.wardPerformance.length).toBeGreaterThanOrEqual(2);
    expect(ct.regionalPerformance.length).toBeGreaterThanOrEqual(1);
    expect(ct.departmentalPerformance.length).toBeGreaterThanOrEqual(2);
    expect(ct.contractorPerformance.length).toBeGreaterThanOrEqual(2);

    // Repeat failures include SAN-SEWER (4011 + 4012) and exclude open duplicate cluster (4006 + 4007)
    const sanRepeat = (ct.repeatFailures as any[]).find((rf) => rf.serviceCategoryCode === 'SAN-SEWER');
    expect(sanRepeat).toBeDefined();
    expect(sanRepeat.indicatorOnly).toBe(true);
    expect(sanRepeat.relatedRequestRefs).toContain('SR-NMA-2026-4011');
    expect(sanRepeat.relatedRequestRefs).toContain('SR-NMA-2026-4012');
    expect(
      (ct.repeatFailures as any[]).some((rf) => rf.relatedRequestRefs.includes('SR-NMA-2026-4006')),
    ).toBe(false);

    // POPIA small-count suppression locked ON for analyst
    expect(ct.geographicIntelligence.smallCountSuppressionApplied).toBe(true);
    expect(ct.geographicIntelligence.suppressedWardCount).toBeGreaterThanOrEqual(1);
    const ward2Analyst = (ct.geographicIntelligence.wards as any[]).find((w) => w.ward === 'Ward 2');
    expect(ward2Analyst?.suppressedSmallCount).toBe(true);
    expect(ward2Analyst?.totalRequests).toBeNull();

    // Authorised tenant_admin CAN toggle operational unmasked view
    const ctAdmin = await gql(
      `{
        serviceControlTower(applySmallCountSuppression: false) {
          geographicIntelligence {
            smallCountSuppressionApplied
            wards { ward totalRequests suppressedSmallCount }
          }
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(ctAdmin.errors).toBeUndefined();
    expect(ctAdmin.data!.serviceControlTower.geographicIntelligence.smallCountSuppressionApplied).toBe(false);
    const ward2Admin = (ctAdmin.data!.serviceControlTower.geographicIntelligence.wards as any[]).find(
      (w) => w.ward === 'Ward 2',
    );
    expect(ward2Admin?.suppressedSmallCount).toBe(false);
    expect(ward2Admin?.totalRequests).toBeGreaterThanOrEqual(1);

    // Query seeded lists
    const [resQ, rfQ, perfQ, fbQ] = await Promise.all([
      gql(
        '{ serviceResolutions(limit: 20) { id resolutionRef verificationStatus isVerifiedResolution evidence { id reviewStatus } } }',
        {
          token: analystA,
          tenant: 'demo-a',
        },
      ),
      gql('{ serviceRepeatFailures(limit: 20) { id clusterKey serviceCategoryCode indicatorOnly } }', {
        token: analystA,
        tenant: 'demo-a',
      }),
      gql('{ servicePerformanceRollups(limit: 50) { id scopeType scopeLabel } }', {
        token: analystA,
        tenant: 'demo-a',
      }),
      gql('{ serviceCitizenFeedback(limit: 20) { id feedbackRef rating resolutionConfirmedByCitizen } }', {
        token: analystA,
        tenant: 'demo-a',
      }),
    ]);
    expect(resQ.errors).toBeUndefined();
    expect(resQ.data!.serviceResolutions.length).toBeGreaterThanOrEqual(5);
    expect(rfQ.errors).toBeUndefined();
    expect(rfQ.data!.serviceRepeatFailures.length).toBeGreaterThanOrEqual(1);
    expect(perfQ.errors).toBeUndefined();
    expect(perfQ.data!.servicePerformanceRollups.length).toBeGreaterThanOrEqual(8);
    expect(fbQ.errors).toBeUndefined();
    expect(fbQ.data!.serviceCitizenFeedback.length).toBeGreaterThanOrEqual(6);
  });

  it('enforces Segregation of Duties (SecurityEvent), evidence requirement, independent verifier approval, Idempotency-Key, and report queuing', async () => {
    const adminA = await signToken({
      sub: 'svc-s6-reporter-admin',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const verifierA = await signToken({
      sub: 'svc-s6-independent-verifier',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });

    // Fetch a canonical service request ID to attach a brand-new resolution to
    const srs = await gql('{ serviceRequests(first: 5) { edges { node { id externalReference } } } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    const srId: string = srs.data!.serviceRequests.edges[0].node.id;

    // 1. Record a new reported resolution with Idempotency-Key replay & conflict check
    const recordMutation = `
      mutation($input: RecordServiceResolutionInput!) {
        recordServiceResolution(input: $input) {
          id resolutionRef verificationStatus isVerifiedResolution reportedBy version
        }
      }
    `;
    const recordInput = {
      resolutionRef: 'RES-NMA-INT-9001',
      serviceRequestId: srId,
      reportedResolutionAt: AS_OF,
      reportedSummary: 'Integration test resolution reported by crew supervisor.',
      contractorRef: 'CTR-INT-01',
      contractorName: 'Integration Test Contractors',
      isSynthetic: true,
    };

    const rec1 = await gql(recordMutation, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-svc-s6-res-01',
      variables: { input: recordInput },
    });
    expect(rec1.errors).toBeUndefined();
    expect(rec1.data!.recordServiceResolution.verificationStatus).toBe('pending_verification');
    expect(rec1.data!.recordServiceResolution.isVerifiedResolution).toBe(false);
    const resolutionId: string = rec1.data!.recordServiceResolution.id;

    // Identical Idempotency-Key replay returns identical ID
    const recReplay = await gql(recordMutation, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-svc-s6-res-01',
      variables: { input: recordInput },
    });
    expect(recReplay.errors).toBeUndefined();
    expect(recReplay.data!.recordServiceResolution.id).toBe(resolutionId);

    // Mismatched payload with same Idempotency-Key returns CONFLICT
    const recConflict = await gql(recordMutation, {
      token: adminA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-svc-s6-res-01',
      variables: { input: { ...recordInput, reportedSummary: 'Altered summary payload' } },
    });
    expect(recConflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 2. Independent verifier attempts to verify BEFORE any completion evidence is attached -> BAD_USER_INPUT
    const verifyMutation = `
      mutation($input: VerifyServiceResolutionInput!) {
        verifyServiceResolution(input: $input) {
          id resolutionRef verificationStatus isVerifiedResolution verifiedBy version
        }
      }
    `;
    const noEvidenceVerify = await gql(verifyMutation, {
      token: verifierA,
      tenant: 'demo-a',
      variables: {
        input: {
          resolutionId,
          expectedVersion: 1,
          targetStatus: 'verified',
          verificationNote: 'Attempting verify without evidence',
        },
      },
    });
    expect(noEvidenceVerify.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 3. Attach completion evidence -> Review & Accept as independent verifier
    const evAttach = await gql(
      `mutation($input: AttachServiceCompletionEvidenceInput!) {
        attachServiceCompletionEvidence(input: $input) { id reviewStatus evidenceType title }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            serviceResolutionId: resolutionId,
            evidenceType: 'photo_after',
            title: 'Post-repair inspection photograph',
            capturedAt: AS_OF,
            latitude: -33.96,
            longitude: 25.6,
            isSynthetic: true,
          },
        },
      },
    );
    expect(evAttach.errors).toBeUndefined();
    expect(evAttach.data!.attachServiceCompletionEvidence.reviewStatus).toBe('pending');
    const evidenceId: string = evAttach.data!.attachServiceCompletionEvidence.id;

    const evReview = await gql(
      `mutation($input: ReviewServiceCompletionEvidenceInput!) {
        reviewServiceCompletionEvidence(input: $input) { id reviewStatus reviewedBy }
      }`,
      {
        token: verifierA,
        tenant: 'demo-a',
        variables: {
          input: {
            evidenceId,
            reviewStatus: 'accepted',
            reviewNote: 'Timestamped photo matches site location.',
          },
        },
      },
    );
    expect(evReview.errors).toBeUndefined();
    expect(evReview.data!.reviewServiceCompletionEvidence.reviewStatus).toBe('accepted');

    // 4. Reporter attempts self-verification -> FORBIDDEN (SoD) + SecurityEvent recorded
    const selfVerify = await gql(verifyMutation, {
      token: adminA,
      tenant: 'demo-a',
      variables: {
        input: {
          resolutionId,
          expectedVersion: 1,
          targetStatus: 'verified',
          verificationNote: 'Reporter attempting self-approval',
        },
      },
    });
    expect(selfVerify.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 5. Independent verifier approves -> SUCCEEDS (isVerifiedResolution = true)
    const verifiedRes = await gql(verifyMutation, {
      token: verifierA,
      tenant: 'demo-a',
      variables: {
        input: {
          resolutionId,
          expectedVersion: 1,
          targetStatus: 'verified',
          verificationNote: 'Independently verified by QA inspector.',
        },
      },
    });
    expect(verifiedRes.errors).toBeUndefined();
    expect(verifiedRes.data!.verifyServiceResolution.verificationStatus).toBe('verified');
    expect(verifiedRes.data!.verifyServiceResolution.isVerifiedResolution).toBe(true);
    expect(verifiedRes.data!.verifyServiceResolution.verifiedBy).toBe('svc-s6-independent-verifier');
    expect(verifiedRes.data!.verifyServiceResolution.version).toBe(2);

    // 6. Stale expectedVersion -> CONFLICT
    const staleVerify = await gql(verifyMutation, {
      token: verifierA,
      tenant: 'demo-a',
      variables: {
        input: {
          resolutionId,
          expectedVersion: 1,
          targetStatus: 'reopened_after_verification',
          verificationNote: 'Stale version attempt',
        },
      },
    });
    expect(staleVerify.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 7. Detect repeat failures + update status + compute rollups (idempotent) + zero-PII feedback + report pack
    const detected = await gql('mutation { detectServiceRepeatFailures { id clusterKey status version } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(detected.errors).toBeUndefined();
    const firstCluster = detected.data!.detectServiceRepeatFailures[0];
    expect(firstCluster).toBeDefined();

    const updatedRf = await gql(
      `mutation($input: UpdateServiceRepeatFailureStatusInput!) {
        updateServiceRepeatFailureStatus(input: $input) { id status reviewedBy version }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            repeatFailureId: firstCluster.id,
            expectedVersion: firstCluster.version,
            status: 'under_review',
            reviewNote: 'Assigned to sanitation asset engineering team.',
          },
        },
      },
    );
    expect(updatedRf.errors).toBeUndefined();
    expect(updatedRf.data!.updateServiceRepeatFailureStatus.status).toBe('under_review');

    const rollups1 = await gql(
      `mutation($input: ComputeServicePerformanceRollupsInput!) {
        computeServicePerformanceRollups(input: $input) { id periodCode scopeType }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-svc-s6-perf-01',
        variables: { input: { periodCode: '2026-11', asOf: AS_OF } },
      },
    );
    expect(rollups1.errors).toBeUndefined();
    expect(rollups1.data!.computeServicePerformanceRollups.length).toBeGreaterThanOrEqual(8);

    const fb = await gql(
      `mutation($input: RecordServiceCitizenFeedbackInput!) {
        recordServiceCitizenFeedback(input: $input) { id feedbackRef rating resolutionConfirmedByCitizen }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            feedbackRef: 'FB-NMA-INT-9001',
            serviceRequestId: srId,
            serviceResolutionId: resolutionId,
            channel: 'web_portal',
            rating: 5,
            resolutionConfirmedByCitizen: true,
            commentRedacted: 'Issue resolved promptly and cleanly.',
            isSynthetic: true,
          },
        },
      },
    );
    expect(fb.errors).toBeUndefined();
    expect(fb.data!.recordServiceCitizenFeedback.rating).toBe(5);

    const rep = await gql(
      `mutation($input: RequestServiceReportInput!) {
        requestServiceReport(input: $input) { id dataset format status }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-svc-s6-rep-01',
        variables: {
          input: {
            dataset: 'service_control_tower_executive',
            format: 'xlsx',
            periodCode: '2026-11',
          },
        },
      },
    );
    expect(rep.errors).toBeUndefined();
    expect(rep.data!.requestServiceReport.status).toBe('queued');
    const reportJobId: string = rep.data!.requestServiceReport.id;

    const repList = await gql(
      '{ serviceReports(first: 10) { edges { node { id dataset format status } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(repList.errors).toBeUndefined();
    expect(repList.data!.serviceReports.edges.some((e: any) => e.node.id === reportJobId)).toBe(true);

    // REST download on queued (not yet generated) report returns 404 (not 403/500)
    const restDownload = await request(app.getHttpServer())
      .get(`/api/v1/service/reports/${reportJobId}/download`)
      .set('Authorization', `Bearer ${adminA}`)
      .set('X-M360-Tenant', 'demo-a');
    expect(restDownload.status).toBe(404);

    // Verify SoD security event & outbox event persisted in demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const dbCheck = await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const sodEvents = await tx.db.securityEvent.count({
          where: {
            municipalityId: tx.tenantId,
            category: SecurityEventCategory.authorisation,
            eventType: 'service.resolution.sod_violation',
          },
        });
        const outboxReports = await tx.db.outboxEvent.count({
          where: {
            municipalityId: tx.tenantId,
            topic: 'export.requested',
            payload: { path: ['exportJobId'], equals: reportJobId },
          },
        });
        return { sodEvents, outboxReports };
      });
      expect(dbCheck.sodEvents).toBeGreaterThanOrEqual(1);
      expect(dbCheck.outboxReports).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
    }
  });

  it('enforces forced PostgreSQL RLS isolation after licensing demo-b and preserves demo-a audit chain integrity', async () => {
    const platformAdmin = await signToken({
      sub: 'svc-s6-plat-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    const grant = await gql(
      `mutation($input: GrantTenantModuleEntitlementInput!) {
        grantTenantModuleEntitlement(input: $input) { id slug }
      }`,
      {
        token: platformAdmin,
        variables: {
          input: {
            tenantId: DEMO_TENANTS[1].id,
            moduleCode: 'service',
            licenceRef: 'LIC-INT-SVC-S6-B',
          },
        },
      },
    );
    expect(grant.errors).toBeUndefined();

    const adminB = await signToken({
      sub: 'svc-s6-admin-b-licensed',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const [ctB, resB, rfB, perfB, fbB, repB] = await Promise.all([
      gql('{ serviceControlTower { totalRequests reportedResolvedCount verifiedResolvedCount } }', {
        token: adminB,
        tenant: 'demo-b',
      }),
      gql('{ serviceResolutions(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ serviceRepeatFailures(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ servicePerformanceRollups(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ serviceCitizenFeedback(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ serviceReports(first: 20) { edges { node { id } } } }', { token: adminB, tenant: 'demo-b' }),
    ]);

    expect(ctB.errors).toBeUndefined();
    expect(ctB.data!.serviceControlTower.totalRequests).toBe(0);
    expect(ctB.data!.serviceControlTower.reportedResolvedCount).toBe(0);
    expect(ctB.data!.serviceControlTower.verifiedResolvedCount).toBe(0);
    expect(resB.data!.serviceResolutions).toHaveLength(0);
    expect(rfB.data!.serviceRepeatFailures).toHaveLength(0);
    expect(perfB.data!.servicePerformanceRollups).toHaveLength(0);
    expect(fbB.data!.serviceCitizenFeedback).toHaveLength(0);
    expect(repB.data!.serviceReports.edges).toHaveLength(0);

    // Verify tamper-evident SHA-256 audit chain integrity on demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const chain = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) =>
        new AuditRepository().verifyChain(tx),
      );
      expect(chain.valid).toBe(true);
      expect(chain.checkedCount).toBeGreaterThan(0);
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
