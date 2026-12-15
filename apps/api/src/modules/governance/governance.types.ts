import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  InitiativeStatus,
  ProgrammeStatus,
  StrategicPlanType,
  StrategicPlanVersionStatus,
} from '@m360/database';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import { Decimal } from 'decimal.js';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(StrategicPlanType, {
  name: 'StrategicPlanType',
  description:
    'Municipal strategic planning classification (idp, municipal_strategy, departmental_strategy, sector_plan).',
});

registerEnumType(StrategicPlanVersionStatus, {
  name: 'StrategicPlanVersionStatus',
  description:
    'Lifecycle status of a versioned municipal strategic plan or IDP snapshot (draft, in_review, approved, amended, superseded, retired).',
});

registerEnumType(ProgrammeStatus, {
  name: 'ProgrammeStatus',
  description: 'Operational execution status of a municipal strategic programme.',
});

registerEnumType(InitiativeStatus, {
  name: 'InitiativeStatus',
  description: 'Operational execution status of a municipal strategic initiative.',
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_NON_NEG_RE = /^\d+(\.\d{1,2})?$/;
const CODE_RE = /^[A-Za-z0-9._-]+$/;

// =============================================================================
// Output Types (explicit DTOs — never expose Prisma models)
// =============================================================================

@ObjectType('StrategicPriorityItem')
export class StrategicPriorityItemType {
  @Field(() => String) code!: string;
  @Field(() => String) title!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
}

@ObjectType('GovernanceOverview')
export class GovernanceOverviewType {
  @Field(() => Int) totalPlans!: number;
  @Field(() => Int) idpPlans!: number;
  @Field(() => Int) approvedVersions!: number;
  @Field(() => Int) draftVersions!: number;
  @Field(() => Int) inReviewVersions!: number;
  @Field(() => Int) supersededVersions!: number;
  @Field(() => Int) totalKpas!: number;
  @Field(() => Int) totalObjectives!: number;
  @Field(() => Int) totalProgrammes!: number;
  @Field(() => Int) totalInitiatives!: number;
  @Field(() => Int) totalObjectiveProgrammeLinks!: number;
  @Field(() => Decimal) totalIndicativeAllocationZar!: string;
  @Field(() => Boolean) hasSyntheticData!: boolean;
  @Field(() => Boolean) isDemonstrationBaseline!: boolean;
}

@ObjectType('StrategicPlanVersion')
export class StrategicPlanVersionType {
  @Field(() => ID) id!: string;
  @Field(() => ID) strategicPlanId!: string;
  @Field(() => Int) versionNumber!: number;
  @Field(() => String) title!: string;
  @Field(() => StrategicPlanVersionStatus) status!: StrategicPlanVersionStatus;
  @Field(() => String, { nullable: true }) vision!: string | null;
  @Field(() => String, { nullable: true }) mission!: string | null;
  @Field(() => [StrategicPriorityItemType]) strategicPriorities!: StrategicPriorityItemType[];
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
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
  @Field(() => Int) kpaCount!: number;
  @Field(() => Int) objectiveCount!: number;
  @Field(() => Int) programmeCount!: number;
  @Field(() => Int) rowVersion!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('StrategicPlan')
export class StrategicPlanTypeDto {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => StrategicPlanType) planType!: StrategicPlanType;
  @Field(() => String, { nullable: true }) municipalEntity!: string | null;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitName!: string | null;
  @Field(() => Int) cycleStartYear!: number;
  @Field(() => Int) cycleEndYear!: number;
  @Field(() => String) cycleLabel!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => String) createdBy!: string;
  @Field(() => [StrategicPlanVersionType]) versions!: StrategicPlanVersionType[];
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

export const StrategicPlanConnection = connectionOf(StrategicPlanTypeDto, 'StrategicPlan');

@ObjectType('KeyPerformanceArea')
export class KeyPerformanceAreaType {
  @Field(() => ID) id!: string;
  @Field(() => ID) planVersionId!: string;
  @Field(() => String) planCode!: string;
  @Field(() => String) planName!: string;
  @Field(() => Int) planVersionNumber!: number;
  @Field(() => StrategicPlanVersionStatus) planVersionStatus!: StrategicPlanVersionStatus;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Int) displayOrder!: number;
  @Field(() => Decimal, { nullable: true }) weightPct!: string | null;
  @Field(() => Boolean) isDemonstrationKpa!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) objectiveCount!: number;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('ObjectiveProgrammeLinkSummary')
export class ObjectiveProgrammeLinkSummaryType {
  @Field(() => ID) id!: string;
  @Field(() => ID) targetId!: string;
  @Field(() => String) targetCode!: string;
  @Field(() => String) targetName!: string;
  @Field(() => String, { nullable: true }) contributionNotes!: string | null;
  @Field(() => Decimal, { nullable: true }) allocationWeightPct!: string | null;
}

@ObjectType('StrategicObjective')
export class StrategicObjectiveType {
  @Field(() => ID) id!: string;
  @Field(() => ID) planVersionId!: string;
  @Field(() => String) planCode!: string;
  @Field(() => Int) planVersionNumber!: number;
  @Field(() => StrategicPlanVersionStatus) planVersionStatus!: StrategicPlanVersionStatus;
  @Field(() => ID) keyPerformanceAreaId!: string;
  @Field(() => String) keyPerformanceAreaCode!: string;
  @Field(() => String) keyPerformanceAreaName!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => String, { nullable: true }) expectedOutcome!: string | null;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitName!: string | null;
  @Field(() => String) responsibleDepartment!: string;
  @Field(() => String, { nullable: true }) responsibleOfficialRef!: string | null;
  @Field(() => Decimal, { nullable: true }) indicativeBudgetZar!: string | null;
  @Field(() => Int) priorityOrder!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [ObjectiveProgrammeLinkSummaryType]) linkedProgrammes!: ObjectiveProgrammeLinkSummaryType[];
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('StrategicInitiative')
export class StrategicInitiativeType {
  @Field(() => ID) id!: string;
  @Field(() => ID) strategicProgrammeId!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => String, { nullable: true }) wardCode!: string | null;
  @Field(() => Decimal, { nullable: true }) indicativeBudgetZar!: string | null;
  @Field(() => String, { nullable: true }) plannedStartDate!: string | null;
  @Field(() => String, { nullable: true }) plannedEndDate!: string | null;
  @Field(() => InitiativeStatus) status!: InitiativeStatus;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('StrategicProgramme')
