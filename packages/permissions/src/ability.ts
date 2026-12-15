import { AbilityBuilder, ForbiddenError, subject } from '@casl/ability';
import { accessibleBy, createPrismaAbility } from '@casl/prisma';
import type { TenantPrisma } from '@m360/database';

import { getPermissionDefinition, PERMISSION_CATALOGUE } from './catalogue.js';
import type { Action, AppAbility, AppSubjects, ScopedPrincipal, TenantSubjectMap } from './types.js';

export { subject };

const OPERATIONAL_READ_ROLES = new Set([
  'analyst',
  'investigator',
  'verifier',
  'executive_viewer',
  'auditor',
  'integration_operator',
]);

/**
 * Builds the CASL ability set for a principal within a single active tenant (ADR-0021).
 *
 * Security invariants:
 * - Deny by default: any subject/action without an explicit grant returns false.
 * - `platform_admin` may manage control-plane `PlatformTenant` records ONLY and receives NO tenant
 *   operational permissions by default (ADR-0015 §7).
 * - Custom tenant roles in `tenant.role` resolve strictly against `PERMISSION_CATALOGUE` and inherit
 *   the principal's `org_unit` and `geo_area` Layer-3 CASL scopes.
 */
export function buildAbilityFor(principal: ScopedPrincipal): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createPrismaAbility);
  const roleSet = new Set(principal.roles);

  // Every authenticated caller with valid MFA can inspect their own Principal record (`me`).
  can('read', 'Principal');

  // Control-plane Municipality / Tenant Administration & Public Reference Pipeline (platform_admin only; never grants tenant data access).
  if (roleSet.has('platform_admin')) {
    can('manage', 'PlatformTenant');
    can('manage', 'PublicPipeline');
    can('manage', 'InternalOpportunity');
  }

  // Splitz Smart Solutions internal business development role (strictly separate from customer tenant data; Phase 2 §17 & §20).
  if (roleSet.has('internal_bd')) {
    can('manage', 'InternalOpportunity');
  }

  if (!principal.tenantId) {
    return build();
  }

  const hasOrgUnitScope = principal.scopes.orgUnits.length > 0;
  const orgUnitScopeCondition = hasOrgUnitScope ? { id: { in: [...principal.scopes.orgUnits] } } : undefined;
  const hasGeoAreaScope = principal.scopes.geoAreas.length > 0;
  const geoAreaScopeCondition = hasGeoAreaScope ? { id: { in: [...principal.scopes.geoAreas] } } : undefined;
  const hasSourceSystemScope = principal.scopes.sourceSystems.length > 0;
  const sourceSystemScopeCondition = hasSourceSystemScope
    ? { id: { in: [...principal.scopes.sourceSystems] } }
    : undefined;

  if (roleSet.has('tenant_admin')) {
    can('read', 'Tenant');
    can('manage', 'OrgUnit');
    can('manage', 'OrgUnitMembership');
    can('manage', 'GeoArea');
    can('read', 'ConfigItem');
    can('create', 'ConfigItem');
    can('read', 'ConfigVersion');
    can('create', 'ConfigVersion');
    can('update', 'ConfigVersion');
    can('submit', 'ConfigVersion');
    can('approve', 'ConfigVersion');
    can('manage', 'UserProfile');
    can('manage', 'Role');
    can('read', 'Permission');
    can('read', 'AuditEvent');
    can('read', 'SecurityEvent');
    can('manage', 'Notification');
    can('manage', 'Document');
    can('read', 'JobExecution');
    can('read', 'ResearchData');
    can('read', 'ResearchExport');
    can('create', 'ResearchExport');
    can('manage', 'SourceSystem');
    can('manage', 'Connector');
    can('read', 'SyncExecution');
    can('create', 'SyncExecution');
    can('replay', 'SyncExecution');
    can('read', 'IntegrationHealth');
    can('manage', 'CustomerAccount');
    can('manage', 'PropertyReference');
    can('manage', 'Meter');
    can('manage', 'Tariff');
    can('unmask', 'CustomerAccount');
    can('verify', 'CustomerAccount');
    can('manage', 'ServiceCategory');
    can('manage', 'ServiceStandard');
    can('manage', 'ServiceRequest');
    can('verify', 'ServiceRequest');
    can('manage', 'StrategicPlan');
    can('approve', 'StrategicPlan');
    can('verify', 'StrategicPlan');
    can('manage', 'StrategicObjective');
    can('manage', 'StrategicProgramme');
    can('manage', 'IndigentPolicy');
    can('approve', 'IndigentPolicy');
    can('manage', 'Household');
    can('unmask', 'Household');
    can('manage', 'IndigentApplication');
    can('verify', 'IndigentApplication');
    can('unmask', 'OrgUnit');
    can('unmask', 'UserProfile');
  }

  if (roleSet.has('research_viewer')) {
    can('read', 'Tenant');
    can('read', 'Notification');
    can('read', 'ResearchData');
    can('read', 'ResearchExport');
    can('create', 'ResearchExport');
  }

  for (const role of OPERATIONAL_READ_ROLES) {
    if (roleSet.has(role)) {
      can('read', 'Tenant');
      can('read', 'ConfigItem');
      can('read', 'ConfigVersion');
      can('read', 'OrgUnitMembership');
      can('read', 'Role');
      can('read', 'Permission');
      can('read', 'Notification');
      can('read', 'Document');
      can('read', 'ResearchData');
      can('read', 'ResearchExport');
      if (orgUnitScopeCondition) {
        can('read', 'OrgUnit', orgUnitScopeCondition);
      } else {
        can('read', 'OrgUnit');
      }
      if (geoAreaScopeCondition) {
        can('read', 'GeoArea', geoAreaScopeCondition);
      } else {
        can('read', 'GeoArea');
      }
      if (sourceSystemScopeCondition) {
        can('read', 'SourceSystem', sourceSystemScopeCondition);
      } else {
        can('read', 'SourceSystem');
      }
      can('read', 'Connector');
      can('read', 'SyncExecution');
      can('read', 'IntegrationHealth');
      can('read', 'CustomerAccount');
      can('read', 'PropertyReference');
      can('read', 'Meter');
      can('read', 'Tariff');
      can('read', 'ServiceCategory');
      can('read', 'ServiceStandard');
      can('read', 'ServiceRequest');
      can('read', 'StrategicPlan');
      can('read', 'StrategicObjective');
      can('read', 'StrategicProgramme');
      can('read', 'IndigentPolicy');
      can('read', 'Household');
      can('read', 'IndigentApplication');
    }
  }

  if (roleSet.has('analyst')) {
    can('create', 'ConfigItem');
    can('create', 'ConfigVersion');
    can('update', 'ConfigVersion');
    can('submit', 'ConfigVersion');
    can('create', 'Notification');
    can('create', 'Document');
    can('create', 'ResearchExport');
    can('create', 'Tariff');
    can('update', 'Tariff');
    can('create', 'ServiceCategory');
    can('update', 'ServiceCategory');
    can('create', 'ServiceStandard');
    can('update', 'ServiceStandard');
    can('create', 'StrategicPlan');
    can('update', 'StrategicPlan');
    can('submit', 'StrategicPlan');
    can('create', 'StrategicObjective');
    can('update', 'StrategicObjective');
    can('create', 'StrategicProgramme');
    can('update', 'StrategicProgramme');
    can('create', 'Household');
    can('update', 'Household');
    can('create', 'IndigentApplication');
    can('update', 'IndigentApplication');
    can('submit', 'IndigentApplication');
  }

  if (roleSet.has('executive_viewer') || roleSet.has('auditor')) {
    can('create', 'ResearchExport');
  }

  if (roleSet.has('verifier')) {
    can('verify', 'CustomerAccount');
    can('verify', 'ServiceRequest');
    can('verify', 'StrategicPlan');
    can('verify', 'IndigentApplication');
  }

  if (roleSet.has('auditor')) {
    can('read', 'AuditEvent');
    can('read', 'SecurityEvent');
    can('read', 'UserProfile');
    can('read', 'JobExecution');
  }

  if (roleSet.has('integration_operator')) {
    can('read', 'DeadLetter');
    can('replay', 'DeadLetter');
    can('read', 'JobExecution');
    if (sourceSystemScopeCondition) {
      can('manage', 'SourceSystem', sourceSystemScopeCondition);
    } else {
      can('manage', 'SourceSystem');
    }
    can('manage', 'Connector');
    can('create', 'SyncExecution');
    can('replay', 'SyncExecution');
  }

  // Apply permissions composed via custom tenant roles (strictly allow-listed in PERMISSION_CATALOGUE).
  if (
    principal.customPermissions &&
    principal.customPermissions.length > 0 &&
    !roleSet.has('platform_admin')
  ) {
    let grantedAny = false;
    for (const code of principal.customPermissions) {
      const def = getPermissionDefinition(code);
      if (!def) continue;
      grantedAny = true;

      if (def.subject === 'OrgUnit' && def.action === 'read' && orgUnitScopeCondition) {
        can('read', 'OrgUnit', orgUnitScopeCondition);
      } else if (def.subject === 'GeoArea' && def.action === 'read' && geoAreaScopeCondition) {
        can('read', 'GeoArea', geoAreaScopeCondition);
      } else if (def.subject === 'SourceSystem' && sourceSystemScopeCondition) {
        can(def.action, 'SourceSystem', sourceSystemScopeCondition);
      } else {
        can(def.action, def.subject);
      }

      if (def.code === 'config:read') {
        can('read', 'ConfigItem');
      } else if (def.code === 'config:draft') {
        can('create', 'ConfigItem');
        can('update', 'ConfigVersion');
      } else if (def.code === 'role:read' || def.code === 'role:manage') {
        can('read', 'Permission');
      } else if (def.code === 'dead_letter:replay') {
        can('read', 'DeadLetter');
      } else if (def.code === 'research:export') {
        can('read', 'ResearchExport');
      } else if (def.code === 'connect:read') {
        can('read', 'Connector');
        can('read', 'SyncExecution');
        can('read', 'IntegrationHealth');
      } else if (def.code === 'connect:manage') {
        can('manage', 'Connector');
      } else if (def.code === 'connect:sync') {
        can('replay', 'SyncExecution');
        can('update', 'Connector');
      } else if (def.code === 'revenue:read') {
        can('read', 'PropertyReference');
        can('read', 'Meter');
        can('read', 'Tariff');
      } else if (def.code === 'revenue:manage') {
        can('manage', 'PropertyReference');
        can('manage', 'Meter');
        can('manage', 'Tariff');
      } else if (def.code === 'service:read') {
        can('read', 'ServiceStandard');
        can('read', 'ServiceRequest');
      } else if (def.code === 'service:manage') {
        can('manage', 'ServiceStandard');
        can('read', 'ServiceRequest');
      } else if (def.code === 'governance:read') {
        can('read', 'StrategicObjective');
        can('read', 'StrategicProgramme');
      } else if (def.code === 'governance:manage') {
        can('manage', 'StrategicObjective');
        can('manage', 'StrategicProgramme');
      } else if (def.code === 'indigent:read') {
        can('read', 'IndigentPolicy');
        can('read', 'Household');
      } else if (def.code === 'indigent:manage') {
        can('manage', 'IndigentPolicy');
        can('manage', 'Household');
      }
    }
    if (grantedAny) {
      can('read', 'Tenant');
    }
  }

  return build();
}

