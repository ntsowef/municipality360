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
 * Phase 5 — Sprint 2 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - Independent M360 Governance module & `governance.indicator_tracking` feature entitlement enforcement
 *   (demo-b unlicensed -> FORBIDDEN; disabling `governance.indicator_tracking` blocks Sprint 2 while Sprint 1 stays accessible)
 * - Full SDBIP & Performance Indicator lifecycle across all 16 Sprint 2 GraphQL operations:
 *   createPerformancePlan (with Idempotency-Key replay) -> createIndicatorDefinition (higher_is_better, lower_is_better,
 *   threshold_range, milestone) -> configureIndicatorBaseline -> configureIndicatorTarget -> upsertScorecard
 *   (blocks arbitrary composite score without approved compositeMethodologyRef) -> submitPerformancePlanVersion
 *   -> maker-checker SoD self-approval block (FORBIDDEN) -> independent approval -> immutability of approved version
 *   (target edits rejected with BAD_USER_INPUT) -> createPerformancePlanVersion v2 cloning targets -> PostgreSQL btree_gist
 *   non-overlap exclusion rejects overlap (CONFLICT when supersedePriorApproved=false) -> clean v2 approval preserves
 *   v1 historically as superseded
 * - Indicator methodology version `btree_gist` non-overlap check (`ind_ver_active_no_overlap`)
 * - Zero-duplicate idempotent replay on `importSyntheticSdbipBaseline`
 * - Strict forced-RLS cross-tenant isolation (`demo-b` sees 0 `demo-a` records) + SHA-256 audit hash-chain integrity
 */