export class StrategicProgrammeType {
  @Field(() => ID) id!: string;
  @Field(() => ID) planVersionId!: string;
  @Field(() => String) planCode!: string;
  @Field(() => Int) planVersionNumber!: number;
  @Field(() => StrategicPlanVersionStatus) planVersionStatus!: StrategicPlanVersionStatus;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => ID, { nullable: true }) ownerOrgUnitId!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) ownerOrgUnitName!: string | null;
  @Field(() => String) responsibleDepartment!: string;
  @Field(() => String, { nullable: true }) responsibleOfficialRef!: string | null;
  @Field(() => String, { nullable: true }) budgetReference!: string | null;
  @Field(() => Decimal, { nullable: true }) indicativeAllocationZar!: string | null;
  @Field(() => String, { nullable: true }) startDate!: string | null;
  @Field(() => String, { nullable: true }) endDate!: string | null;
  @Field(() => ProgrammeStatus) status!: ProgrammeStatus;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [StrategicInitiativeType]) initiatives!: StrategicInitiativeType[];
  @Field(() => [ObjectiveProgrammeLinkSummaryType]) linkedObjectives!: ObjectiveProgrammeLinkSummaryType[];
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('ObjectiveProgrammeLink')
export class ObjectiveProgrammeLinkType {
  @Field(() => ID) id!: string;
  @Field(() => ID) strategicObjectiveId!: string;
  @Field(() => String) objectiveCode!: string;
  @Field(() => String) objectiveName!: string;
  @Field(() => ID) strategicProgrammeId!: string;
  @Field(() => String) programmeCode!: string;
  @Field(() => String) programmeName!: string;
  @Field(() => String, { nullable: true }) contributionNotes!: string | null;
  @Field(() => Decimal, { nullable: true }) allocationWeightPct!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Date) createdAt!: Date;
}

@ObjectType('GovernanceSyntheticImportResult')
export class GovernanceSyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) plansImported!: number;
  @Field(() => Int) versionsImported!: number;
  @Field(() => Int) kpasImported!: number;
  @Field(() => Int) objectivesImported!: number;
  @Field(() => Int) programmesImported!: number;
  @Field(() => Int) initiativesImported!: number;
  @Field(() => Int) linksImported!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Query Args & Mutation Input Types
// =============================================================================

@ArgsType()
export class StrategicPlansArgs extends PageArgs {
  @Field(() => StrategicPlanType, { nullable: true })
  @IsOptional()
  @IsEnum(StrategicPlanType)
  planType?: StrategicPlanType | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string | null;
}

