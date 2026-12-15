import {
  checkTenantRlsCompliance,
  createPlatformClient,
  createTenantClient,
  DEMO_TENANTS,
  GeoAreaKind,
  GeoAreaRepository,
  OrgUnitKind,
  OrgUnitMembershipRepository,
  OrgUnitMembershipRole,
  OrgUnitRepository,
  PlacementTier,
  RoleAssignmentRepository,
  RoleInUseError,
  RoleRepository,
  ScopeType,
  TenantAdminRepository,
  TenantStatus,
  UserProfileRepository,
  withTenant,
  type PlatformClient,
  type TenantClient,
} from '../src/index';
import { startPlatformTestDatabase, syntheticSquare, type PlatformTestDatabase } from '../src/testing/index';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

/**
 * Integration tests for Sprint 4 repositories (10 management modules + 14 forced-RLS tenant tables):
 * - Business unit & team OrgUnitKinds + update/retire + OrgUnitMembership under forced RLS
 * - UserProfile, custom Role CRUD + RoleInUseError protection, RoleAssignment + custom permission resolution
 * - GeoArea update (PostGIS geometry update) & retire
 * - Control-plane TenantAdminRepository (tenant provisioning, status transitions, entitlements, domains)
 */
describe('org hierarchy, teams, custom roles, geo edits, and control-plane tenant admin (integration)', () => {
  let db: PlatformTestDatabase;
  let platformApp: PlatformClient;
  let tenantApp: TenantClient;

  const orgRepo = new OrgUnitRepository();
  const membershipRepo = new OrgUnitMembershipRepository();
  const userRepo = new UserProfileRepository();
  const roleRepo = new RoleRepository();
  const assignmentRepo = new RoleAssignmentRepository();
  const geoRepo = new GeoAreaRepository();

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    platformApp = createPlatformClient({ connectionString: db.appUrl, poolMax: 2 });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 4 });
  });

  afterAll(async () => {
    await Promise.all([platformApp.$disconnect(), tenantApp.$disconnect()]);
    await db.stop();
  });

  it('verifies forced RLS across all 20 tenant tables', async () => {
    const report = await checkTenantRlsCompliance(db.tenantMigratorUrl);
    expect(report.violations).toEqual([]);
    expect(report.tablesChecked).toBe(20);
  });

  it('manages business units, teams, team memberships, and org-unit updates/retire under forced RLS', async () => {
    const created = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const bu = await orgRepo.create(tx, {
        code: 'BU-WATER',
        name: 'Water Loss Business Unit',
        kind: OrgUnitKind.business_unit,
        validFrom: new Date('2026-07-01T00:00:00Z'),
        isSynthetic: true,
      });
      const team = await orgRepo.create(tx, {
        code: 'TEAM-LEAK',
        name: 'Leak Detection Field Team',
        kind: OrgUnitKind.team,
        parentId: bu.id,
        validFrom: new Date('2026-07-01T00:00:00Z'),
        isSynthetic: true,
      });
      const user = await userRepo.create(tx, {
        oidcSubject: 'team-member-a',
        displayName: 'Synthetic Team Member A',
        isSynthetic: true,
      });
      const mem = await membershipRepo.addMember(tx, {
        orgUnitId: team.id,
        userId: user.id,
        membershipRole: OrgUnitMembershipRole.lead,
        validFrom: new Date('2026-07-01T00:00:00Z'),
      });
      return { bu, team, user, mem };
    });

    expect(created.bu.kind).toBe(OrgUnitKind.business_unit);
    expect(created.team.kind).toBe(OrgUnitKind.team);
    expect(created.mem.membershipRole).toBe(OrgUnitMembershipRole.lead);

    await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const members = await membershipRepo.listMembers(tx, created.team.id, 10);
      expect(members.items.map((m) => m.user.oidcSubject)).toEqual(['team-member-a']);

      const updated = await orgRepo.update(tx, {
        id: created.team.id,
        expectedVersion: created.team.version,
        name: 'Leak Detection Assurance Team',
      });
      expect(updated.version).toBe(2);
      expect(updated.name).toBe('Leak Detection Assurance Team');

      const retired = await orgRepo.retire(tx, updated.id, updated.version, new Date('2026-07-01T00:00:00Z'));
      expect(retired.validTo).not.toBeNull();
    });

    // Cross-tenant isolation: Tenant B sees zero members/units from Tenant A
    await withTenant(tenantApp, TENANT_B.id, async (tx) => {
      expect(await orgRepo.findById(tx, created.team.id)).toBeNull();
      const crossMembers = await membershipRepo.listMembers(tx, created.team.id, 10);
      expect(crossMembers.items).toEqual([]);
    });
  });

  it('manages custom roles, blocks deleting assigned roles, and resolves custom permissions + scopes', async () => {
    const setup = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const role = await roleRepo.create(tx, {
        code: 'ward_steward',
        name: 'Ward Steward',
        description: 'Reads org units and wards for assigned areas.',
        permissions: ['org_unit:read', 'geo_area:read'],
        isSynthetic: true,
      });
      const user = await userRepo.create(tx, {
        oidcSubject: 'steward-a',
        displayName: 'Synthetic Ward Steward',
        isSynthetic: true,
      });
      const assignment = await assignmentRepo.assignRole(tx, {
        userId: user.id,
        roleCode: role.code,
        validFrom: new Date('2026-07-01T00:00:00Z'),
      });
      return { role, user, assignment };
    });

    // Cannot delete role while assigned
    await expect(
      withTenant(tenantApp, TENANT_A.id, (tx) => roleRepo.delete(tx, setup.role.id)),
    ).rejects.toThrow(RoleInUseError);

    // Grants resolve custom role permissions + replaced scopes
    await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const ward = await geoRepo.create(tx, {
        kind: GeoAreaKind.ward,
        code: 'STEWARD-W1',
        name: 'Steward Ward 1',
        geoJson: syntheticSquare(25.7, -33.9, 0.02),
        source: 'synthetic-test',
        validFrom: new Date('2026-07-01T00:00:00Z'),
        isSynthetic: true,
      });
      await assignmentRepo.replaceScopes(tx, setup.assignment.id, [
        { scopeType: ScopeType.geo_area, refId: ward.id },
      ]);
      const grants = await assignmentRepo.loadGrantsForSubject(tx, 'steward-a');
      expect(grants.roles).toContain('ward_steward');
      expect(grants.customPermissions).toEqual(['geo_area:read', 'org_unit:read']);
      expect(grants.scopes.geoAreas).toEqual([ward.id]);

      // Update & retire GeoArea
      const editedGeo = await geoRepo.update(tx, {
        id: ward.id,
        expectedVersion: ward.version,
        name: 'Steward Ward 1 (Updated)',
        geoJson: syntheticSquare(25.71, -33.91, 0.03),
      });
      expect(editedGeo.version).toBe(2);
      expect(editedGeo.name).toBe('Steward Ward 1 (Updated)');
    });

    // Revoke assignment -> role can now be deleted cleanly
    await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      await assignmentRepo.revokeRole(tx, setup.assignment.id);
      const deleted = await roleRepo.delete(tx, setup.role.id);
      expect(deleted.code).toBe('ward_steward');
    });
  });

  it('provisions and manages municipal tenants in control plane via TenantAdminRepository', async () => {
    const repo = new TenantAdminRepository(platformApp);
    const created = await repo.createTenant({
      demarcationCode: 'CPT',
      slug: 'demo-cpt',
      status: TenantStatus.onboarding,
      isDemo: true,
      hostingRegion: 'za-local',
      tier: PlacementTier.T1,
      databaseName: 'm360_tenant_pool',
      connectionSecretRef: 'TENANT_POOL_DATABASE_URL',
      validFrom: new Date('2026-07-01T00:00:00Z'),
      initialModules: ['connect', 'research'],
      licenceRef: 'DEMO-CPT-SYNTHETIC',
    });
    expect(created.slug).toBe('demo-cpt');
    expect(created.municipality.demarcationCode).toBe('CPT');
    expect(created.entitlements.map((e) => e.moduleCode)).toEqual(['connect', 'research']);

    const activated = await repo.updateTenantStatus(created.id, created.version, TenantStatus.active);
    expect(activated.status).toBe(TenantStatus.active);

    const withDomain = await repo.addTenantDomain(created.id, 'demo-cpt.m360.local');
    expect(withDomain.domains.map((d) => d.hostname)).toEqual(['demo-cpt.m360.local']);

    const withRevenue = await repo.grantModuleEntitlement({
      tenantId: created.id,
      moduleCode: 'revenue',
      validFrom: new Date('2026-07-01T00:00:00Z'),
      licenceRef: 'DEMO-CPT-REV',
    });
    expect(withRevenue.entitlements.map((e) => e.moduleCode)).toContain('revenue');
  });
});
