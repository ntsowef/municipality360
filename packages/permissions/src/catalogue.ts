import type { Action } from './types.js';

export type TenantPermissionSubject =
  | 'OrgUnit'
  | 'OrgUnitMembership'
  | 'GeoArea'
  | 'ConfigItem'
  | 'ConfigVersion'
  | 'UserProfile'
  | 'Role'
  | 'Permission'
  | 'AuditEvent'
  | 'SecurityEvent'
  | 'Notification'
  | 'Document'
  | 'JobExecution'
  | 'DeadLetter'
  | 'SourceSystem'
  | 'Connector'
  | 'SyncExecution'
  | 'IntegrationHealth'
  | 'ResearchData'
  | 'ResearchExport'
  | 'CustomerAccount'
  | 'PropertyReference'
  | 'Meter'
  | 'Tariff'
  | 'ServiceCategory'
  | 'ServiceStandard'
  | 'ServiceRequest'
  | 'StrategicPlan'
  | 'StrategicObjective'
  | 'StrategicProgramme'
  | 'IndigentPolicy'
  | 'Household'
  | 'IndigentApplication';

export interface PermissionDefinition {
  code: string;
  action: Action;
  subject: TenantPermissionSubject;
  category:
    | 'organisation'
    | 'geography'
    | 'configuration'
    | 'access'
    | 'audit'
    | 'operations'
    | 'integrations'
    | 'research'
    | 'revenue'
    | 'service'
    | 'governance'
    | 'indigent';
  description: string;
  sensitive: boolean;
}

export interface BuiltInRoleDefinition {
  code: string;
  name: string;
  description: string;
  scope: 'platform' | 'tenant';
  permissions: readonly string[];
}

/**
 * Authoritative catalogue of tenant-assignable platform permissions (docs/SECURITY.md §5, ADR-0021).
 * Platform control-plane permissions (e.g. managing tenants across municipalities) are deliberately
 * excluded so a tenant custom role can never escalate to platform administration.
 */
