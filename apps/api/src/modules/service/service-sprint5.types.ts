import { ArgsType, Field, Float, ID, InputType, Int, ObjectType } from '@nestjs/graphql';
import {
  CanonicalPriority,
  EscalationStatus,
  SlaClockMode,
  SlaClockStatus,
  WorkOrderStatus,
} from '@m360/database';
import {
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
} from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

// =============================================================================
// Sprint 5 Output Types
// =============================================================================

@ObjectType('ServiceWorkOrderRecord')
export class ServiceWorkOrderRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) externalWorkOrderRef!: string;
  @Field(() => String) sourceSystemCode!: string;
  @Field(() => String) sourceSystemName!: string;
  @Field(() => ID, { nullable: true }) serviceRequestId!: string | null;
  @Field(() => String, { nullable: true }) serviceRequestRef!: string | null;
  @Field(() => String, { nullable: true }) serviceRequestStatus!: string | null;
  @Field(() => [String]) relatedServiceRequestRefs!: string[];
  @Field(() => String, { nullable: true }) orgUnitCode!: string | null;
  @Field(() => String, { nullable: true }) responsibleDepartment!: string | null;
  @Field(() => String, { nullable: true }) assignedTeamRef!: string | null;
  @Field(() => String) workCategory!: string;
  @Field(() => CanonicalPriority) priority!: CanonicalPriority;
  @Field(() => WorkOrderStatus) normalisedStatus!: WorkOrderStatus;
  @Field(() => String, { nullable: true }) originalSourceStatus!: string | null;
  @Field(() => Date, { nullable: true }) scheduledAt!: Date | null;
  @Field(() => Date, { nullable: true }) startedAt!: Date | null;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
  @Field(() => Date, { nullable: true }) lastSourceEventAt!: Date | null;
  @Field(() => String, { nullable: true }) resolutionSummary!: string | null;
  @Field(() => [String]) completionEvidenceRefs!: string[];
  @Field(() => Int) completionEvidenceCount!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const ServiceWorkOrderRecordConnection = connectionOf(
  ServiceWorkOrderRecordType,
  'ServiceWorkOrderRecord',
);

@ObjectType('ServiceWorkOrderFinding')
export class ServiceWorkOrderFindingType {
  @Field(() => String) findingFingerprint!: string;
  @Field(() => String) findingType!: string;
  @Field(() => String) severity!: string;
  @Field(() => ID, { nullable: true }) serviceRequestId!: string | null;
  @Field(() => String, { nullable: true }) serviceRequestRef!: string | null;
  @Field(() => ID, { nullable: true }) workOrderId!: string | null;
  @Field(() => String, { nullable: true }) workOrderRef!: string | null;
  @Field(() => [String]) relatedWorkOrderRefs!: string[];
  @Field(() => String) summary!: string;
  @Field(() => Boolean) indicatorOnly!: boolean;
  @Field(() => GraphQLJSON) evidence!: Record<string, string | number | boolean | null>;
}

@ObjectType('ServiceWorkOrderReconciliationReport')
export class ServiceWorkOrderReconciliationReportType {
  @Field(() => String) asOf!: string;
  @Field(() => Int) syncGracePeriodMinutes!: number;
  @Field(() => Int) totalRequestsEvaluated!: number;
  @Field(() => Int) totalWorkOrdersEvaluated!: number;
  @Field(() => Int) matchedRequestCount!: number;
  @Field(() => Int) legitimateMultiWorkOrderCount!: number;
  @Field(() => Int) totalFindings!: number;
  @Field(() => Int) missingWorkOrderCount!: number;
  @Field(() => Int) duplicateWorkOrderCount!: number;
  @Field(() => Int) statusInconsistencyCount!: number;
  @Field(() => Int) staleWorkOrderCount!: number;
  @Field(() => Int) orphanWorkOrderCount!: number;
  @Field(() => Int) missingCompletionEvidenceCount!: number;
  @Field(() => Boolean) containsSyntheticData!: boolean;
  @Field(() => [ServiceWorkOrderFindingType]) findings!: ServiceWorkOrderFindingType[];
}

@ObjectType('ServiceBacklogSnapshot')
export class ServiceBacklogSnapshotType {
  @Field(() => ID) id!: string;
  @Field(() => String) snapshotDate!: string;
  @Field(() => String) scopeType!: string;
  @Field(() => String) scopeKey!: string;
  @Field(() => String) scopeLabel!: string;
  @Field(() => ID, { nullable: true }) serviceCategoryId!: string | null;
  @Field(() => Int) totalOpenCount!: number;
  @Field(() => Int) lt24hCount!: number;
  @Field(() => Int) h24To72hCount!: number;
  @Field(() => Int) d3To7dCount!: number;
  @Field(() => Int) d7To30dCount!: number;
  @Field(() => Int) gt30dCount!: number;
  @Field(() => Int) missingWorkOrderCount!: number;
  @Field(() => Int) overdueCount!: number;
  @Field(() => Int) staleCount!: number;
  @Field(() => Int) reopenedCount!: number;
  @Field(() => Int) breachedSlaCount!: number;
  @Field(() => Int) approachingSlaCount!: number;
  @Field(() => Int) escalatedCount!: number;
  @Field(() => Boolean) isDemonstrationStandards!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => String) capturedBy!: string;
  @Field(() => Date) capturedAt!: Date;
}

