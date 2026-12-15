import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  ExceptionCategory,
  ExceptionPriority,
  ExceptionStatus,
  ExceptionVerificationStatus,
  RuleFactType,
  RuleSeverity,
  RuleVersionStatus,
} from '@m360/database';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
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

registerEnumType(RuleFactType, {
  name: 'RuleFactType',
  description: 'Operational fact domain evaluated by a declarative M360 Connect business rule.',
});
registerEnumType(RuleSeverity, {
  name: 'RuleSeverity',
  description: 'Severity level assigned to a business rule or raised exception indicator.',
});
registerEnumType(RuleVersionStatus, {
  name: 'RuleVersionStatus',
  description: 'Lifecycle status of an immutable declarative business rule version.',
});
registerEnumType(ExceptionCategory, {
  name: 'ExceptionCategory',
  description: 'Operational assurance category of a raised exception.',
});
registerEnumType(ExceptionStatus, {
  name: 'ExceptionStatus',
  description: 'Backend-enforced Exception Management lifecycle state (Phase 3 §17).',
});
registerEnumType(ExceptionPriority, {
  name: 'ExceptionPriority',
  description: 'Investigation priority of an operational exception.',
});
registerEnumType(ExceptionVerificationStatus, {
  name: 'ExceptionVerificationStatus',
  description: 'Independent verification status for an exception resolution.',
});

// ===========================================================================
// Business Rules Object Types
// ===========================================================================

@ObjectType('RuleVersion')
export class RuleVersionType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  businessRuleId!: string;

  @Field(() => Int)
  versionNumber!: number;

  @Field(() => GraphQLJSON)
  ruleConfigJson!: unknown;

  @Field()
  ruleConfigSha256!: string;

  @Field(() => RuleVersionStatus)
  status!: RuleVersionStatus;

  @Field(() => Date)
  effectiveFrom!: Date;

  @Field(() => Date, { nullable: true })
  effectiveTo!: Date | null;

  @Field()
  createdBy!: string;

  @Field(() => String, { nullable: true })
  publishedBy!: string | null;

  @Field(() => Date, { nullable: true })
  publishedAt!: Date | null;

  @Field(() => Date)
  createdAt!: Date;
}

export const RuleVersionConnection = connectionOf(RuleVersionType, 'RuleVersion');

@ObjectType('BusinessRule')
export class BusinessRuleType {
  @Field(() => ID)
  id!: string;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => RuleFactType)
  targetFactType!: RuleFactType;

  @Field(() => RuleSeverity)
  severity!: RuleSeverity;

  @Field(() => Int)
  priority!: number;

  @Field(() => String, { nullable: true })
  departmentScope!: string | null;

  @Field(() => String, { nullable: true })
  scheduleCron!: string | null;

  @Field(() => Int)
  suppressionWindowMinutes!: number;

  @Field(() => ID, { nullable: true })
  activeVersionId!: string | null;

  @Field()
  isActive!: boolean;

  @Field()
  isSystemDefault!: boolean;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  version!: number;

  @Field(() => [RuleVersionType])
  versions!: RuleVersionType[];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

export const BusinessRuleConnection = connectionOf(BusinessRuleType, 'BusinessRule');

@ObjectType('RuleSimulationResultItem')
export class RuleSimulationResultItemType {
  @Field(() => ID)
  id!: string;

  @Field(() => RuleFactType)
  factType!: RuleFactType;

  @Field()
  entityExternalRef!: string;

  @Field()
  triggered!: boolean;

  @Field(() => String, { nullable: true })
  skippedReason!: string | null;

  @Field(() => String, { nullable: true })
  fingerprintSha256!: string | null;

  @Field(() => GraphQLJSON)
  predicateTracesJson!: unknown;

  @Field(() => GraphQLJSON)
  factSnapshotJson!: unknown;
}

@ObjectType('RuleSimulation')
export class RuleSimulationType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  businessRuleId!: string;

  @Field(() => ID)
  ruleVersionId!: string;

  @Field(() => Int)
  totalFactsEvaluated!: number;

  @Field(() => Int)
  triggeredCount!: number;

  @Field(() => Int)
  deduplicatedExceptionCount!: number;

  @Field(() => Int)
  skippedByScopeCount!: number;

  @Field(() => Int)
  durationMs!: number;

  @Field()
  simulatedBy!: string;

  @Field(() => Date)
  simulatedAt!: Date;

  @Field()
  isSynthetic!: boolean;

  @Field(() => [RuleSimulationResultItemType])
  results!: RuleSimulationResultItemType[];
}

export const RuleSimulationConnection = connectionOf(RuleSimulationType, 'RuleSimulation');

@ObjectType('RuleEvaluationTriggerResult')
export class RuleEvaluationTriggerResultType {
  @Field()
  queued!: boolean;

  @Field(() => ID)
  outboxEventId!: string;

  @Field()
  message!: string;
}

