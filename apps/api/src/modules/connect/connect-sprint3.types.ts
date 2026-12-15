import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  CanonicalEntityType,
  MatchCandidateStatus,
  MatchCandidateType as DbMatchCandidateType,
  MatchingStrategy,
  ReconciliationCardinality,
  ReconciliationClassification,
  ReconciliationRunStatus,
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

registerEnumType(ReconciliationCardinality, {
  name: 'ReconciliationCardinality',
  description: 'Cardinality relationship between reconciled source and destination entities.',
});
registerEnumType(MatchingStrategy, {
  name: 'MatchingStrategy',
  description: 'Primary matching strategy executed by a ReconciliationDefinition.',
});
registerEnumType(ReconciliationRunStatus, {
  name: 'ReconciliationRunStatus',
  description: 'Lifecycle execution state of a cross-system reconciliation run.',
});
registerEnumType(ReconciliationClassification, {
  name: 'ReconciliationClassification',
  description: 'Eleven operational reconciliation outcome classifications (Phase 3 §15).',
});
registerEnumType(DbMatchCandidateType, {
  name: 'MatchCandidateType',
  description: 'Category of a non-destructive match candidate queued for authorised human review.',
});
registerEnumType(MatchCandidateStatus, {
  name: 'MatchCandidateStatus',
  description: 'Review disposition of a fuzzy, duplicate, or repeat-complaint match candidate.',
});

// ===========================================================================
// Object Types (explicit GraphQL contracts; never Prisma models)
// ===========================================================================

@ObjectType('MatchingRuleVersion')
export class MatchingRuleVersionType {
  @Field(() => ID)
  id!: string;

  @Field(() => Int)
  versionNumber!: number;

  @Field(() => GraphQLJSON)
  ruleConfigJson!: unknown;

  @Field()
  ruleConfigSha256!: string;

  @Field(() => Date)
  effectiveFrom!: Date;

  @Field(() => Date, { nullable: true })
  effectiveTo!: Date | null;

  @Field()
  createdBy!: string;

  @Field()
  isActive!: boolean;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('MatchingRule')
export class MatchingRuleType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  reconciliationDefinitionId!: string;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => ID, { nullable: true })
  activeVersionId!: string | null;

  @Field()
  isActive!: boolean;

  @Field(() => Int)
  version!: number;

  @Field(() => [MatchingRuleVersionType])
  versions!: MatchingRuleVersionType[];

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('ReconciliationDefinition')
export class ReconciliationDefinitionType {
  @Field(() => ID)
  id!: string;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field()
  sourceSystemCode!: string;

  @Field()
  sourceSystemName!: string;

  @Field(() => ID)
  destinationSystemId!: string;

  @Field()
  destinationSystemCode!: string;

  @Field()
  destinationSystemName!: string;

  @Field()
  businessDomain!: string;

  @Field(() => CanonicalEntityType)
  sourceEntityType!: CanonicalEntityType;

  @Field(() => CanonicalEntityType)
  destinationEntityType!: CanonicalEntityType;

  @Field(() => ReconciliationCardinality)
  cardinality!: ReconciliationCardinality;

  @Field(() => MatchingStrategy)
  matchingStrategy!: MatchingStrategy;

  @Field(() => [String])
  matchingFields!: string[];

  @Field(() => GraphQLJSON)
  toleranceConfigJson!: unknown;

  @Field(() => Int)
  reconciliationWindowHours!: number;

  @Field(() => Int)
  syncGracePeriodMinutes!: number;

  @Field()
  requireDestinationSyncComplete!: boolean;

  @Field(() => String, { nullable: true })
  scheduleCron!: string | null;

  @Field(() => GraphQLJSON)
  exceptionPolicyJson!: unknown;

  @Field()
  isActive!: boolean;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  version!: number;

  @Field(() => [MatchingRuleType])
  matchingRules!: MatchingRuleType[];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

export const ReconciliationDefinitionConnection = connectionOf(
  ReconciliationDefinitionType,
  'ReconciliationDefinition',
);

@ObjectType('ReconciliationRun')
export class ReconciliationRunType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  reconciliationDefinitionId!: string;

  @Field(() => ID)
  matchingRuleVersionId!: string;