/**
 * Translates a principal's CASL `OrgUnit` conditions into a Layer-3 Prisma `where` clause (ADR-0021).
 * Throws if the ability has no permission to perform the requested action on `OrgUnit`.
 */
export function orgUnitWhereForAbility(
  ability: AppAbility,
  action: Action = 'read',
): TenantPrisma.OrgUnitWhereInput {
  ForbiddenError.from(ability).throwUnlessCan(action, 'OrgUnit');
  return accessibleBy(ability, action).ofType('OrgUnit');
}

/**
 * Translates a principal's CASL `GeoArea` conditions into a Layer-3 Prisma `where` clause (ADR-0021).
 * Throws if the ability has no permission to perform the requested action on `GeoArea`.
 */
export function geoAreaWhereForAbility(
  ability: AppAbility,
  action: Action = 'read',
): TenantPrisma.GeoAreaWhereInput {
  ForbiddenError.from(ability).throwUnlessCan(action, 'GeoArea');
  return accessibleBy(ability, action).ofType('GeoArea');
}

/**
 * Translates a principal's CASL `SourceSystem` conditions into a Layer-3 Prisma `where` clause (ADR-0021).
 * Enforces `ScopeType.source_system` restrictions across source systems, connectors, syncs, and health views.
 */
export function sourceSystemWhereForAbility(
  ability: AppAbility,
  action: Action = 'read',
): TenantPrisma.SourceSystemWhereInput {
  ForbiddenError.from(ability).throwUnlessCan(action, 'SourceSystem');
  return accessibleBy(ability, action).ofType('SourceSystem');
}

