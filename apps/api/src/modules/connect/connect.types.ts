import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  CircuitBreakerState,
  ConnectorAuthType,
  ConnectorStatus,
  ConnectorType,
  DataClassification,
  IntegrationEventStatus,
  IntegrationHealthStatus,
  SourceSystemCategory,
  SourceSystemEnvironment,
  SourceSystemStatus,
  SyncExecutionStatus,
  SyncMode,
  SyncTriggerType,
} from '@m360/database';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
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
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(SourceSystemCategory, {
  name: 'SourceSystemCategory',
  description: 'Standard classification of municipal source systems (Phase 3 §7).',
});
registerEnumType(SourceSystemEnvironment, {
  name: 'SourceSystemEnvironment',
  description: 'Deployment environment of a municipal source system.',
});
registerEnumType(DataClassification, {
  name: 'DataClassification',
  description: 'Information security classification of source system data.',
});
registerEnumType(SourceSystemStatus, {
  name: 'SourceSystemStatus',
  description: 'Operational lifecycle status of a registered municipal source system.',
});
registerEnumType(ConnectorType, {
  name: 'ConnectorType',
  description: 'Supported Municipal360 integration connector protocol type.',
});
registerEnumType(ConnectorStatus, {
  name: 'ConnectorStatus',
  description: 'Operational status of a configured connector.',
});
registerEnumType(ConnectorAuthType, {
  name: 'ConnectorAuthType',
  description: 'Authentication mechanism referenced by a connector credential reference.',
});
registerEnumType(CircuitBreakerState, {
  name: 'CircuitBreakerState',
  description: 'Circuit breaker state protecting upstream municipal source systems.',
});
registerEnumType(SyncMode, {
  name: 'SyncMode',
  description: 'Synchronisation mode (incremental watermark vs full snapshot).',
});
registerEnumType(SyncTriggerType, {
  name: 'SyncTriggerType',
  description: 'Trigger origin of a connector synchronisation execution.',
});
registerEnumType(SyncExecutionStatus, {
  name: 'SyncExecutionStatus',
  description: 'Execution lifecycle status of a connector synchronisation run.',
});
registerEnumType(IntegrationEventStatus, {
  name: 'IntegrationEventStatus',
  description: 'Processing status of a Bronze integration event / batch manifest.',
});
registerEnumType(IntegrationHealthStatus, {
  name: 'IntegrationHealthStatus',
  description: 'Health state of an M360 Connect connector.',
});

// ---------------------------------------------------------------------------
// Explicit Output Types (NEVER expose Prisma models or raw credentials!)
// ---------------------------------------------------------------------------

@ObjectType('SourceSystem')
export class SourceSystemType {
  @Field(() => ID) id!: string;
  @Field() code!: string;
  @Field() name!: string;
  @Field(() => ID, { nullable: true }) orgUnitId!: string | null;
  @Field(() => String, { nullable: true }) municipalEntity!: string | null;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => SourceSystemCategory) category!: SourceSystemCategory;
  @Field() vendor!: string;
  @Field(() => String, { nullable: true }) systemVersion!: string | null;
  @Field(() => SourceSystemEnvironment) environment!: SourceSystemEnvironment;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => String, { nullable: true }) businessOwner!: string | null;
  @Field(() => String, { nullable: true }) technicalOwner!: string | null;
  @Field(() => [String]) authoritativeDomains!: string[];
  @Field(() => [String]) integrationMethods!: string[];
  @Field(() => DataClassification) dataClassification!: DataClassification;
  @Field(() => SourceSystemStatus) operationalStatus!: SourceSystemStatus;
  @Field() readOnlyMode!: boolean;
  @Field(() => String, { nullable: true }) authorisationRef!: string | null;
  @Field() isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

export const SourceSystemConnection = connectionOf(SourceSystemType, 'SourceSystem');

@ObjectType('ConnectorConfiguration')
export class ConnectorConfigurationType {
  @Field(() => ID) id!: string;
  @Field(() => Int) version!: number;
  @Field(() => GraphQLJSON) configJson!: unknown;
  @Field() configSha256!: string;
  @Field(() => [String]) allowedHosts!: string[];
  @Field(() => Int) timeoutMs!: number;
  @Field(() => Int) maxRetries!: number;
  @Field(() => Int) backoffBaseMs!: number;
  @Field(() => Int) rateLimitPerMinute!: number;
  @Field(() => Int) circuitBreakerThreshold!: number;
  @Field(() => Int) circuitBreakerCooldownMs!: number;
  @Field() isActive!: boolean;
  @Field() createdBy!: string;
  @Field(() => Date) effectiveFrom!: Date;
  @Field(() => Date) createdAt!: Date;
}