  @Field()
  idempotencyKey!: string;

  @Field(() => ReconciliationRunStatus)
  status!: ReconciliationRunStatus;

  @Field(() => Date)
  windowStartAt!: Date;

  @Field(() => Date)
  windowEndAt!: Date;

  @Field()
  destinationSyncComplete!: boolean;

  @Field(() => Int)
  sourceRecordCount!: number;

  @Field(() => Int)
  destinationRecordCount!: number;

  @Field(() => Int)
  matchedCount!: number;

  @Field(() => Int)
  partiallyMatchedCount!: number;

  @Field(() => Int)
  unmatchedCount!: number;

  @Field(() => Int)
  pendingSyncCount!: number;

  @Field(() => Int)
  potentialDuplicateCount!: number;

  @Field(() => Int)
  confirmedDuplicateCount!: number;

  @Field(() => Int)
  statusMismatchCount!: number;

  @Field(() => Int)
  staleTransactionCount!: number;

  @Field(() => Int)
  amountMismatchCount!: number;

  @Field(() => Int)
  insufficientDataCount!: number;

  @Field(() => Int)
  manualReviewCount!: number;

  @Field(() => String, {
    nullable: true,
    description: 'Percentage of reconciled source records matched or partially matched (Decimal string).',
  })
  matchRatePct!: string | null;

  @Field(() => Int, { nullable: true })
  durationMs!: number | null;

  @Field(() => GraphQLJSON, { nullable: true })
  aggregateSummaryJson!: unknown;

  @Field(() => String, { nullable: true })
  errorSummary!: string | null;

  @Field()
  triggeredBy!: string;

  @Field(() => Date, { nullable: true })
  startedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  completedAt!: Date | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  createdAt!: Date;
}

export const ReconciliationRunConnection = connectionOf(ReconciliationRunType, 'ReconciliationRun');

@ObjectType('ReconciliationEvidence')
export class ReconciliationEvidenceType {
  @Field(() => ID)
  id!: string;

  @Field()
  evidenceType!: string;

  @Field(() => GraphQLJSON)
  sourceSnapshotJson!: unknown;

  @Field(() => GraphQLJSON)
  destinationSnapshotJson!: unknown;

  @Field(() => GraphQLJSON)
  comparisonDetailsJson!: unknown;

  @Field(() => Date)
  recordedAt!: Date;
}

@ObjectType('MatchCandidate')
export class MatchCandidateObjectType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  reconciliationRunId!: string;

  @Field(() => ID)
  reconciliationResultId!: string;

  @Field(() => DbMatchCandidateType)
  candidateType!: DbMatchCandidateType;

  @Field(() => MatchCandidateStatus)
  status!: MatchCandidateStatus;

  @Field({ description: 'Confidence score in [0, 1] as exact decimal string.' })
  confidenceScore!: string;

  @Field()
  sourceExternalRef!: string;

  @Field()
  targetExternalRef!: string;

  @Field()
  rationale!: string;

  @Field(() => GraphQLJSON)
  evidenceJson!: unknown;

  @Field(() => String, { nullable: true })
  reviewedBy!: string | null;

  @Field(() => Date, { nullable: true })
  reviewedAt!: Date | null;

  @Field(() => String, { nullable: true })
  reviewNote!: string | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

export const MatchCandidateConnection = connectionOf(MatchCandidateObjectType, 'MatchCandidate');

@ObjectType('ReconciliationResult')
export class ReconciliationResultType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  reconciliationRunId!: string;

  @Field(() => ID)
  reconciliationDefinitionId!: string;

  @Field(() => ID)
  matchingRuleVersionId!: string;

  @Field(() => ReconciliationClassification)
  classification!: ReconciliationClassification;

  @Field(() => String, { nullable: true })
  confidenceScore!: string | null;

  @Field(() => CanonicalEntityType)
  sourceEntityType!: CanonicalEntityType;

  @Field(() => ID, { nullable: true })
  sourceCanonicalId!: string | null;

  @Field()
  sourceExternalRef!: string;

  @Field(() => CanonicalEntityType)
  destinationEntityType!: CanonicalEntityType;

  @Field(() => [String])
  destinationCanonicalIds!: string[];

  @Field(() => [String])
  destinationExternalRefs!: string[];

  @Field(() => String, {
    nullable: true,
    description: 'Monetary variance in ZAR as exact Decimal(18,2) string (never float).',
  })
  amountDelta!: string | null;

  @Field(() => String, { nullable: true })
  geoDistanceMeters!: string | null;

  @Field()
  summaryMessage!: string;

  @Field(() => [ReconciliationEvidenceType])
  evidence!: ReconciliationEvidenceType[];

  @Field(() => [MatchCandidateObjectType])
  candidates!: MatchCandidateObjectType[];

  @Field(() => Date)
  reconciledAt!: Date;

  @Field()
  isSynthetic!: boolean;
}

