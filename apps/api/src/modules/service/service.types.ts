import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { CanonicalPriority, ServiceDomain, ServiceRequestStatus, SlaClockMode } from '@m360/database';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(ServiceDomain, {
  name: 'ServiceDomain',
  description:
    'Configurable municipal service domain classification (water, electricity, sanitation, roads, waste, streetlights, stormwater, parks, environmental, other).',
});

// =============================================================================
// Output Types
// =============================================================================

@ObjectType('ServiceOverview')
export class ServiceOverviewType {
  @Field(() => Int) totalCategories!: number;
  @Field(() => Int) parentCategories!: number;
  @Field(() => Int) subcategories!: number;
  @Field(() => Int) totalStandards!: number;
  @Field(() => Int) activeStandards!: number;
  @Field(() => Int) demonstrationStandards!: number;
  @Field(() => Int) totalRoutingConfigs!: number;
  @Field(() => Int) activeRoutingConfigs!: number;
  @Field(() => Int) totalServiceRequests!: number;
  @Field(() => Int) openBacklogCount!: number;
  @Field(() => Int) resolvedRequestCount!: number;
  @Field(() => Int) incorrectRoutingCount!: number;
  @Field(() => Int) potentialDuplicateClusterCount!: number;
  @Field(() => Int) potentialDuplicateRequestCount!: number;
  @Field(() => Int) legitimateRepeatCount!: number;
  @Field(() => Int) staleRequestCount!: number;
  @Field(() => Int) overdueIncidentCount!: number;
  @Field(() => Int) reopenedIncidentCount!: number;
  @Field(() => Boolean) usesDemonstrationStandards!: boolean;
  @Field(() => Boolean) hasSyntheticData!: boolean;
  @Field(() => String) asOf!: string;
}

@ObjectType('ServiceCategory')
export class ServiceCategoryType {
  @Field(() => ID) id!: string;
  @Field(() => ID, { nullable: true }) parentId!: string | null;
  @Field(() => String, { nullable: true }) parentCode!: string | null;
  @Field(() => String, { nullable: true }) parentName!: string | null;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => ServiceDomain) domain!: ServiceDomain;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => CanonicalPriority) defaultPriority!: CanonicalPriority;
  @Field(() => ID, { nullable: true }) defaultOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) defaultOrgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) defaultOrgUnitName!: string | null;
  @Field(() => String, { nullable: true }) expectedRoutingDepartment!: string | null;
  @Field(() => Boolean) requiresCompletionEvidence!: boolean;
  @Field(() => Boolean) allowsMultipleWorkOrders!: boolean;
  @Field(() => Int) duplicateRadiusMeters!: number;
  @Field(() => Int) duplicateWindowHours!: number;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Int) childCount!: number;
  @Field(() => Int) standardCount!: number;
  @Field(() => Int) routingConfigCount!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('ServiceStandard')
export class ServiceStandardType {
  @Field(() => ID) id!: string;
  @Field(() => ID) serviceCategoryId!: string;
  @Field(() => String) serviceCategoryCode!: string;
  @Field(() => String) serviceCategoryName!: string;
  @Field(() => ServiceDomain) serviceCategoryDomain!: ServiceDomain;
  @Field(() => String) standardCode!: string;
  @Field(() => String) name!: string;
  @Field(() => CanonicalPriority) priority!: CanonicalPriority;
  @Field(() => Int) acknowledgementTargetMinutes!: number;
  @Field(() => Int) responseTargetMinutes!: number;
  @Field(() => Int) resolutionTargetMinutes!: number;
  @Field(() => Int) staleThresholdHours!: number;
  @Field(() => SlaClockMode) clockMode!: SlaClockMode;
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field(() => Boolean) isDemonstrationTarget!: boolean;
  @Field(() => String) standardSha256!: string;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('ServiceRoutingConfig')
export class ServiceRoutingConfigType {
  @Field(() => ID) id!: string;
  @Field(() => String) routingCode!: string;
  @Field(() => ID) serviceCategoryId!: string;
  @Field(() => String) serviceCategoryCode!: string;
  @Field(() => String) serviceCategoryName!: string;
  @Field(() => ServiceDomain) serviceCategoryDomain!: ServiceDomain;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => String, { nullable: true }) geoAreaCode!: string | null;
  @Field(() => String, { nullable: true }) geoAreaName!: string | null;
  @Field(() => CanonicalPriority, { nullable: true }) priority!: CanonicalPriority | null;
  @Field(() => ID) orgUnitId!: string;
  @Field(() => String) orgUnitCode!: string;
  @Field(() => String) orgUnitName!: string;
  @Field(() => String) responsibleDepartment!: string;
  @Field(() => ID, { nullable: true }) escalationOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) escalationOrgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) escalationOrgUnitName!: string | null;
  @Field(() => String, { nullable: true }) autoRouteGroup!: string | null;
  @Field(() => String, { nullable: true }) notes!: string | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('ServiceRequestRecord')