@ObjectType('ConnectorCredentialReference')
export class ConnectorCredentialRefType {
  @Field(() => ID) id!: string;
  @Field(() => ConnectorAuthType) authType!: ConnectorAuthType;
  @Field({ description: 'Symbolic secret reference name only (never a raw credential).' })
  secretRef!: string;
  @Field(() => String, { nullable: true }) headerName!: string | null;
  @Field(() => Int, { nullable: true }) rotationPolicyDays!: number | null;
  @Field(() => Date, { nullable: true }) lastRotatedAt!: Date | null;
  @Field(() => Date, { nullable: true }) expiresAt!: Date | null;
  @Field() isActive!: boolean;
}

@ObjectType('SyncSchedule')
export class SyncScheduleType {
  @Field(() => ID) id!: string;
  @Field() cronExpression!: string;
  @Field() timezone!: string;
  @Field(() => SyncMode) syncMode!: SyncMode;
  @Field() enabled!: boolean;
  @Field(() => Date, { nullable: true }) nextRunAt!: Date | null;
  @Field(() => Date, { nullable: true }) lastTriggeredAt!: Date | null;
  @Field(() => Int) version!: number;
}

@ObjectType('SyncCheckpoint')
export class SyncCheckpointType {
  @Field(() => ID) id!: string;
  @Field(() => String, { nullable: true }) cursor!: string | null;
  @Field(() => Date, { nullable: true }) watermarkAt!: Date | null;
  @Field(() => String, { nullable: true }) etag!: string | null;
  @Field(() => Int, { nullable: true }) lastPage!: number | null;
  @Field(() => String, { nullable: true }) lastSchemaHash!: string | null;
  @Field(() => String, { nullable: true }) lastBatchChecksum!: string | null;
  @Field(() => Date) updatedAt!: Date;
}

@ObjectType('Connector')
export class ConnectorRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ID) sourceSystemId!: string;
  @Field() sourceSystemCode!: string;
  @Field() sourceSystemName!: string;
  @Field() code!: string;
  @Field() name!: string;
  @Field(() => ConnectorType) connectorType!: ConnectorType;
  @Field(() => ConnectorStatus) status!: ConnectorStatus;
  @Field() dataFormat!: string;
  @Field() targetEntity!: string;
  @Field(() => Int) expectedFreshnessMinutes!: number;
  @Field() readOnly!: boolean;
  @Field(() => Date, { nullable: true }) lastSyncedAt!: Date | null;
  @Field(() => Date, { nullable: true }) lastSuccessfulSyncAt!: Date | null;
  @Field(() => Date, { nullable: true }) lastHealthCheckAt!: Date | null;
  @Field(() => IntegrationHealthStatus) lastHealthStatus!: IntegrationHealthStatus;
  @Field(() => Int) consecutiveFailures!: number;
  @Field(() => CircuitBreakerState) circuitState!: CircuitBreakerState;
  @Field(() => Date, { nullable: true }) circuitOpenedAt!: Date | null;
  @Field() isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => ConnectorConfigurationType, { nullable: true })
  activeConfiguration!: ConnectorConfigurationType | null;
  @Field(() => ConnectorCredentialRefType, { nullable: true })
  activeCredentialRef!: ConnectorCredentialRefType | null;
  @Field(() => SyncScheduleType, { nullable: true }) schedule!: SyncScheduleType | null;
  @Field(() => SyncCheckpointType, { nullable: true }) checkpoint!: SyncCheckpointType | null;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
}

export const ConnectorConnection = connectionOf(ConnectorRecordType, 'Connector');

@ObjectType('ConnectorTestResult')
export class ConnectorTestResultType {
  @Field(() => ID) connectorId!: string;
  @Field() connectorCode!: string;
  @Field() connected!: boolean;
  @Field(() => IntegrationHealthStatus) status!: IntegrationHealthStatus;
  @Field(() => Int) latencyMs!: number;
  @Field(() => Int, { nullable: true }) httpStatus!: number | null;
  @Field(() => CircuitBreakerState) circuitState!: CircuitBreakerState;
  @Field() message!: string;
  @Field(() => Date) checkedAt!: Date;
}

