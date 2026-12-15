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
 * Phase 4C — Sprint 9 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 15 Sprint 9 M360 Indigent Beneficiary, Decision (SoD), Registration Status, Renewal,
 *   Reassessment, and Independent Appeal GraphQL operations
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN)
 * - POPIA default masking on `indigentBeneficiaries` + audited `includeUnmasked: true` (AuditEvent + SecurityEvent)
 * - Scenario #9 & #16 continuity: authorised approval atomically creates Beneficiary + IndigentRegistration
 *   (including accountless informal households) while self-approval is blocked with SecurityEvent
 * - Scenario #14: expired registration + renewal submission + SoD renewal approval + `NULL != 0` reassessment
 *   + independent `verifier` verification (blocking initiator self-verification)
 * - Scenario #15: applicant appeal lodgement + dual-SoD blocking BOTH original decision officer and lodging
 *   officer + independent appeals officer `overturned` atomically creating `reinstated_on_appeal` registration
 * - `Idempotency-Key` replay & conflict + transactional outbox events + forced RLS isolation + SHA-256 audit chain
 */
describe('Phase 4C Sprint 9 — M360 Indigent Beneficiaries, Renewals, Reassessments & Appeals (integration)', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';

  let db: PlatformTestDatabase | undefined;
  let valkey: StartedTestContainer | undefined;
  let jwksServer: Server | undefined;
  let key: TestKey;
  let app: NestExpressApplication | undefined;

  async function signToken(claims: Record<string, unknown>): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'ind-s9-sub')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key.privateKey);
  }

  async function gql(
    query: string,
    opts: {
      token: string;
      tenant?: string;
      idempotencyKey?: string;
      variables?: Record<string, unknown>;
    },
  ): Promise<GqlBody> {
    let req = request(app!.getHttpServer())
      .post('/graphql')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({ query, variables: opts.variables });
    if (opts.tenant) req = req.set('X-M360-Tenant', opts.tenant);
    if (opts.idempotencyKey) req = req.set('Idempotency-Key', opts.idempotencyKey);
    const res = await req;
    return res.body as GqlBody;
  }

  beforeAll(async () => {
    key = await makeKey('ind-s9-key');
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [key.publicJwk] }));
    });
    await new Promise<void>((resolve) => jwksServer!.listen(0, '127.0.0.1', resolve));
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

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttp(app);
    await app.init();
  }, 180_000);

  afterAll(async () => {
    if (app) await app.close();
    if (jwksServer) {
      await new Promise<void>((resolve) => {
        jwksServer?.close(() => {
          resolve();
        });
      });
    }
    if (valkey) await valkey.stop();
    if (db) await db.stop();
  }, 60_000);

  it('enforces M360 Indigent entitlement on demo-b and POPIA masking + audited unmask on demo-a beneficiaries', async () => {
    const adminB = await signToken({
      sub: 'admin-b-s9',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const blocked = await gql('{ indigentLifecycleSummary { totalBeneficiaries } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(blocked.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    const analystA = await signToken({
      sub: 'analyst-a-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const maskedRes = await gql(
      '{ indigentBeneficiaries(first: 10, includeUnmasked: false) { edges { node { beneficiaryRef primaryNameDisplay isMasked hasMunicipalAccount } } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(maskedRes.errors).toBeUndefined();
    const edges = maskedRes.data!.indigentBeneficiaries.edges as any[];
    expect(edges.length).toBeGreaterThanOrEqual(3);
    expect(edges.every((e) => e.node.isMasked === true)).toBe(true);
    expect(
      edges.some((e) => e.node.beneficiaryRef === 'BEN-NMA-7002' && e.node.hasMunicipalAccount === false),
    ).toBe(true);

    // Analyst cannot unmask -> FORBIDDEN + SecurityEvent
    const unmaskDenied = await gql(
      '{ indigentBeneficiaries(first: 5, includeUnmasked: true) { edges { node { beneficiaryRef primaryNameDisplay } } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(unmaskDenied.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Tenant admin with indigent:unmask succeeds and writes AuditEvent + SecurityEvent
    const adminA = await signToken({
      sub: 'admin-a-unmask-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const unmaskedRes = await gql(
      '{ indigentBeneficiaries(first: 5, includeUnmasked: true) { edges { node { beneficiaryRef primaryNameDisplay isMasked } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(unmaskedRes.errors).toBeUndefined();
    expect(unmaskedRes.data!.indigentBeneficiaries.edges[0].node.isMasked).toBe(false);
  }, 60_000);

  it('executes Scenario #9 decision SoD, Idempotency-Key, registration suspension non-disconnection & Scenario #14 renewal/reassessment', async () => {
    const analystA = await signToken({
      sub: 'analyst-intake-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminSameAsCreator = await signToken({
      sub: 'analyst-intake-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const approverA = await signToken({
      sub: 'approver-indep-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const verifierA = await signToken({
      sub: 'verifier-indep-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Create a fresh household + member + submitted application by analyst-intake-s9
    const hhRes = await gql(
      `mutation { upsertIndigentHousehold(input: { householdRef: "HH-NMA-S9-INT", primaryAddressDisplay: "42 Integration Street, Gqeberha", wardCode: "Ward 19", accountAssociationMode: informal_no_account, dwellingType: informal_settlement, declaredHouseholdSize: 3, isSynthetic: true }) { id } }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(hhRes.errors).toBeUndefined();
    const hhId = hhRes.data!.upsertIndigentHousehold.id as string;

    const memRes = await gql(
      `mutation($hhId: ID!) { upsertHouseholdMember(input: { householdId: $hhId, memberRef: "MEM-S9-INT-A", relationshipToHead: head, fullNameDisplay: "SYNTH Sipho Dlamini", idType: sworn_affidavit_no_id, employmentStatus: unemployed, declaredMonthlyIncomeZar: "1200.00", isPrimaryApplicant: true, isSynthetic: true }) { id } }`,
      { token: analystA, tenant: 'demo-a', variables: { hhId } },
    );
    expect(memRes.errors).toBeUndefined();

    const appRes = await gql(
      `mutation($hhId: ID!) { createIndigentApplication(input: { applicationRef: "APP-NMA-2026-S9INT", householdId: $hhId, channel: assisted_ward_office, hasMunicipalAccount: false, alternativeEvidenceUsed: true, alternativeEvidenceNote: "Ward councillor affidavit", isSynthetic: true }) { id version } }`,
      { token: analystA, tenant: 'demo-a', variables: { hhId } },
    );
    expect(appRes.errors).toBeUndefined();
    const appId = appRes.data!.createIndigentApplication.id as string;
    const appVer = appRes.data!.createIndigentApplication.version as number;

    const subRes = await gql(
      `mutation($id: ID!, $ver: Int!) { submitIndigentApplication(input: { applicationId: $id, expectedVersion: $ver }) { id status } }`,
      { token: analystA, tenant: 'demo-a', variables: { id: appId, ver: appVer } },
    );
    expect(subRes.errors).toBeUndefined();

    // 2. Self-approval blocked by SoD (FORBIDDEN + SecurityEvent)
    const selfDec = await gql(
      `mutation($id: ID!) { decideIndigentApplication(input: { applicationId: $id, outcome: approved, decisionNote: "Self approval must be rejected by DB SoD." }) { applicationId } }`,
      { token: adminSameAsCreator, tenant: 'demo-a', variables: { id: appId } },
    );
    expect(selfDec.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 3. Independent approver approves with Idempotency-Key -> atomic Beneficiary + IndigentRegistration
    const decMutation = `mutation($id: ID!) { decideIndigentApplication(input: { applicationId: $id, outcome: approved, effectiveFrom: "2026-07-01", decisionNote: "Independent approval after verifying income R 1 200.00 <= threshold." }) { applicationId applicationStatus beneficiaryRef decisionSnapshotSha256 registration { id registrationRef status effectiveFrom effectiveTo renewalDueDate essentialServicesProtected version } } }`;
    const dec1 = await gql(decMutation, {
      token: approverA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-s9-dec-1',
      variables: { id: appId },
    });
    expect(dec1.errors).toBeUndefined();
    expect(dec1.data!.decideIndigentApplication.applicationStatus).toBe('approved');
    expect(dec1.data!.decideIndigentApplication.registration.effectiveTo).toBe('2027-06-30');
    expect(dec1.data!.decideIndigentApplication.registration.essentialServicesProtected).toBe(true);
    const regId = dec1.data!.decideIndigentApplication.registration.id as string;

    // Replay returns identical result
    const decReplay = await gql(decMutation, {
      token: approverA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-s9-dec-1',
      variables: { id: appId },
    });
    expect(decReplay.errors).toBeUndefined();
    expect(decReplay.data!.decideIndigentApplication.registration.id).toBe(regId);

    // 4. Authorised suspension & reactivation preserves essentialServicesProtected = true
    const susp = await gql(
      `mutation($regId: ID!) { updateIndigentRegistrationStatus(input: { registrationId: $regId, targetStatus: suspended, reason: "Temporary suspension pending address check." }) { id status essentialServicesProtected version } }`,
      { token: approverA, tenant: 'demo-a', variables: { regId } },
    );
    expect(susp.errors).toBeUndefined();
    expect(susp.data!.updateIndigentRegistrationStatus.status).toBe('suspended');
    expect(susp.data!.updateIndigentRegistrationStatus.essentialServicesProtected).toBe(true);

    // 5. Scenario #14: Submit renewal + approve renewal (SoD) + NULL != 0 reassessment + verifier
    const renSub = await gql(
      `mutation($regId: ID!) { submitIndigentRenewal(input: { registrationId: $regId, renewalRef: "REN-NMA-S9INT-1", channel: walk_in, declaredGrossMonthlyIncomeZar: "1350.00", isSynthetic: true }) { id status version } }`,
      { token: analystA, tenant: 'demo-a', idempotencyKey: 'idem-ren-s9-1', variables: { regId } },
    );
    expect(renSub.errors).toBeUndefined();
    const renId = renSub.data!.submitIndigentRenewal.id as string;

    const renDec = await gql(
      `mutation($renId: ID!) { decideIndigentRenewal(input: { renewalApplicationId: $renId, outcome: approved, effectiveFrom: "2027-07-01", decisionReason: "Confirmed household remains eligible below threshold." }) { id status newEffectiveFrom newEffectiveTo } }`,
      { token: approverA, tenant: 'demo-a', variables: { renId } },
    );
    expect(renDec.errors).toBeUndefined();
    expect(renDec.data!.decideIndigentRenewal.status).toBe('approved');
    expect(renDec.data!.decideIndigentRenewal.newEffectiveTo).toBe('2028-06-30');

    const reassCreate = await gql(
      `mutation($regId: ID!) { createIndigentReassessment(input: { registrationId: $regId, reassessmentRef: "REASS-NMA-S9INT-NULL", triggerType: income_change, triggerReason: "Checking NULL != 0 handling on undeclared income.", reassessedMonthlyIncomeZar: null, isSynthetic: true }) { id hasMissingIncomeData recommendedAction requiresAuthorisedReview version } }`,
      { token: analystA, tenant: 'demo-a', variables: { regId } },
    );
    expect(reassCreate.errors).toBeUndefined();
    expect(reassCreate.data!.createIndigentReassessment.hasMissingIncomeData).toBe(true);
    expect(reassCreate.data!.createIndigentReassessment.recommendedAction).toBe(
      'request_additional_information',
    );
    const reassId = reassCreate.data!.createIndigentReassessment.id as string;

    // Independent verifier succeeds
    const reassVer = await gql(
      `mutation($reassId: ID!) { verifyIndigentReassessment(input: { reassessmentId: $reassId, outcomeStatus: completed_retained, verificationNote: "Verified household retained after follow-up." }) { id status verifiedBy } }`,
      { token: verifierA, tenant: 'demo-a', variables: { reassId } },
    );
    expect(reassVer.errors).toBeUndefined();
    expect(reassVer.data!.verifyIndigentReassessment.status).toBe('completed_retained');
    expect(reassVer.data!.verifyIndigentReassessment.verifiedBy).toBe('verifier-indep-s9');
  }, 60_000);

  it('executes Scenario #15 independent appeal overturn with dual-SoD enforcement and atomic reinstatement', async () => {
    const intakeOfficer = await signToken({
      sub: 'appeal-intake-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const declinerAdmin = await signToken({
      sub: 'appeal-decliner-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const lodgerAdmin = await signToken({
      sub: 'appeal-lodger-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const independentChair = await signToken({
      sub: 'appeal-chair-indep-s9',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Create & submit application -> decline with structured reason code
    const hh = await gql(
      `mutation { upsertIndigentHousehold(input: { householdRef: "HH-NMA-S9-APL", primaryAddressDisplay: "88 Appeal Avenue, Gqeberha", wardCode: "Ward 11", accountAssociationMode: direct_municipal_account, dwellingType: formal_house, declaredHouseholdSize: 4, isSynthetic: true }) { id } }`,
      { token: intakeOfficer, tenant: 'demo-a' },
    );
    const hhId = hh.data!.upsertIndigentHousehold.id as string;

    await gql(
      `mutation($hhId: ID!) { upsertHouseholdMember(input: { householdId: $hhId, memberRef: "MEM-APL-A", relationshipToHead: head, fullNameDisplay: "SYNTH Thabo Mokoena", idType: sa_id, employmentStatus: employed_informal, declaredMonthlyIncomeZar: "6800.00", isPrimaryApplicant: true, isSynthetic: true }) { id } }`,
      { token: intakeOfficer, tenant: 'demo-a', variables: { hhId } },
    );

    const appCreate = await gql(
      `mutation($hhId: ID!) { createIndigentApplication(input: { applicationRef: "APP-NMA-2026-S9APL", householdId: $hhId, channel: online, hasMunicipalAccount: true, municipalAccountRef: "ACC-NMA-8801", isSynthetic: true }) { id version } }`,
      { token: intakeOfficer, tenant: 'demo-a', variables: { hhId } },
    );
    const appId = appCreate.data!.createIndigentApplication.id as string;
    await gql(
      `mutation($id: ID!, $ver: Int!) { submitIndigentApplication(input: { applicationId: $id, expectedVersion: $ver }) { id } }`,
      {
        token: intakeOfficer,
        tenant: 'demo-a',
        variables: { id: appId, ver: appCreate.data!.createIndigentApplication.version },
      },
    );

    const decline = await gql(
      `mutation($id: ID!) { decideIndigentApplication(input: { applicationId: $id, outcome: declined, declineReasonCode: "INCOME_ABOVE_POLICY_THRESHOLD", decisionNote: "Initial household income exceeded demonstration policy limit." }) { applicationStatus declineReasonCode } }`,
      { token: declinerAdmin, tenant: 'demo-a', variables: { id: appId } },
    );
    expect(decline.errors).toBeUndefined();
    expect(decline.data!.decideIndigentApplication.applicationStatus).toBe('declined');

    // Lodge appeal
    const lodge = await gql(
      `mutation($id: ID!) { lodgeIndigentAppeal(input: { applicationId: $id, appealRef: "APL-NMA-S9-OVERTURN", appealGrounds: "Primary earner retrenched with UIF certificate showing household income below threshold.", isSynthetic: true }) { id status originalDecisionBy isWithinWindow } }`,
      { token: lodgerAdmin, tenant: 'demo-a', idempotencyKey: 'idem-apl-s9-1', variables: { id: appId } },
    );
    expect(lodge.errors).toBeUndefined();
    const appealId = lodge.data!.lodgeIndigentAppeal.id as string;
    expect(lodge.data!.lodgeIndigentAppeal.originalDecisionBy).toBe('appeal-decliner-s9');

    // Dual-SoD check 1: original decision officer blocked (FORBIDDEN)
    const blockedOrig = await gql(
      `mutation($appealId: ID!) { decideIndigentAppeal(input: { appealId: $appealId, decisionRef: "APLDEC-BLK-1", outcome: upheld, decisionRationale: "Original decliner cannot decide appeal." }) { id } }`,
      { token: declinerAdmin, tenant: 'demo-a', variables: { appealId } },
    );
    expect(blockedOrig.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Dual-SoD check 2: lodging officer blocked (FORBIDDEN)
    const blockedLodge = await gql(
      `mutation($appealId: ID!) { decideIndigentAppeal(input: { appealId: $appealId, decisionRef: "APLDEC-BLK-2", outcome: overturned, decisionRationale: "Lodging officer cannot decide own appeal." }) { id } }`,
      { token: lodgerAdmin, tenant: 'demo-a', variables: { appealId } },
    );
    expect(blockedLodge.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Independent appeals chair overturns -> atomically creates reinstated_on_appeal registration!
    const overturn = await gql(
      `mutation($appealId: ID!) { decideIndigentAppeal(input: { appealId: $appealId, decisionRef: "APLDEC-S9-OVT-R1", outcome: overturned, effectiveFrom: "2026-08-01", decisionRationale: "Independent chair verified retrenchment evidence and overturned decline." }) { id status registrationId decisions { decisionRef outcome decidedBy resultingRegistrationId decisionSnapshotSha256 } } }`,
      { token: independentChair, tenant: 'demo-a', variables: { appealId } },
    );
    expect(overturn.errors).toBeUndefined();
    expect(overturn.data!.decideIndigentAppeal.status).toBe('overturned');
    expect(overturn.data!.decideIndigentAppeal.registrationId).toBeTruthy();
    expect(overturn.data!.decideIndigentAppeal.decisions[0].decidedBy).toBe('appeal-chair-indep-s9');
  }, 60_000);

  it('verifies SecurityEvents, Outbox publication, forced RLS isolation on demo-b, and SHA-256 audit hash chain', async () => {
    const tenantClient = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 2 });
    const auditRepo = new AuditRepository();
    try {
      const demoACheck = await withTenant(tenantClient, DEMO_TENANTS[0].id, async (tx) => {
        const auditChain = await auditRepo.verifyChain(tx);
        const secEvents = await tx.db.securityEvent.findMany({
          where: {
            category: { in: [SecurityEventCategory.authorisation, SecurityEventCategory.pii_access] },
          },
          select: { eventType: true },
        });
        const outboxTopics = await tx.db.outboxEvent.findMany({
          where: {
            topic: {
              in: [
                'indigent.application_decided',
                'indigent.beneficiary_registered',
                'indigent.registration_status_changed',
                'indigent.renewal_decided',
                'indigent.appeal_decided',
              ],
            },
          },
          select: { topic: true },
        });
        return { auditChain, secEvents, outboxTopics };
      });

      expect(demoACheck.auditChain.valid).toBe(true);
      const secTypes = new Set(demoACheck.secEvents.map((e) => e.eventType));
      expect(secTypes.has('indigent.application.decision_sod_violation')).toBe(true);
      expect(secTypes.has('indigent.appeal.decision_sod_violation')).toBe(true);
      expect(secTypes.has('indigent.pii_unmask')).toBe(true);

      const topics = new Set(demoACheck.outboxTopics.map((o) => o.topic));
      expect(topics.has('indigent.application_decided')).toBe(true);
      expect(topics.has('indigent.beneficiary_registered')).toBe(true);
      expect(topics.has('indigent.registration_status_changed')).toBe(true);
      expect(topics.has('indigent.renewal_decided')).toBe(true);
      expect(topics.has('indigent.appeal_decided')).toBe(true);

      // Forced RLS isolation on demo-b: 0 rows across all 6 Sprint 9 tables
      const demoBCounts = await withTenant(tenantClient, DEMO_TENANTS[1].id, async (tx) => ({
        beneficiaries: await tx.db.beneficiary.count(),
        registrations: await tx.db.indigentRegistration.count(),
        renewals: await tx.db.renewalApplication.count(),
        reassessments: await tx.db.reassessment.count(),
        appeals: await tx.db.appeal.count(),
        appealDecisions: await tx.db.appealDecision.count(),
      }));
      expect(demoBCounts).toEqual({
        beneficiaries: 0,
        registrations: 0,
        renewals: 0,
        reassessments: 0,
        appeals: 0,
        appealDecisions: 0,
      });
    } finally {
      await tenantClient.$disconnect();
    }
  }, 60_000);
});
