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
 * Phase 5 — Sprint 3 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - Independent M360 Governance module & `governance.indicator_tracking` feature entitlement enforcement
 * - Full declarative calculation & submission lifecycle across all 14 Sprint 3 GraphQL operations:
 *   registerCalculationMethodology (Idempotency-Key replay) -> calculateIndicator (exact decimal.js,
 *   zero-denominator -> not_applicable, missing-data -> insufficient_data, operational read-only extraction)
 *   -> submitPerformanceResult -> reviewPerformanceResult (returned_for_correction -> resubmit ->
 *   departmental_review -> evidence_review) -> maker-checker SoD self-approval block (FORBIDDEN) ->
 *   independent approvePerformanceResult (locked) -> historical immutability rejection on recalculate
 *   (BAD_USER_INPUT) -> authorised restatePerformanceResult (SoD enforced; original approved value
 *   preserved verbatim; effectiveValue reflects restatement) -> performanceScorecard (non-composite)
 *   -> budgetPerformance (C5 verified recoveries vs exposure + §16 disclaimer) -> triggerGovernanceCalculationJob
 * - Zero-duplicate idempotent replay on `importSyntheticGovernanceSprint3`
 * - Strict forced-RLS cross-tenant isolation (`demo-b` sees 0 `demo-a` rows across all 6 tables) + audit hash-chain
 */