// ===========================================================================
// Exception Management Object Types
// ===========================================================================

@ObjectType('ExceptionAssignment')
export class ExceptionAssignmentType {
  @Field(() => ID)
  id!: string;

  @Field()
  assignedTo!: string;

  @Field()
  assignedBy!: string;

  @Field(() => String, { nullable: true })
  assignmentGroup!: string | null;

  @Field(() => String, { nullable: true })
  previousAssignee!: string | null;

  @Field(() => String, { nullable: true })
  assignmentReason!: string | null;

  @Field(() => Date)
  assignedAt!: Date;
}

@ObjectType('ExceptionComment')
export class ExceptionCommentType {
  @Field(() => ID)
  id!: string;

  @Field()
  authorSubject!: string;

  @Field()
  commentType!: string;

  @Field()
  body!: string;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('ExceptionResolution')
export class ExceptionResolutionType {
  @Field(() => ID)
  id!: string;

  @Field()
  resolutionReason!: string;

  @Field()
  correctiveAction!: string;

  @Field(() => [String])
  evidenceRefs!: string[];

  @Field()
  resolvedBy!: string;

  @Field(() => Date)
  resolvedAt!: Date;

  @Field(() => ExceptionVerificationStatus)
  verificationStatus!: ExceptionVerificationStatus;

  @Field(() => String, { nullable: true })
  verifiedBy!: string | null;

  @Field(() => Date, { nullable: true })
  verifiedAt!: Date | null;

  @Field(() => String, { nullable: true })
  verificationNote!: string | null;
}

@ObjectType('ExceptionEvidence')
export class ExceptionEvidenceType {
  @Field(() => ID)
  id!: string;

  @Field()
  evidenceType!: string;

  @Field()
  title!: string;

  @Field(() => String, { nullable: true })
  storageKey!: string | null;

  @Field(() => String, { nullable: true })
  sha256!: string | null;

  @Field(() => GraphQLJSON)
  metadataJson!: unknown;

  @Field()
  attachedBy!: string;

  @Field(() => Date)
  attachedAt!: Date;
}

@ObjectType('ExceptionStatusHistoryEntry')
export class ExceptionStatusHistoryEntryType {
  @Field(() => ID)
  id!: string;

  @Field(() => ExceptionStatus, { nullable: true })
  fromStatus!: ExceptionStatus | null;

  @Field(() => ExceptionStatus)
  toStatus!: ExceptionStatus;

  @Field()
  changedBy!: string;

  @Field(() => String, { nullable: true })
  reason!: string | null;

  @Field(() => Date)
  changedAt!: Date;
}

@ObjectType('OperationalException')
export class OperationalExceptionType {
  @Field(() => ID)
  id!: string;

  @Field()
  exceptionRef!: string;

  @Field()
  fingerprintSha256!: string;

  @Field(() => String, { nullable: true })
  municipalEntity!: string | null;

  @Field(() => String, { nullable: true })
  department!: string | null;

  @Field(() => ExceptionCategory)
  category!: ExceptionCategory;

  @Field(() => RuleSeverity)
  severity!: RuleSeverity;

  @Field(() => ExceptionPriority)
  priority!: ExceptionPriority;

  @Field(() => ExceptionStatus)
  status!: ExceptionStatus;

  @Field(() => [String])
  sourceSystems!: string[];

  @Field(() => [String])
  relatedRecordRefs!: string[];

  @Field(() => ID, { nullable: true })
  reconciliationResultId!: string | null;

  @Field(() => ID)
  businessRuleId!: string;

  @Field(() => ID)
  ruleVersionId!: string;

  @Field()
  ruleCode!: string;

  @Field()
  title!: string;

  @Field()
  summary!: string;

  @Field(() => String, { nullable: true })
  assignedTo!: string | null;

  @Field(() => String, { nullable: true })
  assignmentGroup!: string | null;

  @Field(() => Date, { nullable: true })
  investigationDeadlineAt!: Date | null;

  @Field()
  requireIndependentVerification!: boolean;

  @Field(() => ExceptionVerificationStatus)
  verificationStatus!: ExceptionVerificationStatus;

  @Field(() => Int)
  recurrenceCount!: number;

  @Field(() => Date)
  detectedAt!: Date;

  @Field(() => Date)
  lastDetectedAt!: Date;

  @Field(() => Date, { nullable: true })
  resolvedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  verifiedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  closedAt!: Date | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  version!: number;

  @Field(() => [ExceptionAssignmentType])
  assignments!: ExceptionAssignmentType[];

  @Field(() => [ExceptionCommentType])
  comments!: ExceptionCommentType[];

  @Field(() => [ExceptionResolutionType])
  resolutions!: ExceptionResolutionType[];

  @Field(() => [ExceptionEvidenceType])
  evidence!: ExceptionEvidenceType[];