export class ServiceRequestRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) externalReference!: string;
  @Field(() => String) sourceSystemCode!: string;
  @Field(() => String) sourceSystemName!: string;
  @Field(() => String) serviceCategory!: string;
  @Field(() => String, { nullable: true }) serviceSubcategory!: string | null;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => CanonicalPriority) priority!: CanonicalPriority;
  @Field(() => ServiceRequestStatus) normalisedStatus!: ServiceRequestStatus;
  @Field(() => String, { nullable: true }) originalSourceStatus!: string | null;
  @Field(() => ID, { nullable: true }) orgUnitId!: string | null;
  @Field(() => String, { nullable: true }) orgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => String, { nullable: true }) geoAreaCode!: string | null;
  @Field(() => String, { nullable: true }) ward!: string | null;
  @Field(() => String, { nullable: true }) region!: string | null;
  @Field(() => Float, { nullable: true }) latitude!: number | null;
  @Field(() => Float, { nullable: true }) longitude!: number | null;
  @Field(() => Date) reportedAt!: Date;
  @Field(() => Date, { nullable: true }) sourceUpdatedAt!: Date | null;
  @Field(() => Date, { nullable: true }) resolvedAt!: Date | null;
  @Field(() => Date) lastSourceEventAt!: Date;
  @Field(() => Int) workOrderCount!: number;
  @Field(() => String) sourceRecordRef!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const ServiceRequestRecordConnection = connectionOf(ServiceRequestRecordType, 'ServiceRequestRecord');

@ObjectType('ServiceRequestIndicator')
export class ServiceRequestIndicatorType {
  @Field(() => String) indicatorType!: string;
  @Field(() => String) severity!: string;
  @Field(() => String) summary!: string;
  @Field(() => Boolean) indicatorOnly!: boolean;
  @Field(() => Boolean) isDemonstrationStandard!: boolean;
  @Field(() => String, { nullable: true }) clusterId!: string | null;
  @Field(() => [String]) relatedExternalRefs!: string[];
  @Field(() => GraphQLJSON) evidence!: Record<string, string | number | boolean | null>;
}

@ObjectType('ServiceRequestIntelligenceItem')
export class ServiceRequestIntelligenceItemType {
  @Field(() => ID) requestId!: string;
  @Field(() => String) externalReference!: string;
  @Field(() => String) serviceCategory!: string;
  @Field(() => String, { nullable: true }) serviceSubcategory!: string | null;
  @Field(() => String, { nullable: true }) resolvedCategoryCode!: string | null;
  @Field(() => String, { nullable: true }) resolvedDomain!: string | null;
  @Field(() => String) priority!: string;
  @Field(() => String) normalisedStatus!: string;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => String, { nullable: true }) expectedDepartment!: string | null;
  @Field(() => ID, { nullable: true }) expectedOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) routingConfigCode!: string | null;
  @Field(() => String, { nullable: true }) ward!: string | null;
  @Field(() => String, { nullable: true }) region!: string | null;
  @Field(() => String, { nullable: true }) appliedStandardCode!: string | null;
  @Field(() => Boolean) appliedStandardIsDemonstration!: boolean;
  @Field(() => Int, { nullable: true }) resolutionTargetMinutes!: number | null;
  @Field(() => Int) elapsedMinutes!: number;
  @Field(() => Float) hoursSinceLastEvent!: number;
  @Field(() => String, { nullable: true }) ageingBucket!: string | null;
  @Field(() => Boolean) isOpenBacklog!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [ServiceRequestIndicatorType]) indicators!: ServiceRequestIndicatorType[];
}

