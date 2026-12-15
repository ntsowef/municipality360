import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  IndicatorAggregationMethod,
  IndicatorMeasurementType,
  IndicatorReportingFrequency,
  IndicatorTargetDirection,
  IndicatorVersionStatus,
  PerformancePlanScope,
  ScorecardType,
  StrategicPlanVersionStatus,
  TargetPeriodType,
} from '@m360/database';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Decimal } from 'decimal.js';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(PerformancePlanScope, {
  name: 'PerformancePlanScope',
  description: 'Scope of an annual municipal Service Delivery and Budget Implementation Plan (SDBIP).',
});

registerEnumType(IndicatorMeasurementType, {
  name: 'IndicatorMeasurementType',
  description:
    'Measurement classification of a municipal performance indicator (all 10 types from Phase 5 §10).',
});

registerEnumType(IndicatorTargetDirection, {
  name: 'IndicatorTargetDirection',
  description:
    'Target attainment directionality (higher_is_better, lower_is_better, threshold_range, milestone).',
});

registerEnumType(IndicatorReportingFrequency, {
  name: 'IndicatorReportingFrequency',
  description: 'Reporting frequency of a municipal performance indicator.',
});

registerEnumType(IndicatorAggregationMethod, {
  name: 'IndicatorAggregationMethod',
  description: 'Multi-period aggregation methodology for a municipal performance indicator.',
});

registerEnumType(IndicatorVersionStatus, {
  name: 'IndicatorVersionStatus',
  description: 'Lifecycle status of an effective-dated indicator calculation methodology version.',
});

registerEnumType(TargetPeriodType, {
  name: 'TargetPeriodType',
  description: 'Reporting period granularity for an SDBIP target (annual, quarterly, monthly).',
});

registerEnumType(ScorecardType, {
  name: 'ScorecardType',
  description:
    'Organisational scorecard scope (executive, departmental, entity, regional, ward, strategic_programme).',
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_RE = /^[A-Za-z0-9._-]+$/;
const SIGNED_DECIMAL_4_RE = /^-?\d+(\.\d{1,4})?$/;
const NON_NEG_ZAR_RE = /^\d+(\.\d{1,2})?$/;
const PCT_WEIGHT_RE = /^\d+(\.\d{1,2})?$/;

const DATA_SOURCE_TYPES = [
  'm360_operational',
  'm360_research',
  'm360_revenue',
  'm360_service',
  'authorised_import',
  'manual_submission',
] as const;

const BASELINE_AUDIT_STATUSES = [
  'unaudited',
  'internally_reviewed',
  'externally_audited',
  'demonstration',
] as const;

// =============================================================================
// Output DTOs (explicit GraphQL types — never Prisma models)
// =============================================================================

@ObjectType('GovernanceSdbipOverview')
export class GovernanceSdbipOverviewType {
  @Field(() => Int) totalPerformancePlans!: number;
  @Field(() => Int) approvedPlanVersions!: number;
  @Field(() => Int) draftPlanVersions!: number;
  @Field(() => Int) inReviewPlanVersions!: number;
  @Field(() => Int) supersededPlanVersions!: number;
  @Field(() => Int) totalIndicators!: number;
  @Field(() => Int) activeIndicators!: number;
  @Field(() => Int) totalIndicatorVersions!: number;
  @Field(() => Int) totalBaselines!: number;
  @Field(() => Int) totalTargets!: number;
  @Field(() => Int) totalScorecards!: number;
  @Field(() => Decimal) totalAllocatedTargetBudgetZar!: string;
  @Field(() => Boolean) hasSyntheticData!: boolean;
  @Field(() => Boolean) isDemonstrationBaseline!: boolean;
}

@ObjectType('PerformancePlanVersion')
export class PerformancePlanVersionType {
  @Field(() => ID) id!: string;
  @Field(() => ID) performancePlanId!: string;
  @Field(() => Int) versionNumber!: number;
  @Field(() => String) title!: string;
  @Field(() => StrategicPlanVersionStatus) status!: StrategicPlanVersionStatus;
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => String, { nullable: true }) mayorApprovalRef!: string | null;
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field(() => String, { nullable: true }) amendmentReason!: string | null;
  @Field(() => String, { nullable: true }) approvalNotes!: string | null;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => String, { nullable: true }) documentFilename!: string | null;
  @Field(() => String) snapshotSha256!: string;
  @Field(() => Boolean) isDemonstrationPlan!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => String) createdBy!: string;
  @Field(() => String, { nullable: true }) submittedBy!: string | null;
  @Field(() => Date, { nullable: true }) submittedAt!: Date | null;
  @Field(() => String, { nullable: true }) approvedBy!: string | null;
  @Field(() => Date, { nullable: true }) approvedAt!: Date | null;
  @Field(() => Int) targetCount!: number;
  @Field(() => Int) scorecardCount!: number;
  @Field(() => Int) rowVersion!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('PerformancePlan')
