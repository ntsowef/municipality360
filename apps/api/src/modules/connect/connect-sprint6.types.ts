import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { ExportFormat, ExportJobStatus } from '@m360/database';
import { IsDateString, IsEnum, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';
import { ConnectorHealthSnapshotType } from './connect.types.js';

export enum ControlTowerDataOrigin {
  all = 'all',
  live_only = 'live_only',
  synthetic_only = 'synthetic_only',
}

registerEnumType(ControlTowerDataOrigin, {
  name: 'ControlTowerDataOrigin',
  description:
    'Filter distinguishing live municipal integration data from labelled synthetic demonstration data (Phase 3 §25, AGENTS.md C7).',
});

export enum ConnectReportDataset {
  connect_control_tower_executive = 'connect_control_tower_executive',
  connect_exception_register = 'connect_exception_register',
  connect_sla_compliance = 'connect_sla_compliance',
}

registerEnumType(ConnectReportDataset, {
  name: 'ConnectReportDataset',
  description: 'Supported M360 Connect operational assurance report packs (Phase 3 Sprint 6).',
});

@ObjectType('ControlTowerMetricMethodology')
export class ControlTowerMetricMethodologyType {
  @Field() metricCode!: string;
  @Field() label!: string;
  @Field() formula!: string;
  @Field(() => [String]) sourceTables!: string[];
  @Field() caveat!: string;
}

@ObjectType('IntegrationControlTowerDashboard')
export class IntegrationControlTowerDashboardType {
  @Field(() => Date) generatedAt!: Date;
  @Field(() => ControlTowerDataOrigin) dataOriginFilter!: ControlTowerDataOrigin;
  @Field() containsSyntheticData!: boolean;
  @Field() containsLiveData!: boolean;

  @Field(() => Int) registeredSourceSystems!: number;
  @Field(() => Int) activeConnectors!: number;
  @Field(() => Int) healthyConnectors!: number;
  @Field(() => Int) degradedConnectors!: number;
  @Field(() => Int) failedConnectors!: number;
  @Field(() => Int) lateConnectors!: number;
  @Field(() => Int) pausedConnectors!: number;
  @Field(() => Date, { nullable: true }) lastSuccessfulSyncAt!: Date | null;
  @Field(() => Int, { nullable: true }) maxFreshnessLagSeconds!: number | null;

  @Field(() => Int) transactionsReceived!: number;
  @Field(() => Int) transactionsProcessed!: number;
  @Field(() => Int) rejectedRecords!: number;
  @Field(() => Int) pendingTransactions!: number;

  @Field(() => Float, { nullable: true }) reconciliationRatePct!: number | null;
  @Field(() => Int) matchedTransactions!: number;
  @Field(() => Int) missingTransactions!: number;
  @Field(() => Int) potentialDuplicates!: number;
  @Field(() => Int) staleTransactions!: number;
  @Field(() => Int) statusMismatches!: number;
  @Field(() => Int) pendingSynchronisation!: number;
  @Field(() => Int) insufficientDataCount!: number;

  @Field(() => Int) openExceptions!: number;
  @Field(() => Int) criticalExceptions!: number;
  @Field(() => Int) overdueExceptions!: number;
  @Field(() => Int) awaitingVerificationExceptions!: number;

  @Field(() => Int) slaTotalClocks!: number;
  @Field(() => Int) slaMetOrOnTrackClocks!: number;
  @Field(() => Int) slaBreachedClocks!: number;
  @Field(() => Float, { nullable: true }) slaCompliancePct!: number | null;
  @Field(() => Int) activeEscalations!: number;
  @Field(() => Int) floodSuppressedEscalations!: number;

  @Field(() => Int) syntheticConnectorCount!: number;
  @Field(() => Int) liveConnectorCount!: number;

  @Field(() => [ConnectorHealthSnapshotType]) connectors!: ConnectorHealthSnapshotType[];
  @Field(() => [ControlTowerMetricMethodologyType]) methodology!: ControlTowerMetricMethodologyType[];
}

@InputType('IntegrationControlTowerFilterInput')
export class IntegrationControlTowerFilterInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  municipalEntity?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  department?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSystemId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  businessDomain?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  periodStart?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  periodEnd?: string | null;

  @Field(() => ControlTowerDataOrigin, { nullable: true })
  @IsOptional()
  @IsEnum(ControlTowerDataOrigin)
  dataOrigin?: ControlTowerDataOrigin | null;
}

@ObjectType('ConnectReportJob')
export class ConnectReportJobType {
  @Field(() => ID) id!: string;
  @Field() dataset!: string;
  @Field(() => ExportFormat) format!: ExportFormat;
  @Field(() => ExportJobStatus) status!: ExportJobStatus;
  @Field() requestedBy!: string;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => Int, { nullable: true }) rowCount!: number | null;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field(() => String, { nullable: true }) downloadPath!: string | null;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
}

export const ConnectReportConnection = connectionOf(ConnectReportJobType, 'ConnectReport');

@ArgsType()
export class ConnectReportsArgs extends PageArgs {
  @Field(() => ExportJobStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ExportJobStatus)
  status?: ExportJobStatus | null;
}

@InputType('RequestConnectReportInput')
export class RequestConnectReportInput {
  @Field(() => ConnectReportDataset)
  @IsEnum(ConnectReportDataset)
  dataset!: ConnectReportDataset;

  @Field(() => ExportFormat)
  @IsEnum(ExportFormat)
  format!: ExportFormat;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  @IsObject()
  filter?: Record<string, unknown> | null;
}
