import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  CalculationExecutionStatus,
  CalculationFormulaKind,
  CalculationSourceKind,
  IndicatorTargetDirection,
  PerformanceReviewDecision,
  PerformanceSubmissionStatus,
  ResultSourceMode,
} from '@m360/database';
import {
  DECLARATIVE_OPERATIONAL_METRICS,
  PERFORMANCE_RESULT_OUTCOMES,
  PERFORMANCE_REVIEW_STAGES,
} from '@m360/governance-engine';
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

registerEnumType(CalculationFormulaKind, {
  name: 'CalculationFormulaKind',
  description:
    'Bounded, closed-grammar declarative formula kind for indicator calculations (no raw SQL or executable JS; Phase 5 §11).',
});

registerEnumType(CalculationSourceKind, {
  name: 'CalculationSourceKind',
  description: 'Authorised data source consumed by an M360 Governance indicator calculation methodology.',
});

registerEnumType(CalculationExecutionStatus, {
  name: 'CalculationExecutionStatus',
  description: 'Outcome status of an immutable CalculationExecution ledger row.',
});

registerEnumType(ResultSourceMode, {
  name: 'ResultSourceMode',
  description:
    'Origin mode of an IndicatorResult (automated_calculation, authorised_import, or manual_submission).',
});

registerEnumType(PerformanceSubmissionStatus, {
  name: 'PerformanceSubmissionStatus',
  description: 'Multi-stage review, approval, lock, and restatement lifecycle status (Phase 5 §12).',
});

registerEnumType(PerformanceReviewDecision, {
  name: 'PerformanceReviewDecision',
  description: 'Review decision recorded on an append-only PerformanceReview step.',
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_RE = /^[A-Za-z0-9._-]+$/;
const SIGNED_DECIMAL_4_RE = /^-?\d+(\.\d{1,4})?$/;

// =============================================================================
// Output Types
// =============================================================================

@ObjectType('DeclarativeCalculationConfig')
export class DeclarativeCalculationConfigType {
  @Field(() => String)
  metricKey!: string;

  @Field(() => String, { nullable: true })
  serviceCategoryFilter!: string | null;

  @Field(() => String, { nullable: true })
  priorityFilter!: string | null;

  @Field(() => String, { nullable: true })
  departmentFilter!: string | null;

  @Field(() => String, { nullable: true })
  sourceTableRef!: string | null;

  @Field(() => Boolean)
  excludeGracePeriodRecords!: boolean;

  @Field(() => Boolean)
  verifiedRecordsOnly!: boolean;

  @Field(() => Int)
  scaleDigits!: number;
}

@ObjectType('SourceDatasetVersionRef')
export class SourceDatasetVersionRefType {
  @Field(() => String)
  sourceKind!: string;

  @Field(() => String)
  datasetRef!: string;

  @Field(() => String)
  versionTag!: string;

  @Field(() => String)
  asOfTimestamp!: string;
}

@ObjectType('CalculationMethodology')
export class CalculationMethodologyType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  indicatorVersionId!: string;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => Int)
  indicatorVersionNumber!: number;

  @Field(() => String)
  code!: string;

  @Field(() => String)
  name!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => CalculationFormulaKind)
  formulaKind!: CalculationFormulaKind;

  @Field(() => CalculationSourceKind)
  sourceKind!: CalculationSourceKind;

  @Field(() => DeclarativeCalculationConfigType)
  config!: DeclarativeCalculationConfigType;

  @Field(() => String)
  methodologySha256!: string;

  @Field(() => Boolean)
  isActive!: boolean;

  @Field(() => Boolean)
  isSynthetic!: boolean;

  @Field(() => String)
  createdBy!: string;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('CalculationMethodologyConnection')
export class CalculationMethodologyConnection extends connectionOf(
  CalculationMethodologyType,
  'CalculationMethodology',
) {}

