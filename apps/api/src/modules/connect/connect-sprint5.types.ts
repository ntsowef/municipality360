import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  EscalationStatus,
  SlaCategory,
  SlaClockMode,
  SlaClockStatus,
  SlaEventType,
  WorkflowEntityType,
  WorkflowInstanceStatus,
  WorkflowVersionStatus,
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

registerEnumType(WorkflowEntityType, {
  name: 'WorkflowEntityType',
  description: 'Operational entity governed by a versioned state-machine workflow.',
});
registerEnumType(WorkflowVersionStatus, {
  name: 'WorkflowVersionStatus',
  description: 'Lifecycle status of an immutable workflow state-machine version.',
});
registerEnumType(WorkflowInstanceStatus, {
  name: 'WorkflowInstanceStatus',
  description: 'Execution status of a version-pinned workflow instance.',
});
registerEnumType(SlaCategory, {
  name: 'SlaCategory',
  description:
    'Three independent Municipal360 SLA categories: integration processing, exception resolution, and municipal service delivery (Phase 3 §19).',
});
registerEnumType(SlaClockMode, {
  name: 'SlaClockMode',
  description: 'Clock calculation mode: 24x7 calendar hours or South African business hours.',
});
registerEnumType(SlaClockStatus, {
  name: 'SlaClockStatus',
  description: 'Current evaluation state of an SLA clock.',
});
registerEnumType(SlaEventType, {
  name: 'SlaEventType',
  description: 'Append-only SLA lifecycle and escalation audit event type.',
});
registerEnumType(EscalationStatus, {
  name: 'EscalationStatus',
  description: 'Status of a recorded multi-level escalation or outage flood-suppressed event.',
});

// ===========================================================================
// Workflow Engine Object Types
// ===========================================================================

@ObjectType('WorkflowState')
export class WorkflowStateType {
  @Field(() => ID) id!: string;
  @Field(() => String) stateCode!: string;
  @Field(() => String) displayName!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isInitial!: boolean;
  @Field(() => Boolean) isTerminal!: boolean;
  @Field(() => Boolean) slaPause!: boolean;
  @Field(() => Int, { nullable: true }) timeoutHours!: number | null;
  @Field(() => Int) sortOrder!: number;
}

@ObjectType('WorkflowTransition')
export class WorkflowTransitionType {
  @Field(() => ID) id!: string;
  @Field(() => String) actionCode!: string;
  @Field(() => String) displayName!: string;
  @Field(() => String) fromStateCode!: string;
  @Field(() => String) toStateCode!: string;
  @Field(() => [String]) requiredRoles!: string[];
  @Field(() => Boolean) requiresApproval!: boolean;
  @Field(() => Boolean) requiresEvidence!: boolean;
  @Field(() => Boolean) enforceSegregationOfDuties!: boolean;
  @Field(() => [String]) requiredFields!: string[];
  @Field(() => String, { nullable: true }) autoAssignGroup!: string | null;
  @Field(() => String, { nullable: true }) description!: string | null;
}

@ObjectType('WorkflowVersion')
export class WorkflowVersionType {
  @Field(() => ID) id!: string;
  @Field(() => ID) workflowDefinitionId!: string;
  @Field(() => Int) versionNumber!: number;
  @Field(() => WorkflowVersionStatus) status!: WorkflowVersionStatus;
  @Field(() => String) configSha256!: string;
  @Field(() => GraphQLJSON) configJson!: unknown;
  @Field(() => Date) effectiveFrom!: Date;
  @Field(() => Date, { nullable: true }) effectiveTo!: Date | null;
  @Field(() => String, { nullable: true }) publishedBy!: string | null;
  @Field(() => Date, { nullable: true }) publishedAt!: Date | null;
  @Field(() => [WorkflowStateType]) states!: WorkflowStateType[];
  @Field(() => [WorkflowTransitionType]) transitions!: WorkflowTransitionType[];
}