export const ReconciliationResultConnection = connectionOf(ReconciliationResultType, 'ReconciliationResult');

// ===========================================================================
// Query Args & Mutation Inputs
// ===========================================================================

@ArgsType()
export class ReconciliationDefinitionsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  businessDomain?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ArgsType()
export class ReconciliationRunsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  reconciliationDefinitionId?: string;

  @Field(() => ReconciliationRunStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ReconciliationRunStatus)
  status?: ReconciliationRunStatus;
}

@ArgsType()
export class ReconciliationResultsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  reconciliationRunId?: string;

  @Field(() => ReconciliationClassification, { nullable: true })
  @IsOptional()
  @IsEnum(ReconciliationClassification)
  classification?: ReconciliationClassification;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  sourceExternalRef?: string;
}

@ArgsType()
export class MatchingCandidatesArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  reconciliationRunId?: string;

  @Field(() => MatchCandidateStatus, { nullable: true })
  @IsOptional()
  @IsEnum(MatchCandidateStatus)
  status?: MatchCandidateStatus;

  @Field(() => DbMatchCandidateType, { nullable: true })
  @IsOptional()
  @IsEnum(DbMatchCandidateType)
  candidateType?: DbMatchCandidateType;
}

@InputType()
export class CreateReconciliationDefinitionInput {
  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  @Matches(/^[a-z0-9][a-z0-9_-]{2,79}$/, {
    message: 'code must be lowercase alphanumeric with hyphens or underscores',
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

  @Field(() => ID)
  @IsUUID()
  sourceSystemId!: string;

  @Field(() => ID)
  @IsUUID()
  destinationSystemId!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  businessDomain!: string;

  @Field(() => CanonicalEntityType)
  @IsEnum(CanonicalEntityType)
  sourceEntityType!: CanonicalEntityType;

  @Field(() => CanonicalEntityType)
  @IsEnum(CanonicalEntityType)
  destinationEntityType!: CanonicalEntityType;

  @Field(() => ReconciliationCardinality, { defaultValue: ReconciliationCardinality.one_to_many })
  @IsOptional()
  @IsEnum(ReconciliationCardinality)
  cardinality?: ReconciliationCardinality;

  @Field(() => MatchingStrategy, { defaultValue: MatchingStrategy.exact_id })
  @IsOptional()
  @IsEnum(MatchingStrategy)
  matchingStrategy?: MatchingStrategy;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  matchingFields?: string[];

  @Field(() => GraphQLJSON, {
    nullable: true,
    description: 'Declarative MatchingRuleConfig JSON validated by @m360/reconciliation.',
  })
  @IsOptional()
  @IsObject()
  ruleConfigJson?: Record<string, unknown>;

  @Field(() => Int, { defaultValue: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  reconciliationWindowHours?: number;

  @Field(() => Int, { defaultValue: 60 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(43200)
  syncGracePeriodMinutes?: number;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  requireDestinationSyncComplete?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  scheduleCron?: string;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  @IsObject()
  exceptionPolicyJson?: Record<string, unknown>;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class RunReconciliationInput {
  @Field(() => ID)
  @IsUUID()
  reconciliationDefinitionId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  windowStartIso?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  windowEndIso?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(180)
  idempotencyKey?: string;
}

@InputType()
export class ReviewMatchCandidateInput {
  @Field(() => ID)
  @IsUUID()
  candidateId!: string;

  @Field(() => MatchCandidateStatus)
  @IsEnum(MatchCandidateStatus)
  decision!: MatchCandidateStatus;

  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  reviewNote!: string;
}