@ObjectType('CalculationExecution')
export class CalculationExecutionType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  executionRef!: string;

  @Field(() => ID)
  indicatorVersionId!: string;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => ID, { nullable: true })
  calculationMethodologyId!: string | null;

  @Field(() => String, { nullable: true })
  methodologyCode!: string | null;

  @Field(() => CalculationFormulaKind)
  formulaKind!: CalculationFormulaKind;

  @Field(() => CalculationSourceKind)
  sourceKind!: CalculationSourceKind;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => String)
  periodStart!: string;

  @Field(() => String)
  periodEnd!: string;

  @Field(() => [SourceDatasetVersionRefType])
  sourceDatasetVersions!: SourceDatasetVersionRefType[];

  @Field(() => [String])
  sourceRecordRefs!: string[];

  @Field(() => Decimal, { nullable: true })
  numeratorValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  denominatorValue!: Decimal | null;

  @Field(() => Int)
  exclusionCount!: number;

  @Field(() => [String])
  exclusionRefs!: string[];

  @Field(() => Decimal, { nullable: true })
  computedValue!: Decimal | null;

  @Field(() => String, { nullable: true })
  computedText!: string | null;

  @Field(() => Boolean, { nullable: true })
  milestoneCompleted!: boolean | null;

  @Field(() => String)
  outcome!: string;

  @Field(() => Decimal, { nullable: true })
  varianceValue!: Decimal | null;

  @Field(() => Boolean)
  isZeroDenominator!: boolean;

  @Field(() => [String])
  dataQualityWarnings!: string[];

  @Field(() => CalculationExecutionStatus)
  status!: CalculationExecutionStatus;

  @Field(() => Int)
  durationMs!: number;

  @Field(() => String)
  reproducibilitySha256!: string;

  @Field(() => String)
  executedBy!: string;

  @Field(() => Date)
  executedAt!: Date;

  @Field(() => String, { nullable: true })
  correlationId!: string | null;

  @Field(() => Boolean)
  isSynthetic!: boolean;
}

@ObjectType('CalculationExecutionConnection')
export class CalculationExecutionConnection extends connectionOf(
  CalculationExecutionType,
  'CalculationExecution',
) {}

@ObjectType('PerformanceReview')
export class PerformanceReviewType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  submissionId!: string;

  @Field(() => String)
  reviewStage!: string;

  @Field(() => PerformanceReviewDecision)
  decision!: PerformanceReviewDecision;

  @Field(() => String)
  reviewComment!: string;

  @Field(() => String)
  reviewerSubject!: string;

  @Field(() => Date)
  reviewedAt!: Date;

  @Field(() => Boolean)
  isSynthetic!: boolean;
}

@ObjectType('PerformanceAdjustment')
export class PerformanceAdjustmentType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  indicatorResultId!: string;

  @Field(() => ID)
  submissionId!: string;

  @Field(() => String)
  adjustmentRef!: string;

  @Field(() => Decimal, { nullable: true })
  originalValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  revisedValue!: Decimal | null;

  @Field(() => String, { nullable: true })
  originalText!: string | null;

  @Field(() => String, { nullable: true })
  revisedText!: string | null;

  @Field(() => String)
  originalOutcome!: string;

  @Field(() => String)
  revisedOutcome!: string;

  @Field(() => String)
  restatementReason!: string;

  @Field(() => String)
  supportingEvidenceRef!: string;

  @Field(() => ID, { nullable: true })
  evidenceDocumentId!: string | null;

  @Field(() => String)
  requestedBy!: string;

  @Field(() => Date)
  requestedAt!: Date;

  @Field(() => String)
  approvedBy!: string;

  @Field(() => Date)
  approvedAt!: Date;

  @Field(() => String)
  adjustmentSha256!: string;

  @Field(() => Boolean)
  isSynthetic!: boolean;
}

@ObjectType('PerformanceSubmissionSummary')
export class PerformanceSubmissionSummaryType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  submissionRef!: string;

  @Field(() => PerformanceSubmissionStatus)
  status!: PerformanceSubmissionStatus;

  @Field(() => String, { nullable: true })
  submittedBy!: string | null;

  @Field(() => Date, { nullable: true })
  submittedAt!: Date | null;

  @Field(() => String, { nullable: true })
  approvedBy!: string | null;

  @Field(() => Date, { nullable: true })
  approvedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  lockedAt!: Date | null;
}

