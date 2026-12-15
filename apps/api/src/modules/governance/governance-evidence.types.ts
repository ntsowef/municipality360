import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  EvidenceCategory,
  EvidenceItemStatus,
  EvidenceReferenceEntityType,
  EvidenceVerificationStatus,
  GovernanceReportSnapshotType,
  PortfolioCompletenessStatus,
  ReportSnapshotApprovalStatus,
  VerificationTier,
} from '@m360/database';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
} from 'class-validator';
import { Decimal } from 'decimal.js';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(EvidenceCategory, {
  name: 'GovernanceEvidenceCategory',
  description: 'Supported Portfolio of Evidence artifact categories (Phase 5 §13).',
});

registerEnumType(EvidenceItemStatus, {
  name: 'GovernanceEvidenceItemStatus',
  description: 'Review adequacy status of a versioned evidence item.',
});

registerEnumType(PortfolioCompletenessStatus, {
  name: 'GovernancePortfolioCompletenessStatus',
  description: 'Portfolio completeness explicitly distinguishing missing evidence from inadequate evidence.',
});

registerEnumType(EvidenceReferenceEntityType, {
  name: 'GovernanceEvidenceReferenceEntityType',
  description: 'Target operational, financial, or calculation entity referenced by an evidence item.',
});

registerEnumType(VerificationTier, {
  name: 'GovernanceVerificationTier',
  description:
    'Distinguishes management review, internal review, and external readiness (never claims official AGSA/Treasury certification per AGENTS.md C10).',
});

registerEnumType(EvidenceVerificationStatus, {
  name: 'GovernanceEvidenceVerificationStatus',
  description: 'Outcome status of an independent evidence verification and performance reconciliation run.',
});

registerEnumType(GovernanceReportSnapshotType, {
  name: 'GovernanceReportSnapshotType',
  description: 'Category of an immutable versioned governance performance report snapshot.',
});

registerEnumType(ReportSnapshotApprovalStatus, {
  name: 'GovernanceReportSnapshotApprovalStatus',
  description: 'Approval lifecycle status of a GovernanceReportSnapshot.',
});

@ObjectType('GovernanceEvidenceDocumentSummary')
export class EvidenceDocumentSummaryType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  filename!: string;

  @Field(() => String)
  contentType!: string;

  @Field(() => Int)
  byteSize!: number;

  @Field(() => String)
  sha256!: string;
}

@ObjectType('GovernanceEvidenceReference')
export class EvidenceReferenceType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  evidenceItemId!: string;

  @Field(() => EvidenceReferenceEntityType)
  targetEntityType!: EvidenceReferenceEntityType;

  @Field(() => String)
  targetEntityId!: string;

  @Field(() => String)
  sourceSystemCode!: string;

  @Field(() => String)
  sourceRecordRef!: string;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => String, { nullable: true })
  notes!: string | null;

  @Field(() => String)
  referenceSha256!: string;

  @Field(() => String)
  createdBy!: string;

  @Field(() => Boolean)
  isSynthetic!: boolean;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('GovernanceEvidenceItem')
export class EvidenceItemType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  portfolioId!: string;

  @Field(() => String)
  itemRef!: string;

  @Field(() => EvidenceCategory)
  category!: EvidenceCategory;

  @Field(() => String)
  title!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => ID, { nullable: true })
  documentId!: string | null;

  @Field(() => EvidenceDocumentSummaryType, { nullable: true })
  document!: EvidenceDocumentSummaryType | null;

  @Field(() => String)
  sourceSystemCode!: string;

  @Field(() => String)
  sourceRecordRef!: string;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => String)
  checksumSha256!: string;

  @Field(() => Int)
  versionNumber!: number;

  @Field(() => ID, { nullable: true })
  supersedesItemId!: string | null;

  @Field(() => EvidenceItemStatus)
  verificationStatus!: EvidenceItemStatus;

  @Field(() => String, { nullable: true })
  verificationComment!: string | null;

  @Field(() => String)
  uploadedBy!: string;

  @Field(() => Date)
  uploadedAt!: Date;

  @Field(() => String, { nullable: true })
  verifiedBy!: string | null;

  @Field(() => Date, { nullable: true })
  verifiedAt!: Date | null;

  @Field(() => Boolean)
  isSynthetic!: boolean;

  @Field(() => [EvidenceReferenceType])
  references!: EvidenceReferenceType[];
}

@ObjectType('GovernanceVerificationFinding')
export class GovernanceVerificationFindingType {
  @Field(() => String)
  code!: string;

  @Field(() => String)
  severity!: string;

  @Field(() => Boolean)
  indicatorOnly!: boolean;

  @Field(() => String)
  title!: string;

  @Field(() => String)
  detail!: string;

  @Field(() => [String])
  affectedRefs!: string[];
}

@ObjectType('GovernanceLinkedExceptionSummary')
export class LinkedExceptionSummaryType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  exceptionRef!: string;

  @Field(() => String)
  status!: string;

  @Field(() => String)
  severity!: string;

  @Field(() => Int)
  recurrenceCount!: number;
}