describe('Phase 5 Sprint 3 — M360 Governance Calculation Engine, Submissions, Restatements & Budget Performance (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'gov-s3-sub')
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
    key = await makeKey('gov-s3-key');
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
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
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

  it('enforces M360 Governance module & governance.indicator_tracking feature entitlements', async () => {
    const demoBAdmin = await signToken({
      sub: 'gov-s3-demo-b-admin',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const denied = await gql('{ calculationMethodologies(first: 5) { edges { node { id } } } }', {
      token: demoBAdmin,
      tenant: 'demo-b',
    });
    expect(denied.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const platformAdmin = await signToken({
      sub: 'gov-s3-platform-admin',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['platform_admin'] },
      amr: ['otp'],
    });
    const demoAAdmin = await signToken({
      sub: 'gov-s3-demo-a-admin',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    const disable = await gql(
      `mutation {
        setTenantFeatureEntitlement(input: {
          tenantId: "${DEMO_TENANTS[0].id}",
          featureCode: "governance.indicator_tracking",
          enabled: false
        }) { id }
      }`,
      { token: platformAdmin },
    );
    expect(disable.errors).toBeUndefined();

    // Sprint 3 blocked when governance.indicator_tracking disabled
    const blockedS3 = await gql('{ performanceResults(first: 5) { edges { node { id } } } }', {
      token: demoAAdmin,
      tenant: 'demo-a',
    });
    expect(blockedS3.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Sprint 1 strategic planning remains independently accessible
    const sprint1Ok = await gql('{ governanceOverview { totalPlans } }', {
      token: demoAAdmin,
      tenant: 'demo-a',
    });
    expect(sprint1Ok.errors).toBeUndefined();
    expect(sprint1Ok.data?.governanceOverview.totalPlans).toBeGreaterThanOrEqual(1);

    // Re-enable for remaining tests
    const reenable = await gql(
      `mutation {
        setTenantFeatureEntitlement(input: {
          tenantId: "${DEMO_TENANTS[0].id}",
          featureCode: "governance.indicator_tracking",
          enabled: true
        }) { id }
      }`,
      { token: platformAdmin },
    );
    expect(reenable.errors).toBeUndefined();
  });

  it('runs the full declarative calculation, zero-denominator/missing-data guards, review, SoD approval, immutability lock, restatement, scorecard & budget performance flow', async () => {
    const makerAdmin = await signToken({
      sub: 'gov-s3-maker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });
    const reviewer = await signToken({
      sub: 'gov-s3-reviewer',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['otp'],
    });
    const approverAdmin = await signToken({
      sub: 'gov-s3-approver',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // 1. Discover seeded FY2026/27 plan version, indicator versions, and scorecard
    const plansRes = await gql(
      `{
        performancePlans(first: 10) {
          edges { node { id code versions { id versionNumber status } } }
        }
        indicatorDefinitions(first: 20) {
          edges { node { id code versions { id versionNumber } } }
        }
        performanceScorecards { id code allowCompositeScore }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(plansRes.errors).toBeUndefined();
    const planVerId = plansRes.data!.performancePlans.edges[0].node.versions.find(
      (v: any) => v.versionNumber === 1,
    ).id as string;
    const indNodes = plansRes.data!.indicatorDefinitions.edges.map((e: any) => e.node);
    const wtrSlaVerId = indNodes.find((i: any) => i.code === 'KPI-WTR-SLA-01').versions[0].id as string;
    const revBillVerId = indNodes.find((i: any) => i.code === 'KPI-REV-BILL-04').versions[0].id as string;
    const indCntVerId = indNodes.find((i: any) => i.code === 'KPI-IND-CNT-06').versions[0].id as string;
    const scorecardId = plansRes.data!.performanceScorecards[0].id as string;

    // 2. Register declarative methodology + Idempotency-Key replay
    const regMutation = `
      mutation RegisterMeth($input: RegisterCalculationMethodologyInput!) {
        registerCalculationMethodology(input: $input) {
          id code formulaKind sourceKind methodologySha256
          config { metricKey scaleDigits verifiedRecordsOnly }
        }
      }
    `;
    const regVars = {
      input: {
        indicatorVersionId: wtrSlaVerId,
        code: 'METH-INT-Q2-SLA',
        name: 'Integration Test Q2 Water Burst SLA',
        formulaKind: 'percentage',
        sourceKind: 'm360_service',
        config: {
          metricKey: 'service_sla_compliance_pct',
          verifiedRecordsOnly: true,
          excludeGracePeriodRecords: true,
          scaleDigits: 4,
        },
        isSynthetic: true,
      },
    };
    const r1 = await gql(regMutation, {
      token: makerAdmin,
      tenant: 'demo-a',
      idempotencyKey: 'idem-gov-s3-meth-001',
      variables: regVars,
    });
    expect(r1.errors).toBeUndefined();
    const methId = r1.data!.registerCalculationMethodology.id as string;
    expect(r1.data!.registerCalculationMethodology.methodologySha256).toMatch(/^[0-9a-f]{64}$/);

    const r2 = await gql(regMutation, {
      token: makerAdmin,
      tenant: 'demo-a',
      idempotencyKey: 'idem-gov-s3-meth-001',
      variables: regVars,
    });
    expect(r2.errors).toBeUndefined();
    expect(r2.data!.registerCalculationMethodology.id).toBe(methId);

    // 3. Calculate Q2 indicator (340/400 = 85.0000% >= 82.5000% target => achieved)
    const calcQ2 = await gql(
      `mutation {
        calculateIndicator(input: {
          performancePlanVersionId: "${planVerId}",
          indicatorVersionId: "${wtrSlaVerId}",
          calculationMethodologyId: "${methId}",
          reportingPeriodCode: "Q2",
          periodStart: "2026-10-01",
          periodEnd: "2026-12-31",
          suppliedNumerator: "340",
          suppliedDenominator: "400",
          isSynthetic: true
        }) {
          execution { id executionRef computedValue outcome varianceValue isZeroDenominator reproducibilitySha256 }
          result { id resultValue effectiveValue outcome isLocked isRestated submission { id status } }
        }
      }`,
      { token: makerAdmin, tenant: 'demo-a', idempotencyKey: 'idem-gov-s3-calc-q2' },
    );
    expect(calcQ2.errors).toBeUndefined();
    expect(calcQ2.data!.calculateIndicator.execution.computedValue).toBe('85');
    expect(calcQ2.data!.calculateIndicator.execution.outcome).toBe('achieved');
    expect(calcQ2.data!.calculateIndicator.execution.isZeroDenominator).toBe(false);
    const resultId = calcQ2.data!.calculateIndicator.result.id as string;

    // 4. Zero-denominator guard on Q2 KPI-REV-BILL-04 -> null value, not_applicable
    const calcZero = await gql(
      `mutation {
        calculateIndicator(input: {
          performancePlanVersionId: "${planVerId}",
          indicatorVersionId: "${revBillVerId}",
          reportingPeriodCode: "Q2",
          periodStart: "2026-10-01",
          periodEnd: "2026-12-31",
          suppliedNumerator: "0",
          suppliedDenominator: "0",
          isSynthetic: true
        }) {
          execution { computedValue outcome isZeroDenominator dataQualityWarnings }
        }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(calcZero.errors).toBeUndefined();
    expect(calcZero.data!.calculateIndicator.execution.computedValue).toBeNull();
    expect(calcZero.data!.calculateIndicator.execution.isZeroDenominator).toBe(true);
    expect(calcZero.data!.calculateIndicator.execution.outcome).toBe('not_applicable');

    // 5. Missing-data guard on Q2 KPI-IND-CNT-06 -> null value, insufficient_data (NEVER 0)
    const calcMissing = await gql(
      `mutation {
        calculateIndicator(input: {
          performancePlanVersionId: "${planVerId}",
          indicatorVersionId: "${indCntVerId}",
          reportingPeriodCode: "Q2",
          periodStart: "2026-10-01",
          periodEnd: "2026-12-31",
          sourceMode: authorised_import,
          isSynthetic: true
        }) {
          execution { computedValue outcome isZeroDenominator }
        }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(calcMissing.errors).toBeUndefined();
    expect(calcMissing.data!.calculateIndicator.execution.computedValue).toBeNull();
    expect(calcMissing.data!.calculateIndicator.execution.outcome).toBe('insufficient_data');

    // 6. Submit Q2 result -> return for correction -> resubmit -> departmental_review -> evidence_review
    const sub1 = await gql(
      `mutation {
        submitPerformanceResult(input: {
          indicatorResultId: "${resultId}",
          narrativeSummary: "Q2 water burst SLA compiled from operational work orders.",
          isSynthetic: true
        }) { id status submittedBy }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(sub1.errors).toBeUndefined();
    const submissionId = sub1.data!.submitPerformanceResult.id as string;
    expect(sub1.data!.submitPerformanceResult.status).toBe('submitted');

    const revReturn = await gql(
      `mutation {
        reviewPerformanceResult(input: {
          submissionId: "${submissionId}",
          reviewStage: "departmental_review",
          decision: returned_for_correction,
          reviewComment: "Attach bulk outage exclusion memo before approval."
        }) { id status reviews { decision reviewStage } }
      }`,
      { token: reviewer, tenant: 'demo-a' },
    );
    expect(revReturn.errors).toBeUndefined();
    expect(revReturn.data!.reviewPerformanceResult.status).toBe('returned_for_correction');

    const resub = await gql(
      `mutation {
        submitPerformanceResult(input: {
          indicatorResultId: "${resultId}",
          narrativeSummary: "Resubmitted with formal bulk outage exclusion memo attached.",
          isSynthetic: true
        }) { id status }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(resub.errors).toBeUndefined();
    expect(resub.data!.submitPerformanceResult.status).toBe('submitted');

    const revDept = await gql(
      `mutation {
        reviewPerformanceResult(input: {
          submissionId: "${submissionId}",
          reviewStage: "departmental_review",
          decision: approved_for_next_stage,
          reviewComment: "Departmental counts verified."
        }) { id status }
      }`,
      { token: reviewer, tenant: 'demo-a' },
    );
    expect(revDept.errors).toBeUndefined();
    expect(revDept.data!.reviewPerformanceResult.status).toBe('departmental_review');

    const revEvid = await gql(
      `mutation {
        reviewPerformanceResult(input: {
          submissionId: "${submissionId}",
          reviewStage: "evidence_review",
          decision: approved_for_next_stage,
          reviewComment: "Supporting work order logs verified."
        }) { id status }
      }`,
      { token: reviewer, tenant: 'demo-a' },
    );
    expect(revEvid.errors).toBeUndefined();
    expect(revEvid.data!.reviewPerformanceResult.status).toBe('evidence_review');

    // 7. Dual-layer Maker-Checker SoD blocks self-approval
    const selfApprove = await gql(
      `mutation {
        approvePerformanceResult(input: {
          submissionId: "${submissionId}",
          approvalComment: "Self-approval attempt must be blocked"
        }) { id }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(selfApprove.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 8. Independent approval locks the IndicatorResult
    const approved = await gql(
      `mutation {
        approvePerformanceResult(input: {
          submissionId: "${submissionId}",
          approvalComment: "Independently verified and locked for Q2 reporting.",
          lockImmediately: true
        }) { id status isLocked approvedBy }
      }`,
      { token: approverAdmin, tenant: 'demo-a' },
    );
    expect(approved.errors).toBeUndefined();
    expect(approved.data!.approvePerformanceResult.status).toBe('locked');
    expect(approved.data!.approvePerformanceResult.isLocked).toBe(true);

    // 9. Historical immutability: silently recalculating a locked result fails with BAD_USER_INPUT
    const silentOverwrite = await gql(
      `mutation {
        calculateIndicator(input: {
          performancePlanVersionId: "${planVerId}",
          indicatorVersionId: "${wtrSlaVerId}",
          reportingPeriodCode: "Q2",
          periodStart: "2026-10-01",
          periodEnd: "2026-12-31",
          suppliedNumerator: "300",
          suppliedDenominator: "400",
          isSynthetic: true
        }) { execution { id } }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(silentOverwrite.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 10. Authorised Restatement: SoD blocks approver==requester, then succeeds with independent requester,
    // preserving original approved value verbatim while exposing effectiveValue
    const selfRestate = await gql(
      `mutation {
        restatePerformanceResult(input: {
          submissionId: "${submissionId}",
          revisedValue: "84.0000",
          restatementReason: "Self-authorised restatement must be blocked",
          supportingEvidenceRef: "IA-MEMO-99",
          requestedBy: "gov-s3-approver"
        }) { adjustment { id } }
      }`,
      { token: approverAdmin, tenant: 'demo-a' },
    );
    expect(selfRestate.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const restated = await gql(
      `mutation {
        restatePerformanceResult(input: {
          submissionId: "${submissionId}",
          revisedValue: "84.0000",
          restatementReason: "Post-approval internal audit verified 4 duplicate ticket timestamps.",
          supportingEvidenceRef: "IA-MEMO-Q2-2026",
          requestedBy: "gov-s3-maker"
        }) {
          submission { id status originalResultValue effectiveResultValue effectiveOutcome }
          adjustment { id originalValue revisedValue originalOutcome revisedOutcome adjustmentSha256 }
        }
      }`,
      { token: approverAdmin, tenant: 'demo-a', idempotencyKey: 'idem-gov-s3-restate-01' },
    );
    expect(restated.errors).toBeUndefined();
    expect(restated.data!.restatePerformanceResult.submission.status).toBe('restated');
    expect(restated.data!.restatePerformanceResult.submission.originalResultValue).toBe('85');
    expect(restated.data!.restatePerformanceResult.submission.effectiveResultValue).toBe('84');
    expect(restated.data!.restatePerformanceResult.adjustment.originalValue).toBe('85');
    expect(restated.data!.restatePerformanceResult.adjustment.revisedValue).toBe('84');
    expect(restated.data!.restatePerformanceResult.adjustment.adjustmentSha256).toMatch(/^[0-9a-f]{64}$/);

    // 11. Organisational Scorecard Evaluation (no arbitrary composite score)
    const scRes = await gql(
      `{
        performanceScorecard(scorecardId: "${scorecardId}", reportingPeriodCode: "FY2026/27") {
          scorecardId totalIndicators achievedCount notAchievedCount insufficientDataCount
          notApplicableCount compositeScorePct compositeScoreNotice
          rows { indicatorCode outcome isZeroDenominator isRestated }
        }
      }`,
      { token: reviewer, tenant: 'demo-a' },
    );
    expect(scRes.errors).toBeUndefined();
    expect(scRes.data!.performanceScorecard.totalIndicators).toBeGreaterThanOrEqual(4);
    expect(scRes.data!.performanceScorecard.compositeScorePct).toBeNull();
    expect(scRes.data!.performanceScorecard.notApplicableCount).toBeGreaterThanOrEqual(1);
    expect(scRes.data!.performanceScorecard.insufficientDataCount).toBeGreaterThanOrEqual(1);

    // 12. Budget Performance Alignment (C5 separation + §16 disclaimer)
    const budgetRes = await gql(
      `{
        budgetPerformance(financialYearEnd: 2027) {
          financialYearLabel accountingBasis dataProvenanceLabel
          programmeIndicativeBudgetTotalZar sdbipTargetAllocatedBudgetTotalZar
          verifiedRevenueRecoveriesZar unverifiedRevenueExposureZar
          programmeLines { programmeCode indicativeBudgetZar targetAllocatedZar }
          outcomeDisclaimer
        }
      }`,
      { token: reviewer, tenant: 'demo-a' },
    );
    expect(budgetRes.errors).toBeUndefined();
    expect(budgetRes.data!.budgetPerformance.financialYearLabel).toBe('FY2026/27');
    expect(Number(budgetRes.data!.budgetPerformance.programmeIndicativeBudgetTotalZar)).toBeGreaterThan(0);
    expect(Number(budgetRes.data!.budgetPerformance.verifiedRevenueRecoveriesZar)).toBeGreaterThan(0);
    expect(budgetRes.data!.budgetPerformance.outcomeDisclaimer).toContain('Phase 5 §16');

    // 13. Transactional outbox job trigger
    const jobRes = await gql(
      `mutation {
        triggerGovernanceCalculationJob(input: {
          performancePlanVersionId: "${planVerId}",
          indicatorVersionId: "${wtrSlaVerId}",
          reportingPeriodCode: "Q3",
          periodStart: "2027-01-01",
          periodEnd: "2027-03-31",
          isSynthetic: true
        }) { queued outboxEventId reportingPeriodCode }
      }`,
      { token: makerAdmin, tenant: 'demo-a', idempotencyKey: 'idem-gov-s3-job-q3' },
    );
    expect(jobRes.errors).toBeUndefined();
    expect(jobRes.data!.triggerGovernanceCalculationJob.queued).toBe(true);
    expect(jobRes.data!.triggerGovernanceCalculationJob.outboxEventId).toBeTruthy();
  });

  it('enforces idempotent synthetic replay, forced-RLS tenant isolation across all 6 Sprint 3 tables, and intact SHA-256 audit chain', async () => {
    const demoAAdmin = await signToken({
      sub: 'gov-s3-replay-admin',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['otp'],
    });

    // Idempotent replay creates 0 duplicates
    const replay = await gql(
      `mutation {
        importSyntheticGovernanceSprint3(input: { metroCode: "NMA" }) {
          metroCode methodologiesImported executionsImported resultsImported
          submissionsImported reviewsImported adjustmentsImported skippedExisting
        }
      }`,
      { token: demoAAdmin, tenant: 'demo-a' },
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data!.importSyntheticGovernanceSprint3.methodologiesImported).toBe(0);
    expect(replay.data!.importSyntheticGovernanceSprint3.resultsImported).toBe(0);
    expect(replay.data!.importSyntheticGovernanceSprint3.skippedExisting).toBeGreaterThanOrEqual(20);

    // Forced-RLS cross-tenant check: demo-b sees 0 demo-a rows across all 6 new tables
    const tenantClient = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 2 });
    try {
      const demoBCounts = await withTenant(tenantClient, DEMO_TENANTS[1].id, async (tx) => {
        const [meths, execs, res, subs, revs, adjs] = await Promise.all([
          tx.db.calculationMethodology.count(),
          tx.db.calculationExecution.count(),
          tx.db.indicatorResult.count(),
          tx.db.performanceSubmission.count(),
          tx.db.performanceReview.count(),
          tx.db.performanceAdjustment.count(),
        ]);
        return { meths, execs, res, subs, revs, adjs };
      });
      expect(demoBCounts).toEqual({ meths: 0, execs: 0, res: 0, subs: 0, revs: 0, adjs: 0 });

      const auditRepo = new AuditRepository();
      const chain = await withTenant(tenantClient, DEMO_TENANTS[0].id, (tx) => auditRepo.verifyChain(tx));
      expect(chain.valid).toBe(true);
      expect(chain.checkedCount).toBeGreaterThan(0);
    } finally {
      await tenantClient.$disconnect();
    }
  });
});
