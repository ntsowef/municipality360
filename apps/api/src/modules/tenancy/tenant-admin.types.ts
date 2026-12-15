import { ArgsType, Field, ID, InputType, Int, ObjectType } from '@nestjs/graphql';
import { LicenceStatus, PlacementTier, TenantStatus } from '@m360/database';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

@ObjectType('PlatformModuleFeature', {
  description: 'Feature belonging to a Municipal360 product module.',
})
export class PlatformModuleFeatureType {
  @Field(() => ID) id!: string;
  @Field() code!: string;
  @Field() name!: string;
  @Field() description!: string;
  @Field() defaultEnabled!: boolean;
}

@ObjectType('PlatformModule', { description: 'Licensable Municipal360 product module in the control plane.' })
export class PlatformModuleType {
  @Field() code!: string;
  @Field() name!: string;
  @Field() description!: string;
  @Field(() => [PlatformModuleFeatureType]) features!: PlatformModuleFeatureType[];
  @Field(() => [String], {
    description: 'Prerequisite product module codes required before enabling this product.',
  })
  dependencies!: string[];
}

@ObjectType('PlatformModuleEdge')
export class PlatformModuleEdge {
  @Field() cursor!: string;
  @Field(() => PlatformModuleType) node!: PlatformModuleType;
}

@ObjectType('PlatformModuleConnection')
export class PlatformModuleConnection {
  @Field(() => [PlatformModuleEdge]) edges!: PlatformModuleEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('TenantPlacementRecord')
export class TenantPlacementRecordType {
  @Field(() => ID) id!: string;
  @Field(() => PlacementTier) tier!: PlacementTier;
  @Field() databaseName!: string;
  @Field() connectionSecretRef!: string;
  @Field() validFrom!: string;
  @Field(() => String, { nullable: true }) validTo!: string | null;
}

@ObjectType('ModuleEntitlementRecord')
export class ModuleEntitlementRecordType {
  @Field(() => ID) id!: string;
  @Field() moduleCode!: string;
  @Field(() => LicenceStatus) status!: LicenceStatus;
  @Field() licenceRef!: string;
  @Field() validFrom!: string;
  @Field(() => String, { nullable: true }) validTo!: string | null;
  @Field(() => Int) version!: number;
}

@ObjectType('FeatureEntitlementRecord')
export class FeatureEntitlementRecordType {
  @Field(() => ID) id!: string;
  @Field() featureCode!: string;
  @Field() enabled!: boolean;
  @Field() validFrom!: string;
  @Field(() => String, { nullable: true }) validTo!: string | null;
  @Field() updatedBy!: string;
  @Field(() => Int) version!: number;
}

@ObjectType('TenantDomainRecord')
export class TenantDomainRecordType {
  @Field(() => ID) id!: string;
  @Field() hostname!: string;
}

@ObjectType('PlatformTenant', {
  description:
    'Control-plane municipal tenant record (platform_admin only; contains no tenant operational data).',
})
export class PlatformTenantType {
  @Field(() => ID) id!: string;
  @Field() slug!: string;
  @Field() demarcationCode!: string;
  @Field() municipalityName!: string;
  @Field() provinceCode!: string;
  @Field(() => TenantStatus) status!: TenantStatus;
  @Field() isDemo!: boolean;
  @Field() hostingRegion!: string;
  @Field(() => Int) version!: number;
  @Field(() => [TenantPlacementRecordType]) placements!: TenantPlacementRecordType[];
  @Field(() => [ModuleEntitlementRecordType]) entitlements!: ModuleEntitlementRecordType[];
  @Field(() => [FeatureEntitlementRecordType]) featureEntitlements!: FeatureEntitlementRecordType[];
  @Field(() => [TenantDomainRecordType]) domains!: TenantDomainRecordType[];
}

@ObjectType('PlatformTenantEdge')
export class PlatformTenantEdge {
  @Field() cursor!: string;
  @Field(() => PlatformTenantType) node!: PlatformTenantType;
}

@ObjectType('PlatformTenantConnection')
export class PlatformTenantConnection {
  @Field(() => [PlatformTenantEdge]) edges!: PlatformTenantEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class PlatformTenantListArgs {
  @Field(() => TenantStatus, { nullable: true })
  @IsOptional()
  @IsEnum(TenantStatus)
  status?: TenantStatus | null;

  @Field(() => Int, { defaultValue: 20 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}

@InputType('CreatePlatformTenantInput')
export class CreatePlatformTenantInput {
  @Field({ description: 'MDB demarcation code from reference.municipality, e.g. CPT, NMA, JHB.' })
  @IsString()
  @Matches(/^[A-Z]{2,4}[0-9]{0,3}$/, { message: 'demarcationCode must be an uppercase MDB code' })
  demarcationCode!: string;

  @Field()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, {
    message: 'slug must be 3–63 lowercase alphanumeric/hyphen chars',
  })
  slug!: string;

  @Field(() => TenantStatus, { defaultValue: TenantStatus.onboarding })
  @IsEnum(TenantStatus)
  status: TenantStatus = TenantStatus.onboarding;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  isDemo = false;

  @Field(() => String, { defaultValue: 'za-local' })
  @IsString()
  @MaxLength(50)
  hostingRegion = 'za-local';

  @Field(() => PlacementTier, { defaultValue: PlacementTier.T1 })
  @IsEnum(PlacementTier)
  tier: PlacementTier = PlacementTier.T1;

  @Field(() => String, { defaultValue: 'm360_tenant_pool' })
  @IsString()
  @MaxLength(100)
  databaseName = 'm360_tenant_pool';

  @Field({ description: 'Secrets-manager reference name (never an inline connection URI).' })
  @IsString()
  @Matches(/^[A-Za-z0-9_./-]{3,200}$/, {
    message: 'connectionSecretRef must be a secret reference, never a URI',
  })
  connectionSecretRef!: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  initialModules?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  licenceRef?: string | null;
}

@InputType('UpdatePlatformTenantStatusInput')
export class UpdatePlatformTenantStatusInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => TenantStatus)
  @IsEnum(TenantStatus)
  status!: TenantStatus;
}

@InputType('GrantTenantModuleEntitlementInput')
export class GrantTenantModuleEntitlementInput {
  @Field(() => ID)
  @IsUUID()
  tenantId!: string;