export const PERMISSION_CATALOGUE: readonly PermissionDefinition[] = [
  {
    code: 'org_unit:read',
    action: 'read',
    subject: 'OrgUnit',
    category: 'organisation',
    description: 'View municipal entities, departments, directorates, business units, teams, and depots.',
    sensitive: false,
  },
  {
    code: 'org_unit:manage',
    action: 'manage',
    subject: 'OrgUnit',
    category: 'organisation',
    description: 'Create, update, and retire organisational hierarchy units.',
    sensitive: false,
  },
  {
    code: 'team:read',
    action: 'read',
    subject: 'OrgUnitMembership',
    category: 'organisation',
    description: 'View team and business-unit member rosters.',
    sensitive: false,
  },
  {
    code: 'team:manage',
    action: 'manage',
    subject: 'OrgUnitMembership',
    category: 'organisation',
    description: 'Add and remove team leads and members.',
    sensitive: false,
  },
  {
    code: 'geo_area:read',
    action: 'read',
    subject: 'GeoArea',
    category: 'geography',
    description: 'View regions, wards, service areas, DMAs, and PostGIS boundaries.',
    sensitive: false,
  },
  {
    code: 'geo_area:manage',
    action: 'manage',
    subject: 'GeoArea',
    category: 'geography',
    description: 'Create, update, and retire tenant geographic boundaries.',
    sensitive: false,
  },
  {
    code: 'config:read',
    action: 'read',
    subject: 'ConfigVersion',
    category: 'configuration',
    description: 'Read configuration schemas, versions, dry-run diffs, and approved values.',
    sensitive: false,
  },
  {
    code: 'config:draft',
    action: 'create',
    subject: 'ConfigVersion',
    category: 'configuration',
    description: 'Create configuration drafts and import YAML packs as drafts.',
    sensitive: false,
  },
  {
    code: 'config:submit',
    action: 'submit',
    subject: 'ConfigVersion',
    category: 'configuration',
    description: 'Submit configuration drafts for maker-checker review.',
    sensitive: false,
  },
  {
    code: 'config:approve',
    action: 'approve',
    subject: 'ConfigVersion',
    category: 'configuration',
    description: 'Approve, reject, or retire configuration versions (subject to maker != checker SoD).',
    sensitive: true,
  },
  {
    code: 'user:read',
    action: 'read',
    subject: 'UserProfile',
    category: 'access',
    description: 'View tenant user profiles, service accounts, role assignments, and scopes.',
    sensitive: false,
  },
  {
    code: 'user:manage',
    action: 'manage',
    subject: 'UserProfile',
    category: 'access',
    description: 'Create/update tenant users and service accounts, assign roles, and edit scopes.',
    sensitive: true,
  },
  {
    code: 'role:read',
    action: 'read',
    subject: 'Role',
    category: 'access',
    description: 'View built-in and custom tenant roles and the permission catalogue.',
    sensitive: false,
  },
  {
    code: 'role:manage',
    action: 'manage',
    subject: 'Role',
    category: 'access',
    description: 'Create, update, and delete custom tenant roles composed from allowed permissions.',
    sensitive: true,
  },
  {
    code: 'audit:read',
    action: 'read',
    subject: 'AuditEvent',
    category: 'audit',
    description: 'Inspect hash-chained tenant audit events and run chain verification.',
    sensitive: true,
  },
  {
    code: 'dead_letter:replay',
    action: 'replay',
    subject: 'DeadLetter',
    category: 'operations',
    description: 'Inspect and replay failed tenant BullMQ jobs (audited).',
    sensitive: true,
  },
  {
    code: 'pii:unmask',
    action: 'unmask',
    subject: 'UserProfile',
    category: 'access',
    description: 'Unmask sensitive identifier hashes/fields with mandatory audit trail entry (IAM-5).',
    sensitive: true,
  },
  {
    code: 'security_event:read',
    action: 'read',
    subject: 'SecurityEvent',
    category: 'audit',
    description: 'Inspect dedicated tenant security event logs (RBAC denials, MFA/auth, unmask, tenancy).',
    sensitive: true,
  },
  {
    code: 'notification:read',
    action: 'read',
    subject: 'Notification',
    category: 'operations',
    description: 'Read personal in-app notifications and manage notification channel preferences.',
    sensitive: false,
  },
  {
    code: 'notification:send',
    action: 'create',
    subject: 'Notification',
    category: 'operations',
    description: 'Dispatch tenant in-app and email notifications.',
    sensitive: false,
  },
  {
    code: 'document:read',
    action: 'read',
    subject: 'Document',
    category: 'operations',
    description: 'List and securely download tenant-owned documents and evidence attachments.',
    sensitive: false,
  },
  {
    code: 'document:manage',
    action: 'manage',
    subject: 'Document',
    category: 'operations',
    description: 'Upload and soft-delete tenant-owned documents and evidence attachments.',
    sensitive: false,
  },
  {
    code: 'job:read',
    action: 'read',
    subject: 'JobExecution',
    category: 'operations',
    description: 'Inspect background worker job execution history and outcomes.',
    sensitive: false,
  },
  {
    code: 'research:read',
    action: 'read',
    subject: 'ResearchData',
    category: 'research',
    description:
      'Browse M360 Research public municipal finance benchmarks, profiles, comparisons, and DQ reports.',
    sensitive: false,
  },
  {
    code: 'research:export',
    action: 'create',
    subject: 'ResearchExport',
    category: 'research',
    description: 'Request and download attributed CSV/XLSX exports of M360 Research views.',
    sensitive: false,
  },
  {
    code: 'connect:read',
    action: 'read',
    subject: 'SourceSystem',
    category: 'integrations',
    description:
      'View municipal source systems, connector configurations (secret refs only), sync executions, Bronze events, and integration health.',
    sensitive: false,
  },
  {
    code: 'connect:manage',
    action: 'manage',
    subject: 'SourceSystem',
    category: 'integrations',
    description:
      'Register and update municipal source systems, connectors, versioned configurations, credential references, and schedules.',
    sensitive: true,
  },
  {
    code: 'connect:sync',
    action: 'create',
    subject: 'SyncExecution',
    category: 'integrations',
    description:
      'Test connector connections, trigger/pause/resume/retry synchronisations, and upload CSV/JSON operational files.',
    sensitive: true,
  },
  {
    code: 'revenue:read',
    action: 'read',
    subject: 'CustomerAccount',
    category: 'revenue',
    description:
      'View M360 Revenue customer accounts (masked by default), properties, utility meters, historical tariffs, and tariff calculations.',
    sensitive: false,
  },
  {
    code: 'revenue:manage',
    action: 'manage',
    subject: 'CustomerAccount',
    category: 'revenue',
    description:
      'Create and update M360 Revenue master accounts, properties, meters, tariff schedules, and trigger synthetic baseline imports.',
    sensitive: true,
  },
  {
    code: 'revenue:unmask',
    action: 'unmask',
    subject: 'CustomerAccount',
    category: 'revenue',
    description: 'View unmasked municipal customer account holder display names (POPIA restricted, audited).',
    sensitive: true,
  },
  {
    code: 'revenue:verify',
    action: 'verify',
    subject: 'CustomerAccount',
    category: 'revenue',
    description:
      'Independently verify municipal ERP billing adjustments and confirmed revenue recoveries (subject to maker != checker SoD).',
    sensitive: true,
  },
  {
    code: 'service:read',
    action: 'read',
    subject: 'ServiceCategory',
    category: 'service',
    description:
      'View M360 Service catalogues, municipal service standards, departmental routing configurations, and service request intelligence.',
    sensitive: false,
  },
  {
    code: 'service:manage',
    action: 'manage',
    subject: 'ServiceCategory',
    category: 'service',
    description:
      'Create and update M360 Service categories, effective-dated municipal service standards, departmental routing matrices, and synthetic baselines.',
    sensitive: true,
  },
  {
    code: 'service:verify',
    action: 'verify',
    subject: 'ServiceRequest',
    category: 'service',
    description:
      'Independently verify reported municipal service request resolutions and completion evidence (subject to maker != checker SoD).',
    sensitive: true,
  },
  {
    code: 'governance:read',
    action: 'read',
    subject: 'StrategicPlan',
    category: 'governance',
    description:
      'View M360 Governance strategic plans, IDP versions, KPAs, strategic objectives, programmes, and initiatives.',
    sensitive: false,
  },
  {
    code: 'governance:manage',
    action: 'manage',
    subject: 'StrategicPlan',
    category: 'governance',
    description:
      'Create and edit draft M360 Governance strategic plans, IDP amendments, KPAs, objectives, programmes, initiatives, and synthetic baselines.',
    sensitive: true,
  },
  {
    code: 'governance:approve',
    action: 'approve',
    subject: 'StrategicPlan',
    category: 'governance',
    description:
      'Approve submitted M360 Governance strategic plan versions and IDP amendments (subject to maker != checker SoD).',
    sensitive: true,
  },
  {
    code: 'governance:verify',
    action: 'verify',
    subject: 'StrategicPlan',
    category: 'governance',
    description:
      'Independently verify M360 Governance portfolios of evidence, reported performance results, and audit action closures (subject to SoD).',
    sensitive: true,
  },
  {
    code: 'indigent:read',
    action: 'read',
    subject: 'IndigentApplication',
    category: 'indigent',
    description: 'View M360 Indigent policies, masked households and members, and indigent applications.',
    sensitive: false,
  },
  {
    code: 'indigent:manage',
    action: 'manage',
    subject: 'IndigentApplication',
    category: 'indigent',
    description:
      'Draft and submit indigent policy versions, register households and members, and capture/submit applications.',
    sensitive: true,
  },
  {
    code: 'indigent:approve',
    action: 'approve',
    subject: 'IndigentPolicy',
    category: 'indigent',
    description:
      'Approve submitted M360 Indigent policy versions and beneficiary determinations (subject to maker != checker SoD).',
    sensitive: true,
  },
  {
    code: 'indigent:verify',
    action: 'verify',
    subject: 'IndigentApplication',
    category: 'indigent',
    description:
      'Independently verify supporting indigent documents, field checks, and benefit reconciliations (subject to SoD).',
    sensitive: true,
  },
  {
    code: 'indigent:unmask',
    action: 'unmask',
    subject: 'Household',
    category: 'indigent',
    description:
      'View unmasked household street addresses and member names (POPIA restricted, strictly audited).',
    sensitive: true,
  },
];

