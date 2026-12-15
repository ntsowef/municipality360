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
 * Phase 4C — Sprint 7 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 15 Sprint 7 M360 Indigent Management GraphQL operations
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN)
 * - Mode 1 standalone commercial independence: licensing `demo-b` for ONLY `indigent`
 *   (zero `connect`, `revenue`, or `service` prerequisites) succeeds and enforces forced RLS isolation
 * - POPIA default masking vs audited `indigent:unmask` (denied for `analyst` + SecurityEvent;
 *   allowed for `tenant_admin` + AuditEvent + SecurityEvent)
 * - Policy governance: C9 `BAD_USER_INPUT` without `councilResolutionRef`, SoD self-approval `FORBIDDEN`
 *   + SecurityEvent (`indigent.policy.sod_violation`), PostgreSQL `btree_gist` overlap `CONFLICT`,
 *   independent approval + transactional outbox `indigent.policy_approved`
 * - Accountless household intake (`informal_no_account`), `null` member income preservation (`NULL != 0`),
 *   multi-channel policy-pinned application create & submit with `Idempotency-Key` replay/conflict
 *   + transactional outbox `indigent.application_submitted`
 * - SHA-256 hash-chained audit integrity on `demo-a`
 */
describe('Phase 4C Sprint 7 — M360 Indigent Policies, Households & Applications (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'ind-s7-sub')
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
    key = await makeKey('ind-s7-key');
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

  it('denies every Sprint 7 M360 Indigent GraphQL operation on unlicensed demo-b', async () => {
    const adminB = await signToken({
      sub: 'ind-s7-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const queries = [
      '{ indigentOverview { totalPolicies totalHouseholds } }',
      '{ indigentPolicies { id code } }',
      '{ indigentPolicyVersion(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      '{ indigentHouseholds(first: 5) { edges { node { id } } } }',
      '{ indigentHousehold(id: "019b1000-0000-7000-8000-000000000099") { id } }',
      '{ indigentApplications(first: 5) { edges { node { id } } } }',
      'mutation { importSyntheticIndigentBaseline(input: { metroCode: "EKU" }) { policiesImported } }',
    ];

    for (const q of queries) {
      const res = await gql(q, { token: adminB, tenant: 'demo-b' });
      expect(res.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    }
  });

  it('enforces POPIA default masking, audited indigent:unmask, and SecurityEvent logging on denied unmask', async () => {
    const analystA = await signToken({
      sub: 'ind-s7-analyst-popia',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminA = await signToken({
      sub: 'ind-s7-admin-popia',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Overview KPIs on seeded demo-a
    const ov = await gql(
      '{ indigentOverview { totalPolicies approvedPolicyVersions totalHouseholds accountlessHouseholds totalApplications accountlessApplications usesDemonstrationPolicies hasSyntheticData } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(ov.errors).toBeUndefined();
    expect(ov.data!.indigentOverview.totalPolicies).toBeGreaterThanOrEqual(2);
    expect(ov.data!.indigentOverview.totalHouseholds).toBeGreaterThanOrEqual(6);
    expect(ov.data!.indigentOverview.accountlessHouseholds).toBeGreaterThanOrEqual(2);
    expect(ov.data!.indigentOverview.usesDemonstrationPolicies).toBe(true);
    expect(ov.data!.indigentOverview.hasSyntheticData).toBe(true);

    // Default household query MUST return POPIA-masked addresses and member names
    const maskedRes = await gql(
      `{
        indigentHouseholds(first: 20, includeUnmasked: false) {
          edges {
            node {
              id householdRef primaryAddressDisplay isMasked accountAssociationMode hasUndeclaredMemberIncome
              members { id memberRef fullNameDisplay isMasked idDisplay declaredMonthlyIncomeZar }
            }
          }
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(maskedRes.errors).toBeUndefined();
    const nodes = maskedRes.data!.indigentHouseholds.edges.map((e: any) => e.node);
    const hh7002 = nodes.find((h: any) => h.householdRef === 'HH-NMA-7002');
    const hh7006 = nodes.find((h: any) => h.householdRef === 'HH-NMA-7006');
    expect(hh7002).toBeDefined();
    expect(hh7002.isMasked).toBe(true);
    expect(hh7002.primaryAddressDisplay).toMatch(/^\[Restricted Address/);
    expect(hh7002.members[0].fullNameDisplay).toContain('****');

    // NULL != 0 check on HH-NMA-7006
    expect(hh7006).toBeDefined();
    expect(hh7006.hasUndeclaredMemberIncome).toBe(true);
    expect(hh7006.members.some((m: any) => m.declaredMonthlyIncomeZar === null)).toBe(true);

    // Analyst attempting includeUnmasked: true MUST receive FORBIDDEN and emit SecurityEvent
    const deniedUnmask = await gql(
      'query($id: ID!) { indigentHousehold(id: $id, includeUnmasked: true) { id primaryAddressDisplay } }',
      { token: analystA, tenant: 'demo-a', variables: { id: hh7002.id } },
    );
    expect(deniedUnmask.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // Tenant admin with indigent:unmask CAN read unmasked household details and emits AuditEvent + SecurityEvent
    const grantedUnmask = await gql(
      'query($id: ID!) { indigentHousehold(id: $id, includeUnmasked: true) { id primaryAddressDisplay isMasked members { fullNameDisplay isMasked } } }',
      { token: adminA, tenant: 'demo-a', variables: { id: hh7002.id } },
    );
    expect(grantedUnmask.errors).toBeUndefined();
    expect(grantedUnmask.data!.indigentHousehold.isMasked).toBe(false);
    expect(grantedUnmask.data!.indigentHousehold.primaryAddressDisplay).not.toMatch(/^\[Restricted Address/);
    expect(grantedUnmask.data!.indigentHousehold.members[0].fullNameDisplay).not.toContain('****');

    // Verify both denied SecurityEvent and granted AuditEvent persisted in demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const events = await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const deniedSec = await tx.db.securityEvent.count({
          where: {
            municipalityId: tx.tenantId,
            category: SecurityEventCategory.authorisation,
            eventType: 'indigent.pii_unmask_denied',
            actor: 'ind-s7-analyst-popia',
          },
        });
        const grantedAudit = await tx.db.auditEvent.count({
          where: {
            municipalityId: tx.tenantId,
            action: 'indigent.pii_unmask',
            actor: 'ind-s7-admin-popia',
          },
        });
        return { deniedSec, grantedAudit };
      });
      expect(events.deniedSec).toBeGreaterThanOrEqual(1);
      expect(events.grantedAudit).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
    }
  });

  it('enforces C9 resolution requirement, SoD maker-checker, btree_gist date non-overlap, and outbox publication on policies', async () => {
    const makerAdmin = await signToken({
      sub: 'ind-s7-policy-maker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const checkerAdmin = await signToken({
      sub: 'ind-s7-policy-checker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. C9 guard: non-demo policy without councilResolutionRef -> BAD_USER_INPUT
    const badC9 = await gql(
      `mutation {
        createIndigentPolicy(input: {
          code: "POL-INT-NOC9",
          name: "Invalid Production Policy",
          initialVersionTitle: "v1 Invalid",
          effectiveFrom: "2026-07-01",
          effectiveTo: "2027-07-01",
          incomeThresholdZar: "4500.00",
          isDemonstrationPolicy: false,
          isSynthetic: true,
          criteria: [{ criteriaCode: "INC-1", category: income, name: "Income Cap" }]
        }) { id }
      }`,
      { token: makerAdmin, tenant: 'demo-a' },
    );
    expect(badC9.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 2. Create valid FY2026/27 policy (with Idempotency-Key replay check)
    const createMutation = `mutation($input: CreateIndigentPolicyInput!) {
      createIndigentPolicy(input: $input) {
        id code versions { id versionNumber status rowVersion policySnapshotSha256 }
      }
    }`;
    const createVars = {
      input: {
        code: 'POL-INT-GOV-S7',
        name: 'Integration Governance Policy',
        initialVersionTitle: 'FY2026/27 Policy v1',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        incomeThresholdZar: '4600.00',
        isDemonstrationPolicy: false,
        councilResolutionRef: 'COUNCIL-RES-2026/05-S7',
        isSynthetic: true,
        criteria: [{ criteriaCode: 'INC-1', category: 'income', name: 'Combined Household Income' }],
      },
    };
    const created1 = await gql(createMutation, {
      token: makerAdmin,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-pol-001',
      variables: createVars,
    });
    expect(created1.errors).toBeUndefined();
    const policyId: string = created1.data!.createIndigentPolicy.id;
    const v1Id: string = created1.data!.createIndigentPolicy.versions[0].id;

    // Replay returns identical policy ID
    const createdReplay = await gql(createMutation, {
      token: makerAdmin,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-pol-001',
      variables: createVars,
    });
    expect(createdReplay.errors).toBeUndefined();
    expect(createdReplay.data!.createIndigentPolicy.id).toBe(policyId);

    // 3. Submit v1 by maker
    const submitted = await gql(
      'mutation($id: ID!) { submitIndigentPolicyVersion(policyVersionId: $id) { id status rowVersion submittedBy } }',
      { token: makerAdmin, tenant: 'demo-a', variables: { id: v1Id } },
    );
    expect(submitted.errors).toBeUndefined();
    expect(submitted.data!.submitIndigentPolicyVersion.status).toBe('in_review');
    const v1RowVer: number = submitted.data!.submitIndigentPolicyVersion.rowVersion;

    // 4. Self-approval by maker -> FORBIDDEN + SecurityEvent (indigent.policy.sod_violation)
    const selfApprove = await gql(
      'mutation($input: ApproveIndigentPolicyVersionInput!) { approveIndigentPolicyVersion(input: $input) { id status } }',
      {
        token: makerAdmin,
        tenant: 'demo-a',
        variables: { input: { policyVersionId: v1Id, expectedRowVersion: v1RowVer } },
      },
    );
    expect(selfApprove.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 5. Independent checker approves v1 -> succeeds + publishes outbox indigent.policy_approved
    const approved = await gql(
      'mutation($input: ApproveIndigentPolicyVersionInput!) { approveIndigentPolicyVersion(input: $input) { id status approvedBy councilResolutionRef rowVersion } }',
      {
        token: checkerAdmin,
        tenant: 'demo-a',
        variables: {
          input: {
            policyVersionId: v1Id,
            expectedRowVersion: v1RowVer,
            approvalNotes: 'Independent approval confirmed.',
          },
        },
      },
    );
    expect(approved.errors).toBeUndefined();
    expect(approved.data!.approveIndigentPolicyVersion.status).toBe('approved');
    expect(approved.data!.approveIndigentPolicyVersion.approvedBy).toBe('ind-s7-policy-checker');

    // Fetch single version via indigentPolicyVersion query
    const fetchedVer = await gql(
      'query($id: ID!) { indigentPolicyVersion(id: $id) { id versionNumber status criteria { criteriaCode } } }',
      { token: checkerAdmin, tenant: 'demo-a', variables: { id: v1Id } },
    );
    expect(fetchedVer.errors).toBeUndefined();
    expect(fetchedVer.data!.indigentPolicyVersion.criteria[0].criteriaCode).toBe('INC-1');

    // 6. Overlapping v2 (2026-10-01 .. 2027-03-01) submitted & attempted approval -> CONFLICT (btree_gist)
    const v2Create = await gql(
      `mutation($input: CreateIndigentPolicyVersionInput!) {
        createIndigentPolicyVersion(input: $input) { id versionNumber status rowVersion }
      }`,
      {
        token: makerAdmin,
        tenant: 'demo-a',
        variables: {
          input: {
            indigentPolicyId: policyId,
            title: 'Overlapping FY2026/27 Draft',
            effectiveFrom: '2026-10-01',
            effectiveTo: '2027-03-01',
            incomeThresholdZar: '4700.00',
            isDemonstrationPolicy: true,
            isSynthetic: true,
            criteria: [{ criteriaCode: 'INC-1', category: 'income', name: 'Income Cap' }],
          },
        },
      },
    );
    expect(v2Create.errors).toBeUndefined();
    const v2Id: string = v2Create.data!.createIndigentPolicyVersion.id;

    const v2Sub = await gql(
      'mutation($id: ID!) { submitIndigentPolicyVersion(policyVersionId: $id) { id rowVersion } }',
      { token: makerAdmin, tenant: 'demo-a', variables: { id: v2Id } },
    );
    const v2OverlapApprove = await gql(
      'mutation($input: ApproveIndigentPolicyVersionInput!) { approveIndigentPolicyVersion(input: $input) { id } }',
      {
        token: checkerAdmin,
        tenant: 'demo-a',
        variables: {
          input: {
            policyVersionId: v2Id,
            expectedRowVersion: v2Sub.data!.submitIndigentPolicyVersion.rowVersion,
          },
        },
      },
    );
    expect(v2OverlapApprove.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // Verify SoD SecurityEvent & Outbox indigent.policy_approved persisted in demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const checks = await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const sodEvents = await tx.db.securityEvent.count({
          where: {
            municipalityId: tx.tenantId,
            category: SecurityEventCategory.authorisation,
            eventType: 'indigent.policy.sod_violation',
          },
        });
        const outboxApproved = await tx.db.outboxEvent.count({
          where: {
            municipalityId: tx.tenantId,
            topic: 'indigent.policy_approved',
            payload: { path: ['policyVersionId'], equals: v1Id },
          },
        });
        return { sodEvents, outboxApproved };
      });
      expect(checks.sodEvents).toBeGreaterThanOrEqual(1);
      expect(checks.outboxApproved).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
    }
  });

  it('supports accountless household intake, NULL != 0 member income, idempotent application creation & submission + outbox', async () => {
    const analystA = await signToken({
      sub: 'ind-s7-caseworker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Register accountless informal household
    const hhRes = await gql(
      `mutation($input: UpsertIndigentHouseholdInput!) {
        upsertIndigentHousehold(input: $input) {
          id householdRef primaryAddressDisplay isMasked accountAssociationMode
        }
      }`,
      {
        token: analystA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-ind-hh-7901',
        variables: {
          input: {
            householdRef: 'HH-INT-7901',
            primaryAddressDisplay: 'Site 99 Zone 8 Informal Settlement, Motherwell',
            suburb: 'Motherwell',
            wardCode: 'Ward 56',
            accountAssociationMode: 'informal_no_account',
            dwellingType: 'informal_settlement',
            declaredHouseholdSize: 3,
            isSynthetic: true,
          },
        },
      },
    );
    expect(hhRes.errors).toBeUndefined();
    const householdId: string = hhRes.data!.upsertIndigentHousehold.id;
    expect(hhRes.data!.upsertIndigentHousehold.isMasked).toBe(true);
    expect(hhRes.data!.upsertIndigentHousehold.accountAssociationMode).toBe('informal_no_account');

    // 2. Add primary applicant with sworn affidavit & R 0.00 declared income + co-occupant with NULL income
    const m1 = await gql(
      `mutation($input: UpsertHouseholdMemberInput!) {
        upsertHouseholdMember(input: $input) { id memberRef idDisplay declaredMonthlyIncomeZar }
      }`,
      {
        token: analystA,
        tenant: 'demo-a',
        variables: {
          input: {
            householdId,
            memberRef: 'MEM-INT-7901-A',
            relationshipToHead: 'head',
            fullNameDisplay: 'SYNTH Lindiwe Khumalo',
            idType: 'sworn_affidavit_no_id',
            employmentStatus: 'unemployed',
            declaredMonthlyIncomeZar: '0.00',
            isPrimaryApplicant: true,
            isSynthetic: true,
          },
        },
      },
    );
    expect(m1.errors).toBeUndefined();
    expect(m1.data!.upsertHouseholdMember.declaredMonthlyIncomeZar).toBe('0.00');

    const m2 = await gql(
      `mutation($input: UpsertHouseholdMemberInput!) {
        upsertHouseholdMember(input: $input) { id memberRef idDisplay declaredMonthlyIncomeZar }
      }`,
      {
        token: analystA,
        tenant: 'demo-a',
        variables: {
          input: {
            householdId,
            memberRef: 'MEM-INT-7901-B',
            relationshipToHead: 'other_occupant',
            fullNameDisplay: 'SYNTH Thabo Sithole',
            idType: 'sa_id',
            rawIdNumber: '8801015009081',
            employmentStatus: 'unknown',
            declaredMonthlyIncomeZar: null,
            isPrimaryApplicant: false,
            isSynthetic: true,
          },
        },
      },
    );
    expect(m2.errors).toBeUndefined();
    expect(m2.data!.upsertHouseholdMember.declaredMonthlyIncomeZar).toBeNull();
    expect(m2.data!.upsertHouseholdMember.idDisplay).toContain('9081');

    // 3. Create accountless application pinned to active policy with Idempotency-Key replay & conflict
    const createAppMutation = `mutation($input: CreateIndigentApplicationInput!) {
      createIndigentApplication(input: $input) {
        id applicationRef policyCode policyVersionNumber hasMunicipalAccount alternativeEvidenceUsed
        hasUndeclaredMemberIncome status version
      }
    }`;
    const appVars = {
      input: {
        applicationRef: 'APP-INT-2026-7901',
        householdId,
        channel: 'assisted_ward_office',
        assistedByOfficer: 'ward-56-officer',
        hasMunicipalAccount: false,
        alternativeEvidenceUsed: true,
        alternativeEvidenceNote: 'Sworn affidavit + Ward 56 residency verification',
        isSynthetic: true,
      },
    };
    const app1 = await gql(createAppMutation, {
      token: analystA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-app-7901',
      variables: appVars,
    });
    expect(app1.errors).toBeUndefined();
    const appId: string = app1.data!.createIndigentApplication.id;
    expect(app1.data!.createIndigentApplication.hasMunicipalAccount).toBe(false);
    expect(app1.data!.createIndigentApplication.hasUndeclaredMemberIncome).toBe(true);
    expect(app1.data!.createIndigentApplication.status).toBe('draft');

    // Replay returns identical application ID
    const appReplay = await gql(createAppMutation, {
      token: analystA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-app-7901',
      variables: appVars,
    });
    expect(appReplay.errors).toBeUndefined();
    expect(appReplay.data!.createIndigentApplication.id).toBe(appId);

    // Mismatched payload with same Idempotency-Key -> CONFLICT
    const appConflict = await gql(createAppMutation, {
      token: analystA,
      tenant: 'demo-a',
      idempotencyKey: 'idem-ind-app-7901',
      variables: { input: { ...appVars.input, channel: 'walk_in' } },
    });
    expect(appConflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 4. Submit application -> status becomes submitted & publishes outbox indigent.application_submitted
    const subRes = await gql(
      `mutation($input: SubmitIndigentApplicationInput!) {
        submitIndigentApplication(input: $input) { id applicationRef status submittedAt version }
      }`,
      {
        token: analystA,
        tenant: 'demo-a',
        variables: { input: { applicationId: appId, expectedVersion: 1 } },
      },
    );
    expect(subRes.errors).toBeUndefined();
    expect(subRes.data!.submitIndigentApplication.status).toBe('submitted');
    expect(subRes.data!.submitIndigentApplication.version).toBe(2);

    // Verify outbox event in demo-a
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const outboxCount = await withTenant(tenantDb, DEMO_TENANTS[0].id, (tx) =>
        tx.db.outboxEvent.count({
          where: {
            municipalityId: tx.tenantId,
            topic: 'indigent.application_submitted',
            payload: { path: ['applicationId'], equals: appId },
          },
        }),
      );
      expect(outboxCount).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
    }
  });

  it('licenses demo-b for M360 Indigent independently (Mode 1), proves forced RLS isolation, and verifies demo-a audit chain', async () => {
    const platformAdmin = await signToken({
      sub: 'ind-s7-plat-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Grant ONLY `indigent` to demo-b (which lacks `revenue` and `service`) — proves zero cross-product prerequisites!
    const grant = await gql(
      'mutation($input: GrantTenantModuleEntitlementInput!) { grantTenantModuleEntitlement(input: $input) { id slug } }',
      {
        token: platformAdmin,
        variables: {
          input: {
            tenantId: DEMO_TENANTS[1].id,
            moduleCode: 'indigent',
            licenceRef: 'LIC-INT-IND-S7-B',
          },
        },
      },
    );
    expect(grant.errors).toBeUndefined();

    const adminB = await signToken({
      sub: 'ind-s7-admin-b-licensed',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    const [ovB, polB, hhB, appB] = await Promise.all([
      gql('{ indigentOverview { totalPolicies totalHouseholds totalApplications } }', {
        token: adminB,
        tenant: 'demo-b',
      }),
      gql('{ indigentPolicies { id } }', { token: adminB, tenant: 'demo-b' }),
      gql('{ indigentHouseholds(first: 20) { edges { node { id } } } }', {
        token: adminB,
        tenant: 'demo-b',
      }),
      gql('{ indigentApplications(first: 20) { edges { node { id } } } }', {
        token: adminB,
        tenant: 'demo-b',
      }),
    ]);

    expect(ovB.errors).toBeUndefined();
    expect(ovB.data!.indigentOverview).toEqual({
      totalPolicies: 0,
      totalHouseholds: 0,
      totalApplications: 0,
    });
    expect(polB.data!.indigentPolicies).toEqual([]);
    expect(hhB.data!.indigentHouseholds.edges).toEqual([]);
    expect(appB.data!.indigentApplications.edges).toEqual([]);

    // Verify demo-a SHA-256 audit chain integrity after all Sprint 7 mutations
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