@ObjectType('SyncExecution')
export class SyncExecutionType {
  @Field(() => ID) id!: string;
  @Field(() => ID) connectorId!: string;
  @Field(() => SyncTriggerType) triggerType!: SyncTriggerType;
  @Field(() => SyncExecutionStatus) status!: SyncExecutionStatus;
  @Field() idempotencyKey!: string;
  @Field() correlationId!: string;
  @Field() requestedBy!: string;
  @Field(() => Date) startedAt!: Date;
  @Field(() => Date, { nullable: true }) finishedAt!: Date | null;
  @Field(() => Int, { nullable: true }) durationMs!: number | null;
  @Field(() => Int) recordsReceived!: number;
  @Field(() => Int) recordsStored!: number;
  @Field(() => Int) recordsRejected!: number;
  @Field(() => Int) batchesProcessed!: number;
  @Field(() => BigInt) bytesReceived!: bigint;
  @Field(() => [String]) bronzeObjectKeys!: string[];
  @Field(() => String, { nullable: true }) schemaHash!: string | null;
  @Field() schemaDriftDetected!: boolean;
  @Field(() => String, { nullable: true }) errorCategory!: string | null;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field(() => Int) attemptNumber!: number;
  @Field(() => ID, { nullable: true }) replayedFromExecutionId!: string | null;
  @Field() isSynthetic!: boolean;
}

export const SyncExecutionConnection = connectionOf(SyncExecutionType, 'SyncExecution');

@ObjectType('IntegrationEvent')
export class IntegrationEventType {
  @Field(() => ID) id!: string;
  @Field(() => ID) connectorId!: string;
  @Field(() => ID, { nullable: true }) syncExecutionId!: string | null;
  @Field() eventType!: string;
  @Field() externalDeliveryId!: string;
  @Field(() => String, { nullable: true }) sourceSchemaHash!: string | null;
  @Field() payloadSha256!: string;
  @Field(() => Int) recordCount!: number;
  @Field(() => BigInt) byteSize!: bigint;
  @Field() bronzeStorageKey!: string;
  @Field(() => Date, { nullable: true }) sourceEventAt!: Date | null;
  @Field(() => Date) ingestedAt!: Date;
  @Field(() => IntegrationEventStatus) processingStatus!: IntegrationEventStatus;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field() isSynthetic!: boolean;
}

export const IntegrationEventConnection = connectionOf(IntegrationEventType, 'IntegrationEvent');

@ObjectType('ConnectorHealthSnapshot')
export class ConnectorHealthSnapshotType {
  @Field(() => ID) connectorId!: string;
  @Field() connectorCode!: string;
  @Field() connectorName!: string;
  @Field(() => ConnectorType) connectorType!: ConnectorType;
  @Field(() => ConnectorStatus) connectorStatus!: ConnectorStatus;
  @Field(() => ID) sourceSystemId!: string;
  @Field() sourceSystemCode!: string;
  @Field() sourceSystemName!: string;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => IntegrationHealthStatus) effectiveHealthStatus!: IntegrationHealthStatus;
  @Field(() => CircuitBreakerState) circuitState!: CircuitBreakerState;
  @Field(() => Int) consecutiveFailures!: number;
  @Field(() => Int) expectedFreshnessMinutes!: number;
  @Field(() => Int, { nullable: true }) freshnessLagSeconds!: number | null;
  @Field(() => Date, { nullable: true }) lastSyncedAt!: Date | null;
  @Field(() => Date, { nullable: true }) lastSuccessfulSyncAt!: Date | null;
  @Field(() => Date, { nullable: true }) lastHealthCheckAt!: Date | null;
  @Field(() => Int, { nullable: true }) lastLatencyMs!: number | null;
  @Field(() => String, { nullable: true }) lastMessage!: string | null;
  @Field() schemaDriftDetected!: boolean;
  @Field() isSynthetic!: boolean;
}

@ObjectType('IntegrationHealthOverview')
export class IntegrationHealthOverviewType {
  @Field(() => Int) totalSourceSystems!: number;
  @Field(() => Int) totalConnectors!: number;
  @Field(() => Int) activeConnectors!: number;
  @Field(() => Int) healthyConnectors!: number;
  @Field(() => Int) degradedConnectors!: number;
  @Field(() => Int) failingConnectors!: number;
  @Field(() => Int) lateConnectors!: number;
  @Field(() => Int) pausedConnectors!: number;
  @Field(() => Int) executionsLast24h!: number;
  @Field(() => Int) failedExecutionsLast24h!: number;
  @Field(() => Int) recordsReceivedLast24h!: number;
  @Field(() => Int) recordsRejectedLast24h!: number;
  @Field(() => Int) syntheticConnectors!: number;
  @Field(() => Int) liveConnectors!: number;
  @Field(() => [ConnectorHealthSnapshotType]) connectors!: ConnectorHealthSnapshotType[];
}

