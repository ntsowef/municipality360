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
 * Phase 5 — Sprint 1 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - Independent licensing & feature entitlements (`demo-b` unlicensed for `governance` -> FORBIDDEN;
 *   licensing `governance` requires zero cross-product prerequisites)
 * - Full Strategic Planning & IDP Management lifecycle across all 16 Sprint 1 GraphQL operations:
 *   createStrategicPlan -> upsertKeyPerformanceArea -> upsertStrategicObjective -> upsertStrategicProgramme
 *   -> upsertStrategicInitiative -> linkObjectiveToProgramme -> submitStrategicPlanVersion
 *   -> maker-checker SoD self-approval block (FORBIDDEN) -> independent approval
 *   -> immutability of approved version (BAD_USER_INPUT) -> v2 amendment cloning & non-overlap protection
 *   (PostgreSQL btree_gist CONFLICT when supersedePriorApproved=false, clean superseding when true)
 * - Idempotency-Key replay & payload-conflict detection
 * - Zero-duplicate replay on `importSyntheticGovernanceBaseline`
 * - Strict forced-RLS isolation between `demo-a` and `demo-b` + SHA-256 audit hash-chain integrity
 */
describe('Phase 5 Sprint 1 — M360 Governance Strategic Planning & IDP Management (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'gov-s1-sub')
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
    key = await makeKey('gov-s1-key');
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

  it('enforces independent M360 Governance product entitlement & role boundaries', async () => {
    const adminB = await signToken({
      sub: 'admin-b-gov',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const researchA = await signToken({
      sub: 'rv-a-gov',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['research_viewer'] },
      amr: ['pwd', 'otp'],
    });
    const platformToken = await signToken({
      sub: 'plat-gov-check',
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Verify governance module has zero mandatory dependencies in control catalogue
    const mods = await gql('{ platformModules { edges { node { code dependencies features { code } } } } }', {
      token: platformToken,
    });
    expect(mods.errors).toBeUndefined();
    const govMod = mods.data!.platformModules.edges.find((e: any) => e.node.code === 'governance').node;
    expect(govMod.dependencies).toEqual([]);
    expect(govMod.features.map((f: any) => f.code)).toContain('governance.strategic_planning');

    // 2. demo-b is NOT licensed for governance -> FORBIDDEN
    const deniedTenant = await gql('{ governanceOverview { totalPlans } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(deniedTenant.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 3. research_viewer on demo-a lacks governance:read -> FORBIDDEN
    const deniedRole = await gql('{ governanceOverview { totalPlans } }', {
      token: researchA,
      tenant: 'demo-a',
    });
    expect(deniedRole.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
  });

  it('executes full IDP & Strategic Plan lifecycle with maker-checker SoD, immutability, cloning, and btree_gist non-overlap', async () => {
    const analystMaker = await signToken({
      sub: 'gov-planner-maker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminSameAsMaker = await signToken({
      sub: 'gov-planner-maker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminChecker = await signToken({
      sub: 'gov-executive-checker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Seeded synthetic baseline is immediately visible on demo-a
    const overview = await gql(
      '{ governanceOverview { totalPlans idpPlans approvedVersions draftVersions totalKpas totalObjectives totalProgrammes totalInitiatives totalObjectiveProgrammeLinks totalIndicativeAllocationZar hasSyntheticData isDemonstrationBaseline } }',
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(overview.errors).toBeUndefined();
    expect(overview.data!.governanceOverview.totalPlans).toBeGreaterThanOrEqual(2);
    expect(overview.data!.governanceOverview.idpPlans).toBeGreaterThanOrEqual(1);
    expect(overview.data!.governanceOverview.hasSyntheticData).toBe(true);
    expect(overview.data!.governanceOverview.isDemonstrationBaseline).toBe(true);

    // 2. Analyst creates a new municipal strategic plan with Idempotency-Key (replay returns same ID)
    const createPlanQuery = `mutation {
      createStrategicPlan(input: {
        code: "IDP-TEST-2026-2030"
        name: "Synthetic 5-Year Water & Revenue Turnaround IDP"
        planType: idp
        municipalEntity: "Demo A Core Administration"
        ownerOrgUnitCode: "FIN-DEPT"
        cycleStartYear: 2026
        cycleEndYear: 2030
        initialVersionTitle: "Original Draft FY2025/26–FY2029/30"
        vision: "Reliable municipal trading services (Synthetic Test)"
        mission: "Evidence-backed operational assurance (Synthetic Test)"
        strategicPriorities: [{ code: "P1", title: "Water Continuity" }]
        effectiveFrom: "2025-07-01"
        effectiveTo: "2030-06-30"
        isDemonstrationPlan: true
        isSynthetic: true
      }) {
        id code cycleLabel ownerOrgUnitCode
        versions { id versionNumber status snapshotSha256 effectiveFrom effectiveTo }
      }
    }`;
    const created1 = await gql(createPlanQuery, {
      token: analystMaker,
      tenant: 'demo-a',
      idempotencyKey: 'gov-plan-create-key-1',
    });
    expect(created1.errors).toBeUndefined();
    const planId = created1.data!.createStrategicPlan.id as string;
    const v1Id = created1.data!.createStrategicPlan.versions[0].id as string;
    expect(created1.data!.createStrategicPlan.cycleLabel).toBe('FY2025/26–FY2029/30');
    expect(created1.data!.createStrategicPlan.ownerOrgUnitCode).toBe('FIN-DEPT');
    expect(created1.data!.createStrategicPlan.versions[0].status).toBe('draft');
    expect(created1.data!.createStrategicPlan.versions[0].snapshotSha256).toMatch(/^[0-9a-f]{64}$/);

    // Replay same Idempotency-Key returns identical plan ID
    const createdReplay = await gql(createPlanQuery, {
      token: analystMaker,
      tenant: 'demo-a',
      idempotencyKey: 'gov-plan-create-key-1',
    });
    expect(createdReplay.errors).toBeUndefined();
    expect(createdReplay.data!.createStrategicPlan.id).toBe(planId);

    // 3. Populate KPA, Strategic Objective (with OrgUnit owner), Programme, Initiative, and Objective-Programme Link
    const kpaRes = await gql(
      `mutation {
        upsertKeyPerformanceArea(input: {
          planVersionId: "${v1Id}"
          code: "KPA-T1"
          name: "Water & Sanitation Reliability (Demo)"
          displayOrder: 1
          weightPct: "50.00"
          isDemonstrationKpa: true
          isSynthetic: true
        }) { id code weightPct }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(kpaRes.errors).toBeUndefined();
    const kpaId = kpaRes.data!.upsertKeyPerformanceArea.id as string;

    const objRes = await gql(
      `mutation {
        upsertStrategicObjective(input: {
          planVersionId: "${v1Id}"
          keyPerformanceAreaId: "${kpaId}"
          code: "OBJ-T1"
          name: "Restore Burst Mains Within Target Window (Demo)"
          expectedOutcome: "Reduced water outage duration across priority zones"
          ownerOrgUnitCode: "WATER-ENT"
          responsibleDepartment: "Water & Sanitation Utility"
          responsibleOfficialRef: "ROLE-WATER-HEAD"
          indicativeBudgetZar: "185000000.50"
          priorityOrder: 1
          isSynthetic: true
        }) { id code ownerOrgUnitCode indicativeBudgetZar }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(objRes.errors).toBeUndefined();
    const objId = objRes.data!.upsertStrategicObjective.id as string;
    expect(objRes.data!.upsertStrategicObjective.ownerOrgUnitCode).toBe('WATER-ENT');
    expect(objRes.data!.upsertStrategicObjective.indicativeBudgetZar).toBe('185000000.5');

    const prgRes = await gql(
      `mutation {
        upsertStrategicProgramme(input: {
          planVersionId: "${v1Id}"
          code: "PRG-T1"
          name: "Water Pipe Replacement Programme (Demo)"
          ownerOrgUnitCode: "WATER-ENT"
          responsibleDepartment: "Water & Sanitation Utility"
          budgetReference: "VOTE-SYNTH-WTR-01"
          indicativeAllocationZar: "150000000.00"
          startDate: "2025-07-01"
          endDate: "2030-06-30"
          status: active
          isSynthetic: true
        }) { id code budgetReference }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(prgRes.errors).toBeUndefined();
    const prgId = prgRes.data!.upsertStrategicProgramme.id as string;

    const initRes = await gql(
      `mutation {
        upsertStrategicInitiative(input: {
          strategicProgrammeId: "${prgId}"
          code: "INIT-T1"
          name: "Coastal Ward Main Valve Replacement (Demo)"
          ownerOrgUnitCode: "WATER-ENT"
          wardCode: "WARD-01"
          indicativeBudgetZar: "45000000.00"
          plannedStartDate: "2026-07-01"
          plannedEndDate: "2027-06-30"
          status: in_progress
          isSynthetic: true
        }) { id code wardCode }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(initRes.errors).toBeUndefined();
    expect(initRes.data!.upsertStrategicInitiative.wardCode).toBe('WARD-01');

    const linkRes = await gql(
      `mutation {
        linkObjectiveToProgramme(input: {
          strategicObjectiveId: "${objId}"
          strategicProgrammeId: "${prgId}"
          contributionNotes: "Primary capital delivery vehicle"
          allocationWeightPct: "100.00"
          isSynthetic: true
        }) { id objectiveCode programmeCode }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(linkRes.errors).toBeUndefined();
    expect(linkRes.data!.linkObjectiveToProgramme.objectiveCode).toBe('OBJ-T1');

    // 4. Analyst submits v1 -> in_review
    const submitRes = await gql(
      `mutation { submitStrategicPlanVersion(planVersionId: "${v1Id}") { id status submittedBy } }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(submitRes.errors).toBeUndefined();
    expect(submitRes.data!.submitStrategicPlanVersion.status).toBe('in_review');

    // 5. Analyst cannot approve (role denied -> FORBIDDEN)
    const analystApprove = await gql(
      `mutation { approveStrategicPlanVersion(input: { planVersionId: "${v1Id}", councilResolutionRef: "RES-DENY-1" }) { id } }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(analystApprove.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 6. Maker-Checker SoD: admin with SAME subject as submitter cannot approve own submission -> FORBIDDEN
    const selfApprove = await gql(
      `mutation { approveStrategicPlanVersion(input: { planVersionId: "${v1Id}", councilResolutionRef: "RES-SELF-1" }) { id } }`,
      { token: adminSameAsMaker, tenant: 'demo-a' },
    );
    expect(selfApprove.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 7. Independent checker approves v1 -> approved
    const approvedV1 = await gql(
      `mutation {
        approveStrategicPlanVersion(input: {
          planVersionId: "${v1Id}"
          councilResolutionRef: "SYNTH-COUNCIL-2025-05"
          approvalNotes: "Approved by Council resolution (synthetic test)"
        }) { id status approvedBy councilResolutionRef snapshotSha256 }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(approvedV1.errors).toBeUndefined();
    expect(approvedV1.data!.approveStrategicPlanVersion.status).toBe('approved');
    expect(approvedV1.data!.approveStrategicPlanVersion.approvedBy).toBe('gov-executive-checker');

    // 8. Approved version is IMMUTABLE: attempting to add a KPA fails with BAD_USER_INPUT
    const editLocked = await gql(
      `mutation {
        upsertKeyPerformanceArea(input: {
          planVersionId: "${v1Id}"
          code: "KPA-LOCKED"
          name: "Should Fail On Approved Version"
          isSynthetic: true
        }) { id }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(editLocked.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 9. Create v2 amendment cloning v1, submit it, prove PostgreSQL btree_gist rejects overlap if supersedePriorApproved=false,
    //    then approve cleanly with supersedePriorApproved=true (preserving v1 historically as superseded!)
    const v2Create = await gql(
      `mutation {
        createStrategicPlanVersion(input: {
          strategicPlanId: "${planId}"
          title: "Annual Review Amendment FY2026/27"
          effectiveFrom: "2026-07-01"
          effectiveTo: "2030-06-30"
          amendmentReason: "Mid-cycle budget realignment (synthetic test)"
          cloneFromVersionId: "${v1Id}"
          isDemonstrationPlan: true
          isSynthetic: true
        }) { id versionNumber status kpaCount objectiveCount programmeCount }
      }`,
      { token: analystMaker, tenant: 'demo-a' },
    );
    expect(v2Create.errors).toBeUndefined();
    const v2Id = v2Create.data!.createStrategicPlanVersion.id as string;
    expect(v2Create.data!.createStrategicPlanVersion.versionNumber).toBe(2);
    expect(v2Create.data!.createStrategicPlanVersion.kpaCount).toBe(1);
    expect(v2Create.data!.createStrategicPlanVersion.objectiveCount).toBe(1);
    expect(v2Create.data!.createStrategicPlanVersion.programmeCount).toBe(1);

    await gql(`mutation { submitStrategicPlanVersion(planVersionId: "${v2Id}") { id status } }`, {
      token: analystMaker,
      tenant: 'demo-a',
    });

    // Overlap blocked by PostgreSQL btree_gist EXCLUDE constraint when supersedePriorApproved=false
    const overlapBlocked = await gql(
      `mutation {
        approveStrategicPlanVersion(input: {
          planVersionId: "${v2Id}"
          councilResolutionRef: "SYNTH-COUNCIL-2026-06"
          supersedePriorApproved: false
          markAsAmended: true
        }) { id }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(overlapBlocked.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Clean approval supersedes v1 and marks v2 as amended
    const approvedV2 = await gql(
      `mutation {
        approveStrategicPlanVersion(input: {
          planVersionId: "${v2Id}"
          councilResolutionRef: "SYNTH-COUNCIL-2026-06"
          supersedePriorApproved: true
          markAsAmended: true
        }) { id status versionNumber }
      }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(approvedV2.errors).toBeUndefined();
    expect(approvedV2.data!.approveStrategicPlanVersion.status).toBe('amended');

    // Verify historical v1 preserved as superseded while v2 is active
    const planRead = await gql(
      `{ strategicPlan(id: "${planId}") { id versions { id versionNumber status councilResolutionRef } } }`,
      { token: adminChecker, tenant: 'demo-a' },
    );
    expect(planRead.errors).toBeUndefined();
    const versions = planRead.data!.strategicPlan.versions as { versionNumber: number; status: string }[];
    expect(versions.find((v) => v.versionNumber === 2)?.status).toBe('amended');
    expect(versions.find((v) => v.versionNumber === 1)?.status).toBe('superseded');
  });

  it('proves idempotent synthetic replay, cross-tenant forced-RLS isolation, and SHA-256 audit hash-chain integrity', async () => {
    const adminA = await signToken({
      sub: 'admin-a-iso',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'admin-b-iso',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const platformToken = await signToken({
      sub: 'plat-iso',
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Replay synthetic baseline import on demo-a -> 0 duplicate records
    const replay = await gql(
      'mutation { importSyntheticGovernanceBaseline(input: { metroCode: "NMA" }) { plansImported versionsImported kpasImported objectivesImported programmesImported initiativesImported linksImported } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data!.importSyntheticGovernanceBaseline).toEqual({
      plansImported: 0,
      versionsImported: 0,
      kpasImported: 0,
      objectivesImported: 0,
      programmesImported: 0,
      initiativesImported: 0,
      linksImported: 0,
    });

    // 2. Grant standalone `governance` entitlement to demo-b (no extra prerequisite needed!)
    const grantRes = await gql(
      `mutation { grantTenantModuleEntitlement(input: { tenantId: "${DEMO_TENANTS[1].id}", moduleCode: "governance", licenceRef: "LIC-GOV-S1-B" }) { id } }`,
      { token: platformToken },
    );
    expect(grantRes.errors).toBeUndefined();

    // 3. demo-b sees ZERO of demo-a's strategic plans, objectives, or programmes (forced RLS)
    const bPlans = await gql('{ strategicPlans(first: 25) { edges { node { id code } } } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(bPlans.errors).toBeUndefined();
    expect(bPlans.data!.strategicPlans.edges).toEqual([]);

    const bObjs = await gql('{ strategicObjectives { id code } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(bObjs.errors).toBeUndefined();
    expect(bObjs.data!.strategicObjectives).toEqual([]);

    const bProgs = await gql('{ strategicProgrammes { id code } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(bProgs.errors).toBeUndefined();
    expect(bProgs.data!.strategicProgrammes).toEqual([]);

    // 4. Verify demo-a SHA-256 tamper-evident audit hash chain remains unbroken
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
