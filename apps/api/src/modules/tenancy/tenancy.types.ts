import { Field, ID, ObjectType, registerEnumType } from '@nestjs/graphql';
import { LicenceStatus, PlacementTier, TenantStatus } from '@m360/database';

registerEnumType(TenantStatus, {
  name: 'TenantStatus',
  description: 'Control-plane lifecycle status of a municipal tenant.',
});

registerEnumType(PlacementTier, {
  name: 'PlacementTier',
  description: 'Database placement tier: T1 pooled (RLS), T2 dedicated DB, T3 dedicated deployment.',
});

registerEnumType(LicenceStatus, {
  name: 'LicenceStatus',
  description:
    'Commercial lifecycle status of a municipal product licence (trial, active, suspended, expired, revoked).',
});

export interface TenantPlacementInfo {
  tier: PlacementTier;
  databaseName: string;
  connectionSecretRef: string;
}

export interface TenantSummary {
  id: string;
  slug: string;
  municipalityId: string;
  demarcationCode: string;
  municipalityName: string;
  isDemo: boolean;
  status: TenantStatus;
  hostingRegion: string;
  licensedModules: readonly string[];
  licensedFeatures: readonly string[];
}

export interface ResolvedTenantContext extends TenantSummary {
  tenantId: string;
  placement: TenantPlacementInfo;
  mfaPolicy: unknown;
}

@ObjectType('TenantSummary')
export class TenantSummaryType {
  @Field(() => ID) id!: string;
  @Field() slug!: string;
  @Field({ description: 'Municipal Demarcation Board code, e.g. NMA.' }) demarcationCode!: string;
  @Field() municipalityName!: string;
  @Field({ description: 'True for synthetic demonstration tenants only (AGENTS.md C7).' }) isDemo!: boolean;
  @Field(() => TenantStatus) status!: TenantStatus;
  @Field(() => [String], { description: 'Active licensed M360 module codes for this tenant.' })
  licensedModules!: string[];
  @Field(() => [String], { description: 'Active enabled M360 feature codes for this tenant.' })
  licensedFeatures!: string[];
}

@ObjectType('Tenant')
export class TenantType extends TenantSummaryType {
  @Field() hostingRegion!: string;
  @Field(() => PlacementTier) placementTier!: PlacementTier;
}