@ObjectType('WorkflowDefinition')
export class WorkflowDefinitionType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => WorkflowEntityType) entityType!: WorkflowEntityType;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
  @Field(() => [WorkflowVersionType]) versions!: WorkflowVersionType[];
}

@ObjectType('WorkflowExecutionHistoryEntry')
export class WorkflowExecutionHistoryEntryType {
  @Field(() => ID) id!: string;
  @Field(() => String, { nullable: true }) fromStateCode!: string | null;
  @Field(() => String) toStateCode!: string;
  @Field(() => String) actionCode!: string;
  @Field(() => String) actorSubject!: string;
  @Field(() => [String]) actorRoles!: string[];
  @Field(() => String, { nullable: true }) approvedBy!: string | null;
  @Field(() => [String]) evidenceRefs!: string[];
  @Field(() => String, { nullable: true }) note!: string | null;
  @Field(() => Date) transitionedAt!: Date;
}

@ObjectType('WorkflowInstance')
export class WorkflowInstanceType {
  @Field(() => ID) id!: string;
  @Field(() => ID) workflowDefinitionId!: string;
  @Field(() => String) workflowCode!: string;
  @Field(() => String) workflowName!: string;
  @Field(() => ID) workflowVersionId!: string;
  @Field(() => Int) pinnedVersionNumber!: number;
  @Field(() => WorkflowEntityType) entityType!: WorkflowEntityType;
  @Field(() => ID) entityId!: string;
  @Field(() => String) entityRef!: string;
  @Field(() => String) currentStateCode!: string;
  @Field(() => WorkflowInstanceStatus) status!: WorkflowInstanceStatus;
  @Field(() => String, { nullable: true }) assignedTo!: string | null;
  @Field(() => String, { nullable: true }) assignmentGroup!: string | null;
  @Field(() => [String]) priorActors!: string[];
  @Field(() => [String]) availableActions!: string[];
  @Field(() => Date) stateEnteredAt!: Date;
  @Field(() => Date, { nullable: true }) stateTimeoutAt!: Date | null;
  @Field(() => String) startedBy!: string;
  @Field(() => Date) startedAt!: Date;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [WorkflowExecutionHistoryEntryType]) history!: WorkflowExecutionHistoryEntryType[];
}

export const WorkflowDefinitionConnection = connectionOf(WorkflowDefinitionType, 'WorkflowDefinition');
export const WorkflowInstanceConnection = connectionOf(WorkflowInstanceType, 'WorkflowInstance');

// ===========================================================================
// SLA & Escalation Object Types
// ===========================================================================

@ObjectType('SLATarget')
export class SlaTargetType {
  @Field(() => ID) id!: string;
  @Field(() => String) severityOrPriority!: string;
  @Field(() => Int) responseTargetMinutes!: number;
  @Field(() => Int) resolutionTargetMinutes!: number;
  @Field(() => Int) warningThresholdPercent!: number;
  @Field(() => Int) syncGracePeriodMinutes!: number;
}

@ObjectType('SLAPolicyVersion')
export class SlaPolicyVersionType {
  @Field(() => ID) id!: string;
  @Field(() => Int) versionNumber!: number;
  @Field(() => SlaClockMode) clockMode!: SlaClockMode;
  @Field(() => GraphQLJSON) calendarConfigJson!: unknown;
  @Field(() => String) policyConfigSha256!: string;
  @Field(() => Date) effectiveFrom!: Date;
  @Field(() => Date, { nullable: true }) effectiveTo!: Date | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => [SlaTargetType]) targets!: SlaTargetType[];
}

@ObjectType('SLAPolicy')
export class SlaPolicyType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => SlaCategory) category!: SlaCategory;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => String, { nullable: true }) serviceCategory!: string | null;
  @Field(() => Boolean, {
    description: 'True when configured as a non-official demonstration target (AGENTS.md C9 / Phase 3 §19).',
  })
  isDemonstrationTarget!: boolean;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Date) updatedAt!: Date;
  @Field(() => [SlaPolicyVersionType]) versions!: SlaPolicyVersionType[];
}