export class PerformancePlanType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => PerformancePlanScope) planScope!: PerformancePlanScope;
  @Field(() => Int) financialYearEnd!: number;
  @Field(() => String) financialYearLabel!: string;
  @Field(() => ID, { nullable: true }) strategicPlanVersionId!: string | null;
  @Field(() => String, { nullable: true }) strategicPlanCode!: string | null;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitName!: string | null;
  @Field(() => String) responsibleDepartment!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => String) createdBy!: string;
  @Field(() => [PerformancePlanVersionType]) versions!: PerformancePlanVersionType[];
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

export const PerformancePlanConnection = connectionOf(PerformancePlanType, 'PerformancePlan');

@ObjectType('IndicatorDataSourceSpec')
export class IndicatorDataSourceSpecType {
  @Field(() => String) sourceName!: string;
  @Field(() => String) sourceType!: string;
  @Field(() => String, { nullable: true }) datasetOrTable!: string | null;
}

@ObjectType('IndicatorEvidenceRequirement')
export class IndicatorEvidenceRequirementType {
  @Field(() => String) code!: string;
  @Field(() => String) label!: string;
  @Field(() => Boolean) mandatory!: boolean;
}

@ObjectType('IndicatorVersion')
export class IndicatorVersionType {
  @Field(() => ID) id!: string;
  @Field(() => ID) indicatorDefinitionId!: string;
  @Field(() => Int) versionNumber!: number;
  @Field(() => IndicatorVersionStatus) status!: IndicatorVersionStatus;
  @Field(() => String) calculationMethodology!: string;
  @Field(() => String, { nullable: true }) numeratorDefinition!: string | null;
  @Field(() => String, { nullable: true }) denominatorDefinition!: string | null;
  @Field(() => String, { nullable: true }) applicablePopulation!: string | null;
  @Field(() => String, { nullable: true }) approvedExclusions!: string | null;
  @Field(() => [IndicatorDataSourceSpecType]) dataSources!: IndicatorDataSourceSpecType[];
  @Field(() => [IndicatorEvidenceRequirementType]) evidenceRequirements!: IndicatorEvidenceRequirementType[];
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => String) versionSha256!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('IndicatorBaselineSummary')
export class IndicatorBaselineSummaryType {
  @Field(() => ID) id!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field(() => String) financialYearLabel!: string;
  @Field(() => Decimal, { nullable: true }) baselineValue!: string | null;
  @Field(() => String, { nullable: true }) baselineText!: string | null;
  @Field(() => String) sourceReference!: string;
  @Field(() => String) auditStatus!: string;
  @Field(() => Boolean) isVerifiedBaseline!: boolean;
}

@ObjectType('IndicatorDefinition')
export class IndicatorDefinitionType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => ID, { nullable: true }) strategicObjectiveId!: string | null;
  @Field(() => String, { nullable: true }) strategicObjectiveCode!: string | null;
  @Field(() => ID, { nullable: true }) keyPerformanceAreaId!: string | null;
  @Field(() => String, { nullable: true }) keyPerformanceAreaCode!: string | null;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => String) responsibleDepartment!: string;
  @Field(() => String, { nullable: true }) responsibleOfficialRef!: string | null;
  @Field(() => String, { nullable: true }) reviewerOfficialRef!: string | null;
  @Field(() => IndicatorMeasurementType) measurementType!: IndicatorMeasurementType;
  @Field(() => IndicatorTargetDirection) targetDirection!: IndicatorTargetDirection;
  @Field(() => IndicatorReportingFrequency) reportingFrequency!: IndicatorReportingFrequency;
  @Field(() => IndicatorAggregationMethod) aggregationMethod!: IndicatorAggregationMethod;
  @Field(() => String) unitOfMeasure!: string;
  @Field(() => String, { nullable: true }) referenceFrameworkTag!: string | null;
  @Field(() => Boolean) isDemonstrationIndicator!: boolean;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => [IndicatorVersionType]) versions!: IndicatorVersionType[];
  @Field(() => [IndicatorBaselineSummaryType]) baselines!: IndicatorBaselineSummaryType[];
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