@ObjectType('GovernanceEvidenceVerification')
export class EvidenceVerificationType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  verificationRef!: string;

  @Field(() => ID)
  portfolioId!: string;

  @Field(() => String)
  portfolioRef!: string;

  @Field(() => ID)
  indicatorResultId!: string;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => VerificationTier)
  verificationTier!: VerificationTier;

  @Field(() => EvidenceVerificationStatus)
  verificationStatus!: EvidenceVerificationStatus;

  @Field(() => PortfolioCompletenessStatus)
  completenessStatus!: PortfolioCompletenessStatus;

  @Field(() => Decimal, { nullable: true })
  reportedValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  calculatedValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  varianceValue!: Decimal | null;

  @Field(() => Int)
  findingsCount!: number;

  @Field(() => [GovernanceVerificationFindingType])
  findings!: GovernanceVerificationFindingType[];

  @Field(() => String)
  reviewerNotes!: string;

  @Field(() => String)
  nonEndorsementNotice!: string;

  @Field(() => ID, { nullable: true })
  exceptionId!: string | null;

  @Field(() => LinkedExceptionSummaryType, { nullable: true })
  exception!: LinkedExceptionSummaryType | null;

  @Field(() => String, { nullable: true })
  submittedByRef!: string | null;

  @Field(() => String)
  verifiedBy!: string;

  @Field(() => Date)
  verifiedAt!: Date;

  @Field(() => String)
  verificationSha256!: string;

  @Field(() => Boolean)
  isSynthetic!: boolean;
}

@ObjectType('GovernanceEvidencePortfolio')
export class EvidencePortfolioType {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  portfolioRef!: string;

  @Field(() => ID)
  indicatorResultId!: string;

  @Field(() => ID, { nullable: true })
  performanceSubmissionId!: string | null;

  @Field(() => String)
  indicatorCode!: string;

  @Field(() => String)
  indicatorName!: string;

  @Field(() => String)
  responsibleDepartment!: string;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => String)
  planCode!: string;

  @Field(() => Int)
  planVersionNumber!: number;

  @Field(() => String)
  title!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => [EvidenceCategory])
  requiredCategories!: EvidenceCategory[];

  @Field(() => Int)
  minimumItemCount!: number;

  @Field(() => PortfolioCompletenessStatus)
  completenessStatus!: PortfolioCompletenessStatus;

  @Field(() => String, { nullable: true })
  completenessSummary!: string | null;

  @Field(() => String)
  createdBy!: string;

  @Field(() => Boolean)
  isSynthetic!: boolean;

  @Field(() => Int)
  version!: number;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;

  @Field(() => [EvidenceItemType])
  items!: EvidenceItemType[];

  @Field(() => [EvidenceVerificationType])
  verifications!: EvidenceVerificationType[];
}

@ObjectType('GovernanceReconcileEvidenceResult')
export class ReconcileEvidenceResultType {
  @Field(() => EvidenceVerificationType)
  verification!: EvidenceVerificationType;

  @Field(() => String)
  exceptionOutcome!: string;
}

@ObjectType('GovernanceReportSnapshot')
export class GovernanceReportSnapshotTypeObj {
  @Field(() => ID)
  id!: string;

  @Field(() => String)
  snapshotCode!: string;

  @Field(() => GovernanceReportSnapshotType)
  snapshotType!: GovernanceReportSnapshotType;

  @Field(() => String)
  title!: string;

  @Field(() => ID)
  performancePlanVersionId!: string;

  @Field(() => String)
  planCode!: string;

  @Field(() => Int)
  planVersionNumber!: number;

  @Field(() => String)
  reportingPeriodCode!: string;

  @Field(() => Int)
  financialYearEnd!: number;

  @Field(() => Int)
  versionNumber!: number;

  @Field(() => ReportSnapshotApprovalStatus)
  approvalStatus!: ReportSnapshotApprovalStatus;

  @Field(() => String)
  payloadJson!: string;

  @Field(() => String)
  sourceReferencesJson!: string;

  @Field(() => String)
  payloadSha256!: string;

  @Field(() => String, { nullable: true })
  notes!: string | null;

  @Field(() => String, { nullable: true })
  approvalNotes!: string | null;

  @Field(() => String)
  generatedBy!: string;

  @Field(() => Date)
  generatedAt!: Date;

  @Field(() => String, { nullable: true })
  approvedBy!: string | null;

  @Field(() => Date, { nullable: true })
  approvedAt!: Date | null;

  @Field(() => Boolean)
  isDemonstrationSnapshot!: boolean;

  @Field(() => Boolean)
  isSynthetic!: boolean;
}

@ObjectType('GovernanceSprint4SyntheticImportResult')
export class GovernanceSprint4SyntheticImportResultType {
  @Field(() => String)
  metroCode!: string;

  @Field(() => Int)
  portfoliosImported!: number;

  @Field(() => Int)
  itemsImported!: number;

  @Field(() => Int)
  referencesImported!: number;

  @Field(() => Int)
  verificationsRecorded!: number;