@ObjectType('ServiceSlaClockSummary')
export class ServiceSlaClockSummaryType {
  @Field(() => ID) id!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => String) policyName!: string;
  @Field(() => SlaClockMode) clockMode!: SlaClockMode;
  @Field(() => String) entityType!: string;
  @Field(() => ID) entityId!: string;
  @Field(() => String) entityRef!: string;
  @Field(() => String) severityOrPriority!: string;
  @Field(() => String) outageGroupKey!: string;
  @Field(() => SlaClockStatus) status!: SlaClockStatus;
  @Field(() => Int) elapsedMinutes!: number;
  @Field(() => Int) totalPausedMinutes!: number;
  @Field(() => Float) percentElapsed!: number;
  @Field(() => Date) startedAt!: Date;
  @Field(() => Date) responseDueAt!: Date;
  @Field(() => Date) resolutionDueAt!: Date;
  @Field(() => Date, { nullable: true }) breachedAt!: Date | null;
  @Field(() => Date, { nullable: true }) resolvedAt!: Date | null;
  @Field(() => Boolean) isDemonstrationTarget!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('ServiceEscalationSummary')
export class ServiceEscalationSummaryType {
  @Field(() => ID) id!: string;
  @Field(() => String) policyCode!: string;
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
  @Field(() => String, { nullable: true }) acknowledgedBy!: string | null;
  @Field(() => Date, { nullable: true }) acknowledgedAt!: Date | null;
  @Field(() => String, { nullable: true }) acknowledgementNote!: string | null;
  @Field(() => Date) triggeredAt!: Date;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('ServiceSlaAndEscalationPassResult')
export class ServiceSlaAndEscalationPassResultType {
  @Field(() => String) asOf!: string;
  @Field(() => Int) clocksEnrolled!: number;
  @Field(() => Int) clocksEvaluated!: number;
  @Field(() => Int) clocksMet!: number;
  @Field(() => Int) newlyApproaching!: number;
  @Field(() => Int) newlyBreached!: number;
  @Field(() => Int) totalBreachedClocks!: number;
  @Field(() => Int) totalApproachingClocks!: number;
  @Field(() => Int) escalationsCreated!: number;
  @Field(() => Int) escalationsSuppressedFlood!: number;
  @Field(() => Int) notificationsDispatched!: number;
  @Field(() => Boolean) usesDemonstrationStandards!: boolean;
}

@ObjectType('ServiceAssuranceTriggerResult')
export class ServiceAssuranceTriggerResultType {
  @Field(() => ID) outboxEventId!: string;
  @Field(() => String) topic!: string;
  @Field(() => Boolean) queued!: boolean;
  @Field(() => String) asOf!: string;
}

@ObjectType('ServiceSyntheticWorkOrdersImportResult')
export class ServiceSyntheticWorkOrdersImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) workOrdersImported!: number;
  @Field(() => Int) linkedToRequests!: number;
  @Field(() => Int) orphanWorkOrders!: number;
  @Field(() => String) asOf!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Sprint 5 Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class ServiceWorkOrdersArgs extends PageArgs {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  search?: string | null;

  @IsOptional()
  @IsEnum(WorkOrderStatus)
  @Field(() => WorkOrderStatus, { nullable: true })
  status?: WorkOrderStatus | null;

  @IsOptional()
  @IsEnum(CanonicalPriority)
  @Field(() => CanonicalPriority, { nullable: true })
  priority?: CanonicalPriority | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Field(() => String, { nullable: true })
  department?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  openOnly = false;
}

@ArgsType()
export class ServiceWorkOrderReconciliationArgs {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  @Field(() => Int, { defaultValue: 60 })
  syncGracePeriodMinutes = 60;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  serviceCategory?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  @Field(() => Int, { defaultValue: 500 })
  limit = 500;
}

@ArgsType()
export class ServiceBacklogSnapshotsArgs {
  @IsOptional()
  @IsIn(['municipality', 'service_category', 'ward'])
  @Field(() => String, { nullable: true })
  scopeType?: 'municipality' | 'service_category' | 'ward' | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  snapshotDateFrom?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  snapshotDateTo?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  serviceCategoryId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class ServiceSlaClocksArgs {
  @IsOptional()
  @IsEnum(SlaClockStatus)
  @Field(() => SlaClockStatus, { nullable: true })
  status?: SlaClockStatus | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  breachedOnly = false;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class ServiceEscalationsArgs {
  @IsOptional()
  @IsEnum(EscalationStatus)
  @Field(() => EscalationStatus, { nullable: true })
  status?: EscalationStatus | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@InputType('CaptureServiceBacklogSnapshotInput')
export class CaptureServiceBacklogSnapshotInput {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  @Field(() => Int, { defaultValue: 60 })
  syncGracePeriodMinutes = 60;
}

@InputType('RunServiceSlaAndEscalationPassInput')
export class RunServiceSlaAndEscalationPassInput {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;
}

@InputType('TriggerServiceAssuranceJobInput')
export class TriggerServiceAssuranceJobInput {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  captureBacklogSnapshot = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  evaluateSlasAndEscalations = true;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  @Field(() => Int, { defaultValue: 60 })
  syncGracePeriodMinutes = 60;
}

@InputType('ImportSyntheticServiceWorkOrdersInput')
export class ImportSyntheticServiceWorkOrdersInput {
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

@InputType('AcknowledgeServiceEscalationInput')
export class AcknowledgeServiceEscalationInput {
  @IsUUID()
  @Field(() => ID)
  escalationId!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  @Field(() => String)
  note!: string;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  resolve = false;
}