export const IndicatorDefinitionConnection = connectionOf(IndicatorDefinitionType, 'IndicatorDefinition');

@ObjectType('IndicatorBaseline')
export class IndicatorBaselineType {
  @Field(() => ID) id!: string;
  @Field(() => ID) indicatorDefinitionId!: string;
  @Field(() => String) indicatorCode!: string;
  @Field(() => String) indicatorName!: string;
  @Field(() => String) unitOfMeasure!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field(() => String) financialYearLabel!: string;
  @Field(() => Decimal, { nullable: true }) baselineValue!: string | null;
  @Field(() => String, { nullable: true }) baselineText!: string | null;
  @Field(() => String) sourceReference!: string;
  @Field(() => String) auditStatus!: string;
  @Field(() => Boolean) isVerifiedBaseline!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => String) recordedBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('IndicatorTarget')
export class IndicatorTargetType {
  @Field(() => ID) id!: string;
  @Field(() => ID) performancePlanVersionId!: string;
  @Field(() => String) performancePlanCode!: string;
  @Field(() => Int) performancePlanVersionNumber!: number;
  @Field(() => StrategicPlanVersionStatus) performancePlanVersionStatus!: StrategicPlanVersionStatus;
  @Field(() => ID) indicatorVersionId!: string;
  @Field(() => ID) indicatorDefinitionId!: string;
  @Field(() => String) indicatorCode!: string;
  @Field(() => String) indicatorName!: string;
  @Field(() => Int) indicatorVersionNumber!: number;
  @Field(() => IndicatorMeasurementType) measurementType!: IndicatorMeasurementType;
  @Field(() => IndicatorTargetDirection) targetDirection!: IndicatorTargetDirection;
  @Field(() => String) unitOfMeasure!: string;
  @Field(() => String) responsibleDepartment!: string;
  @Field(() => TargetPeriodType) periodType!: TargetPeriodType;
  @Field(() => String) periodCode!: string;
  @Field(() => String) periodStart!: string;
  @Field(() => String) periodEnd!: string;
  @Field(() => Decimal, { nullable: true }) targetValue!: string | null;
  @Field(() => Decimal, { nullable: true }) thresholdMin!: string | null;
  @Field(() => Decimal, { nullable: true }) thresholdMax!: string | null;
  @Field(() => String, { nullable: true }) targetText!: string | null;
  @Field(() => String, { nullable: true }) budgetReference!: string | null;
  @Field(() => Decimal, { nullable: true }) allocatedBudgetZar!: string | null;
  @Field(() => Boolean) isDemonstrationTarget!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('ScorecardIndicatorEntry')
export class ScorecardIndicatorEntryType {
  @Field(() => ID) indicatorDefinitionId!: string;
  @Field(() => String) groupName!: string;
  @Field(() => Decimal, { nullable: true }) weightPct!: string | null;
  @Field(() => Int) displayOrder!: number;
}

@ObjectType('Scorecard')
export class ScorecardTypeDto {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => ScorecardType) scorecardType!: ScorecardType;
  @Field(() => ID) performancePlanVersionId!: string;
  @Field(() => String) performancePlanCode!: string;
  @Field(() => Int) performancePlanVersionNumber!: number;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => String, { nullable: true }) geoAreaCode!: string | null;
  @Field(() => ID, { nullable: true }) strategicProgrammeId!: string | null;
  @Field(() => String, { nullable: true }) strategicProgrammeCode!: string | null;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => [ScorecardIndicatorEntryType]) indicatorEntries!: ScorecardIndicatorEntryType[];
  @Field(() => Boolean) allowCompositeScore!: boolean;
  @Field(() => String, { nullable: true }) compositeMethodologyRef!: string | null;
  @Field(() => Boolean) isDemonstrationScorecard!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('GovernanceSdbipSyntheticImportResult')