  @Field(() => Int)
  exceptionsRaisedOrLinked!: number;

  @Field(() => Int)
  reportSnapshotsImported!: number;
}

export const EvidencePortfolioConnection = connectionOf(EvidencePortfolioType, 'GovernanceEvidencePortfolio');

export const EvidenceVerificationConnection = connectionOf(
  EvidenceVerificationType,
  'GovernanceEvidenceVerification',
);

export const GovernanceReportSnapshotConnection = connectionOf(
  GovernanceReportSnapshotTypeObj,
  'GovernanceReportSnapshot',
);

@ArgsType()
export class EvidencePortfoliosArgs extends PageArgs {
  @Field(() => PortfolioCompletenessStatus, { nullable: true })
  @IsOptional()
  @IsEnum(PortfolioCompletenessStatus)
  completenessStatus?: PortfolioCompletenessStatus;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorResultId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  reportingPeriodCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

@ArgsType()
export class EvidenceVerificationResultsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  portfolioId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  indicatorResultId?: string;

  @Field(() => EvidenceVerificationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(EvidenceVerificationStatus)
  verificationStatus?: EvidenceVerificationStatus;

  @Field(() => VerificationTier, { nullable: true })
  @IsOptional()
  @IsEnum(VerificationTier)
  verificationTier?: VerificationTier;
}

@ArgsType()
export class GovernanceReportSnapshotsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  performancePlanVersionId?: string;

  @Field(() => GovernanceReportSnapshotType, { nullable: true })
  @IsOptional()
  @IsEnum(GovernanceReportSnapshotType)
  snapshotType?: GovernanceReportSnapshotType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  reportingPeriodCode?: string;

  @Field(() => ReportSnapshotApprovalStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ReportSnapshotApprovalStatus)
  approvalStatus?: ReportSnapshotApprovalStatus;
}

@InputType()
export class CreateEvidencePortfolioGqlInput {
  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  portfolioRef!: string;

  @Field(() => ID)
  @IsUUID()
  indicatorResultId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  performanceSubmissionId?: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  title!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Field(() => [EvidenceCategory])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @IsEnum(EvidenceCategory, { each: true })
  requiredCategories!: EvidenceCategory[];

  @Field(() => Int, { defaultValue: 1 })
  @IsInt()
  @Min(1)
  @Max(50)
  minimumItemCount = 1;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class RegisterEvidenceGqlInput {
  @Field(() => ID)
  @IsUUID()
  portfolioId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  itemRef!: string;

  @Field(() => EvidenceCategory)
  @IsEnum(EvidenceCategory)
  category!: EvidenceCategory;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  title!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  documentId?: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  sourceSystemCode!: string;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  sourceRecordRef!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode!: string;

  @Field(() => String)
  @IsString()
  @Matches(/^[a-fA-F0-9]{64}$/)
  checksumSha256!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  supersedesItemId?: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class AddEvidenceReferenceGqlInput {
  @Field(() => ID)
  @IsUUID()
  evidenceItemId!: string;

  @Field(() => EvidenceReferenceEntityType)
  @IsEnum(EvidenceReferenceEntityType)
  targetEntityType!: EvidenceReferenceEntityType;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  targetEntityId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  sourceSystemCode!: string;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  sourceRecordRef!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class VerifyEvidenceGqlInput {
  @Field(() => ID)
  @IsUUID()
  evidenceItemId!: string;

  @Field(() => EvidenceItemStatus)
  @IsEnum(EvidenceItemStatus)
  verificationStatus!: EvidenceItemStatus;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  verificationComment!: string;
}

@InputType()
export class ReconcilePerformanceEvidenceGqlInput {
  @Field(() => ID)
  @IsUUID()
  portfolioId!: string;

  @Field(() => VerificationTier, { defaultValue: VerificationTier.internal_review })
  @IsEnum(VerificationTier)
  verificationTier: VerificationTier = VerificationTier.internal_review;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  reportedValueOverride?: string;

  @Field(() => String, { defaultValue: '0.0001' })
  @IsString()
  @MaxLength(24)
  numericTolerance = '0.0001';

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  approvedExclusionRef?: string;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  reviewerNotes!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsBoolean()
  raiseExceptionIfFindings = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class CaptureGovernanceReportSnapshotGqlInput {
  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  snapshotCode!: string;

  @Field(() => GovernanceReportSnapshotType)
  @IsEnum(GovernanceReportSnapshotType)
  snapshotType!: GovernanceReportSnapshotType;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  title!: string;

  @Field(() => ID)
  @IsUUID()
  performancePlanVersionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(24)
  reportingPeriodCode!: string;

  @Field(() => Int)
  @IsInt()
  @Min(2000)
  @Max(2100)
  financialYearEnd!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsBoolean()
  isDemonstrationSnapshot = true;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class ApproveGovernanceReportSnapshotGqlInput {
  @Field(() => ID)
  @IsUUID()
  snapshotId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  approvalNotes!: string;
}

@InputType()
export class ImportSyntheticGovernanceSprint4GqlInput {
  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(10)
  metroCode!: string;
}
