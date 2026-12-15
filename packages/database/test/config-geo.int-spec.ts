import { createHash } from 'node:crypto';

import {
  canonicalJson,
  checkTenantRlsCompliance,
  ConfigApprovalDecision,
  ConfigProvenance,
  ConfigRepository,
  ConfigVersionStatus,
  createTenantClient,
  DEMO_TENANTS,
  EffectiveDateOverlapError,
  GeoAreaKind,
  GeoAreaRepository,
  OptimisticConcurrencyError,
  withTenant,
  type TenantClient,
} from '../src/index';
import { startPlatformTestDatabase, syntheticSquare, type PlatformTestDatabase } from '../src/testing/index';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

function sha256(body: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}

/**
 * Integration tests for Sprint 3 tenant tables (E5-1, E6-1; CFG-1..4, CORE-6, TEN-1..2):
 * - All 12 tenant tables pass forced RLS compliance check
 * - Half-open [effective_from, effective_to) boundary resolution and btree_gist overlap exclusion
 * - Append-only config_approval enforcement and optimistic concurrency lock
 * - PostGIS GeoArea point-in-polygon (ST_Covers), simplification, invalid geometry rejection, and RLS isolation
 */
describe('configuration engine and PostGIS GeoArea (integration)', () => {
  let db: PlatformTestDatabase;
  let tenantApp: TenantClient;

  const configRepo = new ConfigRepository();
  const geoRepo = new GeoAreaRepository();

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 4 });
  });

  afterAll(async () => {
    await tenantApp.$disconnect();
    await db.stop();
  });

  it('verifies forced RLS across all 20 tenant tables', async () => {
    const report = await checkTenantRlsCompliance(db.tenantMigratorUrl);
    expect(report.violations).toEqual([]);
    expect(report.tablesChecked).toBe(20);
  });

  it('enforces half-open [effective_from, effective_to) resolution and rejects overlapping approved periods', async () => {
    const bodyFy26 = { financialYearStartMonth: 7, timezone: 'Africa/Johannesburg', label: 'FY26/27' };
    const bodyFy27 = { financialYearStartMonth: 7, timezone: 'Africa/Johannesburg', label: 'FY27/28' };
    const bodyOverlap = { financialYearStartMonth: 7, timezone: 'Africa/Johannesburg', label: 'OVERLAP' };

    // FY26/27: [2026-07-01, 2027-07-01)
    const v1 = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const draft = await configRepo.createDraftVersion(tx, {
        domain: 'profile',
        key: 'profile.fy_boundary_test',
        schemaRef: 'm360.config.profile.v1',
        body: bodyFy26,
        bodySha256: sha256(bodyFy26),
        provenance: ConfigProvenance.municipal_policy,
        effectiveFrom: new Date('2026-07-01T00:00:00Z'),
        effectiveTo: new Date('2027-07-01T00:00:00Z'),
        createdBy: 'maker-a',
        isSynthetic: true,
      });
      await configRepo.transitionStatus(tx, {
        id: draft.id,
        expectedRowVersion: draft.rowVersion,
        fromStatus: ConfigVersionStatus.draft,
        toStatus: ConfigVersionStatus.in_review,
        submittedBy: 'maker-a',
        submittedAt: new Date(),
      });
      const approved = await configRepo.transitionStatus(tx, {
        id: draft.id,
        expectedRowVersion: draft.rowVersion + 1,
        fromStatus: ConfigVersionStatus.in_review,
        toStatus: ConfigVersionStatus.approved,
      });
      await configRepo.recordApproval(tx, {
        configVersionId: approved.id,
        approverSubject: 'checker-a',
        decision: ConfigApprovalDecision.approved,
        reason: 'FY26/27 approved',
      });
      return approved;
    });

    // Adjacent FY27/28: [2027-07-01, 2028-07-01) must succeed (no overlap at 2027-07-01).
    const v2 = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const draft = await configRepo.createDraftVersion(tx, {
        domain: 'profile',
        key: 'profile.fy_boundary_test',
        schemaRef: 'm360.config.profile.v1',
        body: bodyFy27,
        bodySha256: sha256(bodyFy27),
        provenance: ConfigProvenance.municipal_policy,
        effectiveFrom: new Date('2027-07-01T00:00:00Z'),
        effectiveTo: new Date('2028-07-01T00:00:00Z'),
        createdBy: 'maker-a',
        isSynthetic: true,
      });
      expect(draft.version).toBe(2);
      await configRepo.transitionStatus(tx, {
        id: draft.id,
        expectedRowVersion: draft.rowVersion,
        fromStatus: ConfigVersionStatus.draft,
        toStatus: ConfigVersionStatus.in_review,
      });
      return configRepo.transitionStatus(tx, {
        id: draft.id,
        expectedRowVersion: draft.rowVersion + 1,
        fromStatus: ConfigVersionStatus.in_review,
        toStatus: ConfigVersionStatus.approved,
      });
    });

    // Boundary checks:
    // - 2026-06-30 -> null (before effective_from)
    // - 2026-07-01 -> v1 (effective_from inclusive)
    // - 2027-06-30 -> v1
    // - 2027-07-01 -> v2 (v1 effective_to exclusive, v2 effective_from inclusive)
    // - 2028-07-01 -> null (v2 effective_to exclusive)
    await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      expect(
        await configRepo.resolveApproved(
          tx,
          'profile',
          'profile.fy_boundary_test',
          new Date('2026-06-30T00:00:00Z'),
        ),
      ).toBeNull();

      const atStart = await configRepo.resolveApproved(
        tx,
        'profile',
        'profile.fy_boundary_test',
        new Date('2026-07-01T00:00:00Z'),
      );
      expect(atStart?.configVersionId).toBe(v1.id);
      expect(atStart?.bodySha256).toBe(sha256(bodyFy26));

      const atLastDay = await configRepo.resolveApproved(
        tx,
        'profile',
        'profile.fy_boundary_test',
        new Date('2027-06-30T00:00:00Z'),
      );
      expect(atLastDay?.configVersionId).toBe(v1.id);

      const atBoundary = await configRepo.resolveApproved(
        tx,
        'profile',
        'profile.fy_boundary_test',
        new Date('2027-07-01T00:00:00Z'),
      );
      expect(atBoundary?.configVersionId).toBe(v2.id);

      expect(
        await configRepo.resolveApproved(
          tx,
          'profile',
          'profile.fy_boundary_test',
          new Date('2028-07-01T00:00:00Z'),
        ),
      ).toBeNull();
    });

    // Overlapping draft is allowed in draft/in_review, but approving it violates PG btree_gist exclusion!
    const overlapping = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const draft = await configRepo.createDraftVersion(tx, {
        domain: 'profile',
        key: 'profile.fy_boundary_test',
        schemaRef: 'm360.config.profile.v1',
        body: bodyOverlap,
        bodySha256: sha256(bodyOverlap),
        provenance: ConfigProvenance.municipal_policy,
        effectiveFrom: new Date('2027-01-01T00:00:00Z'),
        effectiveTo: new Date('2027-12-31T00:00:00Z'),
        createdBy: 'maker-a',
        isSynthetic: true,
      });
      return configRepo.transitionStatus(tx, {
        id: draft.id,
        expectedRowVersion: draft.rowVersion,
        fromStatus: ConfigVersionStatus.draft,
        toStatus: ConfigVersionStatus.in_review,
      });
    });

    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) =>
        configRepo.transitionStatus(tx, {
          id: overlapping.id,
          expectedRowVersion: overlapping.rowVersion,
          fromStatus: ConfigVersionStatus.in_review,
          toStatus: ConfigVersionStatus.approved,
        }),
      ),
    ).rejects.toThrow(EffectiveDateOverlapError);

    // Optimistic concurrency rejection with stale rowVersion
    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) =>
        configRepo.transitionStatus(tx, {
          id: overlapping.id,
          expectedRowVersion: 1,
          fromStatus: ConfigVersionStatus.in_review,
          toStatus: ConfigVersionStatus.rejected,
        }),
      ),
    ).rejects.toThrow(OptimisticConcurrencyError);

    // Tenant B cannot see Tenant A's config item or resolved version
    await withTenant(tenantApp, TENANT_B.id, async (tx) => {
      expect(
        await configRepo.resolveApproved(
          tx,
          'profile',
          'profile.fy_boundary_test',
          new Date('2026-08-01T00:00:00Z'),
        ),
      ).toBeNull();
      expect(await configRepo.findVersionById(tx, v1.id)).toBeNull();
    });
  });

  it('enforces append-only config_approval (UPDATE and DELETE forbidden as m360_app)', async () => {
    const version = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const draft = await configRepo.createDraftVersion(tx, {
        domain: 'retention',
        key: 'retention.append_only_check',
        schemaRef: 'm360.config.retention.v1',
        body: { auditDays: 2555 },
        bodySha256: sha256({ auditDays: 2555 }),
        provenance: ConfigProvenance.m360_suggested,
        effectiveFrom: new Date('2026-07-01T00:00:00Z'),
        createdBy: 'maker-a',
        isSynthetic: true,
      });
      await configRepo.recordApproval(tx, {
        configVersionId: draft.id,
        approverSubject: 'checker-a',
        decision: ConfigApprovalDecision.rejected,
        reason: 'Initial rejection',
      });
      return draft;
    });

    await expect(
      withTenant(
        tenantApp,
        TENANT_A.id,
        (tx) =>
          tx.db
            .$executeRaw`UPDATE tenant.config_approval SET reason = 'tampered' WHERE config_version_id = ${version.id}::uuid`,
      ),
    ).rejects.toThrow();

    await expect(
      withTenant(
        tenantApp,
        TENANT_A.id,
        (tx) =>
          tx.db.$executeRaw`DELETE FROM tenant.config_approval WHERE config_version_id = ${version.id}::uuid`,
      ),
    ).rejects.toThrow();
  });

  it('stores and queries PostGIS GeoAreas under forced RLS and rejects self-intersecting polygons', async () => {
    const wardPoly = syntheticSquare(25.6, -33.95, 0.05);

    const wardA = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      geoRepo.create(tx, {
        kind: GeoAreaKind.ward,
        code: 'TEST-WARD-10',
        name: 'Synthetic Test Ward 10',
        geoJson: wardPoly,
        source: 'synthetic-test',
        validFrom: new Date('2026-07-01T00:00:00Z'),
        isSynthetic: true,
      }),
    );

    expect(wardA.geoJson).not.toBeNull();
    expect(wardA.geoJson?.['type']).toBe('MultiPolygon');

    // Point inside square hits under Tenant A, misses outside, and is invisible to Tenant B
    await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const hit = await geoRepo.findCoveringPoint(
        tx,
        { longitude: 25.6, latitude: -33.95 },
        GeoAreaKind.ward,
        undefined,
        0.001,
      );
      expect(hit.map((a) => a.code)).toContain('TEST-WARD-10');

      const miss = await geoRepo.findCoveringPoint(
        tx,
        { longitude: 26.5, latitude: -33.0 },
        GeoAreaKind.ward,
      );
      expect(miss.map((a) => a.code)).not.toContain('TEST-WARD-10');
    });

    await withTenant(tenantApp, TENANT_B.id, async (tx) => {
      const cross = await geoRepo.findCoveringPoint(
        tx,
        { longitude: 25.6, latitude: -33.95 },
        GeoAreaKind.ward,
      );
      expect(cross.map((a) => a.code)).not.toContain('TEST-WARD-10');
      expect(await geoRepo.findById(tx, wardA.id)).toBeNull();
    });

    // Self-intersecting bowtie polygon violates ST_IsValid CHECK constraint
    const bowtie = JSON.stringify({
      type: 'Polygon',
      coordinates: [
        [
          [25.0, -33.0],
          [25.1, -33.1],
          [25.1, -33.0],
          [25.0, -33.1],
          [25.0, -33.0],
        ],
      ],
    });
    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) =>
        geoRepo.create(tx, {
          kind: GeoAreaKind.ward,
          code: 'INVALID-BOWTIE',
          name: 'Invalid Geometry',
          geoJson: bowtie,
          source: 'synthetic-test',
          validFrom: new Date('2026-07-01T00:00:00Z'),
          isSynthetic: true,
        }),
      ),
    ).rejects.toThrow();
  });
});