@ObjectType('IndicatorResult')
export class IndicatorResultType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  performancePlanVersionId!: string;

  @Field(() => String)
  performancePlanCode!: string;

  @Field(() => ID)
  indicatorVersionId!: string;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => String)
  unitOfMeasure!: string;

  @Field(() => IndicatorTargetDirection)
  targetDirection!: IndicatorTargetDirection;

  @Field(() => String)
  responsibleDepartment!: string;

  @Field(() => ID, { nullable: true })
  indicatorTargetId!: string | null;

  @Field(() => Decimal, { nullable: true })
  targetValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  thresholdMin!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  thresholdMax!: Decimal | null;

  @Field(() => ID, { nullable: true })
  calculationExecutionId!: string | null;

  @Field(() => String, { nullable: true })
  executionRef!: string | null;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => String)
  periodStart!: string;

  @Field(() => String)
  periodEnd!: string;

  @Field(() => ResultSourceMode)
  sourceMode!: ResultSourceMode;

  @Field(() => Decimal, {
    nullable: true,
    description: 'Original recorded or approved numeric value (preserved verbatim on restatement).',
  })
  resultValue!: Decimal | null;

  @Field(() => Decimal, {
    nullable: true,
    description: 'Effective numeric value reflecting the latest authorised restatement if restated.',
  })
  effectiveValue!: Decimal | null;

  @Field(() => String, { nullable: true })
  resultText!: string | null;

  @Field(() => String, { nullable: true })
  effectiveText!: string | null;

  @Field(() => Boolean, { nullable: true })
  milestoneCompleted!: boolean | null;

  @Field(() => Decimal, { nullable: true })
  numeratorValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  denominatorValue!: Decimal | null;

  @Field(() => Boolean)
  isZeroDenominator!: boolean;

  @Field(() => String)
  outcome!: string;

  @Field(() => String)
  effectiveOutcome!: string;

  @Field(() => Decimal, { nullable: true })
  varianceValue!: Decimal | null;

  @Field(() => [String])
  dataQualityWarnings!: string[];

  @Field(() => Boolean)
  isLocked!: boolean;

  @Field(() => Boolean)
  isRestated!: boolean;

  @Field(() => Date, { nullable: true })
  lockedAt!: Date | null;

  @Field(() => String)
  resultSha256!: string;

  @Field(() => Boolean)
  isDemonstrationResult!: boolean;

  @Field(() => Boolean)
  isSynthetic!: boolean;

  @Field(() => String)
  recordedBy!: string;

  @Field(() => PerformanceSubmissionSummaryType, { nullable: true })
  submission!: PerformanceSubmissionSummaryType | null;

  @Field(() => [PerformanceAdjustmentType])
  adjustments!: PerformanceAdjustmentType[];

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('IndicatorResultConnection')
export class IndicatorResultConnection extends connectionOf(IndicatorResultType, 'IndicatorResult') {}

@ObjectType('PerformanceSubmission')
export class PerformanceSubmissionType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  submissionRef!: string;

  @Field(() => ID)
  indicatorResultId!: string;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => Decimal, { nullable: true })
  originalResultValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  effectiveResultValue!: Decimal | null;

  @Field(() => String)
  effectiveOutcome!: string;

  @Field(() => Boolean)
  isLocked!: boolean;

  @Field(() => ID, { nullable: true })
  ownerOrgUnitId!: string | null;

  @Field(() => String, { nullable: true })
  ownerOrgUnitCode!: string | null;

  @Field(() => PerformanceSubmissionStatus)
  status!: PerformanceSubmissionStatus;

  @Field(() => String)
  narrativeSummary!: string;

  @Field(() => String, { nullable: true })
  correctiveActionNote!: string | null;

  @Field(() => String, { nullable: true })
  submittedBy!: string | null;

  @Field(() => Date, { nullable: true })
  submittedAt!: Date | null;

  @Field(() => String, { nullable: true })
  reviewedBy!: string | null;

  @Field(() => Date, { nullable: true })
  reviewedAt!: Date | null;

  @Field(() => String, { nullable: true })
  approvedBy!: string | null;

  @Field(() => Date, { nullable: true })
  approvedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  lockedAt!: Date | null;

  @Field(() => Int)
  rowVersion!: number;

  @Field(() => Boolean)
  isSynthetic!: boolean;

  @Field(() => [PerformanceReviewType])
  reviews!: PerformanceReviewType[];

  @Field(() => [PerformanceAdjustmentType])
  adjustments!: PerformanceAdjustmentType[];

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('PerformanceSubmissionConnection')
export class PerformanceSubmissionConnection extends connectionOf(
  PerformanceSubmissionType,
  'PerformanceSubmission',
) {}

@ObjectType('CalculateIndicatorResult')
export class CalculateIndicatorResultType {
  @Field(() => CalculationExecutionType)
  execution!: CalculationExecutionType;

  @Field(() => IndicatorResultType)
  result!: IndicatorResultType;
}

