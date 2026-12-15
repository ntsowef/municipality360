import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuditRepository,
  createPlatformClient,
  createTenantClient,
  DEMO_TENANTS,
  IndigentAssessmentRepository,
  IndigentFoundationRepository,
  IndigentLifecycleRepository,
  LicenceStatus,
  SecurityEventCategory,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import {
  generateSyntheticIndigentSprint7Dataset,
  generateSyntheticIndigentSprint8Dataset,
  generateSyntheticIndigentSprint9Dataset,
} from '@m360/indigent-engine';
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
 * Phase 4C — Sprint 10 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 15 Sprint 10 M360 Indigent Benefit Type, Benefit Package, Account/Meter Association,
 *   Benefit Allocation & Approved Debt Relief GraphQL operations
 * - Mode 1 standalone licensing proof: `demo-b` enabled with `indigent` ONLY (WITHOUT `revenue`!)
 *   operates end-to-end without requiring an M360 Revenue licence (Phase 4 §5)
 * - AGENTS.md C9 council-resolution guard on non-demonstration schedules & packages + SecurityEvent
 * - Maker != checker DB SoD on BenefitAllocation authorisation + C4 non-disconnection protection
 * - DebtReliefApplication C3 read-only ERP instruction, C5 monetary separation (Requested vs Approved
 *   vs Verified Applied), and two-stage DB SoD (Stage 1 Decision + Stage 2 Independent ERP Verification)
 * - Idempotency-Key replay & conflict, transactional outbox topics, forced RLS & SHA-256 audit chain
 */