@ArgsType()
export class KeyPerformanceAreasArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  planVersionId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string | null;
}

@ArgsType()
export class StrategicObjectivesArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  planVersionId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  keyPerformanceAreaId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string | null;
}

@ArgsType()
export class StrategicProgrammesArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  planVersionId?: string | null;

  @Field(() => ProgrammeStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ProgrammeStatus)
  status?: ProgrammeStatus | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  search?: string | null;
}

@InputType()
export class StrategicPriorityItemInput {
  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;
}

@InputType()
export class CreateStrategicPlanGqlInput {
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

  @Field(() => StrategicPlanType)
  @IsEnum(StrategicPlanType)
  planType!: StrategicPlanType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  municipalEntity?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string | null;

  @Field(() => Int)
  @IsInt()
  @Min(2001)
  @Max(2100)
  cycleStartYear!: number;

  @Field(() => Int)
  @IsInt()
  @Min(2001)
  @Max(2100)
  cycleEndYear!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  initialVersionTitle!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  vision?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  mission?: string | null;

  @Field(() => [StrategicPriorityItemInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => StrategicPriorityItemInput)
  strategicPriorities?: StrategicPriorityItemInput[] | null;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  councilResolutionRef?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  documentId?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationPlan = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class CreateStrategicPlanVersionGqlInput {
  @Field(() => ID)
  @IsUUID()
  strategicPlanId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  vision?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  mission?: string | null;

  @Field(() => [StrategicPriorityItemInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => StrategicPriorityItemInput)
  strategicPriorities?: StrategicPriorityItemInput[] | null;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  councilResolutionRef?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  amendmentReason?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  documentId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  cloneFromVersionId?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationPlan = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class ApproveStrategicPlanVersionGqlInput {
  @Field(() => ID)
  @IsUUID()
  planVersionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  councilResolutionRef!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  approvalNotes?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  supersedePriorApproved = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  markAsAmended = false;
}

@InputType()
export class UpsertKeyPerformanceAreaGqlInput {
  @Field(() => ID)
  @IsUUID()
  planVersionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Matches(CODE_RE)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @Field(() => Int, { defaultValue: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  displayOrder = 0;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_NON_NEG_RE)
  weightPct?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationKpa = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpsertStrategicObjectiveGqlInput {
  @Field(() => ID)
  @IsUUID()
  planVersionId!: string;

  @Field(() => ID)
  @IsUUID()
  keyPerformanceAreaId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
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
  description?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  expectedOutcome?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string | null;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  responsibleDepartment!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  responsibleOfficialRef?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_NON_NEG_RE)
  indicativeBudgetZar?: string | null;

  @Field(() => Int, { defaultValue: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  priorityOrder = 0;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpsertStrategicProgrammeGqlInput {
  @Field(() => ID)
  @IsUUID()
  planVersionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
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
  description?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string | null;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  responsibleDepartment!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  responsibleOfficialRef?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  budgetReference?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_NON_NEG_RE)
  indicativeAllocationZar?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  startDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  endDate?: string | null;

  @Field(() => ProgrammeStatus, { defaultValue: ProgrammeStatus.planned })
  @IsOptional()
  @IsEnum(ProgrammeStatus)
  status: ProgrammeStatus = ProgrammeStatus.planned;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpsertStrategicInitiativeGqlInput {
  @Field(() => ID)
  @IsUUID()
  strategicProgrammeId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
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
  description?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ownerOrgUnitCode?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  geoAreaId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  wardCode?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_NON_NEG_RE)
  indicativeBudgetZar?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  plannedStartDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  plannedEndDate?: string | null;

  @Field(() => InitiativeStatus, { defaultValue: InitiativeStatus.planned })
  @IsOptional()
  @IsEnum(InitiativeStatus)
  status: InitiativeStatus = InitiativeStatus.planned;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class LinkObjectiveToProgrammeGqlInput {
  @Field(() => ID)
  @IsUUID()
  strategicObjectiveId!: string;

  @Field(() => ID)
  @IsUUID()
  strategicProgrammeId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  contributionNotes?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_NON_NEG_RE)
  allocationWeightPct?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class ImportSyntheticGovernanceBaselineGqlInput {
  @Field(() => String)
  @IsString()
  @Matches(/^(BUF|CPT|EKU|ETH|JHB|MAN|NMA|TSH)$/)
  metroCode!: string;
}