@ObjectType('RestatePerformanceResult')
export class RestatePerformanceResultType {
  @Field(() => PerformanceSubmissionType)
  submission!: PerformanceSubmissionType;

  @Field(() => PerformanceAdjustmentType)
  adjustment!: PerformanceAdjustmentType;
}

@ObjectType('ScorecardIndicatorResultRow')
export class ScorecardIndicatorResultRowType {
  @Field(() => ID)
  indicatorDefinitionId!: string;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => String)
  groupName!: string;

  @Field(() => Decimal, { nullable: true })
  weightPct!: Decimal | null;

  @Field(() => IndicatorTargetDirection)
  targetDirection!: IndicatorTargetDirection;

  @Field(() => String)
  unitOfMeasure!: string;

  @Field(() => Decimal, { nullable: true })
  targetValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  thresholdMin!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  thresholdMax!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  actualValue!: Decimal | null;

  @Field(() => String, { nullable: true })
  actualText!: string | null;

  @Field(() => Decimal, { nullable: true })
  varianceValue!: Decimal | null;

  @Field(() => String)
  outcome!: string;

  @Field(() => PerformanceSubmissionStatus, { nullable: true })
  submissionStatus!: PerformanceSubmissionStatus | null;

  @Field(() => Boolean)
  isZeroDenominator!: boolean;

  @Field(() => Boolean)
  isRestated!: boolean;
}

@ObjectType('PerformanceScorecardReport')
export class PerformanceScorecardReportType {
  @Field(() => ID)
  scorecardId!: string;

  @Field(() => String)
  scorecardCode!: string;

  @Field(() => String)
  scorecardName!: string;

  @Field(() => String)
  scorecardType!: string;

  @Field(() => ID)
  performancePlanVersionId!: string;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => Boolean)
  allowCompositeScore!: boolean;

  @Field(() => String, { nullable: true })
  compositeMethodologyRef!: string | null;

  @Field(() => Int)
  totalIndicators!: number;

  @Field(() => Int)
  achievedCount!: number;

  @Field(() => Int)
  notAchievedCount!: number;

  @Field(() => Int)
  pendingVerificationCount!: number;

  @Field(() => Int)
  insufficientDataCount!: number;

  @Field(() => Int)
  notApplicableCount!: number;

  @Field(() => Decimal, {
    nullable: true,
    description:
      'Always null unless composite scoring is explicitly authorised with a compositeMethodologyRef (Phase 5 §15).',
  })
  compositeScorePct!: Decimal | null;

  @Field(() => String)
  compositeScoreNotice!: string;

  @Field(() => [ScorecardIndicatorResultRowType])
  rows!: ScorecardIndicatorResultRowType[];
}

@ObjectType('ProgrammeBudgetAlignmentRow')
export class ProgrammeBudgetAlignmentRowType {
  @Field(() => ID)
  programmeId!: string;

  @Field(() => String)
  programmeCode!: string;

  @Field(() => String)
  programmeName!: string;

  @Field(() => String)
  responsibleDepartment!: string;

  @Field(() => Decimal, { nullable: true })
  indicativeBudgetZar!: Decimal | null;

  @Field(() => Decimal)
  targetAllocatedZar!: Decimal;
}

@ObjectType('BudgetPerformanceReport')
export class BudgetPerformanceReportType {
  @Field(() => Int)
  financialYearEnd!: number;

  @Field(() => String)
  financialYearLabel!: string;

  @Field(() => String)
  demarcationCode!: string;

  @Field(() => String)
  accountingBasis!: string;

  @Field(() => String)
  dataProvenanceLabel!: string;

  @Field(() => String, { nullable: true })
  publicDataPeriodLabel!: string | null;

  @Field(() => String, { nullable: true })
  publicActualBasis!: string | null;

  @Field(() => String, { nullable: true })
  publicBudgetBasis!: string | null;

  @Field(() => Decimal, { nullable: true })
  originalBudgetZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  adjustedBudgetZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  actualExpenditureZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  budgetVarianceZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  expenditureExecutionPct!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capitalBudgetZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capitalActualZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capexExecutionPct!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operationalBudgetZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operationalActualZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  opexExecutionPct!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  revenueActualZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  grantAllocationZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  grantExpenditureZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  grantUtilisationPct!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  repairsMaintenanceZar!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  repairsMaintenanceSharePct!: Decimal | null;

