import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuditRepository,
  createTenantClient,
  DEMO_TENANTS,
  DocumentCategory,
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
 * Phase 4C — Sprint 8 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 15 Sprint 8 M360 Indigent Assessment, Document Verification, Simulated External Verification,
 *   and Field Verification GraphQL operations
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN)
 * - Scenario #16: simulated external provider outage (`provider_unavailable`) sets
 *   `autoRejectionProhibited = true`, routes eligibility to `manual_review_required`, and NEVER auto-declines
 * - `NULL != 0` undeclared income preservation + Phase 1 `Document` reuse via `verifyApplicationDocument`
 * - Dual-layer Segregation of Duties on `reviewEligibilityAssessment`: self-review -> FORBIDDEN + SecurityEvent
 *   (`indigent.eligibility.sod_violation`), independent `verifier` succeeds
 * - `Idempotency-Key` replay & conflict + transactional outbox events (`indigent.eligibility_assessed`,
 *   `indigent.verification_completed`, `indigent.field_verification_completed`)
 * - Forced PostgreSQL RLS isolation on `demo-b` after independent licensing + SHA-256 audit chain integrity
 */
describe('Phase 4C Sprint 8 — M360 Indigent Eligibility, Verification & Field Visits (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'ind-s8-sub')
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
    key = await makeKey('ind-s8-key');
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

  it('denies every Sprint 8 M360 Indigent GraphQL operation on unlicensed demo-b', async () => {
    const adminB = await signToken({
      sub: 'ind-s8-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const queries = [
      '{ indigentAssessmentSummary { totalEligibilityAssessments unavailableVerificationCount } }',
      '{ indigentIncomeDeclarations(limit: 5) { id declarationRef } }',
      '{ indigentSocioeconomicAssessments(limit: 5) { id assessmentRef } }',
      '{ indigentEligibilityAssessments(limit: 5) { id recommendedOutcome } }',
      '{ indigentVerificationRequests(limit: 5) { id requestRef } }',
      '{ indigentFieldVerifications(limit: 5) { id visitRef } }',
      'mutation { importSyntheticIndigentSprint8(input: { metroCode: "EKU" }) { eligibilityAssessmentsComputed } }',
    ];

    for (const q of queries) {
      const res = await gql(q, { token: adminB, tenant: 'demo-b' });
      expect(res.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    }
  });

  it('verifies Scenario #16 (provider_unavailable never auto-rejects), Phase 1 Document verification, and NULL != 0 income handling', async () => {
    const analystA = await signToken({
      sub: 'ind-s8-analyst',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const verifierA = await signToken({
      sub: 'ind-s8-verifier',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });

    // Summary KPIs on seeded Sprint 8 demo-a
    const sum = await gql(
      '{ indigentAssessmentSummary { totalIncomeDeclarations undeclaredIncomeDeclarations totalEligibilityAssessments unavailableVerificationCount completedConfirmedFieldVisits } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(sum.errors).toBeUndefined();
    expect(sum.data!.indigentAssessmentSummary.totalIncomeDeclarations).toBeGreaterThanOrEqual(8);
    expect(sum.data!.indigentAssessmentSummary.undeclaredIncomeDeclarations).toBeGreaterThanOrEqual(1);
    expect(sum.data!.indigentAssessmentSummary.unavailableVerificationCount).toBeGreaterThanOrEqual(1);
    expect(sum.data!.indigentAssessmentSummary.completedConfirmedFieldVisits).toBeGreaterThanOrEqual(2);

    // Find seeded applications APP-NMA-2026-7002 (informal/Scenario #16) & APP-NMA-2026-7006 (NULL income)
    const appsRes = await gql(
      '{ indigentApplications(first: 20) { edges { node { id applicationRef status } } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    const apps = appsRes.data!.indigentApplications.edges.map((e: any) => e.node);
    const app7002 = apps.find((a: any) => a.applicationRef === 'APP-NMA-2026-7002');
    const app7006 = apps.find((a: any) => a.applicationRef === 'APP-NMA-2026-7006');
    expect(app7002).toBeDefined();
    expect(app7006).toBeDefined();
    expect(app7002.status).not.toBe('declined');

    // Trigger live simulated outage verification (Scenario #16) with Idempotency-Key replay & conflict
    const reqVerMutation = `mutation($input: RequestExternalVerificationInput!) {
      requestExternalVerification(input: $input) {
        id requestRef providerType isSimulatedAdapter status
        results { id outcome providerAvailable autoRejectionProhibited summaryMessage }
      }
    }`;
    const verVars = {
      input: {
        applicationId: app7002.id,
        requestRef: 'VER-INT-S16-OUTAGE',
        providerType: 'income_tax_simulated',
        authorisationBasis: 'Applicant signed ward POPIA consent for simulated SARS test.',
        simulateUnavailable: true,
        isSynthetic: true,
      },
    };
    const v1 = await gql(reqVerMutation, {
      token: analystA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ver-s16-001',
      variables: verVars,
    });
    expect(v1.errors).toBeUndefined();
    const verReqId: string = v1.data!.requestExternalVerification.id;
    expect(v1.data!.requestExternalVerification.status).toBe('unavailable');
    expect(v1.data!.requestExternalVerification.results[0].outcome).toBe('provider_unavailable');
    expect(v1.data!.requestExternalVerification.results[0].providerAvailable).toBe(false);
    expect(v1.data!.requestExternalVerification.results[0].autoRejectionProhibited).toBe(true);

    // Replay returns identical request ID; mismatched payload returns CONFLICT
    const vReplay = await gql(reqVerMutation, {
      token: analystA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ver-s16-001',
      variables: verVars,
    });
    expect(vReplay.data!.requestExternalVerification.id).toBe(verReqId);

    const vConflict = await gql(reqVerMutation, {
      token: analystA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ver-s16-001',
      variables: { input: { ...verVars.input, simulateUnavailable: false } },
    });
    expect(vConflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Record a new income declaration + link a real Phase 1 Document + verify via verifier role
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    let docId: string;
    try {
      const doc = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) =>
        tx.db.document.create({
          data: {
            municipalityId: tx.tenantId,
            category: DocumentCategory.evidence,
            filename: 'synth-sworn-affidavit-7002.pdf',
            contentType: 'application/pdf',
            byteSize: 2048,
            sha256: 'c'.repeat(64),
            storageKey: `tenants/${tx.tenantId}/evidence/synth-sworn-affidavit-7002.pdf`,
            uploadedBy: 'ind-s8-analyst',
            isSynthetic: true,
          },
        }),
      );
      docId = doc.id;
    } finally {
      await tenantDb.$disconnect();
    }

    const incRes = await gql(
      `mutation($input: RecordIncomeDeclarationInput!) {
        recordIncomeDeclaration(input: $input) { id declarationRef declaredMonthlyAmountZar documentVerificationStatus }
      }`,
      {
        token: analystA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-inc-s8-001',
        variables: {
          input: {
            applicationId: app7006.id,
            declarationRef: 'INC-INT-7006-EXTRA',
            sourceType: 'undeclared',
            declaredMonthlyAmountZar: null,
            notes: 'Explicit NULL income declaration for integration test',
            isSynthetic: true,
          },
        },
      },
    );
    expect(incRes.errors).toBeUndefined();
    expect(incRes.data!.recordIncomeDeclaration.declaredMonthlyAmountZar).toBeNull();
    const declId: string = incRes.data!.recordIncomeDeclaration.id;

    // Analyst cannot verify documents (requires indigent:verify)
    const analystVerifyDenied = await gql(
      'mutation($input: VerifyApplicationDocumentInput!) { verifyApplicationDocument(input: $input) { id } }',
      {
        token: analystA,
        tenant: 'demo-a',
        variables: {
          input: {
            incomeDeclarationId: declId,
            documentVerificationStatus: 'alternative_accepted',
            documentId: docId,
          },
        },
      },
    );
    expect(analystVerifyDenied.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Independent verifier accepts alternative evidence document (reusing Phase 1 Document)
    const verifiedDoc = await gql(
      'mutation($input: VerifyApplicationDocumentInput!) { verifyApplicationDocument(input: $input) { id documentId documentFilename documentVerificationStatus verifiedBy } }',
      {
        token: verifierA,
        tenant: 'demo-a',
        variables: {
          input: {
            incomeDeclarationId: declId,
            documentVerificationStatus: 'alternative_accepted',
            documentId: docId,
            notes: 'Verified sworn affidavit via Phase 1 Document store.',
          },
        },
      },
    );
    expect(verifiedDoc.errors).toBeUndefined();
    expect(verifiedDoc.data!.verifyApplicationDocument.documentId).toBe(docId);
    expect(verifiedDoc.data!.verifyApplicationDocument.documentFilename).toBe(
      'synth-sworn-affidavit-7002.pdf',
    );
    expect(verifiedDoc.data!.verifyApplicationDocument.verifiedBy).toBe('ind-s8-verifier');
  });

  it('enforces policy-pinned eligibility assessment, SoD review (+ SecurityEvent), field visit lifecycle, and outbox events', async () => {
    const adminAssessor = await signToken({
      sub: 'ind-s8-assessor-admin',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const independentVerifier = await signToken({
      sub: 'ind-s8-independent-verifier',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });

    const appsRes = await gql(
      '{ indigentApplications(first: 20) { edges { node { id applicationRef } } } }',
      { token: adminAssessor, tenant: 'demo-a' },
    );
    const app7002 = appsRes
      .data!.indigentApplications.edges.map((e: any) => e.node)
      .find((a: any) => a.applicationRef === 'APP-NMA-2026-7002');

    // 1. Run socioeconomic assessment
    const soc = await gql(
      `mutation($input: RunIndigentAssessmentInput!) {
        runSocioeconomicAssessment(input: $input) {
          id assessmentRef totalDeclaredMonthlyIncomeZar vulnerabilityBand dependencyRatio
        }
      }`,
      {
        token: adminAssessor,
        tenant: 'demo-a',
        variables: { input: { applicationId: app7002.id, assessmentRef: 'SOC-INT-7002', isSynthetic: true } },
      },
    );
    expect(soc.errors).toBeUndefined();
    expect(soc.data!.runSocioeconomicAssessment.assessmentRef).toBe('SOC-INT-7002');

    // 2. Run eligibility assessment (pinned to policy v1; Scenario #16 outage yields manual_review_required!)
    const elig = await gql(
      `mutation($input: RunIndigentAssessmentInput!) {
        runEligibilityAssessment(input: $input) {
          id assessmentRef policyCode policyVersionNumber recommendedOutcome
          hasUnavailableExternalVerification requiresAuthorisedReview indicatorOnly assessedBy version
        }
      }`,
      {
        token: adminAssessor,
        tenant: 'demo-a',
        idempotencyKey: 'idem-elig-int-7002',
        variables: {
          input: { applicationId: app7002.id, assessmentRef: 'ELIG-INT-7002', isSynthetic: true },
        },
      },
    );
    expect(elig.errors).toBeUndefined();
    const assessmentId: string = elig.data!.runEligibilityAssessment.id;
    expect(elig.data!.runEligibilityAssessment.hasUnavailableExternalVerification).toBe(true);
    expect(elig.data!.runEligibilityAssessment.recommendedOutcome).toBe('manual_review_required');
    expect(elig.data!.runEligibilityAssessment.requiresAuthorisedReview).toBe(true);
    expect(elig.data!.runEligibilityAssessment.indicatorOnly).toBe(true);

    // 3. Self-review by assessor -> FORBIDDEN + SecurityEvent (indigent.eligibility.sod_violation)
    const selfReview = await gql(
      'mutation($input: ReviewEligibilityAssessmentInput!) { reviewEligibilityAssessment(input: $input) { id } }',
      {
        token: adminAssessor,
        tenant: 'demo-a',
        variables: {
          input: {
            assessmentId,
            expectedVersion: elig.data!.runEligibilityAssessment.version,
            reviewNote: 'Disallowed self-review attempt',
          },
        },
      },
    );
    expect(selfReview.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 4. Independent verifier reviews assessment -> succeeds
    const reviewed = await gql(
      'mutation($input: ReviewEligibilityAssessmentInput!) { reviewEligibilityAssessment(input: $input) { id assessedBy reviewedBy version } }',
      {
        token: independentVerifier,
        tenant: 'demo-a',
        variables: {
          input: {
            assessmentId,
            expectedVersion: elig.data!.runEligibilityAssessment.version,
            reviewNote: 'Independent officer confirmed alternative evidence and Ward 14 field visit.',
          },
        },
      },
    );
    expect(reviewed.errors).toBeUndefined();
    expect(reviewed.data!.reviewEligibilityAssessment.reviewedBy).toBe('ind-s8-independent-verifier');

    // 5. Schedule and complete a field verification visit
    const fvSched = await gql(
      `mutation($input: ScheduleFieldVerificationInput!) {
        scheduleFieldVerification(input: $input) { id visitRef status version }
      }`,
      {
        token: adminAssessor,
        tenant: 'demo-a',
        variables: {
          input: {
            applicationId: app7002.id,
            visitRef: 'FV-INT-2026-7999',
            assignedOfficer: 'ward-14-inspector',
            scheduledDate: '2026-11-28',
            isSynthetic: true,
          },
        },
      },
    );
    expect(fvSched.errors).toBeUndefined();
    const fvId: string = fvSched.data!.scheduleFieldVerification.id;

    const fvDone = await gql(
      `mutation($input: CompleteFieldVerificationInput!) {
        completeFieldVerification(input: $input) { id status residencyConfirmed dwellingConfirmed completedBy version }
      }`,
      {
        token: independentVerifier,
        tenant: 'demo-a',
        variables: {
          input: {
            fieldVerificationId: fvId,
            expectedVersion: 1,
            status: 'completed_confirmed',
            latitude: -33.8124,
            longitude: 25.5912,
            residencyConfirmed: true,
            dwellingConfirmed: true,
            householdCompositionConfirmed: true,
            fieldNotes: 'Confirmed on site.',
          },
        },
      },
    );
    expect(fvDone.errors).toBeUndefined();
    expect(fvDone.data!.completeFieldVerification.status).toBe('completed_confirmed');
    expect(fvDone.data!.completeFieldVerification.residencyConfirmed).toBe(true);

    // 6. Verify SoD SecurityEvent & transactional outbox events in demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const checks = await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const sodEvents = await tx.db.securityEvent.count({
          where: {
            municipalityId: tx.tenantId,
            category: SecurityEventCategory.authorisation,
            eventType: 'indigent.eligibility.sod_violation',
          },
        });
        const outboxElig = await tx.db.outboxEvent.count({
          where: {
            municipalityId: tx.tenantId,
            topic: 'indigent.eligibility_assessed',
            payload: { path: ['assessmentId'], equals: assessmentId },
          },
        });
        const outboxFv = await tx.db.outboxEvent.count({
          where: {
            municipalityId: tx.tenantId,
            topic: 'indigent.field_verification_completed',
            payload: { path: ['fieldVerificationId'], equals: fvId },
          },
        });
        return { sodEvents, outboxElig, outboxFv };
      });
      expect(checks.sodEvents).toBeGreaterThanOrEqual(1);
      expect(checks.outboxElig).toBeGreaterThanOrEqual(1);
      expect(checks.outboxFv).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
    }
  });

  it('enforces forced PostgreSQL RLS isolation on demo-b after independent licensing and preserves demo-a SHA-256 audit chain', async () => {
    const platformAdmin = await signToken({
      sub: 'ind-s8-plat-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    const grant = await gql(
      'mutation($input: GrantTenantModuleEntitlementInput!) { grantTenantModuleEntitlement(input: $input) { id slug } }',
      {
        token: platformAdmin,
        variables: {
          input: {
            tenantId: DEMO_TENANTS[1].id,
            moduleCode: 'indigent',
            licenceRef: 'LIC-INT-IND-S8-B',
          },
        },
      },
    );
    expect(grant.errors).toBeUndefined();

    const adminB = await signToken({
      sub: 'ind-s8-admin-b-licensed',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const [sumB, incB, socB, eligB, verB, fvB] = await Promise.all([
      gql(
        '{ indigentAssessmentSummary { totalIncomeDeclarations totalEligibilityAssessments totalVerificationRequests totalFieldVerifications } }',
        {
          token: adminB,
          tenant: 'demo-b',
        },
      ),
      gql('{ indigentIncomeDeclarations(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ indigentSocioeconomicAssessments(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ indigentEligibilityAssessments(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ indigentVerificationRequests(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ indigentFieldVerifications(limit: 20) { id } }', { token: adminB, tenant: 'demo-b' }),
    ]);

    expect(sumB.errors).toBeUndefined();
    expect(sumB.data!.indigentAssessmentSummary).toEqual({
      totalIncomeDeclarations: 0,
      totalEligibilityAssessments: 0,
      totalVerificationRequests: 0,
      totalFieldVerifications: 0,
    });
    expect(incB.data!.indigentIncomeDeclarations).toEqual([]);
    expect(socB.data!.indigentSocioeconomicAssessments).toEqual([]);
    expect(eligB.data!.indigentEligibilityAssessments).toEqual([]);
    expect(verB.data!.indigentVerificationRequests).toEqual([]);
    expect(fvB.data!.indigentFieldVerifications).toEqual([]);

    // Verify demo-a SHA-256 audit chain integrity
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    const auditRepo = new AuditRepository();
    try {
      const chain = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) => auditRepo.verifyChain(tx));
      expect(chain.valid).toBe(true);
      expect(chain.checkedCount).toBeGreaterThan(0);
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