// ---------------------------------------------------------------------------
// Args & Input Types (strict class-validator guards)
// ---------------------------------------------------------------------------

@ArgsType()
export class SourceSystemsArgs extends PageArgs {
  @Field(() => SourceSystemCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SourceSystemCategory)
  category?: SourceSystemCategory | null;

  @Field(() => SourceSystemStatus, { nullable: true })
  @IsOptional()
  @IsEnum(SourceSystemStatus)
  operationalStatus?: SourceSystemStatus | null;

  @Field(() => SourceSystemEnvironment, { nullable: true })
  @IsOptional()
  @IsEnum(SourceSystemEnvironment)
  environment?: SourceSystemEnvironment | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string | null;
}

@InputType()
export class RegisterSourceSystemInput {
  @Field()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{1,62}$/)
  code!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  orgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  municipalEntity?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string | null;

  @Field(() => SourceSystemCategory)
  @IsEnum(SourceSystemCategory)
  category!: SourceSystemCategory;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  vendor!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  systemVersion?: string | null;

  @Field(() => SourceSystemEnvironment, { defaultValue: SourceSystemEnvironment.simulated })
  @IsOptional()
  @IsEnum(SourceSystemEnvironment)
  environment?: SourceSystemEnvironment;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  businessOwner?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  technicalOwner?: string | null;

  @Field(() => [String])
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  authoritativeDomains!: string[];

  @Field(() => [String])
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  integrationMethods!: string[];

  @Field(() => DataClassification, { defaultValue: DataClassification.internal })
  @IsOptional()
  @IsEnum(DataClassification)
  dataClassification?: DataClassification;

  @Field(() => SourceSystemStatus, { defaultValue: SourceSystemStatus.simulated })
  @IsOptional()
  @IsEnum(SourceSystemStatus)
  operationalStatus?: SourceSystemStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  authorisationRef?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class UpdateSourceSystemInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  orgUnitId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  municipalEntity?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string | null;

  @Field(() => SourceSystemCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SourceSystemCategory)
  category?: SourceSystemCategory;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  vendor?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  systemVersion?: string | null;

  @Field(() => SourceSystemEnvironment, { nullable: true })
  @IsOptional()
  @IsEnum(SourceSystemEnvironment)
  environment?: SourceSystemEnvironment;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  businessOwner?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  technicalOwner?: string | null;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  authoritativeDomains?: string[];

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  integrationMethods?: string[];

  @Field(() => DataClassification, { nullable: true })
  @IsOptional()
  @IsEnum(DataClassification)
  dataClassification?: DataClassification;

  @Field(() => SourceSystemStatus, { nullable: true })
  @IsOptional()
  @IsEnum(SourceSystemStatus)
  operationalStatus?: SourceSystemStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  authorisationRef?: string | null;
}

@ArgsType()
export class ConnectorsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSystemId?: string | null;

  @Field(() => ConnectorType, { nullable: true })
  @IsOptional()
  @IsEnum(ConnectorType)
  connectorType?: ConnectorType | null;

  @Field(() => ConnectorStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ConnectorStatus)
  status?: ConnectorStatus | null;
}

@InputType()
export class ConnectorCredentialInput {
  @Field(() => ConnectorAuthType)
  @IsEnum(ConnectorAuthType)
  authType!: ConnectorAuthType;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  secretRef!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  headerName?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  rotationPolicyDays?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}

@InputType()
export class SyncScheduleInput {
  @Field()
  @IsString()
  @MinLength(5)
  @MaxLength(80)
  cronExpression!: string;

