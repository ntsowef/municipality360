import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  ExportFormat,
  ExportJobStatus,
  FinancialExposureStage,
  RevenueAssessmentStatus,
  RevenueRecoveryStatus,
} from '@m360/database';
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
import { Decimal } from 'decimal.js';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

export enum RevenueReportDataset {
  revenue_control_tower_executive = 'revenue_control_tower_executive',
  revenue_exposure_register = 'revenue_exposure_register',
}

registerEnumType(RevenueAssessmentStatus, {
  name: 'RevenueAssessmentStatus',
  description: 'Completion status of a persisted M360 Revenue period assurance assessment.',
});
registerEnumType(FinancialExposureStage, {
  name: 'FinancialExposureStage',
  description: 'Six-stage financial exposure to verified recovery lifecycle (AGENTS.md C5).',
});
registerEnumType(RevenueRecoveryStatus, {
  name: 'RevenueRecoveryStatus',
  description: 'Independent verification status of a municipal revenue recovery claim.',
});
registerEnumType(RevenueReportDataset, {
  name: 'RevenueReportDataset',
  description: 'Supported OWASP-safe M360 Revenue assurance report pack datasets.',
});

const PERIOD_CODE_RE = /^\d{4}-\d{2}$/;
const DECIMAL_MONEY_RE = /^\d+(?:\.\d{1,2})?$/;

// ---------------------------------------------------------------------------
// Output ObjectTypes (explicit DTOs — never expose Prisma models)
// ---------------------------------------------------------------------------

@ObjectType('RevenueControlTowerCategory')
export class RevenueControlTowerCategoryType {
  @Field() category!: string;
  @Field(() => Int) findingCount!: number;
  @Field(() => Int) primaryCount!: number;
  @Field(() => Int) suppressedCount!: number;
  @Field(() => Decimal) grossExposureZar!: string;
  @Field(() => Decimal) netDeduplicatedExposureZar!: string;
}

@ObjectType('RevenueControlTowerMethodology')
export class RevenueControlTowerMethodologyType {
  @Field() metricCode!: string;
  @Field() label!: string;
  @Field() formula!: string;
  @Field() caveat!: string;
}

@ObjectType('RevenueControlTower')
export class RevenueControlTowerType {
  @Field() generatedAt!: Date;
  @Field(() => String, { nullable: true }) periodCode!: string | null;
  @Field(() => String, { nullable: true }) latestAssessmentRef!: string | null;
  @Field(() => Date, { nullable: true }) latestAssessedAt!: Date | null;
  @Field(() => Int) totalAccounts!: number;
  @Field(() => Int) totalMeters!: number;
  @Field(() => Int) unlinkedMeters!: number;
  @Field(() => Int) activeTariffVersions!: number;
  @Field(() => Int) configuredRevenueRulesCount!: number;
  @Field(() => Int) totalFindings!: number;
  @Field(() => Int) overlapGroupCount!: number;
  @Field(() => Int) suppressedFindingCount!: number;
  @Field(() => Decimal) grossExposureZar!: string;
  @Field(() => Decimal) overlapSuppressedZar!: string;
  @Field(() => Decimal, {
    description:
      'Overlap-deduplicated potential financial exposure. Strictly NOT confirmed recovery (AGENTS.md C5).',
  })
  netDeduplicatedExposureZar!: string;
  @Field(() => Decimal) underInvestigationExposureZar!: string;
  @Field(() => Decimal) confirmedBillingErrorZar!: string;
  @Field(() => Decimal) authorisedCorrectionZar!: string;
  @Field(() => Decimal) verifiedAdjustmentZar!: string;
  @Field(() => Decimal, {
    description: 'Independently verified recoverable amount (populated ONLY after SoD verification, C5).',
  })
  confirmedRecoverableAmountZar!: string;
  @Field(() => Decimal, {
    description: 'Independently verified actual collected/settled financial recovery (C5).',
  })
  actualRecoveredAmountZar!: string;
  @Field(() => Int) potentialCount!: number;
  @Field(() => Int) underInvestigationCount!: number;
  @Field(() => Int) confirmedErrorCount!: number;
  @Field(() => Int) authorisedCorrectionCount!: number;
  @Field(() => Int) verifiedAdjustmentCount!: number;
  @Field(() => Int) actualRecoveryCount!: number;
  @Field(() => Int) closedNoActionCount!: number;
  @Field(() => Int) linkedOpenExceptions!: number;
  @Field(() => Int) linkedResolvedExceptions!: number;
  @Field(() => [RevenueControlTowerCategoryType]) categoryBreakdown!: RevenueControlTowerCategoryType[];
  @Field(() => Boolean) hasSyntheticData!: boolean;
  @Field(() => Boolean) isReadOnlyIndicatorOnly!: boolean;
  @Field(() => [RevenueControlTowerMethodologyType])
  methodology!: RevenueControlTowerMethodologyType[];
}

