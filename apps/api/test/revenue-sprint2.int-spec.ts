import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AuditRepository, createTenantClient, DEMO_TENANTS, withTenant } from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { DomainEvent } from '@m360/shared-types';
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
 * Phase 4A — Sprint 2 Integration Suite (real PostGIS + Valkey via Testcontainers):
 * - All 9 Sprint 2 GraphQL queries & mutations
 * - Product entitlement enforcement (`demo-b` unlicensed -> FORBIDDEN)
 * - Clean FY2025/26 period (`2026-06`) -> 0 false-positive findings
 * - FY2026/27 anomaly period (`2026-07`) -> 8/8 ground-truth anomalies incl. exact R 66.41 tariff variance
 * - `Idempotency-Key` replay & payload-conflict enforcement on `triggerRevenueReconciliation`
 * - Transactional outbox publication (`DomainEvent.REVENUE_RECONCILIATION_REQUESTED`)
 * - 0-duplicate synthetic transaction replay & forced-RLS isolation even when `demo-b` gains `revenue`
 * - Tamper-evident SHA-256 audit chain integrity
 */
describe('Phase 4A Sprint 2 — M360 Revenue Transactional Reconciliation (integration)', () => {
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
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'rev-s2-sub')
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
    key = await makeKey('rev-s2-key');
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

  it('verifies all 9 Sprint 2 operations, clean vs anomaly reconciliation, idempotency, outbox dispatch, forced-RLS isolation, and audit chain', async () => {
    const adminA = await signToken({
      sub: 'rev-s2-admin-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const analystA = await signToken({
      sub: 'rev-s2-analyst-a',
      m360_tenants: ['demo-a'],
      realm_access: { roles: ['analyst'] },
      amr: ['pwd', 'otp'],
    });
    const adminB = await signToken({
      sub: 'rev-s2-admin-b',
      m360_tenants: ['demo-b'],
      realm_access: { roles: ['tenant_admin'] },
      amr: ['pwd', 'otp'],
    });
    const platformAdmin = await signToken({
      sub: 'rev-s2-plat-admin',
      m360_tenants: [],
      realm_access: { roles: ['platform_admin'] },
      amr: ['pwd', 'otp'],
    });

    // 1. Unlicensed tenant demo-b is rejected by @RequireModule('revenue')
    const deniedB = await gql('{ revenueBillingPeriods { id periodCode } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(deniedB.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 2. Seeded demo-a returns 2 billing periods (2026-07 and 2026-06)
    const periodsRes = await gql(
      '{ revenueBillingPeriods { id periodCode financialYearEnd readingCount consumptionCount billingRecordCount paymentCount vendingCount isSynthetic } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(periodsRes.errors).toBeUndefined();
    const periods = periodsRes.data!.revenueBillingPeriods as Array<{
      periodCode: string;
      billingRecordCount: number;
      readingCount: number;
    }>;
    expect(periods.map((p) => p.periodCode)).toEqual(['2026-07', '2026-06']);
    const initialBillCount = periods.reduce((s, p) => s + p.billingRecordCount, 0);
    expect(initialBillCount).toBeGreaterThan(20);

    // 3. Query paginated readings, consumption, billing, payments, and vending transactions
    const [readingsRes, consRes, billRes, payRes, vendRes] = await Promise.all([
      gql(
        '{ revenueMeterReadings(periodCode: "2026-07", estimatedOnly: true, first: 20) { edges { node { meterNumber isEstimated consecutiveEstimatedCount } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
      gql(
        '{ revenueConsumptionRecords(periodCode: "2026-07", first: 20) { edges { node { meterNumber consumptionUnits basis } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
      gql(
        '{ revenueBillingRecords(periodCode: "2026-07", first: 25) { edges { node { billingRef accountHolderMasked billedAmountInclVatZar tariffCode } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
      gql(
        '{ revenuePayments(periodCode: "2026-07", unallocatedOnly: true, first: 20) { edges { node { paymentRef allocationStatus unallocatedAmountZar } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
      gql(
        '{ revenueVendingTransactions(periodCode: "2026-07", first: 20) { edges { node { tokenRef meterNumber unitsVended freeBasicUnits } } } }',
        { token: analystA, tenant: 'demo-a' },
      ),
    ]);
    expect(readingsRes.errors).toBeUndefined();
    expect(readingsRes.data!.revenueMeterReadings.edges.length).toBeGreaterThanOrEqual(1);
    expect(consRes.errors).toBeUndefined();
    expect(consRes.data!.revenueConsumptionRecords.edges.length).toBeGreaterThan(5);
    expect(billRes.errors).toBeUndefined();
    expect(billRes.data!.revenueBillingRecords.edges.length).toBeGreaterThan(5);
    expect(payRes.errors).toBeUndefined();
    expect(payRes.data!.revenuePayments.edges.length).toBeGreaterThanOrEqual(1);
    expect(vendRes.errors).toBeUndefined();
    expect(vendRes.data!.revenueVendingTransactions.edges.length).toBeGreaterThanOrEqual(1);

    // 4. Clean FY2025/26 period (2026-06) -> 0 false-positive findings
    const cleanRes = await gql(
      '{ revenueReconciliationSummary(periodCode: "2026-06") { periodCode totalFindings isReadOnlyIndicatorOnly totals { totalBilledInclVatZar totalExpectedTariffInclVatZar totalEstimatedVarianceZar } } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(cleanRes.errors).toBeUndefined();
    expect(cleanRes.data!.revenueReconciliationSummary.totalFindings).toBe(0);
    expect(cleanRes.data!.revenueReconciliationSummary.isReadOnlyIndicatorOnly).toBe(true);
    expect(Number(cleanRes.data!.revenueReconciliationSummary.totals.totalEstimatedVarianceZar)).toBe(0);
    expect(cleanRes.data!.revenueReconciliationSummary.totals.totalBilledInclVatZar).toBe(
      cleanRes.data!.revenueReconciliationSummary.totals.totalExpectedTariffInclVatZar,
    );

    // 5. FY2026/27 period (2026-07) -> all 8 anomaly categories detected, incl. exact R 66.41 tariff variance
    const anomRes = await gql(
      `{
        revenueReconciliationSummary(periodCode: "2026-07") {
          periodCode
          totalFindings
          isReadOnlyIndicatorOnly
          totals { totalBilledInclVatZar totalExpectedTariffInclVatZar totalUnallocatedPaymentsZar totalEstimatedVarianceZar }
          categoryCounts { category count }
          findings {
            findingFingerprint
            category
            severity
            primaryEntityRef
            accountNumber
            tariffCode
            expectedAmountInclVatZar
            actualAmountInclVatZar
            estimatedVarianceZar
            indicatorOnly
          }
        }
      }`,
      { token: analystA, tenant: 'demo-a' },
    );
    expect(anomRes.errors).toBeUndefined();
    const anomReport = anomRes.data!.revenueReconciliationSummary;
    expect(anomReport.totalFindings).toBe(8);
    expect(anomReport.categoryCounts).toHaveLength(8);
    for (const cc of anomReport.categoryCounts as Array<{ category: string; count: number }>) {
      expect(cc.count).toBe(1);
    }
    const tariffFinding = (
      anomReport.findings as Array<{
        category: string;
        expectedAmountInclVatZar: string | null;
        actualAmountInclVatZar: string | null;
        estimatedVarianceZar: string | null;
        indicatorOnly: boolean;
      }>
    ).find((f) => f.category === 'incorrect_tariff_charge');
    expect(tariffFinding).toBeDefined();
    expect(tariffFinding!.expectedAmountInclVatZar).toBe('848.07');
    expect(tariffFinding!.actualAmountInclVatZar).toBe('781.66');
    expect(tariffFinding!.estimatedVarianceZar).toBe('66.41');
    expect(tariffFinding!.indicatorOnly).toBe(true);

    // 6. Analyst cannot invoke manage mutations (FORBIDDEN)
    const analystTriggerDenied = await gql(
      'mutation { triggerRevenueReconciliation(input: { periodCode: "2026-07" }) { outboxEventId } }',
      { token: analystA, tenant: 'demo-a' },
    );
    expect(analystTriggerDenied.errors?.[0]?.extensions.code).toBe('FORBIDDEN');

    // 7. Admin triggers reconciliation with Idempotency-Key -> replay returns identical outboxEventId, conflict -> CONFLICT
    const idemKey = 'idem-rev-s2-recon-2026-07';
    const trig1 = await gql(
      'mutation { triggerRevenueReconciliation(input: { periodCode: "2026-07" }) { periodCode outboxEventId correlationId queuedForBackgroundAudit report { totalFindings } } }',
      { token: adminA, tenant: 'demo-a', idempotencyKey: idemKey },
    );
    expect(trig1.errors).toBeUndefined();
    expect(trig1.data!.triggerRevenueReconciliation.queuedForBackgroundAudit).toBe(true);
    expect(trig1.data!.triggerRevenueReconciliation.report.totalFindings).toBe(8);
    const outboxId1 = trig1.data!.triggerRevenueReconciliation.outboxEventId as string;

    const trigReplay = await gql(
      'mutation { triggerRevenueReconciliation(input: { periodCode: "2026-07" }) { outboxEventId correlationId } }',
      { token: adminA, tenant: 'demo-a', idempotencyKey: idemKey },
    );
    expect(trigReplay.errors).toBeUndefined();
    expect(trigReplay.data!.triggerRevenueReconciliation.outboxEventId).toBe(outboxId1);

    const trigConflict = await gql(
      'mutation { triggerRevenueReconciliation(input: { periodCode: "2026-06" }) { outboxEventId } }',
      { token: adminA, tenant: 'demo-a', idempotencyKey: idemKey },
    );
    expect(trigConflict.errors?.[0]?.extensions.code).toBe('CONFLICT');

    // 8. Verify transactional outbox event & SHA-256 audit chain in tenant DB
    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 1 });
    try {
      const dbCheck = await withTenant(tenantDb, DEMO_TENANTS[0].id, async (tx) => {
        const outboxRow = await tx.db.outboxEvent.findUnique({ where: { id: outboxId1 } });
        const auditChain = await new AuditRepository().verifyChain(tx);
        return { outboxRow, auditChain };
      });
      expect(dbCheck.outboxRow).not.toBeNull();
      expect(dbCheck.outboxRow!.topic).toBe(DomainEvent.REVENUE_RECONCILIATION_REQUESTED);
      expect(dbCheck.auditChain.valid).toBe(true);
    } finally {
      await tenantDb.$disconnect();
    }

    // 9. Idempotent synthetic transaction import replay produces 0 duplicate rows
    const replayImp = await gql(
      'mutation { importSyntheticRevenueTransactions { metroCode billingPeriodsImported billingRecordsImported isSynthetic } }',
      { token: adminA, tenant: 'demo-a' },
    );
    expect(replayImp.errors).toBeUndefined();
    expect(replayImp.data!.importSyntheticRevenueTransactions.isSynthetic).toBe(true);

    const periodsAfter = await gql('{ revenueBillingPeriods { periodCode billingRecordCount } }', {
      token: adminA,
      tenant: 'demo-a',
    });
    const afterBillCount = (
      periodsAfter.data!.revenueBillingPeriods as Array<{ billingRecordCount: number }>
    ).reduce((s, p) => s + p.billingRecordCount, 0);
    expect(afterBillCount).toBe(initialBillCount);

    // 10. Grant `revenue` licence to demo-b and verify forced-RLS guarantees 0 cross-tenant rows visible!
    const grantB = await gql(
      `mutation { grantTenantModuleEntitlement(input: { tenantId: "${DEMO_TENANTS[1].id}", moduleCode: "revenue", licenceRef: "LIC-REV-S2-B" }) { id } }`,
      { token: platformAdmin },
    );
    expect(grantB.errors).toBeUndefined();

    const periodsB = await gql('{ revenueBillingPeriods { id periodCode } }', {
      token: adminB,
      tenant: 'demo-b',
    });
    expect(periodsB.errors).toBeUndefined();
    expect(periodsB.data!.revenueBillingPeriods).toEqual([]);
  });
});