describe('Phase 5 Sprint 2 — M360 Governance SDBIP, Indicators, Baselines, Targets & Scorecards (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'gov-s2-sub')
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
    key = await makeKey('gov-s2-key');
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
    const adminA = await signToken({
      sub: 'admin-a-s2-ent',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'admin-b-s2-ent',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const researchA = await signToken({
      sub: 'rv-a-s2-ent',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['pwd', 'otp'],
    });
    const platformToken = await signToken({
      sub: 'plat-s2-ent',
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. demo-b is not licensed for governance -> FORBIDDEN
    const deniedB = await gql('{ governanceSdbipOverview { totalPerformancePlans } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(deniedB.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 2. research_viewer lacks governance:read -> FORBIDDEN
    const deniedRole = await gql('{ governanceSdbipOverview { totalPerformancePlans } }', {
      token: researchA,
      tenant: 'demo-a',
    });
    expect(deniedRole.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 3. Disabling governance.indicator_tracking blocks Sprint 2 while Sprint 1 strategic planning remains accessible
    const disableFeat = await gql(
      `mutation { setTenantFeatureEntitlement(input: { tenantId: "${DEMO_TENANTS[0].id}", featureCode: "governance.indicator_tracking", enabled: false }) { id } }`,
      { token: platformToken },
    );
    expect(disableFeat.errors).toBeUndefined();

    const blockedS2 = await gql('{ governanceSdbipOverview { totalPerformancePlans } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(blockedS2.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const stillAllowedS1 = await gql('{ governanceOverview { totalPlans } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(stillAllowedS1.errors).toBeUndefined();

    // Re-enable feature for remaining tests
    const enableFeat = await gql(
      `mutation { setTenantFeatureEntitlement(input: { tenantId: "${DEMO_TENANTS[0].id}", featureCode: "governance.indicator_tracking", enabled: true }) { id } }`,
      { token: platformToken },
    );
    expect(enableFeat.errors).toBeUndefined();
  });

  it('executes full SDBIP, versioned indicator, baseline, target, scorecard, maker-checker SoD & btree_gist lifecycle', async () => {
    const analystMaker = await signToken({
      sub: 'sdbip-maker-analyst',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminSameAsMaker = await signToken({
      sub: 'sdbip-maker-analyst',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminChecker = await signToken({
      sub: 'sdbip-checker-mayor',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Seeded synthetic Sprint 2 baseline is immediately visible on demo-a
    const overview = await gql(
      '{ governanceSdbipOverview { totalPerformancePlans approvedPlanVersions draftPlanVersions totalIndicators activeIndicators totalIndicatorVersions totalBaselines totalTargets totalScorecards totalAllocatedTargetBudgetZar hasSyntheticData isDemonstrationBaseline } }',
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(overview.errors).toBeUndefined();
    expect(overview.data!.governanceSdbipOverview.totalPerformancePlans).toBeGreaterThanOrEqual(1);
    expect(overview.data!.governanceSdbipOverview.totalIndicators).toBeGreaterThanOrEqual(8);
    expect(overview.data!.governanceSdbipOverview.totalScorecards).toBeGreaterThanOrEqual(2);
    expect(overview.data!.governanceSdbipOverview.hasSyntheticData).toBe(true);

    // 2. Create FY2027/28 SDBIP with Idempotency-Key (and verify replay returns identical ID)
    const createPlanQuery = `mutation {
      createPerformancePlan(input: {
        code: "SDBIP-TEST-FY2027-28"
        name: "Synthetic Municipal SDBIP FY2027/28 (Integration Test)"
        planScope: municipal_sdbip
        financialYearEnd: 2028
        ownerOrgUnitCode: "FIN-DEPT"
        responsibleDepartment: "Office of the Municipal Manager — PMS"
        initialVersionTitle: "Original Draft SDBIP FY2027/28"
        effectiveFrom: "2027-07-01"
        effectiveTo: "2028-06-30"
        isDemonstrationPlan: true
        isSynthetic: true
      }) {
        id code financialYearEnd financialYearLabel ownerOrgUnitCode
        versions { id versionNumber status snapshotSha256 effectiveFrom effectiveTo }
      }
    }`;
    const planRes = await gql(createPlanQuery, {
      token: analystMaker,
      tenant: 'demo-a',
      idempotencyKey: 'sdbip-create-plan-key-1',
    });
    expect(planRes.errors).toBeUndefined();
    const planId = planRes.data!.createPerformancePlan.id as string;
    const v1Id = planRes.data!.createPerformancePlan.versions[0].id as string;
    expect(planRes.data!.createPerformancePlan.financialYearLabel).toBe('FY2027/28');
    expect(planRes.data!.createPerformancePlan.versions[0].status).toBe('draft');
    expect(planRes.data!.createPerformancePlan.versions[0].snapshotSha256).toMatch(/^[0-9a-f]{64}$/);

    const planReplay = await gql(createPlanQuery, {
      token: analystMaker,
      tenant: 'demo-a',
      idempotencyKey: 'sdbip-create-plan-key-1',
    });
    expect(planReplay.errors).toBeUndefined();
    expect(planReplay.data!.createPerformancePlan.id).toBe(planId);

    // 3. Create versioned indicators covering threshold_range and lower_is_better
    const indRes = await gql(
      `mutation {
        createIndicatorDefinition(input: {
          code: "KPI-TEST-BAND-01"
          name: "Capital Spend Band Indicator (Demo Test)"
          ownerOrgUnitCode: "FIN-DEPT"
          responsibleDepartment: "Budget & Treasury"
          measurementType: percentage
          targetDirection: threshold_range
          reportingFrequency: quarterly
          aggregationMethod: latest
          unitOfMeasure: "%"
          calculationMethodology: "(YTD Capex / Adjusted Capex Budget) * 100. Returns not_applicable if denominator = 0."
          numeratorDefinition: "YTD Actual Capital Expenditure"
          denominatorDefinition: "Adjusted Annual Capital Budget"
          dataSources: [{ sourceName: "M360 Research Treasury", sourceType: "m360_research", datasetOrTable: "reference_views.v_silver_capital_v2" }]
          evidenceRequirements: [{ code: "EV-S71", label: "Signed s.71 Capex Ledger", mandatory: true }]
          effectiveFrom: "2027-07-01"
          effectiveTo: "2028-06-30"
          autoApproveInitialVersion: true
          isDemonstrationIndicator: true
          isSynthetic: true
        }) {
          id code targetDirection
          versions { id versionNumber status versionSha256 }
        }
      }`,
      { token: analystMaker, tenant: 'demo-a', idempotencyKey: 'sdbip-create-ind-1' },
    );
    expect(indRes.errors).toBeUndefined();
    const indDefId = indRes.data!.createIndicatorDefinition.id as string;
    const indVerV1Id = indRes.data!.createIndicatorDefinition.versions[0].id as string;
    expect(indRes.data!.createIndicatorDefinition.versions[0].status).toBe('approved');

    // Indicator methodology version btree_gist non-overlap check when supersedePriorApproved=false
    const indOverlap = await gql(
      `mutation {
        createIndicatorVersion(input: {
          indicatorDefinitionId: "${indDefId}"
          calculationMethodology: "Overlapping v2 methodology"
          effectiveFrom: "2028-01-01"
          effectiveTo: "2028-06-30"
          status: approved
          supersedePriorApproved: false
          isSynthetic: true
        }) { id }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(indOverlap.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Clean v2 methodology supersedes v1 cleanly
    const indV2 = await gql(
      `mutation {
        createIndicatorVersion(input: {
          indicatorDefinitionId: "${indDefId}"
          calculationMethodology: "Refined v2 methodology excluding approved grant rollovers"
          effectiveFrom: "2028-01-01"
          effectiveTo: "2028-06-30"
          status: approved
          supersedePriorApproved: true
          isSynthetic: true
        }) { id versionNumber status versionSha256 }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(indV2.errors).toBeUndefined();
    expect(indV2.data!.createIndicatorVersion.versionNumber).toBe(2);
    expect(indV2.data!.createIndicatorVersion.status).toBe('approved');

    // 4. Configure prior-year baseline + annual target on draft SDBIP v1
    const baseRes = await gql(
      `mutation {
        configureIndicatorBaseline(input: {
          indicatorDefinitionId: "${indDefId}"
          financialYearEnd: 2027
          baselineValue: "89.5000"
          sourceReference: "SYNTH-APR-FY2026-27"
          auditStatus: "demonstration"
          isVerifiedBaseline: false
          isSynthetic: true
        }) { id financialYearLabel baselineValue }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(baseRes.errors).toBeUndefined();
    expect(baseRes.data!.configureIndicatorBaseline.financialYearLabel).toBe('FY2026/27');

    const tgtRes = await gql(
      `mutation {
        configureIndicatorTarget(input: {
          performancePlanVersionId: "${v1Id}"
          indicatorVersionId: "${indVerV1Id}"
          periodType: annual
          periodCode: "FY2027/28"
          periodStart: "2027-07-01"
          periodEnd: "2028-06-30"
          targetValue: "95.0000"
          thresholdMin: "90.0000"
          thresholdMax: "100.0000"
          budgetReference: "SYNTH-VOTE-CAPEX-01"
          allocatedBudgetZar: "250000000.00"
          isDemonstrationTarget: true
          isSynthetic: true
        }) { id periodCode thresholdMin thresholdMax allocatedBudgetZar }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(tgtRes.errors).toBeUndefined();
    expect(tgtRes.data!.configureIndicatorTarget.periodCode).toBe('FY2027/28');

    // 5. Scorecard rejects arbitrary composite score without compositeMethodologyRef (Phase 5 §15)
    const badSc = await gql(
      `mutation {
        upsertScorecard(input: {
          code: "SC-TEST-BAD"
          name: "Invalid Composite Scorecard"
          scorecardType: departmental
          performancePlanVersionId: "${v1Id}"
          allowCompositeScore: true
          isSynthetic: true
        }) { id }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(badSc.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // Valid non-composite scorecard succeeds
    const goodSc = await gql(
      `mutation {
        upsertScorecard(input: {
          code: "SC-TEST-EXEC-28"
          name: "FY2027/28 Executive Test Scorecard"
          scorecardType: municipal_executive
          performancePlanVersionId: "${v1Id}"
          ownerOrgUnitCode: "FIN-DEPT"
          indicatorEntries: [{ indicatorDefinitionId: "${indDefId}", groupName: "Capital Efficiency", weightPct: "50.00", displayOrder: 1 }]
          allowCompositeScore: false
          isDemonstrationScorecard: true
          isSynthetic: true
        }) { id code allowCompositeScore indicatorEntries { groupName weightPct } }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(goodSc.errors).toBeUndefined();
    expect(goodSc.data!.upsertScorecard.allowCompositeScore).toBe(false);

    // 6. Submit v1 -> in_review; self-approval blocked by dual-layer SoD -> FORBIDDEN
    const submitRes = await gql(
      `mutation { submitPerformancePlanVersion(planVersionId: "${v1Id}") { id status submittedBy } }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(submitRes.errors).toBeUndefined();
    expect(submitRes.data!.submitPerformancePlanVersion.status).toBe('in_review');

    const selfApprove = await gql(
      `mutation { approvePerformancePlanVersion(input: { planVersionId: "${v1Id}", mayorApprovalRef: "SYNTH-MAYOR-SELF" }) { id } }`,
      { token: adminSameAsMaker, tenant: 'demo-a' },
    );
    expect(selfApprove.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 7. Independent approval succeeds -> approved
    const approvedV1 = await gql(
      `mutation {
        approvePerformancePlanVersion(input: {
          planVersionId: "${v1Id}"
          mayorApprovalRef: "SYNTH-MAYOR-FY28-01"
          councilResolutionRef: "SYNTH-COUNCIL-FY28-01"
        }) { id status approvedBy mayorApprovalRef snapshotSha256 }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(approvedV1.errors).toBeUndefined();
    expect(approvedV1.data!.approvePerformancePlanVersion.status).toBe('approved');

    // 8. Approved SDBIP v1 is IMMUTABLE: attempting to edit/add target fails with BAD_USER_INPUT
    const lockedTarget = await gql(
      `mutation {
        configureIndicatorTarget(input: {
          performancePlanVersionId: "${v1Id}"
          indicatorVersionId: "${indVerV1Id}"
          periodType: quarterly
          periodCode: "Q1"
          periodStart: "2027-07-01"
          periodEnd: "2027-09-30"
          targetValue: "25.0000"
          isSynthetic: true
        }) { id }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(lockedTarget.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 9. Create v2 mid-year adjusted SDBIP cloning targets -> submit -> btree_gist overlap check -> clean approval
    const v2Res = await gql(
      `mutation {
        createPerformancePlanVersion(input: {
          performancePlanId: "${planId}"
          title: "Mid-Year Adjusted SDBIP FY2027/28"
          effectiveFrom: "2028-01-01"
          effectiveTo: "2028-06-30"
          amendmentReason: "Mid-year adjustment budget alignment (synthetic test)"
          cloneFromVersionId: "${v1Id}"
          isDemonstrationPlan: true
          isSynthetic: true
        }) { id versionNumber status targetCount }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(v2Res.errors).toBeUndefined();
    const v2Id = v2Res.data!.createPerformancePlanVersion.id as string;
    expect(v2Res.data!.createPerformancePlanVersion.versionNumber).toBe(2);
    expect(v2Res.data!.createPerformancePlanVersion.targetCount).toBe(1);

    await gql(`mutation { submitPerformancePlanVersion(planVersionId: "${v2Id}") { id status } }`, {
      token: analystMaker,
      tenant: 'demo-a',
    });

    const overlapBlocked = await gql(
      `mutation {
        approvePerformancePlanVersion(input: {
          planVersionId: "${v2Id}"
          mayorApprovalRef: "SYNTH-MAYOR-FY28-ADJ"
          supersedePriorApproved: false
          markAsAmended: true
        }) { id }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(overlapBlocked.errors?.[0]?.extensions.code).toBe('CONFLICT');

    const approvedV2 = await gql(
      `mutation {
        approvePerformancePlanVersion(input: {
          planVersionId: "${v2Id}"
          mayorApprovalRef: "SYNTH-MAYOR-FY28-ADJ"
          supersedePriorApproved: true
          markAsAmended: true
        }) { id status versionNumber }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(approvedV2.errors).toBeUndefined();
    expect(approvedV2.data!.approvePerformancePlanVersion.status).toBe('amended');

    const plansRead = await gql(
      '{ performancePlans(first: 10, search: "SDBIP-TEST-FY2027-28") { edges { node { id versions { versionNumber status } } } } }',
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(plansRead.errors).toBeUndefined();
    const vers = plansRead.data!.performancePlans.edges[0].node.versions as {
      versionNumber: number;
      status: string;
    }[];
    expect(vers.find((v) => v.versionNumber === 2)?.status).toBe('amended');
    expect(vers.find((v) => v.versionNumber === 1)?.status).toBe('superseded');
  });

  it('proves idempotent synthetic replay, cross-tenant forced-RLS isolation, and SHA-256 audit hash-chain integrity', async () => {
    const adminA = await signToken({
      sub: 'admin-a-s2-iso',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'admin-b-s2-iso',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const platformToken = await signToken({
      sub: 'plat-s2-iso',
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Replay synthetic SDBIP baseline on demo-a -> 0 duplicate records
    const replay = await gql(
      'mutation { importSyntheticSdbipBaseline(input: { metroCode: "NMA" }) { plansImported versionsImported indicatorsImported indicatorVersionsImported baselinesImported targetsImported scorecardsImported } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data!.importSyntheticSdbipBaseline).toEqual({
      plansImported: 0,
      versionsImported: 0,
      indicatorsImported: 0,
      indicatorVersionsImported: 0,
      baselinesImported: 0,
      targetsImported: 0,
      scorecardsImported: 0,
    });

    // 2. Grant standalone `governance` module to demo-b -> verify ZERO demo-a records leak via forced RLS
    const grantRes = await gql(
      `mutation { grantTenantModuleEntitlement(input: { tenantId: "${DEMO_TENANTS[1].id}", moduleCode: "governance", licenceRef: "LIC-GOV-S2-B" }) { id } }`,
      { token: platformToken },
    );
    expect(grantRes.errors).toBeUndefined();

    const [bPlans, bInds, bTargets, bCards] = await Promise.all([
      gql('{ performancePlans(first: 25) { edges { node { id } } } }', {
        token: adminB,
        tenant: 'demo-b',
      }),
      gql('{ indicatorDefinitions(first: 25) { edges { node { id } } } }', {
        token: adminB,
        tenant: 'demo-b',
      }),
      gql('{ indicatorTargets { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ performanceScorecards { id } }', { token: adminB, tenant: 'demo-b' }),
    ]);
    expect(bPlans.errors).toBeUndefined();
    expect(bPlans.data!.performancePlans.edges).toEqual([]);
    expect(bInds.errors).toBeUndefined();
    expect(bInds.data!.indicatorDefinitions.edges).toEqual([]);
    expect(bTargets.errors).toBeUndefined();
    expect(bTargets.data!.indicatorTargets).toEqual([]);
    expect(bCards.errors).toBeUndefined();
    expect(bCards.data!.performanceScorecards).toEqual([]);

    // 3. Verify demo-a SHA-256 tamper-evident audit hash chain
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const chain = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) =>
        new AuditRepository().verifyChain(tx),
      );
      expect(chain.valid).toBe(true);
      expect(chain.checkedCount).toBeGreaterThan(5);
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