@ObjectType('SLAEvent')
export class SlaEventTypeGql {
  @Field(() => ID) id!: string;
  @Field(() => SlaEventType) eventType!: SlaEventType;
  @Field(() => String) actorSubject!: string;
  @Field(() => String, { nullable: true }) reason!: string | null;
  @Field(() => Date) occurredAt!: Date;
}

@ObjectType('SLAClock')
export class SlaClockType {
  @Field(() => ID) id!: string;
  @Field(() => ID) slaPolicyId!: string;
  @Field(() => String) slaPolicyCode!: string;
  @Field(() => String) slaPolicyName!: string;
  @Field(() => SlaCategory) slaCategory!: SlaCategory;
  @Field(() => String) entityType!: string;
  @Field(() => ID) entityId!: string;
  @Field(() => String) entityRef!: string;
  @Field(() => String) severityOrPriority!: string;
  @Field(() => String) outageGroupKey!: string;
  @Field(() => SlaClockStatus) status!: SlaClockStatus;
  @Field(() => Date) startedAt!: Date;
  @Field(() => Date) responseDueAt!: Date;
  @Field(() => Date) resolutionDueAt!: Date;
  @Field(() => Date, { nullable: true }) respondedAt!: Date | null;
  @Field(() => Date, { nullable: true }) resolvedAt!: Date | null;
  @Field(() => Date, { nullable: true }) pausedAt!: Date | null;
  @Field(() => String, { nullable: true }) pauseReason!: string | null;
  @Field(() => Int) totalPausedMinutes!: number;
  @Field(() => Int) elapsedMinutes!: number;
  @Field(() => String) percentElapsed!: string;
  @Field(() => Date, { nullable: true }) breachedAt!: Date | null;
  @Field(() => Boolean) isDemonstrationTarget!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [SlaEventTypeGql]) events!: SlaEventTypeGql[];
}

@ObjectType('EscalationPolicy')
export class EscalationPolicyType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => SlaCategory) slaCategory!: SlaCategory;
  @Field(() => GraphQLJSON) levelsConfigJson!: unknown;
  @Field(() => Int) cooldownMinutes!: number;
  @Field(() => Int) outageClusterThreshold!: number;
  @Field(() => Int) outageSuppressionWindowMinutes!: number;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('EscalationRecord')
export class EscalationRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ID) escalationPolicyId!: string;
  @Field(() => String) escalationPolicyCode!: string;
  @Field(() => ID, { nullable: true }) slaClockId!: string | null;
  @Field(() => String) entityType!: string;
  @Field(() => ID) entityId!: string;
  @Field(() => String) entityRef!: string;
  @Field(() => Int) level!: number;
  @Field(() => String) triggerType!: string;
  @Field(() => String) targetRole!: string;
  @Field(() => String) targetGroup!: string;
  @Field(() => [String]) channels!: string[];
  @Field(() => String) outageGroupKey!: string;
  @Field(() => Int) outageAggregateCount!: number;
  @Field(() => EscalationStatus) status!: EscalationStatus;
  @Field(() => String) summary!: string;
  @Field(() => ID, { nullable: true }) notificationId!: string | null;
  @Field(() => String, { nullable: true }) acknowledgedBy!: string | null;
  @Field(() => Date, { nullable: true }) acknowledgedAt!: Date | null;
  @Field(() => String, { nullable: true }) acknowledgementNote!: string | null;
  @Field(() => Date) triggeredAt!: Date;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('SlaMonitoringTriggerResult')
export class SlaMonitoringTriggerResultType {
  @Field(() => Boolean) queued!: boolean;
  @Field(() => String) outboxEventId!: string;
  @Field(() => String) correlationId!: string;
  @Field(() => String) message!: string;
}

export const SlaPolicyConnection = connectionOf(SlaPolicyType, 'SLAPolicy');
export const SlaClockConnection = connectionOf(SlaClockType, 'SLAClock');
export const EscalationConnection = connectionOf(EscalationRecordType, 'EscalationRecord');