describe('Phase 4C Sprint 10 — M360 Indigent Benefit Packages, Allocations & Debt Relief (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'ind-s10-sub')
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
    key = await makeKey('ind-s10-key');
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
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication<NestExpressApplication>();
    configureHttp(app);
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    jwksServer?.close();
    await Promise.all([db?.stop(), valkey?.stop()]);
  }, 60_000);

  it('enforces M360 Indigent entitlement and proves Mode 1 standalone operation WITHOUT M360 Revenue licence', async () => {
    const adminB = await signToken({
      sub: 's10-standalone-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const analystB = await signToken({
      sub: 's10-standalone-analyst-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Before enabling indigent on demo-b, GraphQL denies with FORBIDDEN
    const unlicensed = await gql('{ indigentBenefitsSummary { totalBenefitTypes } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(unlicensed.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 2. Grant ONLY `indigent` (explicitly NO `revenue` module!) on demo-b
    const platformDb = createPlatformClient({ connectionString: db!.migratorUrl, poolMax: 1 });
    const tenantDb = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 1 });
    try {
      const indigentMod = await platformDb.module.findUniqueOrThrow({ where: { code: 'indigent' } });
      const entitlement = await platformDb.moduleEntitlement.upsert({
        where: { tenantId_moduleId: { tenantId: DEMO_TENANTS[1].id, moduleId: indigentMod.id } },
        update: { enabled: true, status: LicenceStatus.active },
        create: {
          tenantId: DEMO_TENANTS[1].id,
          moduleId: indigentMod.id,
          enabled: true,
          status: LicenceStatus.active,
          effectiveFrom: new Date('2026-07-01T00:00:00Z'),
          licenceRef: 'DEMO-B-STANDALONE-INDIGENT-TEST',
        },
      });
      const features = await platformDb.moduleFeature.findMany({ where: { moduleId: indigentMod.id } });
      for (const feat of features) {
        await platformDb.featureEntitlement.upsert({
          where: {
            moduleEntitlementId_featureId: {
              moduleEntitlementId: entitlement.id,
              featureId: feat.id,
            },
          },
          update: { enabled: true },
          create: {
            moduleEntitlementId: entitlement.id,
            featureId: feat.id,
            enabled: true,
          },
        });
      }

      // Confirm demo-b still has ZERO revenue entitlement
      const revenueMod = await platformDb.module.findUniqueOrThrow({ where: { code: 'revenue' } });
      const revEnt = await platformDb.moduleEntitlement.findUnique({
        where: { tenantId_moduleId: { tenantId: DEMO_TENANTS[1].id, moduleId: revenueMod.id } },
      });
      expect(revEnt?.enabled ?? false).toBe(false);

      // Seed Sprint 7-9 foundation on demo-b (no Revenue data at all)
      await withTenant(tenantDb, DEMO_TENANTS[1].id, async (tx) => {
        await new IndigentFoundationRepository().importSyntheticIndigentSprint7(
          tx,
          generateSyntheticIndigentSprint7Dataset('EKU'),
          'standalone-test',
        );
        await new IndigentAssessmentRepository().importSyntheticIndigentSprint8(
          tx,
          generateSyntheticIndigentSprint8Dataset('EKU'),
          'standalone-test',
        );
        await new IndigentLifecycleRepository().importSyntheticIndigentSprint9(
          tx,
          generateSyntheticIndigentSprint9Dataset('EKU'),
        );
      });

      // Run Sprint 10 synthetic import + standalone informal voucher allocation on demo-b WITHOUT M360 Revenue
      const imp = await gql(
        `mutation {
          importSyntheticIndigentSprint10(input: { metroCode: "EKU" }) {
            metroCode benefitTypesImported benefitPackagesImported allocationsImported debtReliefImported
          }
        }`,
        { token: adminB, tenant: 'demo-b' },
      );
      expect(imp.errors).toBeUndefined();
      expect(imp.data!.importSyntheticIndigentSprint10.benefitTypesImported).toBe(5);
      expect(imp.data!.importSyntheticIndigentSprint10.allocationsImported).toBe(6);

      // Create an extra standalone communal standpipe allocation with NULL customerAccountId & NULL meterId
      const regs = await gql('{ indigentRegistrations(first: 10) { edges { node { id registrationRef } } } }', {
        token: analystB,
        tenant: 'demo-b',
      });
      const pkgs = await gql('{ indigentBenefitPackages { id packageCode } }', {
        token: analystB,
        tenant: 'demo-b',
      });
      const types = await gql('{ indigentBenefitTypes { id code } }', {
        token: analystB,
        tenant: 'demo-b',
      });
      const activeReg = regs.data!.indigentRegistrations.edges.find(
        (e: any) => e.node.registrationRef === 'REG-EKU-2026-7002',
      ).node;
      const informalPkg = pkgs.data!.indigentBenefitPackages.find(
        (p: any) => p.packageCode === 'PKG-EKU-INFORMAL-V1',
      );
      const waterType = types.data!.indigentBenefitTypes.find((t: any) => t.code === 'FBW-WATER');

      const alloc = await gql(
        `mutation($input: CreateIndigentBenefitAllocationInput!) {
          createIndigentBenefitAllocation(input: $input) {
            id allocationRef associationMode customerAccountId meterId communalPointRef allocationStatus essentialServicesProtected
          }
        }`,
        {
          token: analystB,
          tenant: 'demo-b',
          variables: {
            input: {
              registrationId: activeReg.id,
              benefitPackageId: informalPkg.id,
              benefitTypeId: waterType.id,
              allocationRef: 'ALLOC-EKU-STANDALONE-01',
              associationMode: 'shared_or_communal_meter',
              communalPointRef: 'STANDPIPE-EKU-STANDALONE-01',
              allocatedMonthlyQuantity: '6.0000',
              allocatedMonthlyValueZar: '185.00',
              effectiveFrom: '2026-07-01',
              effectiveTo: '2027-06-30',
              isSynthetic: true,
            },
          },
        },
      );
      expect(alloc.errors).toBeUndefined();
      expect(alloc.data!.createIndigentBenefitAllocation.customerAccountId).toBeNull();
      expect(alloc.data!.createIndigentBenefitAllocation.meterId).toBeNull();
      expect(alloc.data!.createIndigentBenefitAllocation.communalPointRef).toBe(
        'STANDPIPE-EKU-STANDALONE-01',
      );
      expect(alloc.data!.createIndigentBenefitAllocation.essentialServicesProtected).toBe(true);

      // Clean up demo-b temporary Sprint 10 rows and revoke temporary indigent entitlement
      await withTenant(tenantDb, DEMO_TENANTS[1].id, async (tx) => {
        await tx.db.debtReliefApplication.deleteMany({ where: { municipalityId: tx.tenantId } });
        await tx.db.benefitAllocation.deleteMany({ where: { municipalityId: tx.tenantId } });
        await tx.db.benefitPackage.deleteMany({ where: { municipalityId: tx.tenantId } });
        await tx.db.benefitType.deleteMany({ where: { municipalityId: tx.tenantId } });
      });
      await platformDb.moduleEntitlement.update({
        where: { id: entitlement.id },
        data: { enabled: false },
      });
    } finally {
      await tenantDb.$disconnect();
      await platformDb.$disconnect();
    }
  });

  it('enforces C9 councilResolutionRef guard on non-demonstration schedules & packages with SecurityEvent and Idempotency-Key', async () => {
    const adminA = await signToken({
      sub: 's10-c9-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. C9 violation: non-demonstration BenefitType without councilResolutionRef -> BAD_USER_INPUT
    const c9FailType = await gql(
      `mutation($input: UpsertIndigentBenefitTypeInput!) {
        upsertIndigentBenefitType(input: $input) { id code }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            code: 'FBW-OFFICIAL-FAIL',
            name: 'Unresolved Official Water Schedule',
            category: 'free_basic_water',
            unitType: 'kilolitres_per_month',
            monthlyQuantityAllowance: '6.0000',
            isDemonstrationSchedule: false,
            isSynthetic: true,
          },
        },
      },
    );
    expect(c9FailType.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 2. With verified councilResolutionRef -> succeeds + Idempotency-Key replay & conflict
    const validTypeInput = {
      code: 'FBW-OFFICIAL-C9',
      name: 'Council-Approved Free Basic Water Schedule',
      category: 'free_basic_water',
      unitType: 'kilolitres_per_month',
      monthlyQuantityAllowance: '6.0000',
      monthlySubsidyCapZar: '190.00',
      isDemonstrationSchedule: false,
      councilResolutionRef: 'COUNCIL-RES-2026-88',
      isSynthetic: true,
    };
    const firstCreate = await gql(
      `mutation($input: UpsertIndigentBenefitTypeInput!) {
        upsertIndigentBenefitType(input: $input) { id code councilResolutionRef isDemonstrationSchedule }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-s10-bt-c9-01',
        variables: { input: validTypeInput },
      },
    );
    expect(firstCreate.errors).toBeUndefined();
    expect(firstCreate.data!.upsertIndigentBenefitType.isDemonstrationSchedule).toBe(false);
    expect(firstCreate.data!.upsertIndigentBenefitType.councilResolutionRef).toBe('COUNCIL-RES-2026-88');

    const replayCreate = await gql(
      `mutation($input: UpsertIndigentBenefitTypeInput!) {
        upsertIndigentBenefitType(input: $input) { id code }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-s10-bt-c9-01',
        variables: { input: validTypeInput },
      },
    );
    expect(replayCreate.errors).toBeUndefined();
    expect(replayCreate.data!.upsertIndigentBenefitType.id).toBe(
      firstCreate.data!.upsertIndigentBenefitType.id,
    );

    const conflictCreate = await gql(
      `mutation($input: UpsertIndigentBenefitTypeInput!) {
        upsertIndigentBenefitType(input: $input) { id }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        idempotencyKey: 'idem-s10-bt-c9-01',
        variables: { input: { ...validTypeInput, name: 'Tampered Payload' } },
      },
    );
    expect(conflictCreate.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 3. C9 guard on BenefitPackage + deterministic SHA-256 snapshot
    const policies = await gql('{ indigentPolicies { id versions { id status } } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    const approvedVer = policies.data!.indigentPolicies[0].versions.find(
      (v: any) => v.status === 'approved',
    );

    const c9FailPkg = await gql(
      `mutation($input: UpsertIndigentBenefitPackageInput!) {
        upsertIndigentBenefitPackage(input: $input) { id }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            policyVersionId: approvedVer.id,
            packageCode: 'PKG-C9-FAIL',
            name: 'Unresolved Official Package',
            eligibilityTier: 'tier_1',
            entitlements: [
              { benefitTypeCode: 'FBW-OFFICIAL-C9', defaultAssociationMode: 'direct_municipal_account' },
            ],
            isDemonstrationPackage: false,
            isSynthetic: true,
          },
        },
      },
    );
    expect(c9FailPkg.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    const okPkg = await gql(
      `mutation($input: UpsertIndigentBenefitPackageInput!) {
        upsertIndigentBenefitPackage(input: $input) {
          id packageCode packageSnapshotSha256 councilResolutionRef isDemonstrationPackage
        }
      }`,
      {
        token: adminA,
        tenant: 'demo-a',
        variables: {
          input: {
            policyVersionId: approvedVer.id,
            packageCode: 'PKG-C9-OFFICIAL',
            name: 'Council Approved Package FY2026/27',
            eligibilityTier: 'tier_1_council',
            entitlements: [
              {
                benefitTypeCode: 'FBW-OFFICIAL-C9',
                monthlyQuantityOverride: '6.0000',
                defaultAssociationMode: 'direct_municipal_account',
              },
            ],
            isDemonstrationPackage: false,
            councilResolutionRef: 'COUNCIL-RES-2026-88',
            isSynthetic: true,
          },
        },
      },
    );
    expect(okPkg.errors).toBeUndefined();
    expect(okPkg.data!.upsertIndigentBenefitPackage.packageSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('executes BenefitAllocation lifecycle with maker-checker SoD, account/meter linking & C4 non-disconnection', async () => {
    const makerAnalyst = await signToken({
      sub: 's10-alloc-maker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const makerAsAdmin = await signToken({
      sub: 's10-alloc-maker',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const independentApprover = await signToken({
      sub: 's10-alloc-approver',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Query seeded Scenarios #12 & #13 summary and allocations
    const summary = await gql(
      `{
        indigentBenefitsSummary {
          totalBenefitTypes totalBenefitPackages totalBenefitAllocations
          approvedNotYetAllocatedCount allocatedPendingDeliveryCount accountlessOrCommunalAllocations
        }
      }`,
      { token: makerAnalyst, tenant: 'demo-a' },
    );
    expect(summary.errors).toBeUndefined();
    expect(summary.data!.indigentBenefitsSummary.approvedNotYetAllocatedCount).toBeGreaterThanOrEqual(1);
    expect(summary.data!.indigentBenefitsSummary.allocatedPendingDeliveryCount).toBeGreaterThanOrEqual(1);
    expect(summary.data!.indigentBenefitsSummary.accountlessOrCommunalAllocations).toBeGreaterThanOrEqual(2);

    const regs = await gql('{ indigentRegistrations(first: 10) { edges { node { id registrationRef } } } }', {
      token: makerAnalyst,
      tenant: 'demo-a',
    });
    const pkgs = await gql('{ indigentBenefitPackages { id packageCode } }', {
      token: makerAnalyst,
      tenant: 'demo-a',
    });
    const types = await gql('{ indigentBenefitTypes { id code } }', {
      token: makerAnalyst,
      tenant: 'demo-a',
    });
    const reg = regs.data!.indigentRegistrations.edges.find(
      (e: any) => e.node.registrationRef === 'REG-NMA-2026-7002',
    ).node;
    const pkg = pkgs.data!.indigentBenefitPackages.find(
      (p: any) => p.packageCode === 'PKG-NMA-INFORMAL-V1',
    );
    const elecType = types.data!.indigentBenefitTypes.find((t: any) => t.code === 'FBE-ELEC');

    // 1. Maker prepares allocation -> pending_authorisation
    const created = await gql(
      `mutation($input: CreateIndigentBenefitAllocationInput!) {
        createIndigentBenefitAllocation(input: $input) {
          id allocationRef allocationStatus deliveryState essentialServicesProtected createdBy version
        }
      }`,
      {
        token: makerAnalyst,
        tenant: 'demo-a',
        variables: {
          input: {
            registrationId: reg.id,
            benefitPackageId: pkg.id,
            benefitTypeId: elecType.id,
            allocationRef: 'ALLOC-INT-TEST-01',
            associationMode: 'informal_settlement_voucher',
            allocatedMonthlyQuantity: '50.0000',
            allocatedMonthlyValueZar: '145.00',
            effectiveFrom: '2026-07-01',
            effectiveTo: '2027-06-30',
            deliveryState: 'approved_not_yet_allocated',
            isSynthetic: true,
          },
        },
      },
    );
    expect(created.errors).toBeUndefined();
    const allocId: string = created.data!.createIndigentBenefitAllocation.id;
    expect(created.data!.createIndigentBenefitAllocation.allocationStatus).toBe('pending_authorisation');

    // 2. Same actor attempts self-authorisation -> FORBIDDEN (SoD) + SecurityEvent
    const selfAuth = await gql(
      `mutation($input: AuthoriseIndigentBenefitAllocationInput!) {
        authoriseIndigentBenefitAllocation(input: $input) { id }
      }`,
      {
        token: makerAsAdmin,
        tenant: 'demo-a',
        variables: { input: { allocationId: allocId } },
      },
    );
    expect(selfAuth.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 3. Independent approver authorises -> active
    const authorised = await gql(
      `mutation($input: AuthoriseIndigentBenefitAllocationInput!) {
        authoriseIndigentBenefitAllocation(input: $input) {
          id allocationStatus deliveryState authorisedBy version
        }
      }`,
      {
        token: independentApprover,
        tenant: 'demo-a',
        variables: {
          input: {
            allocationId: allocId,
            deliveryState: 'allocated_pending_delivery',
            expectedVersion: 1,
          },
        },
      },
    );
    expect(authorised.errors).toBeUndefined();
    expect(authorised.data!.authoriseIndigentBenefitAllocation.allocationStatus).toBe('active');
    expect(authorised.data!.authoriseIndigentBenefitAllocation.authorisedBy).toBe('s10-alloc-approver');

    // 4. Link communal standpipe reference via linkBenefitAllocationAccountMeter
    const linked = await gql(
      `mutation($input: LinkBenefitAllocationAccountMeterInput!) {
        linkBenefitAllocationAccountMeter(input: $input) {
          id associationMode communalPointRef version
        }
      }`,
      {
        token: makerAnalyst,
        tenant: 'demo-a',
        variables: {
          input: {
            allocationId: allocId,
            associationMode: 'shared_or_communal_meter',
            communalPointRef: 'STANDPIPE-NMA-W14-99',
            expectedVersion: 2,
          },
        },
      },
    );
    expect(linked.errors).toBeUndefined();
    expect(linked.data!.linkBenefitAllocationAccountMeter.communalPointRef).toBe('STANDPIPE-NMA-W14-99');

    // 5. Status update preserves C4 essentialServicesProtected = true
    const suspended = await gql(
      `mutation($input: UpdateIndigentBenefitAllocationStatusInput!) {
        updateIndigentBenefitAllocationStatus(input: $input) {
          id allocationStatus essentialServicesProtected statusReason version
        }
      }`,
      {
        token: independentApprover,
        tenant: 'demo-a',
        variables: {
          input: {
            allocationId: allocId,
            targetStatus: 'suspended',
            reason: 'Meter inspection pending; essential water/electricity never disconnected.',
            expectedVersion: 3,
          },
        },
      },
    );
    expect(suspended.errors).toBeUndefined();
    expect(suspended.data!.updateIndigentBenefitAllocationStatus.allocationStatus).toBe('suspended');
    expect(suspended.data!.updateIndigentBenefitAllocationStatus.essentialServicesProtected).toBe(true);
  });

  it('executes C3 read-only DebtReliefApplication workflow with C5 separation and two-stage DB SoD', async () => {
    const submitterAnalyst = await signToken({
      sub: 's10-dr-submitter',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const submitterAsAdmin = await signToken({
      sub: 's10-dr-submitter',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const approverAdmin = await signToken({
      sub: 's10-dr-approver',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const verifierOfficer = await signToken({
      sub: 's10-dr-verifier',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['verifier'] },
      amr: ['pwd', 'otp'],
    });

    const regs = await gql('{ indigentRegistrations(first: 10) { edges { node { id registrationRef } } } }', {
      token: submitterAnalyst,
      tenant: 'demo-a',
    });
    const reg = regs.data!.indigentRegistrations.edges.find(
      (e: any) => e.node.registrationRef === 'REG-NMA-2026-7001',
    ).node;

    // 1. Over-arrears write-off rejected -> BAD_USER_INPUT
    const overArrears = await gql(
      `mutation($input: CreateIndigentDebtReliefApplicationInput!) {
        createIndigentDebtReliefApplication(input: $input) { id }
      }`,
      {
        token: submitterAnalyst,
        tenant: 'demo-a',
        variables: {
          input: {
            registrationId: reg.id,
            debtReliefRef: 'DR-INT-OVER',
            arrearsBalanceAsOfZar: '1000.00',
            requestedWriteOffZar: '1200.00',
            writeOffConditionSummary: 'Invalid over-arrears test.',
            isSynthetic: true,
          },
        },
      },
    );
    expect(overArrears.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');

    // 2. Valid submission -> C3 requiresExternalErpExecution = true, C5 approved/verified NULL
    const created = await gql(
      `mutation($input: CreateIndigentDebtReliefApplicationInput!) {
        createIndigentDebtReliefApplication(input: $input) {
          id debtReliefRef status arrearsBalanceAsOfZar requestedWriteOffZar
          approvedWriteOffZar verifiedAppliedZar requiresExternalErpExecution version
        }
      }`,
      {
        token: submitterAnalyst,
        tenant: 'demo-a',
        variables: {
          input: {
            registrationId: reg.id,
            debtReliefRef: 'DR-INT-TEST-01',
            municipalAccountRef: 'ACC-NMA-IND-7001',
            arrearsBalanceAsOfZar: '5000.00',
            requestedWriteOffZar: '4200.00',
            writeOffConditionSummary: 'Once-off arrears write-off for external ERP posting (C3).',
            isSynthetic: true,
          },
        },
      },
    );
    expect(created.errors).toBeUndefined();
    const drId: string = created.data!.createIndigentDebtReliefApplication.id;
    expect(created.data!.createIndigentDebtReliefApplication.requiresExternalErpExecution).toBe(true);
    expect(created.data!.createIndigentDebtReliefApplication.approvedWriteOffZar).toBeNull();
    expect(created.data!.createIndigentDebtReliefApplication.verifiedAppliedZar).toBeNull();

    // 3. Stage 1 SoD: submitter attempting self-approval -> FORBIDDEN
    const stage1Sod = await gql(
      `mutation($input: DecideIndigentDebtReliefApplicationInput!) {
        decideIndigentDebtReliefApplication(input: $input) { id }
      }`,
      {
        token: submitterAsAdmin,
        tenant: 'demo-a',
        variables: {
          input: {
            debtReliefApplicationId: drId,
            outcome: 'approved_for_erp_instruction',
            approvedWriteOffZar: '4000.00',
            decisionNote: 'Invalid self-approval attempt by submitter.',
          },
        },
      },
    );
    expect(stage1Sod.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 4. Independent approver authorises R 4 000.00 ERP instruction (verifiedAppliedZar stays NULL!)
    const approved = await gql(
      `mutation($input: DecideIndigentDebtReliefApplicationInput!) {
        decideIndigentDebtReliefApplication(input: $input) {
          id status approvedWriteOffZar verifiedAppliedZar requiresExternalErpExecution decisionSnapshotSha256 version
        }
      }`,
      {
        token: approverAdmin,
        tenant: 'demo-a',
        variables: {
          input: {
            debtReliefApplicationId: drId,
            outcome: 'approved_for_erp_instruction',
            approvedWriteOffZar: '4000.00',
            decisionNote: 'Independent finance manager authorised R 4 000.00 ERP write-off instruction.',
            expectedVersion: 1,
          },
        },
      },
    );
    expect(approved.errors).toBeUndefined();
    expect(approved.data!.decideIndigentDebtReliefApplication.status).toBe('approved_for_erp_instruction');
    expect(approved.data!.decideIndigentDebtReliefApplication.approvedWriteOffZar).toBe('4000.00');
    expect(approved.data!.decideIndigentDebtReliefApplication.verifiedAppliedZar).toBeNull();
    expect(approved.data!.decideIndigentDebtReliefApplication.decisionSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);

    // 5. Stage 2 SoD: approver attempting self-verification of ERP journal -> FORBIDDEN
    const stage2Sod = await gql(
      `mutation($input: ConfirmIndigentDebtReliefAppliedInput!) {
        confirmIndigentDebtReliefApplied(input: $input) { id }
      }`,
      {
        token: approverAdmin,
        tenant: 'demo-a',
        variables: {
          input: {
            debtReliefApplicationId: drId,
            verifiedAppliedZar: '3950.00',
            erpJournalRef: 'ERP-JRN-2026-4410',
            verificationNote: 'Approver attempting invalid self-verification.',
          },
        },
      },
    );
    expect(stage2Sod.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 6. Independent verifier confirms external ERP journal posting (C5 separation preserved!)
    const verified = await gql(
      `mutation($input: ConfirmIndigentDebtReliefAppliedInput!) {
        confirmIndigentDebtReliefApplied(input: $input) {
          id status approvedWriteOffZar verifiedAppliedZar erpJournalRef verifiedBy requiresExternalErpExecution
        }
      }`,
      {
        token: verifierOfficer,
        tenant: 'demo-a',
        variables: {
          input: {
            debtReliefApplicationId: drId,
            verifiedAppliedZar: '3950.00',
            erpJournalRef: 'ERP-JRN-2026-4410',
            verificationNote: 'Independent finance verifier reconciled ERP journal ERP-JRN-2026-4410.',
            expectedVersion: 2,
          },
        },
      },
    );
    expect(verified.errors).toBeUndefined();
    expect(verified.data!.confirmIndigentDebtReliefApplied.status).toBe('verified_applied');
    expect(verified.data!.confirmIndigentDebtReliefApplied.approvedWriteOffZar).toBe('4000.00');
    expect(verified.data!.confirmIndigentDebtReliefApplied.verifiedAppliedZar).toBe('3950.00');
    expect(verified.data!.confirmIndigentDebtReliefApplied.erpJournalRef).toBe('ERP-JRN-2026-4410');
    expect(verified.data!.confirmIndigentDebtReliefApplied.verifiedBy).toBe('s10-dr-verifier');
    expect(verified.data!.confirmIndigentDebtReliefApplied.requiresExternalErpExecution).toBe(true);
  });

  it('verifies idempotent synthetic replay, outbox topics, SecurityEvents, forced RLS isolation & SHA-256 audit chain', async () => {
    const adminA = await signToken({
      sub: 's10-replay-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });

    // Idempotent replay produces 0 duplicates
    const replay = await gql(
      `mutation {
        importSyntheticIndigentSprint10(input: { metroCode: "NMA" }) {
          benefitTypesImported benefitPackagesImported allocationsImported debtReliefImported
          benefitTypesSkipped benefitPackagesSkipped allocationsSkipped debtReliefSkipped
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(replay.errors).toBeUndefined();
    expect(replay.data!.importSyntheticIndigentSprint10).toEqual({
      benefitTypesImported: 0,
      benefitPackagesImported: 0,
      allocationsImported: 0,
      debtReliefImported: 0,
      benefitTypesSkipped: 5,
      benefitPackagesSkipped: 2,
      allocationsSkipped: 6,
      debtReliefSkipped: 2,
    });

    const tenantDb = createTenantClient({ connectionString: db!.tenantAppUrl, poolMax: 1 });
    try {
      // Outbox topics, SecurityEvents & SHA-256 audit chain on demo-a
      await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const outboxTopics = (
          await tx.db.outboxEvent.findMany({
            where: { municipalityId: tx.tenantId },
            select: { topic: true },
          })
        ).map((e) => e.topic);
        expect(outboxTopics).toEqual(
          expect.arrayContaining([
            'indigent.benefit_type.upserted',
            'indigent.benefit_package.upserted',
            'indigent.benefit_allocation.created',
            'indigent.benefit_allocation.authorised',
            'indigent.debt_relief.submitted',
            'indigent.debt_relief.decided',
            'indigent.debt_relief.verified_applied',
          ]),
        );

        const secEvents = (
          await tx.db.securityEvent.findMany({
            where: {
              municipalityId: tx.tenantId,
              category: SecurityEventCategory.authorisation,
            },
            select: { eventType: true },
          })
        ).map((e) => e.eventType);
        expect(secEvents).toEqual(
          expect.arrayContaining([
            'indigent.benefit_type.c9_blocked',
            'indigent.benefit_package.c9_blocked',
            'indigent.benefit_allocation.sod_blocked',
            'indigent.debt_relief.sod_blocked',
            'indigent.debt_relief.verify_sod_blocked',
          ]),
        );

        const chain = await new AuditRepository().verifyChain(tx);
        expect(chain.valid).toBe(true);
      });

      // Forced PostgreSQL RLS isolation on demo-b -> 0 Sprint 10 rows visible
      await withTenant(tenantDb, DEMO_TENANTS[1].id, async (tx) => {
        expect(await tx.db.benefitType.count()).toBe(0);
        expect(await tx.db.benefitPackage.count()).toBe(0);
        expect(await tx.db.benefitAllocation.count()).toBe(0);
        expect(await tx.db.debtReliefApplication.count()).toBe(0);
      });
    } finally {
      await tenantDb.$disconnect();
    }
  });
});