@ObjectType('BacklogAgeingBucketCount')
export class BacklogAgeingBucketCountType {
  @Field(() => String) bucket!: string;
  @Field(() => String) label!: string;
  @Field(() => Int) count!: number;
}

@ObjectType('DepartmentRoutingSummary')
export class DepartmentRoutingSummaryType {
  @Field(() => String) department!: string;
  @Field(() => Int) totalRequests!: number;
  @Field(() => Int) openBacklogCount!: number;
  @Field(() => Int) incorrectRoutingCount!: number;
  @Field(() => Int) overdueCount!: number;
  @Field(() => Int) staleCount!: number;
}

@ObjectType('WardRequestSummary')
export class WardRequestSummaryType {
  @Field(() => String) ward!: string;
  @Field(() => String, { nullable: true }) region!: string | null;
  @Field(() => Int) totalRequests!: number;
  @Field(() => Int) openBacklogCount!: number;
  @Field(() => Int) overdueCount!: number;
  @Field(() => Int) potentialDuplicateCount!: number;
  @Field(() => Int) legitimateRepeatCount!: number;
}

@ObjectType('ServiceRequestIntelligenceReport')
export class ServiceRequestIntelligenceReportType {
  @Field(() => String) asOf!: string;
  @Field(() => Int) totalRequestsEvaluated!: number;
  @Field(() => Int) openBacklogCount!: number;
  @Field(() => Int) resolvedCount!: number;
  @Field(() => Int) requestsWithIndicatorsCount!: number;
  @Field(() => Int) incorrectRoutingCount!: number;
  @Field(() => Int) potentialDuplicateCount!: number;
  @Field(() => Int) potentialDuplicateClusterCount!: number;
  @Field(() => Int) legitimateRepeatCount!: number;
  @Field(() => Int) staleRequestCount!: number;
  @Field(() => Int) overdueIncidentCount!: number;
  @Field(() => Int) reopenedIncidentCount!: number;
  @Field(() => Boolean) usesDemonstrationStandards!: boolean;
  @Field(() => Boolean) containsSyntheticData!: boolean;
  @Field(() => [BacklogAgeingBucketCountType]) ageingBuckets!: BacklogAgeingBucketCountType[];
  @Field(() => [DepartmentRoutingSummaryType]) departmentSummaries!: DepartmentRoutingSummaryType[];
  @Field(() => [WardRequestSummaryType]) wardSummaries!: WardRequestSummaryType[];
  @Field(() => [ServiceRequestIntelligenceItemType]) items!: ServiceRequestIntelligenceItemType[];
}

@ObjectType('ServiceSyntheticImportResult')
export class ServiceSyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) categoriesImported!: number;
  @Field(() => Int) standardsImported!: number;
  @Field(() => Int) routingConfigsImported!: number;
  @Field(() => Int) requestsImported!: number;
  @Field(() => String) asOf!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class ServiceCategoriesArgs {
  @IsOptional()
  @IsEnum(ServiceDomain)
  @Field(() => ServiceDomain, { nullable: true })
  domain?: ServiceDomain | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  parentId?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  activeOnly = false;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  search?: string | null;
}