export class GovernanceSdbipSyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field(() => Int) plansImported!: number;
  @Field(() => Int) versionsImported!: number;
  @Field(() => Int) indicatorsImported!: number;
  @Field(() => Int) indicatorVersionsImported!: number;
  @Field(() => Int) baselinesImported!: number;
  @Field(() => Int) targetsImported!: number;
  @Field(() => Int) scorecardsImported!: number;
}

// =============================================================================
// Query Args
// =============================================================================

@ArgsType()
export class PerformancePlansArgs extends PageArgs {
  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2001)
  @Max(2100)
  financialYearEnd?: number;

  @Field(() => PerformancePlanScope, { nullable: true })
  @IsOptional()
  @IsEnum(PerformancePlanScope)
  planScope?: PerformancePlanScope;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

@ArgsType()
export class IndicatorDefinitionsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  strategicObjectiveId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  keyPerformanceAreaId?: string;

  @Field(() => IndicatorMeasurementType, { nullable: true })
  @IsOptional()
  @IsEnum(IndicatorMeasurementType)
  measurementType?: IndicatorMeasurementType;

  @Field(() => IndicatorTargetDirection, { nullable: true })
  @IsOptional()
  @IsEnum(IndicatorTargetDirection)
  targetDirection?: IndicatorTargetDirection;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  activeOnly?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

@ArgsType()
export class IndicatorBaselinesArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorDefinitionId?: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2001)
  @Max(2100)
  financialYearEnd?: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

@ArgsType()
export class IndicatorTargetsArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  performancePlanVersionId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorDefinitionId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorVersionId?: string;

  @Field(() => TargetPeriodType, { nullable: true })
  @IsOptional()
  @IsEnum(TargetPeriodType)
  periodType?: TargetPeriodType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  periodCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

@ArgsType()
export class PerformanceScorecardsArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  performancePlanVersionId?: string;

  @Field(() => ScorecardType, { nullable: true })
  @IsOptional()
  @IsEnum(ScorecardType)
  scorecardType?: ScorecardType;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

// =============================================================================
// Mutation Inputs
// =============================================================================

