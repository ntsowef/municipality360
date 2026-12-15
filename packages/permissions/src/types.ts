import type { Ability, ForcedSubject } from '@casl/ability';
import type { PrismaQueryFactory } from '@casl/prisma';
import type {
  AuditEvent,
  ConfigItem,
  ConfigVersion,
  GeoArea,
  OrgUnit,
  OrgUnitMembership,
  OutboxEvent,
  Role,
  SourceSystem,
  TenantPrisma,
  UserProfile,
} from '@m360/database';

export type Action =
  'manage' | 'read' | 'create' | 'update' | 'delete' | 'submit' | 'approve' | 'verify' | 'replay' | 'unmask';

export type TenantSubjectMap = {
  OrgUnit: Pick<OrgUnit, 'id' | 'parentId' | 'kind' | 'code'>;
  OrgUnitMembership: Pick<OrgUnitMembership, 'id' | 'orgUnitId' | 'userId'>;
  GeoArea: Pick<GeoArea, 'id' | 'parentId' | 'kind' | 'code'>;
  ConfigItem: Pick<ConfigItem, 'id' | 'domain' | 'key'>;
  ConfigVersion: Pick<ConfigVersion, 'id' | 'configItemId' | 'status' | 'createdBy'>;
  UserProfile: Pick<UserProfile, 'id' | 'oidcSubject' | 'isServiceAccount'>;
  Role: Pick<Role, 'id' | 'code' | 'isSystem'>;
  AuditEvent: Pick<AuditEvent, 'id' | 'action' | 'objectType'>;
  OutboxEvent: Pick<OutboxEvent, 'id' | 'topic'>;
  SourceSystem: Pick<SourceSystem, 'id' | 'code' | 'category'>;
};

export type AppSubjects =
  | 'OrgUnit'
  | (TenantSubjectMap['OrgUnit'] & ForcedSubject<'OrgUnit'>)
  | 'OrgUnitMembership'
  | (TenantSubjectMap['OrgUnitMembership'] & ForcedSubject<'OrgUnitMembership'>)
  | 'GeoArea'
  | (TenantSubjectMap['GeoArea'] & ForcedSubject<'GeoArea'>)
  | 'ConfigItem'
  | (TenantSubjectMap['ConfigItem'] & ForcedSubject<'ConfigItem'>)
  | 'ConfigVersion'
  | (TenantSubjectMap['ConfigVersion'] & ForcedSubject<'ConfigVersion'>)
  | 'UserProfile'
  | (TenantSubjectMap['UserProfile'] & ForcedSubject<'UserProfile'>)
  | 'Role'
  | (TenantSubjectMap['Role'] & ForcedSubject<'Role'>)
  | 'Permission'
  | 'AuditEvent'
  | (TenantSubjectMap['AuditEvent'] & ForcedSubject<'AuditEvent'>)
  | 'SecurityEvent'
  | 'Notification'
  | 'Document'
  | 'JobExecution'
  | 'OutboxEvent'
  | (TenantSubjectMap['OutboxEvent'] & ForcedSubject<'OutboxEvent'>)
  | 'DeadLetter'
  | 'SourceSystem'
  | (TenantSubjectMap['SourceSystem'] & ForcedSubject<'SourceSystem'>)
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
  | 'IndigentApplication'
  | 'PublicPipeline'
  | 'InternalOpportunity'
  | 'PlatformTenant'
  | 'Tenant'
  | 'Principal'
  | 'all';

export type TenantPrismaQuery = PrismaQueryFactory<TenantPrisma.TypeMap>;
export type AppAbility = Ability<[Action, AppSubjects], TenantPrismaQuery>;

export interface PrincipalScopes {
  orgUnits: readonly string[];
  geoAreas: readonly string[];
  modules: readonly string[];
  sourceSystems: readonly string[];
}

export interface ScopedPrincipal {
  subject: string;
  tenantId?: string;
  roles: readonly string[];
  /** Optional tenant permission codes resolved from custom roles in `tenant.role`. */
  customPermissions?: readonly string[];
  scopes: PrincipalScopes;
  isServiceAccount?: boolean;
}

export const EMPTY_SCOPES: PrincipalScopes = {
  orgUnits: [],
  geoAreas: [],
  modules: [],
  sourceSystems: [],
};