  @Field({ defaultValue: 'Africa/Johannesburg' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  timezone?: string;

  @Field(() => SyncMode, { defaultValue: SyncMode.incremental })
  @IsOptional()
  @IsEnum(SyncMode)
  syncMode?: SyncMode;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

@InputType()
export class RegisterConnectorInput {
  @Field(() => ID)
  @IsUUID()
  sourceSystemId!: string;

  @Field()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{1,62}$/)
  code!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @Field(() => ConnectorType)
  @IsEnum(ConnectorType)
  connectorType!: ConnectorType;

  @Field(() => ConnectorStatus, { defaultValue: ConnectorStatus.configured })
  @IsOptional()
  @IsEnum(ConnectorStatus)
  status?: ConnectorStatus;

  @Field({ defaultValue: 'json' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  dataFormat?: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  targetEntity!: string;

  @Field(() => Int, { defaultValue: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(43_200)
  expectedFreshnessMinutes?: number;

  @Field(() => GraphQLJSON)
  @IsObject()
  configJson!: Record<string, unknown>;

  @Field(() => [String], { defaultValue: [] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  allowedHosts?: string[];

  @Field(() => Int, { defaultValue: 15_000 })
  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(300_000)
  timeoutMs?: number;

  @Field(() => Int, { defaultValue: 3 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  maxRetries?: number;

  @Field(() => Int, { defaultValue: 500 })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(60_000)
  backoffBaseMs?: number;

  @Field(() => Int, { defaultValue: 120 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  rateLimitPerMinute?: number;

  @Field(() => Int, { defaultValue: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  circuitBreakerThreshold?: number;

  @Field(() => Int, { defaultValue: 60_000 })
  @IsOptional()
  @IsInt()
  @Min(1_000)
  @Max(3_600_000)
  circuitBreakerCooldownMs?: number;

  @Field(() => ConnectorCredentialInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectorCredentialInput)
  credential?: ConnectorCredentialInput | null;

  @Field(() => SyncScheduleInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => SyncScheduleInput)
  schedule?: SyncScheduleInput | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class UpdateConnectorConfigurationInput {
  @Field(() => ID)
  @IsUUID()
  connectorId!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name?: string;

  @Field(() => ConnectorStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ConnectorStatus)
  status?: ConnectorStatus;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(43_200)
  expectedFreshnessMinutes?: number;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  @IsObject()
  configJson?: Record<string, unknown>;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  allowedHosts?: string[];

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(300_000)
  timeoutMs?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  maxRetries?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(60_000)
  backoffBaseMs?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  rateLimitPerMinute?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  circuitBreakerThreshold?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1_000)
  @Max(3_600_000)
  circuitBreakerCooldownMs?: number;

  @Field(() => ConnectorCredentialInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectorCredentialInput)
  credential?: ConnectorCredentialInput | null;

  @Field(() => SyncScheduleInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => SyncScheduleInput)
  schedule?: SyncScheduleInput | null;
}

@InputType()
export class StartSynchronizationInput {
  @Field(() => ID)
  @IsUUID()
  connectorId!: string;

  @Field(() => SyncMode, { defaultValue: SyncMode.incremental })
  @IsOptional()
  @IsEnum(SyncMode)
  syncMode?: SyncMode;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(160)
  idempotencyKey?: string | null;
}

@ArgsType()
export class SyncExecutionsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  connectorId?: string | null;

  @Field(() => SyncExecutionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(SyncExecutionStatus)
  status?: SyncExecutionStatus | null;

  @Field(() => SyncTriggerType, { nullable: true })
  @IsOptional()
  @IsEnum(SyncTriggerType)
  triggerType?: SyncTriggerType | null;
}

@ArgsType()
export class IntegrationEventsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  connectorId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  syncExecutionId?: string | null;

  @Field(() => IntegrationEventStatus, { nullable: true })
  @IsOptional()
  @IsEnum(IntegrationEventStatus)
  processingStatus?: IntegrationEventStatus | null;
}

@ArgsType()
export class IntegrationHealthArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSystemId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string | null;
}

// ---------------------------------------------------------------------------
// REST DTOs for /api/v1/connect/*
// ---------------------------------------------------------------------------

export class IngestFileBody {
  @IsUUID()
  connectorId!: string;

  @IsIn(['csv', 'json', 'ndjson'])
  format!: 'csv' | 'json' | 'ndjson';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  filename!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4_500_000)
  content!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  idempotencyKey?: string;
}

export interface FileIngestionResult {
  executionId: string;
  connectorId: string;
  status: SyncExecutionStatus;
  idempotentReplay: boolean;
  recordsReceived: number;
  recordsStored: number;
  batchesProcessed: number;
  payloadSha256: string;
  schemaHash: string | null;
  schemaDriftDetected: boolean;
  bronzeObjectKeys: string[];
}

export interface WebhookReceiptResult {
  accepted: boolean;
  status: 'landed' | 'duplicate_ignored';
  deliveryId: string;
  executionId: string | null;
  eventId: string;
  recordCount: number;
  bronzeStorageKey: string;
  payloadSha256: string;
}
