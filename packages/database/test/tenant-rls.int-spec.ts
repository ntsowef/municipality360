import { Client } from 'pg';

import {
  checkTenantRlsCompliance,
  createTenantClient,
  DEMO_TENANTS,
  OrgUnitKind,
  OrgUnitRepository,
  withTenant,
  type TenantClient,
} from '../src/index';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '../src/testing/index';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

/**
 * Integration: forced RLS, fail-closed context, cross-tenant isolation, RLS compliance check,
 * and 1 000 interleaved transactions behind PgBouncer in transaction pooling mode (E2-2, E2-3, E2-4, E2-6).
 */
describe('tenant database isolation and PgBouncer pool-leak suite', () => {
  let db: PlatformTestDatabase;
  let tenantApp: TenantClient;
  let pgBouncerTenantApp: TenantClient;
  const orgUnits = new OrgUnitRepository();

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ withPgBouncer: true, seedDemo: true });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 4 });
    if (!db.pgBouncerTenantAppUrl) throw new Error('PgBouncer URL was not initialised');
    // Match SPRINT_01_PROPOSAL E2-6: small client pool behind a PgBouncer server pool of 2.
    pgBouncerTenantApp = createTenantClient({ connectionString: db.pgBouncerTenantAppUrl, poolMax: 2 });
  });

  afterAll(async () => {
    await pgBouncerTenantApp.$disconnect();
    await tenantApp.$disconnect();
    await db.stop();
  });

  it('passes the CI RLS compliance check on every table in schema tenant', async () => {
    const report = await checkTenantRlsCompliance(db.tenantMigratorUrl);
    expect(report.tablesChecked).toBeGreaterThanOrEqual(1);
    expect(report.violations).toEqual([]);
  });

  it('detects a missing FORCE RLS or policy in checkTenantRlsCompliance', async () => {
    const migrator = new Client({ connectionString: db.tenantMigratorUrl });
    await migrator.connect();
    try {
      await migrator.query(
        `CREATE TABLE tenant._rls_negative_probe (id uuid primary key, municipality_id uuid not null)`,
      );
      const report = await checkTenantRlsCompliance(db.tenantMigratorUrl);
      expect(
        report.violations.some((v) => v.includes('tenant._rls_negative_probe: ENABLE ROW LEVEL SECURITY')),
      ).toBe(true);
      expect(
        report.violations.some((v) => v.includes('tenant._rls_negative_probe: FORCE ROW LEVEL SECURITY')),
      ).toBe(true);
      expect(report.violations.some((v) => v.includes('tenant._rls_negative_probe: no RLS policy'))).toBe(
        true,
      );
    } finally {
      await migrator.query(`DROP TABLE IF EXISTS tenant._rls_negative_probe`);
      await migrator.end();
    }
  });

  it('fails closed: queries without m360.tenant_id return zero rows and writes are blocked', async () => {
    // Raw client query without withTenant / set_config: must return 0 rows, never all tenants.
    const rows = await tenantApp.orgUnit.findMany();
    expect(rows).toEqual([]);

    // Direct insert without tenant context must be rejected by RLS WITH CHECK.
    await expect(
      tenantApp.orgUnit.create({
        data: {
          municipalityId: TENANT_A.id,
          code: 'NO-CTX',
          name: 'Should Fail',
          kind: OrgUnitKind.department,
          validFrom: new Date('2026-07-01T00:00:00Z'),
          isSynthetic: true,
        },
      }),
    ).rejects.toThrow();
  });

  it('isolates demo-a and demo-b rows and blocks cross-tenant parent references', async () => {
    const aList = await withTenant(tenantApp, TENANT_A.id, (tx) => orgUnits.list(tx, { first: 50 }));
    const bList = await withTenant(tenantApp, TENANT_B.id, (tx) => orgUnits.list(tx, { first: 50 }));

    expect(aList.items.length).toBe(5);
    expect(bList.items.length).toBe(2);
    expect(aList.items.every((u) => u.municipalityId === TENANT_A.id)).toBe(true);
    expect(bList.items.every((u) => u.municipalityId === TENANT_B.id)).toBe(true);

    const tenantBId = bList.items[0]!.id;

    // Tenant A cannot read Tenant B's org unit by ID.
    const crossRead = await withTenant(tenantApp, TENANT_A.id, (tx) => orgUnits.findById(tx, tenantBId));
    expect(crossRead).toBeNull();

    // Tenant A cannot forge Tenant B's municipality_id inside a Tenant A transaction (RLS WITH CHECK).
    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) =>
        tx.db.orgUnit.create({
          data: {
            municipalityId: TENANT_B.id,
            code: 'FORGED',
            name: 'Forged Cross-Tenant Row',
            kind: OrgUnitKind.department,
            validFrom: new Date('2026-07-01T00:00:00Z'),
            isSynthetic: true,
          },
        }),
      ),
    ).rejects.toThrow();

    // Tenant A cannot attach a child org unit to Tenant B's parentId (composite FK + RLS).
    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) =>
        orgUnits.create(tx, {
          code: 'CROSS-PARENT',
          name: 'Should Fail FK',
          kind: OrgUnitKind.depot,
          parentId: tenantBId,
          validFrom: new Date('2026-07-01T00:00:00Z'),
          isSynthetic: true,
        }),
      ),
    ).rejects.toThrow();
  });

  it('shows zero cross-tenant leakage across 1 000 interleaved transactions behind PgBouncer (pool of 2)', async () => {
    const TOTAL_TRANSACTIONS = 1_000;
    const CONCURRENCY = 20;
    let completed = 0;
    let nextIndex = 0;

    const worker = async () => {
      for (let i = nextIndex++; i < TOTAL_TRANSACTIONS; i = nextIndex++) {
        const tenant = i % 2 === 0 ? TENANT_A : TENANT_B;
        const expectedCount = tenant === TENANT_A ? 5 : 2;
        const result = await withTenant(
          pgBouncerTenantApp,
          tenant.id,
          (tx) => orgUnits.list(tx, { first: 20 }),
          { maxWait: 30_000, timeout: 15_000 },
        );
        expect(result.items).toHaveLength(expectedCount);
        for (const item of result.items) {
          expect(item.municipalityId).toBe(tenant.id);
        }
        completed += 1;
      }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    expect(completed).toBe(TOTAL_TRANSACTIONS);

    // After 1 000 transactions on the PgBouncer pool, an unscoped query must still see zero rows.
    const unscoped = await pgBouncerTenantApp.orgUnit.findMany();
    expect(unscoped).toEqual([]);
  }, 120_000);
});