  @Field(() => Decimal)
  programmeIndicativeBudgetTotalZar!: Decimal;

  @Field(() => Decimal)
  sdbipTargetAllocatedBudgetTotalZar!: Decimal;

  @Field(() => Decimal, {
    description:
      'Verified M360 Revenue recoveries only (strictly separated from unverified exposure per AGENTS.md C5).',
  })
  verifiedRevenueRecoveriesZar!: Decimal;

  @Field(() => Decimal, {
    description: 'Deduplicated unverified M360 Revenue exposure indicators (never counted as recovery).',
  })
  unverifiedRevenueExposureZar!: Decimal;

  @Field(() => [ProgrammeBudgetAlignmentRowType])
  programmeLines!: ProgrammeBudgetAlignmentRowType[];

  @Field(() => String)
  outcomeDisclaimer!: string;
}

@ObjectType('TriggerGovernanceCalculationJobResult')
export class TriggerGovernanceCalculationJobResultType {
  @Field(() => Boolean)
  queued!: boolean;

  @Field(() => ID)
  outboxEventId!: string;

  @Field(() => String)
  correlationId!: string;

  @Field(() => String)
  reportingPeriodCode!: string;
}

@ObjectType('GovernanceSprint3SyntheticImportResult')
export class GovernanceSprint3SyntheticImportResultType {
  @Field(() => String)
  metroCode!: string;

  @Field(() => Int)
  methodologiesImported!: number;

  @Field(() => Int)
  executionsImported!: number;

  @Field(() => Int)
  resultsImported!: number;

  @Field(() => Int)
  submissionsImported!: number;

  @Field(() => Int)
  reviewsImported!: number;

  @Field(() => Int)
  adjustmentsImported!: number;

  @Field(() => Int)
  skippedExisting!: number;
}

// =============================================================================
// Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class CalculationMethodologiesArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorVersionId?: string;

  @Field(() => CalculationSourceKind, { nullable: true })
  @IsOptional()
  @IsEnum(CalculationSourceKind)
  sourceKind?: CalculationSourceKind;

  @Field(() => Boolean, { nullable: true, defaultValue: true })
  @IsOptional()
  @IsBoolean()
  activeOnly?: boolean;
}

@ArgsType()
export class CalculationExecutionsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorVersionId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  reportingPeriodCode?: string;
}

@ArgsType()
export class PerformanceResultsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  performancePlanVersionId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorVersionId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  reportingPeriodCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn(PERFORMANCE_RESULT_OUTCOMES)
  outcome?: string;
}

@ArgsType()
export class PerformanceSubmissionsArgs extends PageArgs {
  @Field(() => PerformanceSubmissionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(PerformanceSubmissionStatus)
  status?: PerformanceSubmissionStatus;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  reportingPeriodCode?: string;
}

@ArgsType()
export class PerformanceScorecardArgs {
  @Field(() => ID)
  @IsUUID()
  scorecardId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode!: string;
}

@ArgsType()
export class BudgetPerformanceArgs {
  @Field(() => Int, { defaultValue: 2027 })
  @IsInt()
  @Min(2009)
  @Max(2100)
  financialYearEnd = 2027;
}

@InputType('DeclarativeCalculationConfigInput')
export class DeclarativeCalculationConfigGqlInput {
  @Field(() => String, { defaultValue: 'custom_supplied_inputs' })
  @IsIn(DECLARATIVE_OPERATIONAL_METRICS)
  metricKey = 'custom_supplied_inputs';

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  serviceCategoryFilter?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  priorityFilter?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  departmentFilter?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  sourceTableRef?: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  excludeGracePeriodRecords = true;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  verifiedRecordsOnly = true;

