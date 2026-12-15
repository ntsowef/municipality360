import {
  asGeoAreaSubject,
  asOrgUnitSubject,
  asSourceSystemSubject,
  assertSegregatedActors,
  BUILT_IN_ROLES,
  buildAbilityFor,
  EMPTY_SCOPES,
  geoAreaWhereForAbility,
  listEffectivePermissions,
  maskSensitiveValue,
  orgUnitWhereForAbility,
  PERMISSION_CATALOGUE,
  SegregationOfDutiesError,
  sourceSystemWhereForAbility,
  validateTenantPermissions,
} from './index.js';

const TENANT_ID = '019b1000-0000-7000-8000-000000000001';
const UNIT_1 = '019b1000-0000-7000-8000-000000000101';
const UNIT_2 = '019b1000-0000-7000-8000-000000000102';

describe('@m360/permissions (CASL 3-layer abilities, SoD, masking)', () => {
  it('denies tenant operational access to platform_admin by default (ADR-0015 §7)', () => {
    const ability = buildAbilityFor({
      subject: 'ops-1',
      tenantId: TENANT_ID,
      roles: ['platform_admin'],
      scopes: EMPTY_SCOPES,
    });
    expect(ability.can('read', 'Principal')).toBe(true);
    expect(ability.can('read', 'OrgUnit')).toBe(false);
    expect(ability.can('read', 'AuditEvent')).toBe(false);
    expect(ability.can('replay', 'DeadLetter')).toBe(false);
  });

  it('grants tenant_admin OrgUnit management, AuditEvent read, and unmask within the tenant', () => {
    const ability = buildAbilityFor({
      subject: 'admin-1',
      tenantId: TENANT_ID,
      roles: ['tenant_admin'],
      scopes: EMPTY_SCOPES,
    });
    expect(ability.can('create', 'OrgUnit')).toBe(true);
    expect(ability.can('read', 'OrgUnit')).toBe(true);
    expect(ability.can('read', 'AuditEvent')).toBe(true);
    expect(ability.can('unmask', 'OrgUnit')).toBe(true);
    expect(ability.can('replay', 'DeadLetter')).toBe(false);
  });

  it('restricts scoped analysts via object-level CASL checks and Layer-3 Prisma accessibleBy', () => {
    const ability = buildAbilityFor({
      subject: 'analyst-scoped',
      tenantId: TENANT_ID,
      roles: ['analyst'],
      scopes: { ...EMPTY_SCOPES, orgUnits: [UNIT_1] },
    });

    expect(
      ability.can('read', asOrgUnitSubject({ id: UNIT_1, parentId: null, kind: 'department', code: 'A' })),
    ).toBe(true);
    expect(
      ability.can('read', asOrgUnitSubject({ id: UNIT_2, parentId: null, kind: 'department', code: 'B' })),
    ).toBe(false);
    expect(ability.can('create', 'OrgUnit')).toBe(false);
    expect(ability.can('read', 'AuditEvent')).toBe(false);

    const where = orgUnitWhereForAbility(ability, 'read');
    expect(where).toEqual({ OR: [{ id: { in: [UNIT_1] } }] });
  });

  it('grants auditor AuditEvent read and integration_operator DeadLetter replay only', () => {
    const auditor = buildAbilityFor({
      subject: 'aud-1',
      tenantId: TENANT_ID,
      roles: ['auditor'],
      scopes: EMPTY_SCOPES,
    });
    expect(auditor.can('read', 'AuditEvent')).toBe(true);
    expect(auditor.can('create', 'OrgUnit')).toBe(false);
    expect(auditor.can('replay', 'DeadLetter')).toBe(false);

    const operator = buildAbilityFor({
      subject: 'op-1',
      tenantId: TENANT_ID,
      roles: ['integration_operator'],
      scopes: EMPTY_SCOPES,
    });
    expect(operator.can('read', 'DeadLetter')).toBe(true);
    expect(operator.can('replay', 'DeadLetter')).toBe(true);
    expect(operator.can('read', 'AuditEvent')).toBe(false);
  });

  it('grants research_viewer Tenant read only without operational OrgUnit access', () => {
    const viewer = buildAbilityFor({
      subject: 'res-1',
      tenantId: TENANT_ID,
      roles: ['research_viewer'],
      scopes: EMPTY_SCOPES,
    });
    expect(viewer.can('read', 'Tenant')).toBe(true);
    expect(viewer.can('read', 'OrgUnit')).toBe(false);
    expect(() => orgUnitWhereForAbility(viewer, 'read')).toThrow();
  });

  it('restricts principals without an active tenant to reading Principal only', () => {
    const noTenant = buildAbilityFor({
      subject: 'u-0',
      roles: ['tenant_admin'],
      scopes: EMPTY_SCOPES,
    });
    expect(noTenant.can('read', 'Principal')).toBe(true);
    expect(noTenant.can('read', 'OrgUnit')).toBe(false);
  });

  it('enforces segregation of duties (case-insensitive)', () => {
    expect(() => {
      assertSegregatedActors('investigator-1', 'verifier-2', 'investigation and verification');
    }).not.toThrow();
    expect(() => {
      assertSegregatedActors('User-A', 'user-a', 'author and approver');
    }).toThrow(SegregationOfDutiesError);
    expect(() => {
      assertSegregatedActors('', 'user-b');
    }).toThrow(SegregationOfDutiesError);
  });

  it('masks sensitive values unless the principal holds unmask permission', () => {
    const analyst = buildAbilityFor({
      subject: 'analyst-1',
      tenantId: TENANT_ID,
      roles: ['analyst'],
      scopes: EMPTY_SCOPES,
    });
    const admin = buildAbilityFor({
      subject: 'admin-1',
      tenantId: TENANT_ID,
      roles: ['tenant_admin'],
      scopes: EMPTY_SCOPES,
    });

    expect(maskSensitiveValue(analyst, 'OrgUnit', 'ACC-1000-9876')).toEqual({
      value: '*********9876',
      masked: true,
    });
    expect(maskSensitiveValue(analyst, 'OrgUnit', '123')).toEqual({
      value: '****',
      masked: true,
    });
    expect(maskSensitiveValue(admin, 'OrgUnit', 'ACC-1000-9876')).toEqual({
      value: 'ACC-1000-9876',
      masked: false,
    });
  });

  it('enforces configuration maker/checker role permissions and Layer-3 geo_area scoping', () => {
    const WARD_1 = '019b1000-0000-7000-8000-000000000201';
    const WARD_2 = '019b1000-0000-7000-8000-000000000202';

    const analyst = buildAbilityFor({
      subject: 'analyst-geo',
      tenantId: TENANT_ID,
      roles: ['analyst'],
      scopes: { ...EMPTY_SCOPES, geoAreas: [WARD_1] },
    });
    expect(analyst.can('create', 'ConfigVersion')).toBe(true);
    expect(analyst.can('submit', 'ConfigVersion')).toBe(true);
    expect(analyst.can('approve', 'ConfigVersion')).toBe(false);
    expect(
      analyst.can('read', asGeoAreaSubject({ id: WARD_1, parentId: null, kind: 'ward', code: 'W1' })),
    ).toBe(true);
    expect(
      analyst.can('read', asGeoAreaSubject({ id: WARD_2, parentId: null, kind: 'ward', code: 'W2' })),
    ).toBe(false);
    expect(geoAreaWhereForAbility(analyst, 'read')).toEqual({ OR: [{ id: { in: [WARD_1] } }] });

    const admin = buildAbilityFor({
      subject: 'admin-1',
      tenantId: TENANT_ID,
      roles: ['tenant_admin'],
      scopes: EMPTY_SCOPES,
    });
    expect(admin.can('approve', 'ConfigVersion')).toBe(true);
    expect(admin.can('create', 'GeoArea')).toBe(true);

    const platformOps = buildAbilityFor({
      subject: 'ops-1',
      tenantId: TENANT_ID,
      roles: ['platform_admin'],
      scopes: EMPTY_SCOPES,
    });
    expect(platformOps.can('read', 'ConfigVersion')).toBe(false);
    expect(platformOps.can('manage', 'PlatformTenant')).toBe(true);
    expect(() => geoAreaWhereForAbility(platformOps, 'read')).toThrow();
  });

  it('validates permission catalogue and composes scoped abilities from custom tenant roles', () => {
    expect(PERMISSION_CATALOGUE.length).toBeGreaterThanOrEqual(15);
    expect(BUILT_IN_ROLES.length).toBe(10);

    const ok = validateTenantPermissions(['org_unit:read', 'config:draft', 'role:read']);
    expect(ok.valid).toBe(true);
    expect(ok.invalidCodes).toEqual([]);

    const bad = validateTenantPermissions(['platform_admin:all', 'org_unit:read']);
    expect(bad.valid).toBe(false);
    expect(bad.invalidCodes).toEqual(['platform_admin:all']);

    const customAbility = buildAbilityFor({
      subject: 'custom-user',
      tenantId: TENANT_ID,
      roles: ['revenue_reviewer'],
      customPermissions: [
        'org_unit:read',
        'geo_area:read',
        'config:read',
        'config:draft',
        'role:read',
        'dead_letter:replay',
        'research:read',
        'research:export',
        'connect:read',
        'connect:manage',
        'connect:sync',
        'revenue:read',
        'revenue:manage',
        'revenue:unmask',
        'governance:read',
        'governance:manage',
        'governance:approve',
        'governance:verify',
        'indigent:read',
        'indigent:manage',
        'indigent:approve',
        'indigent:verify',
        'indigent:unmask',
        'unknown:ignored',
      ],
      scopes: { ...EMPTY_SCOPES, orgUnits: [UNIT_1], sourceSystems: [UNIT_2] },
    });
    expect(customAbility.can('read', 'Tenant')).toBe(true);
    expect(customAbility.can('read', 'ConfigItem')).toBe(true);
    expect(customAbility.can('create', 'ConfigVersion')).toBe(true);
    expect(customAbility.can('read', 'Permission')).toBe(true);
    expect(customAbility.can('read', 'DeadLetter')).toBe(true);
    expect(customAbility.can('read', 'ResearchData')).toBe(true);
    expect(customAbility.can('read', 'ResearchExport')).toBe(true);
    expect(customAbility.can('create', 'ResearchExport')).toBe(true);
    expect(customAbility.can('read', 'Connector')).toBe(true);
    expect(customAbility.can('create', 'SyncExecution')).toBe(true);
    expect(customAbility.can('replay', 'SyncExecution')).toBe(true);
    expect(customAbility.can('read', 'IntegrationHealth')).toBe(true);
    expect(customAbility.can('read', 'CustomerAccount')).toBe(true);
    expect(customAbility.can('manage', 'PropertyReference')).toBe(true);
    expect(customAbility.can('manage', 'Meter')).toBe(true);
    expect(customAbility.can('manage', 'Tariff')).toBe(true);
    expect(customAbility.can('unmask', 'CustomerAccount')).toBe(true);
    expect(customAbility.can('read', 'StrategicPlan')).toBe(true);
    expect(customAbility.can('manage', 'StrategicObjective')).toBe(true);
    expect(customAbility.can('manage', 'StrategicProgramme')).toBe(true);
    expect(customAbility.can('approve', 'StrategicPlan')).toBe(true);
    expect(customAbility.can('verify', 'StrategicPlan')).toBe(true);
    expect(customAbility.can('read', 'IndigentPolicy')).toBe(true);
    expect(customAbility.can('manage', 'Household')).toBe(true);
    expect(customAbility.can('unmask', 'Household')).toBe(true);
    expect(customAbility.can('approve', 'IndigentPolicy')).toBe(true);
    expect(customAbility.can('verify', 'IndigentApplication')).toBe(true);
    expect(
      customAbility.can('read', asSourceSystemSubject({ id: UNIT_2, code: 'crm', category: 'crm' })),
    ).toBe(true);
    expect(
      customAbility.can(
        'read',
        asSourceSystemSubject({ id: UNIT_1, code: 'fsm', category: 'field_service' }),
      ),
    ).toBe(false);
    expect(sourceSystemWhereForAbility(customAbility, 'manage')).toEqual({
      OR: [{ id: { in: [UNIT_2] } }],
    });
    expect(sourceSystemWhereForAbility(customAbility, 'read')).toEqual({
      OR: [{ id: { in: [UNIT_2] } }, { id: { in: [UNIT_2] } }],
    });
    expect(customAbility.can('manage', 'PlatformTenant')).toBe(false);
    expect(orgUnitWhereForAbility(customAbility, 'read')).toEqual({ OR: [{ id: { in: [UNIT_1] } }] });
    expect(listEffectivePermissions(customAbility)).toContain('org_unit:read');
    expect(listEffectivePermissions(customAbility)).not.toContain('platform:manage');

    const scopedOp = buildAbilityFor({
      subject: 'op-scoped',
      tenantId: TENANT_ID,
      roles: ['integration_operator'],
      scopes: { ...EMPTY_SCOPES, sourceSystems: [UNIT_1] },
    });
    expect(sourceSystemWhereForAbility(scopedOp, 'manage')).toEqual({ OR: [{ id: { in: [UNIT_1] } }] });
    expect(scopedOp.can('create', 'SyncExecution')).toBe(true);

    const platformAbility = buildAbilityFor({
      subject: 'plat-1',
      roles: ['platform_admin'],
      scopes: EMPTY_SCOPES,
    });
    expect(platformAbility.can('read', 'SourceSystem')).toBe(false);
    expect(() => sourceSystemWhereForAbility(platformAbility, 'read')).toThrow();
    expect(listEffectivePermissions(platformAbility)).toEqual([
      'platform:manage',
      'public_pipeline:manage',
      'internal_opportunity:manage',
    ]);

    // Internal Splitz BD role gets InternalOpportunity ONLY — never customer tenant data
    const bdAbility = buildAbilityFor({
      subject: 'splitz-bd-1',
      tenantId: TENANT_ID,
      roles: ['internal_bd'],
      scopes: EMPTY_SCOPES,
    });
    expect(bdAbility.can('manage', 'InternalOpportunity')).toBe(true);
    expect(bdAbility.can('read', 'OrgUnit')).toBe(false);
    expect(listEffectivePermissions(bdAbility)).toEqual(['internal_opportunity:manage']);

    // Verify M360 Governance maker-checker role separation (analyst can draft/submit, cannot approve; research_viewer denied)
    const govAnalyst = buildAbilityFor({
      subject: 'gov-analyst',
      tenantId: TENANT_ID,
      roles: ['analyst'],
      scopes: EMPTY_SCOPES,
    });
    expect(govAnalyst.can('read', 'StrategicPlan')).toBe(true);
    expect(govAnalyst.can('create', 'StrategicPlan')).toBe(true);
    expect(govAnalyst.can('submit', 'StrategicPlan')).toBe(true);
    expect(govAnalyst.can('approve', 'StrategicPlan')).toBe(false);

    const govResearchViewer = buildAbilityFor({
      subject: 'gov-rv',
      tenantId: TENANT_ID,
      roles: ['research_viewer'],
      scopes: EMPTY_SCOPES,
    });
    expect(govResearchViewer.can('read', 'StrategicPlan')).toBe(false);

    const govVerifier = buildAbilityFor({
      subject: 'gov-verifier',
      tenantId: TENANT_ID,
      roles: ['verifier'],
      scopes: EMPTY_SCOPES,
    });
    expect(govVerifier.can('read', 'StrategicPlan')).toBe(true);
    expect(govVerifier.can('verify', 'StrategicPlan')).toBe(true);
    expect(govVerifier.can('approve', 'StrategicPlan')).toBe(false);

    // Customer tenant roles NEVER receive InternalOpportunity access (Phase 2 §17 & §20)
    for (const customerRole of [
      'tenant_admin',
      'analyst',
      'auditor',
      'integration_operator',
      'research_viewer',
    ]) {
      const custAbility = buildAbilityFor({
        subject: `cust-${customerRole}`,
        tenantId: TENANT_ID,
        roles: [customerRole],
        scopes: EMPTY_SCOPES,
      });
      expect(custAbility.can('read', 'InternalOpportunity')).toBe(false);
      expect(custAbility.can('manage', 'InternalOpportunity')).toBe(false);
    }
  });
});