  @Field()
  @IsString()
  @MaxLength(40)
  moduleCode!: string;

  @Field(() => LicenceStatus, { defaultValue: LicenceStatus.active })
  @IsEnum(LicenceStatus)
  status: LicenceStatus = LicenceStatus.active;

  @Field({ nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validFrom?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string | null;

  @Field()
  @IsString()
  @MaxLength(120)
  licenceRef!: string;
}

@InputType('UpdateTenantModuleLicenceStatusInput')
export class UpdateTenantModuleLicenceStatusInput {
  @Field(() => ID)
  @IsUUID()
  tenantId!: string;

  @Field(() => ID)
  @IsUUID()
  entitlementId!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => LicenceStatus)
  @IsEnum(LicenceStatus)
  status!: LicenceStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string | null;
}

@InputType('SetTenantFeatureEntitlementInput')
export class SetTenantFeatureEntitlementInput {
  @Field(() => ID)
  @IsUUID()
  tenantId!: string;

  @Field()
  @IsString()
  @MaxLength(80)
  featureCode!: string;

  @Field(() => Boolean)
  @IsBoolean()
  enabled!: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validFrom?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string | null;
}

@InputType('RevokeTenantModuleEntitlementInput')
export class RevokeTenantModuleEntitlementInput {
  @Field(() => ID)
  @IsUUID()
  tenantId!: string;

  @Field(() => ID)
  @IsUUID()
  entitlementId!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string;
}

@InputType('AddTenantDomainInput')
export class AddTenantDomainInput {
  @Field(() => ID)
  @IsUUID()
  tenantId!: string;

  @Field()
  @IsString()
  @Matches(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i, {
    message: 'hostname must be a valid DNS hostname',
  })
  hostname!: string;
}

@InputType('RemoveTenantDomainInput')
export class RemoveTenantDomainInput {
  @Field(() => ID)
  @IsUUID()
  tenantId!: string;

  @Field(() => ID)
  @IsUUID()
  domainId!: string;
}