@ObjectType('RevenueAssessment')
export class RevenueAssessmentType {
  @Field(() => ID) id!: string;
  @Field() assessmentRef!: string;
  @Field() periodCode!: string;
  @Field(() => RevenueAssessmentStatus) status!: RevenueAssessmentStatus;
  @Field(() => Int) totalFindings!: number;
  @Field(() => Int) overlapGroupCount!: number;
  @Field(() => Int) suppressedFindingCount!: number;
  @Field(() => Decimal) grossExposureZar!: string;
  @Field(() => Decimal) netDeduplicatedExposureZar!: string;
  @Field(() => Decimal) overlapSuppressedZar!: string;
  @Field(() => Int) exceptionsRaisedCount!: number;
  @Field() assessedBy!: string;
  @Field() assessedAt!: Date;
  @Field() correlationId!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenueAssessmentConnection = connectionOf(RevenueAssessmentType, 'RevenueAssessment');

@ObjectType('RevenueRecoverySummary')
export class RevenueRecoverySummaryType {
  @Field(() => ID) id!: string;
  @Field() recoveryRef!: string;
  @Field(() => RevenueRecoveryStatus) status!: RevenueRecoveryStatus;
  @Field(() => Decimal) confirmedRecoverableAmountZar!: string;
  @Field(() => Decimal) actualRecoveredAmountZar!: string;
  @Field() recordedBy!: string;
  @Field(() => String, { nullable: true }) verifiedBy!: string | null;
}

@ObjectType('RevenueFinancialExposure')
export class RevenueFinancialExposureType {
  @Field(() => ID) id!: string;
  @Field() periodCode!: string;
  @Field() findingFingerprint!: string;
  @Field() overlapGroupKey!: string;
  @Field() category!: string;
  @Field() severity!: string;
  @Field() ruleCode!: string;
  @Field() primaryEntityType!: string;
  @Field() primaryEntityRef!: string;
  @Field(() => FinancialExposureStage) stage!: FinancialExposureStage;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) accountHolderMasked!: string | null;
  @Field(() => ID, { nullable: true }) meterId!: string | null;
  @Field(() => String, { nullable: true }) meterNumber!: string | null;
  @Field(() => String, { nullable: true }) billingRef!: string | null;
  @Field(() => ID, { nullable: true }) exceptionId!: string | null;
  @Field(() => String, { nullable: true }) exceptionRef!: string | null;
  @Field(() => String, { nullable: true }) exceptionStatus!: string | null;
  @Field(() => Decimal, { nullable: true }) expectedAmountInclVatZar!: string | null;
  @Field(() => Decimal, { nullable: true }) actualAmountInclVatZar!: string | null;
  @Field(() => Decimal) grossExposureZar!: string;
  @Field(() => Decimal) deduplicatedExposureZar!: string;
  @Field(() => Boolean) isPrimaryInOverlapGroup!: boolean;
  @Field(() => String, { nullable: true }) supersededByFingerprint!: string | null;
  @Field() summary!: string;
  @Field(() => Boolean) indicatorOnly!: boolean;
  @Field(() => String, { nullable: true }) investigatedBy!: string | null;
  @Field(() => Date, { nullable: true }) investigatedAt!: Date | null;
  @Field(() => String, { nullable: true }) confirmedBy!: string | null;
  @Field(() => Date, { nullable: true }) confirmedAt!: Date | null;
  @Field(() => String, { nullable: true }) authorisedBy!: string | null;
  @Field(() => Date, { nullable: true }) authorisedAt!: Date | null;
  @Field(() => String, { nullable: true }) erpCorrectionRef!: string | null;
  @Field(() => String, { nullable: true }) stageNote!: string | null;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [RevenueRecoverySummaryType]) recoveries!: RevenueRecoverySummaryType[];
}

export const RevenueFinancialExposureConnection = connectionOf(
  RevenueFinancialExposureType,
  'RevenueFinancialExposure',
);

