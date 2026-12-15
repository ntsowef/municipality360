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
 * Phase 4A — Sprint 3 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 10 Sprint 3 GraphQL operations (`revenueControlTower`, `revenueAssessments`,
 *   `revenueExposures`, `revenueRecoveries`, `revenueReports`, `runRevenueAssuranceAssessment`,
 *   `advanceRevenueExposureStage`, `recordRevenueRecovery`, `verifyRevenueRecovery`, `requestRevenueReport`)
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN)
 * - 12 seeded configurable revenue rules (`M360-REV-001`..`012`) & shared Exception linkage
 * - Idempotent assessment replay (0 duplicate exposures & 0 duplicate exceptions)
 * - Strict 6-stage Exposure -> Investigation -> Confirmed Error -> Authorised Correction -> Recovery
 *   lifecycle with optimistic concurrency and dual-layer Segregation of Duties (maker cannot self-verify;
 *   independent `verifier` role succeeds!)
 * - Forced-RLS isolation even after granting `demo-b` a `revenue` licence & SHA-256 audit chain integrity
 */
describe('Phase 4A Sprint 3 — M360 Revenue Control Tower, Exposure Deduplication & Verified Recovery (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'rev-s3-sub')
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
    key = await makeKey('rev-s3-key');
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

  it('verifies Control Tower funnel, 12 rules, idempotent assessment replay, SoD recovery verification, reports, and forced-RLS isolation', async () => {
    const adminA = await signToken({
      sub: 'rev-s3-maker-admin',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const verifierA = await signToken({
      sub: 'rev-s3-independent-verifier',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });
    const analystA = await signToken({
      sub: 'rev-s3-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'rev-s3-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const platformAdmin = await signToken({
      sub: 'rev-s3-plat-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Unlicensed tenant demo-b is denied on Control Tower
    const deniedB = await gql('{ revenueControlTower { periodCode netDeduplicatedExposureZar } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(deniedB.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 2. Seeded Control Tower shows 12 configured revenue rules, 8 deduplicated exposures, & R 66.41 verified recovery
    const ctRes = await gql(
      `{
        revenueControlTower(periodCode: "2026-07") {
          periodCode
          configuredRevenueRulesCount
          totalFindings
          netDeduplicatedExposureZar
          confirmedRecoverableAmountZar
          actualRecoveredAmountZar
          actualRecoveryCount
          linkedOpenExceptions
          isReadOnlyIndicatorOnly
          hasSyntheticData
          categoryBreakdown { category findingCount netDeduplicatedExposureZar }
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(ctRes.errors).toBeUndefined();
    const ct = ctRes.data!.revenueControlTower;
    expect(ct.configuredRevenueRulesCount).toBe(12);
    expect(ct.totalFindings).toBe(8);
    expect(ct.netDeduplicatedExposureZar).toBe('2840.29');
    expect(ct.confirmedRecoverableAmountZar).toBe('66.41');
    expect(ct.actualRecoveredAmountZar).toBe('66.41');
    expect(ct.actualRecoveryCount).toBe(1);
    expect(ct.linkedOpenExceptions).toBe(8);
    expect(ct.isReadOnlyIndicatorOnly).toBe(true);

    // 3. Re-running assurance assessment produces 0 duplicate exceptions and replays idempotently
    const asmt1 = await gql(
      'mutation { runRevenueAssuranceAssessment(input: { periodCode: "2026-07", raiseExceptions: true }) { exposuresPersisted exceptionsCreated exceptionsDeduplicated assessment { assessmentRef netDeduplicatedExposureZar } } }',
      { token: adminA, tenant: 'demo-a', idempotencyKey: 'idem-rev-s3-asmt-1' },
    );
    expect(asmt1.errors).toBeUndefined();
    expect(asmt1.data!.runRevenueAssuranceAssessment.exposuresPersisted).toBe(8);
    expect(asmt1.data!.runRevenueAssuranceAssessment.exceptionsCreated).toBe(0);
    expect(asmt1.data!.runRevenueAssuranceAssessment.exceptionsDeduplicated).toBe(8);

    // Query assessments & exposures
    const [asmtsRes, expsRes, recsRes] = await Promise.all([
      gql(
        '{ revenueAssessments(periodCode: "2026-07", first: 10) { edges { node { id assessmentRef } } } }',
        {
          token: analystA,
          tenant: 'demo-a',
        },
      ),
      gql(
        '{ revenueExposures(periodCode: "2026-07", primaryOnly: true, first: 20) { edges { node { id category stage version deduplicatedExposureZar exceptionRef } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
      gql(
        '{ revenueRecoveries(periodCode: "2026-07", first: 20) { edges { node { id recoveryRef status actualRecoveredAmountZar recordedBy verifiedBy } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
    ]);
    expect(asmtsRes.errors).toBeUndefined();
    expect(asmtsRes.data!.revenueAssessments.edges.length).toBeGreaterThanOrEqual(2);
    expect(expsRes.errors).toBeUndefined();
    expect(expsRes.data!.revenueExposures.edges).toHaveLength(8);
    expect(recsRes.errors).toBeUndefined();
    expect(recsRes.data!.revenueRecoveries.edges.length).toBeGreaterThanOrEqual(1);

    // 4. Advance `unbilled_consumption` exposure (R 552.88) -> under_investigation -> confirmed_billing_error -> authorised_correction
    const unbilledNode = (
      expsRes.data!.revenueExposures.edges as Array<{
        node: {
          id: string;
          category: string;
          stage: string;
          version: number;
          deduplicatedExposureZar: string;
        };
      }>
    ).find((e) => e.node.category === 'unbilled_consumption')!.node;
    expect(unbilledNode.stage).toBe('potential_exposure');
    expect(unbilledNode.deduplicatedExposureZar).toBe('552.88');

    // Direct jump to actual_recovery is forbidden (must use verifyRevenueRecovery!)
    const directJump = await gql(
      `mutation { advanceRevenueExposureStage(input: { exposureId: "${unbilledNode.id}", expectedVersion: ${unbilledNode.version}, targetStage: actual_recovery }) { id } }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(directJump.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    const step1 = await gql(
      `mutation { advanceRevenueExposureStage(input: { exposureId: "${unbilledNode.id}", expectedVersion: ${unbilledNode.version}, targetStage: under_investigation, note: "Reviewing meter reading log" }) { id stage version } }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(step1.errors).toBeUndefined();
    const v2 = step1.data!.advanceRevenueExposureStage.version as number;

    // Optimistic concurrency conflict check with stale version
    const staleRes = await gql(
      `mutation { advanceRevenueExposureStage(input: { exposureId: "${unbilledNode.id}", expectedVersion: 1, targetStage: confirmed_billing_error }) { id } }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(staleRes.errors?.[0]?.extensions.code).toBe('CONFLICT');

    const step2 = await gql(
      `mutation { advanceRevenueExposureStage(input: { exposureId: "${unbilledNode.id}", expectedVersion: ${v2}, targetStage: confirmed_billing_error, note: "Confirmed 18.5 kL unbilled water charge" }) { id stage version } }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(step2.errors).toBeUndefined();
    const v3 = step2.data!.advanceRevenueExposureStage.version as number;

    const step3 = await gql(
      `mutation { advanceRevenueExposureStage(input: { exposureId: "${unbilledNode.id}", expectedVersion: ${v3}, targetStage: authorised_correction, erpCorrectionRef: "ERP-JRN-INT-552", note: "Finance manager authorised ERP journal" }) { id stage version erpCorrectionRef } }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(step3.errors).toBeUndefined();
    expect(step3.data!.advanceRevenueExposureStage.erpCorrectionRef).toBe('ERP-JRN-INT-552');

    // 5. Record pending recovery claim as adminA (maker)
    const recRes = await gql(
      `mutation {
        recordRevenueRecovery(input: {
          financialExposureId: "${unbilledNode.id}",
          confirmedBillingErrorZar: "552.88",
          authorisedCorrectionZar: "552.88",
          erpAdjustmentRef: "ERP-JRN-INT-552",
          evidenceSummary: "Verified ERP journal ERP-JRN-INT-552 for 18.5 kL water."
        }) {
          id recoveryRef status confirmedRecoverableAmountZar actualRecoveredAmountZar recordedBy verifiedBy version
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(recRes.errors).toBeUndefined();
    const claim = recRes.data!.recordRevenueRecovery;
    expect(claim.status).toBe('pending_verification');
    expect(Number(claim.confirmedRecoverableAmountZar)).toBe(0);
    expect(Number(claim.actualRecoveredAmountZar)).toBe(0);
    expect(claim.verifiedBy).toBeNull();

    // 6. Maker self-verification MUST be blocked with FORBIDDEN (Segregation of Duties!)
    const selfVerify = await gql(
      `mutation {
        verifyRevenueRecovery(input: {
          recoveryId: "${claim.id}",
          expectedVersion: ${claim.version},
          verifiedAdjustmentZar: "552.88",
          confirmedRecoverableAmountZar: "552.88",
          actualRecoveredAmountZar: "552.88",
          verificationNote: "Self-verification attempt must be blocked."
        }) { id }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(selfVerify.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Analyst without revenue:verify is also denied
    const analystVerify = await gql(
      `mutation {
        verifyRevenueRecovery(input: {
          recoveryId: "${claim.id}",
          expectedVersion: ${claim.version},
          verifiedAdjustmentZar: "552.88",
          confirmedRecoverableAmountZar: "552.88",
          actualRecoveredAmountZar: "552.88",
          verificationNote: "Analyst cannot verify."
        }) { id }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(analystVerify.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 7. Independent `verifier` role succeeds and updates Control Tower recovered totals!
    const okVerify = await gql(
      `mutation {
        verifyRevenueRecovery(input: {
          recoveryId: "${claim.id}",
          expectedVersion: ${claim.version},
          verifiedAdjustmentZar: "552.88",
          confirmedRecoverableAmountZar: "552.88",
          actualRecoveredAmountZar: "552.88",
          verificationNote: "Independently verified ERP journal ERP-JRN-INT-552 and EFT settlement."
        }) { id status confirmedRecoverableAmountZar actualRecoveredAmountZar recordedBy verifiedBy }
      }`,
      { token: verifierA, tenant: 'demo-a' },
    );
    expect(okVerify.errors).toBeUndefined();
    expect(okVerify.data!.verifyRevenueRecovery.status).toBe('actual_recovery_confirmed');
    expect(okVerify.data!.verifyRevenueRecovery.actualRecoveredAmountZar).toBe('552.88');
    expect(okVerify.data!.verifyRevenueRecovery.verifiedBy).toBe('rev-s3-independent-verifier');

    // 8. Request Revenue Executive Report & query revenueReports
    const reqRep = await gql(
      'mutation { requestRevenueReport(input: { dataset: revenue_control_tower_executive, format: xlsx, periodCode: "2026-07" }) { id dataset format status } }',
      { token: analystA, tenant: 'demo-a', idempotencyKey: 'idem-rev-s3-rep-1' },
    );
    expect(reqRep.errors).toBeUndefined();
    expect(reqRep.data!.requestRevenueReport.status).toBe('queued');

    const listRep = await gql('{ revenueReports(first: 10) { edges { node { id dataset status } } } }', {
      token: analystA,
      tenant: 'demo-a',
    });
    expect(listRep.errors).toBeUndefined();
    expect(listRep.data!.revenueReports.edges.length).toBeGreaterThanOrEqual(1);

    // 9. Verify updated Control Tower recovery total (66.41 + 552.88 = 619.29) & SHA-256 audit chain
    const ctAfter = await gql(
      '{ revenueControlTower(periodCode: "2026-07") { confirmedRecoverableAmountZar actualRecoveredAmountZar actualRecoveryCount } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(ctAfter.errors).toBeUndefined();
    expect(ctAfter.data!.revenueControlTower.actualRecoveredAmountZar).toBe('619.29');
    expect(ctAfter.data!.revenueControlTower.actualRecoveryCount).toBe(2);

    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const chain = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) =>
        new AuditRepository().verifyChain(tx),
      );
      expect(chain.valid).toBe(true);
    } finally {
      await tenantDb.$disconnect();
    }

    // 10. Grant `revenue` licence to demo-b and prove forced-RLS yields 0 cross-tenant exposures/recoveries
    const grantB = await gql(
      `mutation { grantTenantModuleEntitlement(input: { tenantId: "${DEMO_TENANTS[1].id}", moduleCode: "revenue", licenceRef: "LIC-REV-S3-B" }) { id } }`,
      { token: platformAdmin },
    );
    expect(grantB.errors).toBeUndefined();

    const ctB = await gql(
      '{ revenueControlTower { totalFindings netDeduplicatedExposureZar actualRecoveredAmountZar } }',
      { token: adminB, tenant: 'demo-b' },
    );
    expect(ctB.errors).toBeUndefined();
    expect(ctB.data!.revenueControlTower.totalFindings).toBe(0);
    expect(Number(ctB.data!.revenueControlTower.netDeduplicatedExposureZar)).toBe(0);
    expect(Number(ctB.data!.revenueControlTower.actualRecoveredAmountZar)).toBe(0);
  });
});