@InputType()
export class CreatePerformancePlanGqlInput {
  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(CODE_RE)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => PerformancePlanScope)
  @IsEnum(PerformancePlanScope)
  planScope!: PerformancePlanScope;

  @Field(() => Int)
  @IsInt()
  @Min(2001)
  @Max(2100)
  financialYearEnd!: number;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  strategicPlanVersionId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  responsibleDepartment!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  initialVersionTitle!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  mayorApprovalRef?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  councilResolutionRef?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  documentId?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationPlan?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class CreatePerformancePlanVersionGqlInput {
  @Field(() => ID)
  @IsUUID()
  performancePlanId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  amendmentReason?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  mayorApprovalRef?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  councilResolutionRef?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  documentId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  cloneFromVersionId?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationPlan?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class ApprovePerformancePlanVersionGqlInput {
  @Field(() => ID)
  @IsUUID()
  planVersionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  mayorApprovalRef!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  councilResolutionRef?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  approvalNotes?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  supersedePriorApproved?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  markAsAmended?: boolean;
}

@InputType()
export class IndicatorDataSourceSpecInput {
  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  sourceName!: string;

  @Field(() => String)
  @IsIn(DATA_SOURCE_TYPES)
  sourceType!: (typeof DATA_SOURCE_TYPES)[number];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  datasetOrTable?: string;
}

@InputType()
export class IndicatorEvidenceRequirementInput {
  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  label!: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  mandatory?: boolean;
}

@InputType()
export class CreateIndicatorDefinitionGqlInput {
  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(CODE_RE)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  name!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  strategicObjectiveId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  keyPerformanceAreaId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  responsibleDepartment!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  responsibleOfficialRef?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  reviewerOfficialRef?: string;

  @Field(() => IndicatorMeasurementType)
  @IsEnum(IndicatorMeasurementType)
  measurementType!: IndicatorMeasurementType;

  @Field(() => IndicatorTargetDirection)
  @IsEnum(IndicatorTargetDirection)
  targetDirection!: IndicatorTargetDirection;

  @Field(() => IndicatorReportingFrequency)
  @IsEnum(IndicatorReportingFrequency)
  reportingFrequency!: IndicatorReportingFrequency;

  @Field(() => IndicatorAggregationMethod)
  @IsEnum(IndicatorAggregationMethod)
  aggregationMethod!: IndicatorAggregationMethod;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  unitOfMeasure!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  referenceFrameworkTag?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationIndicator?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  calculationMethodology!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  numeratorDefinition?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  denominatorDefinition?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  applicablePopulation?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  approvedExclusions?: string;

  @Field(() => [IndicatorDataSourceSpecInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => IndicatorDataSourceSpecInput)
  dataSources?: IndicatorDataSourceSpecInput[];

  @Field(() => [IndicatorEvidenceRequirementInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => IndicatorEvidenceRequirementInput)
  evidenceRequirements?: IndicatorEvidenceRequirementInput[];

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  autoApproveInitialVersion?: boolean;
}

@InputType()
export class CreateIndicatorVersionGqlInput {
  @Field(() => ID)
  @IsUUID()
  indicatorDefinitionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  calculationMethodology!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  numeratorDefinition?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  denominatorDefinition?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  applicablePopulation?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  approvedExclusions?: string;

  @Field(() => [IndicatorDataSourceSpecInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => IndicatorDataSourceSpecInput)
  dataSources?: IndicatorDataSourceSpecInput[];

  @Field(() => [IndicatorEvidenceRequirementInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => IndicatorEvidenceRequirementInput)
  evidenceRequirements?: IndicatorEvidenceRequirementInput[];

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string;

  @Field(() => IndicatorVersionStatus, { nullable: true, defaultValue: IndicatorVersionStatus.draft })
  @IsOptional()
  @IsEnum(IndicatorVersionStatus)
  status?: IndicatorVersionStatus;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  supersedePriorApproved?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class ConfigureIndicatorBaselineGqlInput {
  @Field(() => ID)
  @IsUUID()
  indicatorDefinitionId!: string;

  @Field(() => Int)
  @IsInt()
  @Min(2001)
  @Max(2100)
  financialYearEnd!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(SIGNED_DECIMAL_4_RE)
  baselineValue?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  baselineText?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(240)
  sourceReference!: string;

  @Field(() => String, { nullable: true, defaultValue: 'demonstration' })
  @IsOptional()
  @IsIn(BASELINE_AUDIT_STATUSES)
  auditStatus?: (typeof BASELINE_AUDIT_STATUSES)[number];

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isVerifiedBaseline?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class ConfigureIndicatorTargetGqlInput {
  @Field(() => ID)
  @IsUUID()
  performancePlanVersionId!: string;

  @Field(() => ID)
  @IsUUID()
  indicatorVersionId!: string;

  @Field(() => TargetPeriodType)
  @IsEnum(TargetPeriodType)
  periodType!: TargetPeriodType;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  periodCode!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  periodStart!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  periodEnd!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(SIGNED_DECIMAL_4_RE)
  targetValue?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(SIGNED_DECIMAL_4_RE)
  thresholdMin?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(SIGNED_DECIMAL_4_RE)
  thresholdMax?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  targetText?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  budgetReference?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(NON_NEG_ZAR_RE)
  allocatedBudgetZar?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationTarget?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class ScorecardIndicatorEntryInput {
  @Field(() => ID)
  @IsUUID()
  indicatorDefinitionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  groupName!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PCT_WEIGHT_RE)
  weightPct?: string;

  @Field(() => Int, { nullable: true, defaultValue: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  displayOrder?: number;
}

@InputType()
export class UpsertScorecardGqlInput {
  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(CODE_RE)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => ScorecardType)
  @IsEnum(ScorecardType)
  scorecardType!: ScorecardType;

  @Field(() => ID)
  @IsUUID()
  performancePlanVersionId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  geoAreaId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  strategicProgrammeId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Field(() => [ScorecardIndicatorEntryInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ScorecardIndicatorEntryInput)
  indicatorEntries?: ScorecardIndicatorEntryInput[];

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  allowCompositeScore?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  compositeMethodologyRef?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationScorecard?: boolean;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class ImportSyntheticSdbipBaselineGqlInput {
  @Field(() => String, {
    description: 'South African metro code: BUF, CPT, EKU, ETH, JHB, MAN, NMA, or TSH.',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(8)
  metroCode!: string;
}