  @Field(() => [ExceptionStatusHistoryEntryType])
  statusHistory!: ExceptionStatusHistoryEntryType[];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

export const OperationalExceptionConnection = connectionOf(OperationalExceptionType, 'OperationalException');

@ObjectType('ExceptionSummary')
export class ExceptionSummaryType {
  @Field(() => Int)
  totalCount!: number;

  @Field(() => Int)
  openCount!: number;

  @Field(() => Int)
  criticalCount!: number;

  @Field(() => Int)
  highCount!: number;

  @Field(() => Int)
  overdueCount!: number;

  @Field(() => Int)
  awaitingVerificationCount!: number;

  @Field(() => Int)
  resolvedCount!: number;

  @Field(() => Int)
  closedCount!: number;

  @Field(() => Int)
  falsePositiveCount!: number;

  @Field(() => Int)
  ageingUnder24h!: number;

  @Field(() => Int)
  ageing24To72h!: number;

  @Field(() => Int)
  ageing3To7d!: number;

  @Field(() => Int)
  ageingOver7d!: number;
}

// ===========================================================================
// Query Args & Mutation Inputs
// ===========================================================================

@ArgsType()
export class BusinessRulesArgs extends PageArgs {
  @Field(() => RuleFactType, { nullable: true })
  @IsOptional()
  @IsEnum(RuleFactType)
  targetFactType?: RuleFactType;

  @Field(() => RuleSeverity, { nullable: true })
  @IsOptional()
  @IsEnum(RuleSeverity)
  severity?: RuleSeverity;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ArgsType()
export class RuleVersionsArgs extends PageArgs {
  @Field(() => ID)
  @IsUUID()
  businessRuleId!: string;

  @Field(() => RuleVersionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(RuleVersionStatus)
  status?: RuleVersionStatus;
}

@ArgsType()
export class RuleSimulationResultsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  businessRuleId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  ruleVersionId?: string;
}

@ArgsType()
export class ExceptionsArgs extends PageArgs {
  @Field(() => ExceptionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ExceptionStatus)
  status?: ExceptionStatus;

  @Field(() => RuleSeverity, { nullable: true })
  @IsOptional()
  @IsEnum(RuleSeverity)
  severity?: RuleSeverity;

  @Field(() => ExceptionCategory, { nullable: true })
  @IsOptional()
  @IsEnum(ExceptionCategory)
  category?: ExceptionCategory;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  assignedTo?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

@InputType()
export class CreateBusinessRuleInput {
  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/, {
    message: 'code must be alphanumeric with hyphens or underscores',
  })
  code!: string;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Field(() => GraphQLJSON, {
    description: 'Closed-grammar declarative BusinessRuleConfig JSON validated by @m360/rules-engine.',
  })
  @IsObject()
  ruleConfigJson!: Record<string, unknown>;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  scheduleCron?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  effectiveFromIso?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  effectiveToIso?: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  publishImmediately?: boolean;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class SimulateBusinessRuleInput {
  @Field(() => ID)
  @IsUUID()
  ruleVersionId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  reconciliationRunId?: string;

  @Field(() => Int, { defaultValue: 200 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  maxFacts?: number;
}

@InputType()
export class PublishBusinessRuleInput {
  @Field(() => ID)
  @IsUUID()
  ruleVersionId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  effectiveFromIso?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  effectiveToIso?: string;
}

@InputType()
export class EvaluateBusinessRulesInput {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  reconciliationRunId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  businessRuleId?: string;
}

@InputType()
export class AssignExceptionInput {
  @Field(() => ID)
  @IsUUID()
  exceptionId!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  assignedTo!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  assignmentGroup?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

@InputType()
export class AddInvestigationNoteInput {
  @Field(() => ID)
  @IsUUID()
  exceptionId!: string;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  note!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  moveToUnderInvestigation?: boolean;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  moveToActionRequired?: boolean;
}

@InputType()
export class ResolveExceptionInput {
  @Field(() => ID)
  @IsUUID()
  exceptionId!: string;

  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  resolutionReason!: string;

  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  correctiveAction!: string;

  @Field(() => [String], { defaultValue: [] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  evidenceRefs?: string[];
}

@InputType()
export class VerifyExceptionInput {
  @Field(() => ID)
  @IsUUID()
  exceptionId!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  approved?: boolean;

  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  verificationNote!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  closeAfterVerification?: boolean;
}

@InputType()
export class ReopenExceptionInput {
  @Field(() => ID)
  @IsUUID()
  exceptionId!: string;

  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  reason!: string;
}

@InputType()
export class ClassifyFalsePositiveInput {
  @Field(() => ID)
  @IsUUID()
  exceptionId!: string;

  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  reason!: string;

  @Field(() => Boolean, {
    defaultValue: false,
    description: 'Set true to mark as dismissed with approval instead of false_positive.',
  })
  @IsOptional()
  @IsBoolean()
  dismissWithApproval?: boolean;
}