const PERMISSION_BY_CODE = new Map<string, PermissionDefinition>(
  PERMISSION_CATALOGUE.map((p) => [p.code, p]),
);

export function getPermissionDefinition(code: string): PermissionDefinition | undefined {
  return PERMISSION_BY_CODE.get(code);
}

/** Validates an array of permission codes against the authoritative tenant catalogue. */
export function validateTenantPermissions(codes: readonly string[]): {
  valid: boolean;
  invalidCodes: string[];
  normalised: string[];
} {
  const invalidCodes: string[] = [];
  const validSet = new Set<string>();
  for (const raw of codes) {
    const code = raw.trim();
    if (!PERMISSION_BY_CODE.has(code)) {
      invalidCodes.push(code);
    } else {
      validSet.add(code);
    }
  }
  return {
    valid: invalidCodes.length === 0 && validSet.size > 0,
    invalidCodes,
    normalised: [...validSet].sort(),
  };
}

/** Built-in platform and municipal tenant roles (docs/SECURITY.md §5). */
export const BUILT_IN_ROLES: readonly BuiltInRoleDefinition[] = [
  {
    code: 'tenant_admin',
    name: 'Tenant Administrator',
    description:
      'Manages municipal org hierarchy, users, custom roles, geography, configuration approval, and audit.',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'org_unit:manage',
      'team:read',
      'team:manage',
      'geo_area:read',
      'geo_area:manage',
      'config:read',
      'config:draft',
      'config:submit',
      'config:approve',
      'user:read',
      'user:manage',
      'role:read',
      'role:manage',
      'audit:read',
      'security_event:read',
      'notification:read',
      'notification:send',
      'document:read',
      'document:manage',
      'job:read',
      'research:read',
      'research:export',
      'connect:read',
      'connect:manage',
      'connect:sync',
      'revenue:read',
      'revenue:manage',
      'revenue:unmask',
      'revenue:verify',
      'service:read',
      'service:manage',
      'service:verify',
      'governance:read',
      'governance:manage',
      'governance:approve',
      'governance:verify',
      'indigent:read',
      'indigent:manage',
      'indigent:approve',
      'indigent:verify',
      'indigent:unmask',
      'pii:unmask',
    ],
  },
  {
    code: 'analyst',
    name: 'Assurance Analyst',
    description: 'Reads scoped operational units/geography and drafts/submits tenant configurations.',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'team:read',
      'geo_area:read',
      'config:read',
      'config:draft',
      'config:submit',
      'role:read',
      'research:read',
      'research:export',
      'connect:read',
      'revenue:read',
      'service:read',
      'governance:read',
      'indigent:read',
    ],
  },
  {
    code: 'investigator',
    name: 'Exception Investigator',
    description: 'Investigates and resolves scoped assurance cases (segregated from verification).',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'team:read',
      'geo_area:read',
      'config:read',
      'role:read',
      'connect:read',
      'revenue:read',
      'service:read',
      'governance:read',
      'indigent:read',
    ],
  },
  {
    code: 'verifier',
    name: 'Assurance Verifier',
    description: 'Independently verifies exception resolutions and confirmed recoverable amounts.',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'team:read',
      'geo_area:read',
      'config:read',
      'role:read',
      'connect:read',
      'revenue:read',
      'revenue:verify',
      'service:read',
      'service:verify',
      'governance:read',
      'governance:verify',
      'indigent:read',
      'indigent:verify',
    ],
  },
  {
    code: 'executive_viewer',
    name: 'Executive Viewer',
    description: 'Read-only access to scoped municipal assurance dashboards, org structure, and config.',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'team:read',
      'geo_area:read',
      'config:read',
      'role:read',
      'connect:read',
      'revenue:read',
      'service:read',
      'governance:read',
      'indigent:read',
    ],
  },
  {
    code: 'auditor',
    name: 'Internal / AGSA Auditor',
    description:
      'Read-only access to tenant audit trails, chain verification, user access rosters, and configuration.',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'team:read',
      'geo_area:read',
      'config:read',
      'user:read',
      'role:read',
      'audit:read',
      'connect:read',
      'revenue:read',
      'service:read',
      'governance:read',
      'indigent:read',
    ],
  },
  {
    code: 'integration_operator',
    name: 'Integration Operator',
    description: 'Monitors tenant connectors and replays failed BullMQ dead-letter jobs (audited).',
    scope: 'tenant',
    permissions: [
      'org_unit:read',
      'team:read',
      'geo_area:read',
      'config:read',
      'role:read',
      'dead_letter:replay',
      'connect:read',
      'connect:manage',
      'connect:sync',
      'revenue:read',
      'service:read',
      'governance:read',
      'indigent:read',
    ],
  },
  {
    code: 'research_viewer',
    name: 'Research Viewer',
    description: 'Accesses public M360 Research benchmarks without operational tenant data.',
    scope: 'tenant',
    permissions: ['research:read', 'research:export'],
  },
  {
    code: 'platform_admin',
    name: 'Platform Administrator (Splitz)',
    description:
      'Manages control-plane municipal tenant onboarding, placements, domains, and licences. Zero tenant operational access by default (ADR-0015 §7).',
    scope: 'platform',
    permissions: [],
  },
  {
    code: 'platform_support',
    name: 'Platform Support (Splitz)',
    description: 'Operational support without tenant operational data except under audited break-glass.',
    scope: 'platform',
    permissions: [],
  },
];

export const BUILT_IN_ROLE_CODES = new Set<string>(BUILT_IN_ROLES.map((r) => r.code));