/** Helper to tag an `OrgUnit` plain object for Layer-2 object-level `ability.can(...)` checks. */
export function asOrgUnitSubject(unit: TenantSubjectMap['OrgUnit']): AppSubjects {
  return subject('OrgUnit', unit);
}

/** Helper to tag a `GeoArea` plain object for Layer-2 object-level `ability.can(...)` checks. */
export function asGeoAreaSubject(area: TenantSubjectMap['GeoArea']): AppSubjects {
  return subject('GeoArea', area);
}

/** Helper to tag a `SourceSystem` plain object for Layer-2 object-level `ability.can(...)` checks. */
export function asSourceSystemSubject(sys: TenantSubjectMap['SourceSystem']): AppSubjects {
  return subject('SourceSystem', sys);
}

/**
 * Returns the effective permission codes granted to an `AppAbility` so frontends can dynamically
 * configure navigation and actions alongside active product/feature entitlements.
 */
export function listEffectivePermissions(ability: AppAbility): string[] {
  const granted: string[] = [];
  if (ability.can('manage', 'PlatformTenant')) {
    granted.push('platform:manage');
  }
  if (ability.can('manage', 'PublicPipeline')) {
    granted.push('public_pipeline:manage');
  }
  if (ability.can('manage', 'InternalOpportunity')) {
    granted.push('internal_opportunity:manage');
  }
  for (const def of PERMISSION_CATALOGUE) {
    if (ability.can(def.action, def.subject)) {
      granted.push(def.code);
    }
  }
  return granted;
}