@InputType('UpsertServiceCategoryInput')
export class UpsertServiceCategoryInput {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/)
  @Field(() => String)
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  @Field(() => String)
  name!: string;

  @IsEnum(ServiceDomain)
  @Field(() => ServiceDomain)
  domain!: ServiceDomain;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  parentId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  parentCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Field(() => String, { nullable: true })
  description?: string | null;

  @IsOptional()
  @IsEnum(CanonicalPriority)
  @Field(() => CanonicalPriority, { defaultValue: CanonicalPriority.medium })
  defaultPriority: CanonicalPriority = CanonicalPriority.medium;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  defaultOrgUnitId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  defaultOrgUnitCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Field(() => String, { nullable: true })
  expectedRoutingDepartment?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  requiresCompletionEvidence = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  allowsMultipleWorkOrders = true;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(5000)
  @Field(() => Int, { defaultValue: 50 })
  duplicateRadiusMeters = 50;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  @Field(() => Int, { defaultValue: 24 })
  duplicateWindowHours = 24;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isActive = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@ArgsType()
export class ServiceStandardsArgs {
  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  serviceCategoryId?: string | null;

  @IsOptional()
  @IsEnum(CanonicalPriority)
  @Field(() => CanonicalPriority, { nullable: true })
  priority?: CanonicalPriority | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  activeOnly = false;
}

@InputType('UpsertServiceStandardInput')
export class UpsertServiceStandardInput {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/)
  @Field(() => String)
  standardCode!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  @Field(() => String)
  name!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  serviceCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  serviceCategoryCode?: string | null;

  @IsEnum(CanonicalPriority)
  @Field(() => CanonicalPriority)
  priority!: CanonicalPriority;

  @IsInt()
  @Min(1)
  @Max(43200)
  @Field(() => Int)
  acknowledgementTargetMinutes!: number;

  @IsInt()
  @Min(1)
  @Max(86400)
  @Field(() => Int)
  responseTargetMinutes!: number;

  @IsInt()
  @Min(1)
  @Max(525600)
  @Field(() => Int)
  resolutionTargetMinutes!: number;

  @IsInt()
  @Min(1)
  @Max(2160)
  @Field(() => Int)
  staleThresholdHours!: number;

  @IsOptional()
  @IsEnum(SlaClockMode)
  @Field(() => SlaClockMode, { defaultValue: SlaClockMode.calendar_hours })
  clockMode: SlaClockMode = SlaClockMode.calendar_hours;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String)
  effectiveFrom!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  effectiveTo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Field(() => String, { nullable: true })
  councilResolutionRef?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isDemonstrationTarget = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isActive = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@ArgsType()
export class ServiceRoutingConfigsArgs {
  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  serviceCategoryId?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  geoAreaId?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  activeOnly = false;
}

@InputType('UpsertServiceRoutingConfigInput')
export class UpsertServiceRoutingConfigInput {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/)
  @Field(() => String)
  routingCode!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  serviceCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  serviceCategoryCode?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  geoAreaId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Field(() => String, { nullable: true })
  geoAreaCode?: string | null;

  @IsOptional()
  @IsEnum(CanonicalPriority)
  @Field(() => CanonicalPriority, { nullable: true })
  priority?: CanonicalPriority | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  orgUnitId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  orgUnitCode?: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  @Field(() => String)
  responsibleDepartment!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  escalationOrgUnitId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  escalationOrgUnitCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  autoRouteGroup?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Field(() => String, { nullable: true })
  notes?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isActive = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@ArgsType()
export class ServiceRequestsArgs extends PageArgs {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  search?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  serviceCategory?: string | null;

  @IsOptional()
  @IsEnum(CanonicalPriority)
  @Field(() => CanonicalPriority, { nullable: true })
  priority?: CanonicalPriority | null;

  @IsOptional()
  @IsEnum(ServiceRequestStatus)
  @Field(() => ServiceRequestStatus, { nullable: true })
  normalisedStatus?: ServiceRequestStatus | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Field(() => String, { nullable: true })
  department?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  ward?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  openOnly = false;
}

@ArgsType()
export class ServiceRequestIntelligenceArgs {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  serviceCategory?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  ward?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Field(() => String, { nullable: true })
  department?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  @Field(() => Int, { defaultValue: 500 })
  limit = 500;
}

@InputType('ImportSyntheticServiceBaselineInput')
export class ImportSyntheticServiceBaselineInput {
  @IsOptional()
  @IsString()
  @MaxLength(16)
  @Field(() => String, { nullable: true })
  metroCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;
}
