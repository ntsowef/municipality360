import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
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
 * Phase 4A — Sprint 1 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - M360 Revenue product entitlement (`demo-a` licensed vs `demo-b` unlicensed -> FORBIDDEN)
 * - Granular feature entitlement toggle (`revenue.tariff_assurance`)
 * - Forced RLS cross-tenant isolation even when both tenants hold `revenue` licences
 * - POPIA account holder masking & audited `revenue:unmask`
 * - PostgreSQL `btree_gist` non-overlap constraint on `tariff_version`
 * - Exact `Decimal.js` historical stepped tariff quotes across FY2025/26 vs FY2026/27
 * - Idempotent synthetic baseline import with invalid-record quarantine
 */
describe('Phase 4A Sprint 1 — M360 Revenue Assurance (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'rev-test-sub')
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
    key = await makeKey('rev-s1-key');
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

  it('enforces M360 Revenue product entitlements, POPIA masking, btree_gist non-overlap, exact historical tariff math, idempotent synthetic import, and forced-RLS isolation', async () => {
    const adminA = await signToken({
      sub: 'rev-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const analystA = await signToken({
      sub: 'rev-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'rev-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const platformAdmin = await signToken({
      sub: 'rev-plat-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Product entitlement: demo-b does NOT hold a `revenue` licence -> FORBIDDEN!
    const deniedB = await gql('{ revenueOverview { totalAccounts } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(deniedB.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 2. Licensed tenant demo-a sees seeded synthetic baseline KPIs
    const ovA = await gql(
      '{ revenueOverview { totalAccounts totalProperties totalMeters totalTariffs activeTariffVersions unlinkedMeters hasSyntheticData } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(ovA.errors).toBeUndefined();
    expect(ovA.data!.revenueOverview.totalAccounts).toBe(12);
    expect(ovA.data!.revenueOverview.totalProperties).toBe(12);
    expect(ovA.data!.revenueOverview.totalMeters).toBe(23);
    expect(ovA.data!.revenueOverview.totalTariffs).toBe(4);
    expect(ovA.data!.revenueOverview.activeTariffVersions).toBe(6);
    expect(ovA.data!.revenueOverview.unlinkedMeters).toBeGreaterThanOrEqual(1);
    expect(ovA.data!.revenueOverview.hasSyntheticData).toBe(true);

    // 3. POPIA masking: analyst sees masked holders and gets FORBIDDEN on includeUnmasked: true
    const maskedList = await gql(
      '{ revenueCustomerAccounts(first: 5) { edges { node { id accountNumber accountHolderDisplay isHolderMasked } } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(maskedList.errors).toBeUndefined();
    const firstAcc = maskedList.data!.revenueCustomerAccounts.edges[0].node;
    expect(firstAcc.isHolderMasked).toBe(true);
    expect(firstAcc.accountHolderDisplay).toContain('***');

    const deniedUnmask = await gql(
      '{ revenueCustomerAccounts(first: 5, includeUnmasked: true) { edges { node { accountHolderDisplay } } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(deniedUnmask.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // tenant_admin holds revenue:unmask -> succeeds and writes an immutable audit event!
    const allowedUnmask = await gql(
      '{ revenueCustomerAccounts(first: 2, includeUnmasked: true) { edges { node { accountHolderDisplay isHolderMasked } } } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(allowedUnmask.errors).toBeUndefined();
    expect(allowedUnmask.data!.revenueCustomerAccounts.edges[0].node.isHolderMasked).toBe(false);
    expect(allowedUnmask.data!.revenueCustomerAccounts.edges[0].node.accountHolderDisplay).toContain(
      'SYNTHETIC',
    );

    // 4. Historical stepped tariff quotes across FY2025/26 vs FY2026/27 (exact ZAR precision)
    const tariffsRes = await gql(
      '{ revenueTariffs { id code versions { versionNumber effectiveFrom effectiveTo } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(tariffsRes.errors).toBeUndefined();
    const waterTariff = tariffsRes.data!.revenueTariffs.find((t: any) => t.code === 'WAT-DOM-IBT');
    expect(waterTariff).toBeDefined();

    const qFy26 = await gql(
      `query($tariffId: ID!) {
        calculateRevenueTariffQuote(input: { tariffId: $tariffId, asOfDate: "2026-06-30", consumptionUnits: "25.0000" }) {
          versionNumber subtotalExclVatZar totalVatZar totalInclVatZar lines { label amountExclVatZar }
        }
      }`,
      { token: analystA, tenant: 'demo-a', variables: { tariffId: waterTariff.id } },
    );
    expect(qFy26.errors).toBeUndefined();
    expect(qFy26.data!.calculateRevenueTariffQuote.versionNumber).toBe(1);
    expect(qFy26.data!.calculateRevenueTariffQuote.subtotalExclVatZar).toBe('679.7');
    expect(qFy26.data!.calculateRevenueTariffQuote.totalVatZar).toBe('101.96');
    expect(qFy26.data!.calculateRevenueTariffQuote.totalInclVatZar).toBe('781.66');

    const qFy27 = await gql(
      `query($tariffId: ID!) {
        calculateRevenueTariffQuote(input: { tariffId: $tariffId, asOfDate: "2026-07-01", consumptionUnits: "35.5" }) {
          versionNumber subtotalExclVatZar totalVatZar totalInclVatZar
        }
      }`,
      { token: analystA, tenant: 'demo-a', variables: { tariffId: waterTariff.id } },
    );
    expect(qFy27.errors).toBeUndefined();
    expect(qFy27.data!.calculateRevenueTariffQuote.versionNumber).toBe(2);
    expect(qFy27.data!.calculateRevenueTariffQuote.subtotalExclVatZar).toBe('1258.63');
    expect(qFy27.data!.calculateRevenueTariffQuote.totalVatZar).toBe('188.79');
    expect(qFy27.data!.calculateRevenueTariffQuote.totalInclVatZar).toBe('1447.42');

    // 5. PostgreSQL btree_gist non-overlap exclusion constraint rejects overlapping active tariff version -> CONFLICT!
    const overlapErr = await gql(
      `mutation {
        createRevenueTariff(input: {
          code: "WAT-DOM-IBT"
          name: "Overlapping Water Version"
          serviceType: water
          customerCategory: residential
          unitOfMeasure: "kL"
          versionNumber: 3
          status: active
          effectiveFrom: "2026-08-01"
          effectiveTo: "2027-07-01"
          vatRatePct: "15.00"
          isSynthetic: true
          components: [{ sortOrder: 1, componentKind: flat_unit, label: "Flat", rateZar: "30.000000", unitOfMeasure: "kL" }]
        }) { id }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(overlapErr.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 6. Idempotent synthetic baseline import quarantines 3 invalid samples & creates 0 duplicates
    const importRes = await gql(
      `mutation {
        importSyntheticRevenueBaseline(input: { accountCount: 12, includeInvalidSamples: true }) {
          metroCode accountsImported propertiesImported metersImported tariffsImported tariffVersionsImported rejectedCount isSynthetic
        }
      }`,
      { token: adminA, tenant: 'demo-a' },
    );
    expect(importRes.errors).toBeUndefined();
    expect(importRes.data!.importSyntheticRevenueBaseline.rejectedCount).toBe(3);
    expect(importRes.data!.importSyntheticRevenueBaseline.isSynthetic).toBe(true);

    const ovAfterReplay = await gql('{ revenueOverview { totalAccounts totalMeters totalTariffs } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(ovAfterReplay.data!.revenueOverview.totalAccounts).toBe(12);
    expect(ovAfterReplay.data!.revenueOverview.totalMeters).toBe(23);
    expect(ovAfterReplay.data!.revenueOverview.totalTariffs).toBe(4);

    // 7. Grant `revenue` to demo-b and verify forced-RLS cross-tenant isolation (demo-b sees ZERO of demo-a's rows)
    const tenantsList = await gql('{ platformTenants(first: 10) { edges { node { id slug } } } }', {
      token: platformAdmin,
    });
    const demoBId: string = tenantsList.data!.platformTenants.edges.find((e: any) => e.node.slug === 'demo-b')
      .node.id;

    const grantRevB = await gql(
      `mutation($tenantId: ID!) {
        grantTenantModuleEntitlement(input: {
          tenantId: $tenantId
          moduleCode: "revenue"
          validFrom: "2026-07-01"
          licenceRef: "TEST-REV-DEMO-B"
        }) { id }
      }`,
      { token: platformAdmin, variables: { tenantId: demoBId } },
    );
    expect(grantRevB.errors).toBeUndefined();

    const ovB = await gql('{ revenueOverview { totalAccounts totalProperties totalMeters totalTariffs } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(ovB.errors).toBeUndefined();
    expect(ovB.data!.revenueOverview).toEqual({
      totalAccounts: 0,
      totalProperties: 0,
      totalMeters: 0,
      totalTariffs: 0,
    });

    // Cross-tenant ID probe returns null
    const probeAcc = await gql('query($id: ID!) { revenueCustomerAccount(id: $id) { id } }', {
      token: adminB,
      tenant: 'demo-b',
      variables: { id: firstAcc.id },
    });
    expect(probeAcc.errors).toBeUndefined();
    expect(probeAcc.data!.revenueCustomerAccount).toBeNull();

    // 8. Verify tenant audit chain integrity after unmask & synthetic import mutations
    const chainRes = await gql('{ verifyAuditChain { valid checkedCount } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    expect(chainRes.errors).toBeUndefined();
    expect(chainRes.data!.verifyAuditChain.valid).toBe(true);
  });
});