  @Field(() => Int, { defaultValue: 4 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(4)
  scaleDigits = 4;
}

@InputType('RegisterCalculationMethodologyInput')
export class RegisterCalculationMethodologyGqlInput {
  @Field(() => ID)
  @IsUUID()
  indicatorVersionId!: string;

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

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Field(() => CalculationFormulaKind)
  @IsEnum(CalculationFormulaKind)
  formulaKind!: CalculationFormulaKind;

  @Field(() => CalculationSourceKind)
  @IsEnum(CalculationSourceKind)
  sourceKind!: CalculationSourceKind;

  @Field(() => DeclarativeCalculationConfigGqlInput)
  @ValidateNested()
  @Type(() => DeclarativeCalculationConfigGqlInput)
  config!: DeclarativeCalculationConfigGqlInput;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isActive = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType('SourceDatasetVersionRefInput')
export class SourceDatasetVersionRefGqlInput {
  @Field(() => CalculationSourceKind)
  @IsEnum(CalculationSourceKind)
  sourceKind!: CalculationSourceKind;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  datasetRef!: string;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  versionTag!: string;

  @Field(() => String)
  @IsString()
  @MinLength(4)
  @MaxLength(64)
  asOfTimestamp!: string;
}

@InputType('CalculateIndicatorInput')
export class CalculateIndicatorGqlInput {
  @Field(() => ID)
  @IsUUID()
  performancePlanVersionId!: string;

  @Field(() => ID)
  @IsUUID()
  indicatorVersionId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  calculationMethodologyId?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  periodStart!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  periodEnd!: string;

  @Field(() => ResultSourceMode, { defaultValue: ResultSourceMode.automated_calculation })
  @IsOptional()
  @IsEnum(ResultSourceMode)
  sourceMode: ResultSourceMode = ResultSourceMode.automated_calculation;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(SIGNED_DECIMAL_4_RE)
  suppliedNumerator?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(SIGNED_DECIMAL_4_RE)
  suppliedDenominator?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(SIGNED_DECIMAL_4_RE)
  suppliedPriorCumulative?: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  suppliedSeriesValues?: string[];

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  suppliedMilestoneCompleted?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  suppliedNarrativeText?: string;

  @Field(() => Int, { defaultValue: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  exclusionCount = 0;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  exclusionRefs?: string[];

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  sourceRecordRefs?: string[];

  @Field(() => [SourceDatasetVersionRefGqlInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SourceDatasetVersionRefGqlInput)
  sourceDatasetVersions?: SourceDatasetVersionRefGqlInput[];

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationResult = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType('SubmitPerformanceResultInput')
export class SubmitPerformanceResultGqlInput {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorResultId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  performancePlanVersionId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorVersionId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(ISO_DATE_RE)
  periodStart?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(ISO_DATE_RE)
  periodEnd?: string;

  @Field(() => ResultSourceMode, { defaultValue: ResultSourceMode.manual_submission })
  @IsOptional()
  @IsEnum(ResultSourceMode)
  sourceMode: ResultSourceMode = ResultSourceMode.manual_submission;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(SIGNED_DECIMAL_4_RE)
  manualResultValue?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  manualResultText?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  manualMilestoneCompleted?: boolean;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ownerOrgUnitId?: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  narrativeSummary!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  correctiveActionNote?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  sourceReference?: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationResult = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType('ReviewPerformanceResultInput')
export class ReviewPerformanceResultGqlInput {
  @Field(() => ID)
  @IsUUID()
  submissionId!: string;

  @Field(() => String)
  @IsIn(PERFORMANCE_REVIEW_STAGES)
  reviewStage!: string;

  @Field(() => PerformanceReviewDecision)
  @IsEnum(PerformanceReviewDecision)
  decision!: PerformanceReviewDecision;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reviewComment!: string;
}

@InputType('ApprovePerformanceResultInput')
export class ApprovePerformanceResultGqlInput {
  @Field(() => ID)
  @IsUUID()
  submissionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  approvalComment!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  lockImmediately = true;
}

@InputType('RestatePerformanceResultInput')
export class RestatePerformanceResultGqlInput {
  @Field(() => ID)
  @IsUUID()
  submissionId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(SIGNED_DECIMAL_4_RE)
  revisedValue?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  revisedText?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  revisedMilestoneCompleted?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn(PERFORMANCE_RESULT_OUTCOMES)
  revisedOutcome?: string;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  restatementReason!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(240)
  supportingEvidenceRef!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  evidenceDocumentId?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  requestedBy!: string;
}

@InputType('TriggerGovernanceCalculationJobInput')
export class TriggerGovernanceCalculationJobGqlInput {
  @Field(() => ID)
  @IsUUID()
  performancePlanVersionId!: string;

  @Field(() => ID)
  @IsUUID()
  indicatorVersionId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  calculationMethodologyId?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  periodStart!: string;

  @Field(() => String)
  @IsString()
  @Matches(ISO_DATE_RE)
  periodEnd!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationResult = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType('ImportSyntheticGovernanceSprint3Input')
export class ImportSyntheticGovernanceSprint3GqlInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(10)
  metroCode?: string;
}