@ObjectType('RevenueRecovery')
export class RevenueRecoveryType {
  @Field(() => ID) id!: string;
  @Field() recoveryRef!: string;
  @Field() periodCode!: string;
  @Field(() => ID) financialExposureId!: string;
  @Field() exposureEntityRef!: string;
  @Field() exposureCategory!: string;
  @Field(() => FinancialExposureStage) exposureStage!: FinancialExposureStage;
  @Field(() => Decimal) exposureDeduplicatedZar!: string;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) accountHolderMasked!: string | null;
  @Field(() => RevenueRecoveryStatus) status!: RevenueRecoveryStatus;
  @Field(() => Decimal) confirmedBillingErrorZar!: string;
  @Field(() => Decimal) authorisedCorrectionZar!: string;
  @Field(() => Decimal) verifiedAdjustmentZar!: string;
  @Field(() => Decimal) confirmedRecoverableAmountZar!: string;
  @Field(() => Decimal) actualRecoveredAmountZar!: string;
  @Field() erpAdjustmentRef!: string;
  @Field() evidenceSummary!: string;
  @Field() recordedBy!: string;
  @Field() recordedAt!: Date;
  @Field(() => String, { nullable: true }) verifiedBy!: string | null;
  @Field(() => Date, { nullable: true }) verifiedAt!: Date | null;
  @Field(() => String, { nullable: true }) verificationNote!: string | null;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenueRecoveryConnection = connectionOf(RevenueRecoveryType, 'RevenueRecovery');

@ObjectType('RevenueReportJob')
export class RevenueReportJobType {
  @Field(() => ID) id!: string;
  @Field() dataset!: string;
  @Field(() => ExportFormat) format!: ExportFormat;
  @Field(() => ExportJobStatus) status!: ExportJobStatus;
  @Field() requestedBy!: string;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => Int, { nullable: true }) rowCount!: number | null;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field(() => String, { nullable: true }) downloadPath!: string | null;
  @Field() createdAt!: Date;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
}

export const RevenueReportJobConnection = connectionOf(RevenueReportJobType, 'RevenueReportJob');

@ObjectType('RevenueAssuranceRunResult')
export class RevenueAssuranceRunResultType {
  @Field(() => RevenueAssessmentType) assessment!: RevenueAssessmentType;
  @Field(() => Int) exposuresPersisted!: number;
  @Field(() => Int) exceptionsCreated!: number;
  @Field(() => Int) exceptionsDeduplicated!: number;
}

// ---------------------------------------------------------------------------
// ArgsTypes & InputTypes (every property validated via class-validator)
// ---------------------------------------------------------------------------

@ArgsType()
export class RevenueControlTowerArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;
}

@ArgsType()
export class RevenueAssessmentsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;
}

@ArgsType()
export class RevenueExposuresArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => FinancialExposureStage, { nullable: true })
  @IsOptional()
  @IsEnum(FinancialExposureStage)
  stage?: FinancialExposureStage | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  primaryOnly = false;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string | null;
}

@ArgsType()
export class RevenueRecoveriesArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => RevenueRecoveryStatus, { nullable: true })
  @IsOptional()
  @IsEnum(RevenueRecoveryStatus)
  status?: RevenueRecoveryStatus | null;
}

@ArgsType()
export class RevenueReportsArgs extends PageArgs {
  @Field(() => ExportJobStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ExportJobStatus)
  status?: ExportJobStatus | null;
}

@InputType()
export class RunRevenueAssuranceAssessmentInput {
  @Field()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  raiseExceptions = true;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36)
  prolongedEstimateThreshold?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  tariffVarianceToleranceZar?: string | null;
}

@InputType()
export class AdvanceRevenueExposureStageInput {
  @Field(() => ID)
  @IsUUID()
  exposureId!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => FinancialExposureStage)
  @IsEnum(FinancialExposureStage)
  targetStage!: FinancialExposureStage;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  erpCorrectionRef?: string | null;
}

@InputType()
export class RecordRevenueRecoveryInput {
  @Field(() => ID)
  @IsUUID()
  financialExposureId!: string;

  @Field(() => String)
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  confirmedBillingErrorZar!: string;

  @Field(() => String)
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  authorisedCorrectionZar!: string;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  erpAdjustmentRef!: string;

  @Field()
  @IsString()
  @MinLength(8)
  @MaxLength(1000)
  evidenceSummary!: string;
}

@InputType()
export class VerifyRevenueRecoveryInput {
  @Field(() => ID)
  @IsUUID()
  recoveryId!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => String)
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  verifiedAdjustmentZar!: string;

  @Field(() => String)
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  confirmedRecoverableAmountZar!: string;

  @Field(() => String)
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  actualRecoveredAmountZar!: string;

  @Field()
  @IsString()
  @MinLength(8)
  @MaxLength(1000)
  verificationNote!: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  reject = false;
}

@InputType()
export class RequestRevenueReportInput {
  @Field(() => RevenueReportDataset)
  @IsEnum(RevenueReportDataset)
  dataset!: RevenueReportDataset;

  @Field(() => ExportFormat)
  @IsEnum(ExportFormat)
  format!: ExportFormat;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;
}