// ===========================================================================
// Query Args & Mutation Inputs
// ===========================================================================

@ArgsType()
export class WorkflowDefinitionsArgs extends PageArgs {
  @Field(() => WorkflowEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(WorkflowEntityType)
  entityType?: WorkflowEntityType;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ArgsType()
export class WorkflowInstancesArgs extends PageArgs {
  @Field(() => WorkflowEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(WorkflowEntityType)
  entityType?: WorkflowEntityType;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  entityId?: string;

  @Field(() => WorkflowInstanceStatus, { nullable: true })
  @IsOptional()
  @IsEnum(WorkflowInstanceStatus)
  status?: WorkflowInstanceStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  assignedTo?: string;
}

@ArgsType()
export class SlaPoliciesArgs extends PageArgs {
  @Field(() => SlaCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SlaCategory)
  category?: SlaCategory;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ArgsType()
export class SlaClocksArgs extends PageArgs {
  @Field(() => SlaCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SlaCategory)
  slaCategory?: SlaCategory;

  @Field(() => SlaClockStatus, { nullable: true })
  @IsOptional()
  @IsEnum(SlaClockStatus)
  status?: SlaClockStatus;
}

@ArgsType()
export class EscalationHistoryArgs extends PageArgs {
  @Field(() => EscalationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(EscalationStatus)
  status?: EscalationStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  outageGroupKey?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  slaClockId?: string;
}

@InputType()
export class CreateWorkflowDefinitionInput {
  @Field(() => String)
  @IsString()
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/)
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

  @Field(() => WorkflowEntityType)
  @IsEnum(WorkflowEntityType)
  entityType!: WorkflowEntityType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string;

  @Field(() => GraphQLJSON)
  @IsObject()
  configJson!: Record<string, unknown>;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  activateImmediately?: boolean;
}

@InputType()
export class StartWorkflowInstanceInput {
  @Field(() => ID)
  @IsUUID()
  workflowDefinitionId!: string;

  @Field(() => WorkflowEntityType)
  @IsEnum(WorkflowEntityType)
  entityType!: WorkflowEntityType;

  @Field(() => ID)
  @IsUUID()
  entityId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  entityRef!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  assignedTo?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  assignmentGroup?: string;
}

@InputType()
export class ExecuteWorkflowTransitionInput {
  @Field(() => ID)
  @IsUUID()
  workflowInstanceId!: string;

  @Field(() => String)
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,59}$/)
  actionCode!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  expectedVersion!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  assigneeSubject?: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  evidenceRefs?: string[];

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  approvalConfirmed?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  approvedBy?: string;
}

@InputType()
export class ConfigureSlaPolicyInput {
  @Field(() => String)
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/)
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

  @Field(() => SlaCategory)
  @IsEnum(SlaCategory)
  category!: SlaCategory;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceCategory?: string;

  @Field(() => GraphQLJSON)
  @IsObject()
  configJson!: Record<string, unknown>;
}

@InputType()
export class PauseSlaClockInput {
  @Field(() => ID)
  @IsUUID()
  slaClockId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  reason!: string;
}

@InputType()
export class ResumeSlaClockInput {
  @Field(() => ID)
  @IsUUID()
  slaClockId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

@InputType()
export class ConfigureEscalationPolicyInput {
  @Field(() => String)
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/)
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

  @Field(() => SlaCategory)
  @IsEnum(SlaCategory)
  slaCategory!: SlaCategory;

  @Field(() => GraphQLJSON)
  @IsObject()
  configJson!: Record<string, unknown>;
}

@InputType()
export class RunSlaMonitoringInput {
  @Field(() => SlaCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SlaCategory)
  slaCategory?: SlaCategory;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  evaluationTimeIso?: string;
}

@InputType()
export class AcknowledgeEscalationInput {
  @Field(() => ID)
  @IsUUID()
  escalationId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  note!: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  resolve?: boolean;
}
