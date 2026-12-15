import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  BenchmarkMetricBasis,
  DataOwnershipClass,
  DataSourceAuthType,
  DataSourceCategory,
  DataSourceIntegrationType,
  DqSeverity,
  ExportFormat,
  ExportJobStatus,
  FinancialPeriodLength,
  IctProcurementCategory,
  IndicatorDirection,
  IndicatorOrigin,
  IngestionImportMode,
  IngestionJobStatus,
  MfaSchemaVersion,
  MunicipalCategory,
  ProcurementProcessStatus,
  RejectedRecordStatus,
} from '@m360/database';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Decimal } from 'decimal.js';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';
import { SourceAttributionType } from '../../common/graphql/source-attribution.type.js';

registerEnumType(MfaSchemaVersion, {
  name: 'MfaSchemaVersion',
  description: 'National Treasury Municipal Finance API schema generation (v1 pre-mSCOA vs v2 mSCOA).',
});

registerEnumType(DqSeverity, {
  name: 'DqSeverity',
  description: 'Severity level of a public data-quality / completeness validation finding.',
});

registerEnumType(IndicatorOrigin, {
  name: 'IndicatorOrigin',
  description: 'Authoritative origin of an indicator formula (national, municipal, or m360).',
});

registerEnumType(IndicatorDirection, {
  name: 'IndicatorDirection',
  description: 'Desired direction of movement for an indicator.',
});

registerEnumType(ExportFormat, {
  name: 'ExportFormat',
  description: 'File format for asynchronous attributed Research exports (csv or xlsx).',
});

registerEnumType(DataSourceCategory, {
  name: 'DataSourceCategory',
  description: 'Category of a registered South African public data source.',
});

registerEnumType(DataSourceIntegrationType, {
  name: 'DataSourceIntegrationType',
  description: 'Integration acquisition channel for a public data source.',
});

registerEnumType(DataSourceAuthType, {
  name: 'DataSourceAuthType',
  description: 'Authentication requirement for an external public data source.',
});

registerEnumType(DataOwnershipClass, {
  name: 'DataOwnershipClass',
  description: 'Data ownership and attribution classification for a public data source.',
});

registerEnumType(IngestionJobStatus, {
  name: 'IngestionJobStatus',
  description: 'Lifecycle status of a checkpointed public data ingestion job.',
});

registerEnumType(IngestionImportMode, {
  name: 'IngestionImportMode',
  description: 'Transport mechanism used for public data ingestion (paginated_json or bulk_csv).',
});

registerEnumType(FinancialPeriodLength, {
  name: 'FinancialPeriodLength',
  description: 'Granularity of a conformed South African municipal financial reporting period.',
});

registerEnumType(RejectedRecordStatus, {
  name: 'RejectedRecordStatus',
  description: 'Triage status of a quarantined malformed source record.',
});

registerEnumType(ExportJobStatus, {
  name: 'ExportJobStatus',
  description: 'Processing lifecycle state of an asynchronous export job.',
});

export enum AgedDebtorGroupBy {
  income_source = 'income_source',
  customer_group = 'customer_group',
}

registerEnumType(AgedDebtorGroupBy, {
  name: 'AgedDebtorGroupBy',
  description: 'Grouping dimension for aged debtors without double counting customer subgroups.',
});

@ObjectType('ResearchMunicipality', {
  description:
    'South African municipality catalogue entry with MIIF peer group and published source metadata.',
})
export class ResearchMunicipalityType {
  @Field(() => ID) id!: string;
  @Field() demarcationCode!: string;
  @Field() name!: string;
  @Field() longName!: string;
  @Field(() => MunicipalCategory) category!: MunicipalCategory;
  @Field(() => String, { nullable: true }) miifCategory!: string | null;
  @Field() peerGroupCode!: string;
  @Field() peerGroupLabel!: string;
  @Field() provinceCode!: string;
  @Field() provinceName!: string;
  @Field(() => Int, { nullable: true }) population!: number | null;
  @Field() isDisestablished!: boolean;
  @Field(() => SourceAttributionType) source!: SourceAttributionType;
}

export const ResearchMunicipalityConnection = connectionOf(ResearchMunicipalityType, 'ResearchMunicipality');

@ObjectType('ResearchIndicatorDefinition')
export class ResearchIndicatorDefinitionType {
  @Field(() => ID) id!: string;
  @Field() code!: string;
  @Field() name!: string;
  @Field() category!: string;
  @Field(() => IndicatorOrigin) origin!: IndicatorOrigin;
  @Field() sourceCitation!: string;
  @Field() unit!: string;
  @Field(() => IndicatorDirection) direction!: IndicatorDirection;
  @Field(() => Int) latestVersion!: number;
  @Field(() => MfaSchemaVersion) schemaVersion!: MfaSchemaVersion;
  @Field() methodology!: string;
  @Field() isVerifiedRegulatory!: boolean;
  @Field() bodySha256!: string;
}

export const ResearchIndicatorDefinitionConnection = connectionOf(
  ResearchIndicatorDefinitionType,
  'ResearchIndicatorDefinition',
);

@ObjectType('ResearchIndicatorValue', {
  description:
    'Gold versioned indicator value derived from National Treasury periodic public data (AGENTS.md C6).',
})
export class ResearchIndicatorValueType {
  @Field(() => ID) id!: string;
  @Field() demarcationCode!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field() indicatorCode!: string;
  @Field() indicatorName!: string;
  @Field() category!: string;
  @Field() unit!: string;
  @Field(() => IndicatorOrigin) origin!: IndicatorOrigin;
  @Field(() => IndicatorDirection) direction!: IndicatorDirection;
  @Field(() => Boolean) isVerifiedRegulatory!: boolean;
  @Field(() => Decimal, { nullable: true }) value!: string | null;
  @Field(() => Decimal, { nullable: true }) numerator!: string | null;
  @Field(() => Decimal, { nullable: true }) denominator!: string | null;
  @Field({ description: 'Actual amount type selected by precedence (AUDA > RAUD > PAUD > ACT).' })
  valueBasis!: string;
  @Field(() => String, { nullable: true }) budgetBasis!: string | null;
  @Field() primaryCube!: string;
  @Field() isProvisional!: boolean;
  @Field() methodology!: string;
  @Field() sourceCitation!: string;
  @Field(() => SourceAttributionType) source!: SourceAttributionType;
  @Field() attributionNotice!: string;
}

export const ResearchIndicatorValueConnection = connectionOf(
  ResearchIndicatorValueType,
  'ResearchIndicatorValue',
);

@ObjectType('ResearchAuditOpinion')
export class ResearchAuditOpinionType {
  @Field(() => Int) financialYearEnd!: number;
  @Field() opinionCode!: string;
  @Field() opinionLabel!: string;
  @Field(() => String, { nullable: true }) reportUrl!: string | null;
  @Field(() => Date) sourceRetrievedAt!: Date;
}

@ObjectType('ResearchMunicipalityProfile', {
  description:
    'Municipality profile combining versioned indicators, audit opinions, DQ notices, and mandatory attribution.',
})
export class ResearchMunicipalityProfileType {
  @Field(() => ResearchMunicipalityType) municipality!: ResearchMunicipalityType;
  @Field(() => [Int]) availableYears!: number[];
  @Field(() => Int, { nullable: true }) selectedYear!: number | null;
  @Field(() => [ResearchIndicatorValueType]) indicators!: ResearchIndicatorValueType[];
  @Field(() => [ResearchAuditOpinionType]) auditOpinions!: ResearchAuditOpinionType[];
  @Field(() => Int) dqWarningCount!: number;
  @Field(() => Int) dqTotalChecks!: number;
  @Field() periodicDataNotice!: string;
  @Field() attributionNotice!: string;
  @Field() disclaimer!: string;
}

@ObjectType('ResearchBudgetVsActualRow')
export class ResearchBudgetVsActualRowType {
  @Field() functionCode!: string;
  @Field() functionLabel!: string;
  @Field(() => String, { nullable: true }) categoryLabel!: string | null;
  @Field(() => Decimal) revenueBudget!: string;
  @Field(() => Decimal) revenueActual!: string;
  @Field(() => Decimal, { nullable: true }) revenueVariancePct!: string | null;
  @Field(() => Decimal) expenditureBudget!: string;
  @Field(() => Decimal) expenditureActual!: string;
  @Field(() => Decimal, { nullable: true }) expenditureVariancePct!: string | null;
}

@ObjectType('ResearchBudgetVsActualReport')
export class ResearchBudgetVsActualReportType {
  @Field() demarcationCode!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field() budgetAmountType!: string;
  @Field() actualAmountType!: string;
  @Field(() => [ResearchBudgetVsActualRowType]) rows!: ResearchBudgetVsActualRowType[];
  @Field(() => SourceAttributionType) source!: SourceAttributionType;
  @Field() attributionNotice!: string;
}

@ObjectType('ResearchAgedAccountRow')
export class ResearchAgedAccountRowType {
  @Field() itemCode!: string;
  @Field() itemLabel!: string;
  @Field(() => Decimal) l30!: string;
  @Field(() => Decimal) l60!: string;
  @Field(() => Decimal) l90!: string;
  @Field(() => Decimal) l120!: string;
  @Field(() => Decimal) l150!: string;
  @Field(() => Decimal) l180!: string;
  @Field(() => Decimal) l1!: string;
  @Field(() => Decimal) g1!: string;
  @Field(() => Decimal) total!: string;
  @Field(() => Decimal) badDebt!: string;
  @Field(() => Decimal) impairment!: string;
}

@ObjectType('ResearchAgedAccountReport')
export class ResearchAgedAccountReportType {
  @Field() demarcationCode!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field() amountType!: string;
  @Field(() => Int, { nullable: true }) selectedPeriod!: number | null;
  @Field() grouping!: string;
  @Field(() => [ResearchAgedAccountRowType]) rows!: ResearchAgedAccountRowType[];
  @Field(() => Decimal) totalAmount!: string;
  @Field(() => SourceAttributionType) source!: SourceAttributionType;
  @Field() attributionNotice!: string;
}

@ObjectType('ResearchTrendYear')
export class ResearchTrendYearType {
  @Field(() => Int) financialYearEnd!: number;
  @Field() valueBasis!: string;
  @Field(() => Decimal, { nullable: true }) repairsMaintenance!: string | null;
  @Field(() => Decimal, { nullable: true }) capitalSpend!: string | null;
  @Field(() => Decimal, { nullable: true }) capitalBudget!: string | null;
  @Field(() => Decimal, { nullable: true }) grantsTransferred!: string | null;
  @Field(() => Decimal, { nullable: true }) grantsActualSpend!: string | null;
  @Field(() => Decimal, { nullable: true }) uifwUnauthorised!: string | null;
  @Field(() => Decimal, { nullable: true }) uifwIrregular!: string | null;
  @Field(() => Decimal, { nullable: true }) uifwFruitless!: string | null;
  @Field(() => Decimal, { nullable: true }) uifwTotal!: string | null;
  @Field(() => String, { nullable: true }) auditOpinionCode!: string | null;
  @Field(() => String, { nullable: true }) auditOpinionLabel!: string | null;
}

@ObjectType('ResearchTrendsReport')
export class ResearchTrendsReportType {
  @Field() demarcationCode!: string;
  @Field(() => [ResearchTrendYearType]) years!: ResearchTrendYearType[];
  @Field() v1v2BoundaryNotice!: string;
  @Field(() => SourceAttributionType) source!: SourceAttributionType;
  @Field() attributionNotice!: string;
}

@ObjectType('PublicDqResult')
export class PublicDqResultType {
  @Field(() => ID) id!: string;
  @Field() batchId!: string;
  @Field() cube!: string;
  @Field(() => String, { nullable: true }) demarcationCode!: string | null;
  @Field(() => Int, { nullable: true }) financialYearEnd!: number | null;
  @Field() checkCode!: string;
  @Field(() => DqSeverity) severity!: DqSeverity;
  @Field() passed!: boolean;
  @Field(() => Decimal, { nullable: true }) metricValue!: string | null;
  @Field() summary!: string;
  @Field(() => GraphQLJSON, { nullable: true }) details!: unknown;
  @Field(() => Date) evaluatedAt!: Date;
}

export const PublicDqResultConnection = connectionOf(PublicDqResultType, 'PublicDqResult');

@ObjectType('ResearchCubeStatus')
export class ResearchCubeStatusType {
  @Field() name!: string;
  @Field() label!: string;
  @Field(() => MfaSchemaVersion) schemaVersion!: MfaSchemaVersion;
  @Field() updateCycle!: string;
  @Field(() => String, { nullable: true }) lastUpdatedRaw!: string | null;
  @Field(() => Date, { nullable: true }) lastUpdatedAt!: Date | null;
  @Field() schemaDriftDetected!: boolean;
  @Field(() => Date) lastCheckedAt!: Date;
  @Field(() => String, { nullable: true }) latestBatchStatus!: string | null;
  @Field(() => Int) latestBatchRowsLoaded!: number;
}

@ObjectType('ResearchExportJob')
export class ResearchExportJobType {
  @Field(() => ID) id!: string;
  @Field() requestedBy!: string;
  @Field() dataset!: string;
  @Field(() => ExportFormat) format!: ExportFormat;
  @Field(() => ExportJobStatus) status!: ExportJobStatus;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => String, { nullable: true }) downloadPath!: string | null;
  @Field(() => Int, { nullable: true }) rowCount!: number | null;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
}

export const ResearchExportJobConnection = connectionOf(ResearchExportJobType, 'ResearchExportJob');

@ObjectType('TriggerPublicMfaSyncResult')
export class TriggerPublicMfaSyncResultType {
  @Field() jobId!: string;
  @Field() queue!: string;
  @Field() jobName!: string;
}

@InputType('ResearchMunicipalityFilter')
export class ResearchMunicipalityFilterInput {
  @Field(() => MunicipalCategory, { nullable: true })
  @IsOptional()
  @IsEnum(MunicipalCategory)
  category?: MunicipalCategory;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^(A|B1|B2|B3|B4|C1|C2)$/)
  miifCategory?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Z]{2,3}$/)
  provinceCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 80)
  search?: string;

  @Field(() => Boolean, { nullable: true, defaultValue: false })
  @IsOptional()
  @IsBoolean()
  includeDisestablished?: boolean;
}

@ArgsType()
export class ResearchMunicipalitiesArgs extends PageArgs {
  @Field(() => ResearchMunicipalityFilterInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => ResearchMunicipalityFilterInput)
  filter?: ResearchMunicipalityFilterInput;
}

@InputType('ResearchIndicatorsFilter')
export class ResearchIndicatorsFilterInput {
  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  demarcationCodes?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^(A|B1|B2|B3|B4|C1|C2)$/)
  miifCategory?: string;

  @Field(() => [Int], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  financialYears?: number[];

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  indicatorCodes?: string[];
}

@ArgsType()
export class ResearchIndicatorsArgs extends PageArgs {
  @Field(() => ResearchIndicatorsFilterInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => ResearchIndicatorsFilterInput)
  filter?: ResearchIndicatorsFilterInput;
}

@ArgsType()
export class ResearchDqReportArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{2,10}$/)
  demarcationCode?: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2009)
  @Max(2100)
  financialYearEnd?: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 60)
  cube?: string;
}

@InputType('RequestResearchExportInput')
export class RequestResearchExportInput {
  @Field(() => ExportFormat)
  @IsEnum(ExportFormat)
  format!: ExportFormat;

  @Field()
  @IsIn([
    'research_indicators',
    'research_budget_vs_actual',
    'research_dq_report',
    'research_municipal_dossier',
    'research_benchmarks',
    'research_procurement',
  ])
  dataset!: string;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  filter?: Record<string, unknown>;
}

export class RequestExportBody {
  @IsEnum(ExportFormat)
  format!: ExportFormat;

  @IsIn([
    'research_indicators',
    'research_budget_vs_actual',
    'research_dq_report',
    'research_municipal_dossier',
    'research_benchmarks',
    'research_procurement',
  ])
  dataset!: string;

  @IsOptional()
  filter?: Record<string, unknown>;
}

@InputType('TriggerPublicMfaSyncInput')
export class TriggerPublicMfaSyncInput {
  @Field(() => String, {
    nullable: true,
    description: 'Leave empty to sync all cube models & 257 municipalities.',
  })
  @IsOptional()
  @Length(2, 60)
  cube?: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  financialYearEnd?: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{2,10}$/)
  demarcationCode?: string;
}

@ObjectType('ResearchDataSource')
export class ResearchDataSourceType {
  @Field(() => ID)
  id!: string;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field()
  publishingOrganisation!: string;

  @Field(() => DataSourceCategory)
  category!: DataSourceCategory;

  @Field()
  baseUrl!: string;

  @Field(() => [String])
  allowedHosts!: string[];

  @Field()
  dataFormat!: string;

  @Field(() => DataSourceIntegrationType)
  integrationType!: DataSourceIntegrationType;

  @Field(() => DataSourceAuthType)
  authType!: DataSourceAuthType;

  @Field(() => String, { nullable: true })
  secretRef!: string | null;

  @Field()
  publicationFrequency!: string;

  @Field()
  enabled!: boolean;

  @Field(() => Date, { nullable: true })
  lastSuccessfulImportAt!: Date | null;

  @Field(() => Date, { nullable: true })
  lastAttemptedImportAt!: Date | null;

  @Field(() => String, { nullable: true })
  lastAvailablePeriod!: string | null;

  @Field(() => Int)
  consecutiveFailures!: number;

  @Field(() => String, { nullable: true })
  lastErrorMessage!: string | null;

  @Field(() => DataOwnershipClass)
  ownershipClass!: DataOwnershipClass;

  @Field()
  usageTerms!: string;

  @Field(() => String, { nullable: true })
  dataQualityNotes!: string | null;

  @Field(() => String, { nullable: true })
  syncScheduleCron!: string | null;

  @Field()
  autoIncrementalSync!: boolean;

  @Field()
  createdAt!: Date;

  @Field()
  updatedAt!: Date;
}

export const ResearchDataSourceConnection = connectionOf(ResearchDataSourceType, 'ResearchDataSource');

@ObjectType('ResearchDataset')
export class ResearchDatasetType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  dataSourceId!: string;

  @Field()
  dataSourceCode!: string;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field()
  category!: string;

  @Field(() => MfaSchemaVersion)
  schemaVersion!: MfaSchemaVersion;

  @Field()
  format!: string;

  @Field()
  updateCycle!: string;

  @Field()
  enabled!: boolean;

  @Field()
  isBlocked!: boolean;

  @Field(() => String, { nullable: true })
  blockReason!: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  availablePeriodsJson!: unknown;

  @Field(() => GraphQLJSON, { nullable: true })
  dimensionsJson!: unknown;

  @Field(() => GraphQLJSON, { nullable: true })
  measuresJson!: unknown;

  @Field(() => Date, { nullable: true })
  lastSyncedAt!: Date | null;

  @Field(() => String, { nullable: true })
  lastAvailablePeriod!: string | null;
}

export const ResearchDatasetConnection = connectionOf(ResearchDatasetType, 'ResearchDataset');

@ObjectType('ResearchDatasetVersion')
export class ResearchDatasetVersionType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  datasetId!: string;

  @Field()
  versionLabel!: string;

  @Field()
  schemaHash!: string;

  @Field()
  sourceUrl!: string;

  @Field(() => String, { nullable: true })
  bronzeUri!: string | null;

  @Field(() => Date, { nullable: true })
  publishedAt!: Date | null;

  @Field()
  detectedAt!: Date;

  @Field()
  schemaDriftDetected!: boolean;
}

@ObjectType('ResearchImportJob')
export class ResearchImportJobType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  dataSourceId!: string;

  @Field()
  dataSourceCode!: string;

  @Field(() => ID)
  datasetId!: string;

  @Field()
  datasetCode!: string;

  @Field(() => ID, { nullable: true })
  batchId!: string | null;

  @Field(() => IngestionImportMode)
  importMode!: IngestionImportMode;

  @Field(() => IngestionJobStatus)
  status!: IngestionJobStatus;

  @Field(() => [String])
  demarcationCodes!: string[];

  @Field(() => [Int])
  financialYears!: number[];

  @Field(() => GraphQLJSON, { nullable: true })
  checkpointJson!: unknown;

  @Field(() => Int)
  recordsExtracted!: number;

  @Field(() => Int)
  recordsLoaded!: number;

  @Field(() => Int)
  recordsRejected!: number;

  @Field(() => Int)
  attemptCount!: number;

  @Field()
  cancelRequested!: boolean;

  @Field()
  correlationId!: string;

  @Field()
  requestedBy!: string;

  @Field(() => Date, { nullable: true })
  startedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  finishedAt!: Date | null;

  @Field(() => String, { nullable: true })
  errorMessage!: string | null;

  @Field()
  createdAt!: Date;
}

export const ResearchImportJobConnection = connectionOf(ResearchImportJobType, 'ResearchImportJob');

@ObjectType('ResearchRejectedRecord')
export class ResearchRejectedRecordType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  batchId!: string;

  @Field(() => ID, { nullable: true })
  jobId!: string | null;

  @Field()
  cube!: string;

  @Field()
  rowRef!: string;

  @Field()
  reasonCode!: string;

  @Field()
  reasonDetail!: string;

  @Field(() => GraphQLJSON)
  rawPayloadJson!: unknown;

  @Field(() => RejectedRecordStatus)
  status!: RejectedRecordStatus;

  @Field(() => String, { nullable: true })
  triagedBy!: string | null;

  @Field(() => Date, { nullable: true })
  triagedAt!: Date | null;

  @Field(() => String, { nullable: true })
  triageNotes!: string | null;

  @Field()
  quarantinedAt!: Date;
}

export const ResearchRejectedRecordConnection = connectionOf(
  ResearchRejectedRecordType,
  'ResearchRejectedRecord',
);

@ArgsType()
export class ResearchDataSourcesArgs extends PageArgs {
  @Field(() => DataSourceCategory, { nullable: true })
  @IsOptional()
  @IsEnum(DataSourceCategory)
  category?: DataSourceCategory;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 100)
  search?: string;
}

@ArgsType()
export class ResearchDatasetsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 80)
  dataSourceCode?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  includeBlocked = false;
}

@ArgsType()
export class ResearchImportJobsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 80)
  dataSourceCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 80)
  datasetCode?: string;

  @Field(() => IngestionJobStatus, { nullable: true })
  @IsOptional()
  @IsEnum(IngestionJobStatus)
  status?: IngestionJobStatus;
}

@ArgsType()
export class ResearchRejectedRecordsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  batchId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  jobId?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 80)
  reasonCode?: string;

  @Field(() => RejectedRecordStatus, { nullable: true })
  @IsOptional()
  @IsEnum(RejectedRecordStatus)
  status?: RejectedRecordStatus;
}

@InputType('RegisterDataSourceInput')
export class RegisterDataSourceInput {
  @Field()
  @Matches(/^[a-z0-9][a-z0-9_-]{2,79}$/)
  code!: string;

  @Field()
  @Length(3, 200)
  name!: string;

  @Field()
  @Length(2, 200)
  publishingOrganisation!: string;

  @Field(() => DataSourceCategory)
  @IsEnum(DataSourceCategory)
  category!: DataSourceCategory;

  @Field()
  @Length(8, 500)
  baseUrl!: string;

  @Field(() => [String])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  allowedHosts!: string[];

  @Field()
  @Length(2, 80)
  dataFormat!: string;

  @Field(() => DataSourceIntegrationType)
  @IsEnum(DataSourceIntegrationType)
  integrationType!: DataSourceIntegrationType;

  @Field(() => DataSourceAuthType, { defaultValue: DataSourceAuthType.none })
  @IsEnum(DataSourceAuthType)
  authType: DataSourceAuthType = DataSourceAuthType.none;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(3, 200)
  secretRef?: string;

  @Field()
  @Length(2, 60)
  publicationFrequency!: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  enabled = false;

  @Field(() => DataOwnershipClass)
  @IsEnum(DataOwnershipClass)
  ownershipClass!: DataOwnershipClass;

  @Field()
  @Length(10, 2000)
  usageTerms!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 2000)
  dataQualityNotes?: string;
}

@InputType('UpdateDataSourceInput')
export class UpdateDataSourceInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(3, 200)
  name?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(8, 500)
  baseUrl?: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  allowedHosts?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 80)
  dataFormat?: string;

  @Field(() => DataSourceAuthType, { nullable: true })
  @IsOptional()
  @IsEnum(DataSourceAuthType)
  authType?: DataSourceAuthType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(3, 200)
  secretRef?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(2, 60)
  publicationFrequency?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(10, 2000)
  usageTerms?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 2000)
  dataQualityNotes?: string;
}

@InputType('SyncDataSourceMetadataInput')
export class SyncDataSourceMetadataInput {
  @Field()
  @Matches(/^[a-z0-9][a-z0-9_-]{2,79}$/)
  dataSourceCode!: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @IsString({ each: true })
  datasetCodes?: string[];

  @Field(() => Boolean, { defaultValue: true })
  @IsBoolean()
  discoverPeriods = true;

  @Field(() => Boolean, { defaultValue: true })
  @IsBoolean()
  syncMunicipalities = true;
}

@InputType('StartResearchImportInput')
export class StartResearchImportInput {
  @Field()
  @Matches(/^[a-z0-9][a-z0-9_-]{2,79}$/)
  dataSourceCode!: string;

  @Field()
  @Matches(/^[a-z0-9][a-z0-9_-]{1,79}$/)
  datasetCode!: string;

  @Field(() => IngestionImportMode, { defaultValue: IngestionImportMode.paginated_json })
  @IsEnum(IngestionImportMode)
  importMode: IngestionImportMode = IngestionImportMode.paginated_json;

  @Field(() => [String], {
    description: 'Target municipal demarcation codes (e.g. 8 metros). Bounded to <= 20 per import job.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @Matches(/^[A-Za-z0-9]{2,10}$/, { each: true })
  demarcationCodes!: string[];

  @Field(() => [Int], {
    description: 'Target mSCOA v2 financial years (2020 onwards).',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(2020, { each: true })
  @Max(2100, { each: true })
  financialYears!: number[];
}

@ObjectType('ResearchFinancialPeriod')
export class ResearchFinancialPeriodType {
  @Field(() => ID)
  id!: string;

  @Field(() => Int)
  financialYearEnd!: number;

  @Field(() => FinancialPeriodLength)
  periodLength!: FinancialPeriodLength;

  @Field(() => Int)
  financialPeriod!: number;

  @Field()
  periodLabel!: string;

  @Field()
  startDate!: Date;

  @Field()
  endDate!: Date;

  @Field(() => Int, { nullable: true })
  quarterNumber!: number | null;

  @Field()
  isAnnual!: boolean;

  @Field()
  isAuditAdjustment!: boolean;
}

@ObjectType('ResearchAnnualFinancialSummary')
export class ResearchAnnualFinancialSummaryType {
  @Field()
  demarcationCode!: string;

  @Field(() => Int)
  financialYearEnd!: number;

  @Field()
  periodLabel!: string;

  @Field(() => String, { nullable: true })
  actualBasis!: string | null;

  @Field(() => String, { nullable: true })
  budgetBasis!: string | null;

  @Field(() => Decimal, { nullable: true })
  operatingRevenueActual!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operatingRevenueBudget!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operatingExpenditureActual!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operatingExpenditureBudget!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operatingSurplusDeficit!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capitalAcquisitionActual!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capitalAcquisitionBudget!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  repairsMaintenanceActual!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  cashAndEquivalents!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  ppeAndInvestmentProperty!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  cashflowOperatingNet!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  cashflowYearEndBalance!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  agedDebtorsTotal!: Decimal | null;

  @Field(() => Int, { nullable: true })
  agedDebtorsSelectedPeriod!: number | null;

  @Field(() => Decimal, { nullable: true })
  agedCreditorsTotal!: Decimal | null;

  @Field(() => Int, { nullable: true })
  agedCreditorsSelectedPeriod!: number | null;

  @Field(() => Decimal, { nullable: true })
  grantsTransferred!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  grantsActualSpend!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  uifwTotal!: Decimal | null;

  @Field()
  isProvisional!: boolean;

  @Field(() => SourceAttributionType)
  source!: SourceAttributionType;

  @Field()
  attributionNotice!: string;
}

@ObjectType('ResearchIngestionMetrics')
export class ResearchIngestionMetricsType {
  @Field(() => Int)
  totalSources!: number;

  @Field(() => Int)
  enabledSources!: number;

  @Field(() => Int)
  healthySources!: number;

  @Field(() => Int)
  totalDatasets!: number;

  @Field(() => Int)
  activeDatasets!: number;

  @Field(() => Int)
  blockedDatasets!: number;

  @Field()
  totalSilverRows!: string;

  @Field(() => Int)
  openRejectedRecords!: number;

  @Field(() => Int)
  totalImportJobs!: number;

  @Field(() => Int)
  completedImportJobs!: number;

  @Field(() => Int)
  failedImportJobs!: number;
}

@InputType('TriggerIncrementalSyncInput')
export class TriggerIncrementalSyncInput {
  @Field()
  @Matches(/^[a-z0-9][a-z0-9_-]{2,79}$/)
  dataSourceCode!: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^[A-Za-z0-9]{2,10}$/, { each: true })
  demarcationCodes?: string[];

  @Field(() => [Int], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(2020, { each: true })
  @Max(2100, { each: true })
  financialYears?: number[];
}

@InputType('TriageRejectedRecordInput')
export class TriageRejectedRecordInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => RejectedRecordStatus)
  @IsEnum(RejectedRecordStatus)
  status!: RejectedRecordStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 1000)
  triageNotes?: string;
}

export enum ResearchFlowClass {
  revenue = 'revenue',
  expenditure = 'expenditure',
}

registerEnumType(ResearchFlowClass, {
  name: 'ResearchFlowClass',
  description: 'Operating statement flow class for mSCOA v2 revenue & expenditure breakdown.',
});

@InputType('UpdateDataSourceScheduleInput')
export class UpdateDataSourceScheduleInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(5, 60)
  syncScheduleCron?: string | null;

  @Field()
  @IsBoolean()
  autoIncrementalSync!: boolean;
}

@ObjectType('ResearchAuditOpinionBucket')
export class ResearchAuditOpinionBucketType {
  @Field()
  opinionCode!: string;

  @Field()
  opinionLabel!: string;

  @Field(() => Int)
  count!: number;
}

@ObjectType('ResearchNationalMetroRow')
export class ResearchNationalMetroRowType {
  @Field()
  demarcationCode!: string;

  @Field()
  municipalityName!: string;

  @Field()
  provinceCode!: string;

  @Field(() => String, { nullable: true })
  actualBasis!: string | null;

  @Field(() => Decimal, { nullable: true })
  operatingRevenue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operatingExpenditure!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  operatingSurplusDeficit!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capitalAcquisitionTotal!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  repairsMaintenance!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  uifwTotal!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  agedDebtorsTotal!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  agedCreditorsTotal!: Decimal | null;

  @Field(() => String, { nullable: true })
  auditOpinionCode!: string | null;

  @Field(() => String, { nullable: true })
  auditOpinionLabel!: string | null;
}

@ObjectType('ResearchNationalOverview')
export class ResearchNationalOverviewType {
  @Field(() => Int)
  financialYearEnd!: number;

  @Field()
  periodLabel!: string;

  @Field(() => Int)
  totalMunicipalitiesCatalogued!: number;

  @Field(() => Int)
  activeMetrosCount!: number;

  @Field(() => Int)
  metrosWithFinancialData!: number;

  @Field(() => Decimal, { nullable: true })
  aggregateOperatingRevenue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  aggregateOperatingExpenditure!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  aggregateCapitalAcquisition!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  aggregateRepairsMaintenance!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  aggregateUifwTotal!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  aggregateAgedDebtors!: Decimal | null;

  @Field(() => [ResearchAuditOpinionBucketType])
  auditOpinionDistribution!: ResearchAuditOpinionBucketType[];

  @Field(() => [ResearchNationalMetroRowType])
  metros!: ResearchNationalMetroRowType[];

  @Field(() => SourceAttributionType)
  source!: SourceAttributionType;

  @Field()
  periodicDataNotice!: string;

  @Field()
  disclaimer!: string;

  @Field()
  attributionNotice!: string;
}

@ObjectType('ResearchRevenueExpenditureItem')
export class ResearchRevenueExpenditureItemType {
  @Field()
  itemCode!: string;

  @Field()
  itemLabel!: string;

  @Field()
  isNonCashOpex!: boolean;

  @Field(() => Decimal, { nullable: true })
  actualAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  budgetAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  varianceAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  variancePct!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  shareOfActualPct!: Decimal | null;
}

@ObjectType('ResearchRevenueExpenditureReport')
export class ResearchRevenueExpenditureReportType {
  @Field()
  demarcationCode!: string;

  @Field(() => Int)
  financialYearEnd!: number;

  @Field(() => ResearchFlowClass)
  flowClass!: ResearchFlowClass;

  @Field(() => String, { nullable: true })
  actualBasis!: string | null;

  @Field(() => String, { nullable: true })
  budgetBasis!: string | null;

  @Field(() => Decimal, { nullable: true })
  totalActual!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  totalBudget!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  nonCashOpexTotal!: Decimal | null;

  @Field(() => [ResearchRevenueExpenditureItemType])
  rows!: ResearchRevenueExpenditureItemType[];

  @Field(() => SourceAttributionType)
  source!: SourceAttributionType;

  @Field()
  attributionNotice!: string;
}

@ObjectType('ResearchCapitalTypeMix')
export class ResearchCapitalTypeMixType {
  @Field()
  capitalTypeCode!: string;

  @Field(() => Decimal, { nullable: true })
  actualAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  budgetAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  shareOfActualPct!: Decimal | null;
}

@ObjectType('ResearchCapitalFunctionRow')
export class ResearchCapitalFunctionRowType {
  @Field()
  functionCode!: string;

  @Field()
  functionLabel!: string;

  @Field(() => Decimal, { nullable: true })
  newAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  renewalAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  upgradingAmount!: Decimal | null;

  @Field(() => Decimal)
  totalAmount!: Decimal;
}

@ObjectType('ResearchRepairsMaintenanceItem')
export class ResearchRepairsMaintenanceItemType {
  @Field()
  itemCode!: string;

  @Field()
  itemLabel!: string;

  @Field(() => Decimal, { nullable: true })
  actualAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  budgetAmount!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  shareOfActualPct!: Decimal | null;
}

@ObjectType('ResearchInfrastructureReport')
export class ResearchInfrastructureReportType {
  @Field()
  demarcationCode!: string;

  @Field(() => Int)
  financialYearEnd!: number;

  @Field(() => String, { nullable: true })
  actualBasis!: string | null;

  @Field(() => String, { nullable: true })
  budgetBasis!: string | null;

  @Field(() => Decimal, { nullable: true })
  capitalTotalActual!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  capitalTotalBudget!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  renewalAndUpgradingSharePct!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  repairsMaintenanceTotal!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  ppeAndInvestmentProperty!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  repairsMaintenancePctPpe!: Decimal | null;

  @Field(() => [ResearchCapitalTypeMixType])
  capitalMix!: ResearchCapitalTypeMixType[];

  @Field(() => [ResearchCapitalFunctionRowType])
  topCapitalFunctions!: ResearchCapitalFunctionRowType[];

  @Field(() => [ResearchRepairsMaintenanceItemType])
  repairsMaintenanceItems!: ResearchRepairsMaintenanceItemType[];

  @Field(() => SourceAttributionType)
  source!: SourceAttributionType;

  @Field()
  attributionNotice!: string;

  @Field()
  methodologyNotice!: string;
}

registerEnumType(BenchmarkMetricBasis, {
  name: 'BenchmarkMetricBasis',
  description: 'Normalisation basis for municipal peer-group benchmarking (raw, per_capita, per_household).',
});

registerEnumType(ProcurementProcessStatus, {
  name: 'ProcurementProcessStatus',
  description: 'Open Contracting Data Standard (OCDS) procurement process lifecycle status.',
});

registerEnumType(IctProcurementCategory, {
  name: 'IctProcurementCategory',
  description: 'Municipal ICT procurement domain classification.',
});

@ObjectType('ResearchBenchmarkDistribution')
export class ResearchBenchmarkDistributionType {
  @Field()
  metricCode!: string;

  @Field()
  metricLabel!: string;

  @Field()
  unit!: string;

  @Field(() => Int)
  financialYearEnd!: number;

  @Field()
  peerGroupCode!: string;

  @Field(() => BenchmarkMetricBasis)
  metricBasis!: BenchmarkMetricBasis;

  @Field(() => Int, { nullable: true })
  demographicYear!: number | null;

  @Field(() => Int)
  sampleSize!: number;

  @Field(() => Decimal, { nullable: true })
  minValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  p25Value!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  medianValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  p75Value!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  maxValue!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  meanValue!: Decimal | null;

  @Field(() => Int)
  nonComparableCount!: number;

  @Field()
  methodologyNote!: string;

  @Field()
  computedAt!: Date;
}

@ObjectType('ResearchBenchmarkEntry')
export class ResearchBenchmarkEntryType {
  @Field()
  demarcationCode!: string;

  @Field()
  municipalityName!: string;

  @Field()
  provinceCode!: string;

  @Field()
  peerGroupCode!: string;

  @Field(() => Decimal, { nullable: true })
  value!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  rawValue!: Decimal | null;

  @Field(() => Int, { nullable: true })
  denominatorValue!: number | null;

  @Field(() => String, { nullable: true })
  denominatorLabel!: string | null;

  @Field(() => Int, { nullable: true })
  demographicYear!: number | null;

  @Field(() => String, { nullable: true })
  demographicSource!: string | null;

  @Field(() => String, { nullable: true })
  valueBasis!: string | null;

  @Field()
  isProvisional!: boolean;

  @Field()
  boundaryChangeFlag!: boolean;

  @Field(() => String, { nullable: true })
  comparabilityWarning!: string | null;
}

@ObjectType('ResearchBenchmarkComparison')
export class ResearchBenchmarkComparisonType {
  @Field(() => ResearchBenchmarkDistributionType)
  distribution!: ResearchBenchmarkDistributionType;

  @Field(() => [ResearchBenchmarkEntryType])
  entries!: ResearchBenchmarkEntryType[];

  @Field(() => SourceAttributionType)
  source!: SourceAttributionType;

  @Field()
  periodicDataNotice!: string;

  @Field()
  disclaimer!: string;

  @Field()
  attributionNotice!: string;
}

@ObjectType('ResearchMunicipalityMapPoint')
export class ResearchMunicipalityMapPointType {
  @Field()
  demarcationCode!: string;

  @Field()
  municipalityName!: string;

  @Field()
  provinceCode!: string;

  @Field()
  category!: string;

  @Field(() => String, { nullable: true })
  miifCategory!: string | null;

  @Field(() => Float)
  centroidLat!: number;

  @Field(() => Float)
  centroidLng!: number;

  @Field(() => Int, { nullable: true })
  population!: number | null;

  @Field(() => Int, { nullable: true })
  households!: number | null;

  @Field(() => Int, { nullable: true })
  demographicYear!: number | null;

  @Field()
  boundaryChangeFlag!: boolean;

  @Field()
  metricCode!: string;

  @Field()
  metricLabel!: string;

  @Field()
  metricUnit!: string;

  @Field(() => Decimal, { nullable: true })
  metricValue!: Decimal | null;

  @Field(() => String, { nullable: true })
  valueBasis!: string | null;

  @Field(() => String, { nullable: true })
  auditOpinionCode!: string | null;

  @Field(() => String, { nullable: true })
  auditOpinionLabel!: string | null;
}

@ObjectType('ResearchProcurementTender')
export class ResearchProcurementTenderType {
  @Field(() => ID)
  id!: string;

  @Field()
  externalTenderId!: string;

  @Field()
  title!: string;

  @Field(() => String, { nullable: true })
  status!: string | null;

  @Field(() => Decimal, { nullable: true })
  valueAmount!: Decimal | null;

  @Field(() => String, { nullable: true })
  valueCurrency!: string | null;

  @Field(() => Date, { nullable: true })
  submissionDeadline!: Date | null;

  @Field(() => Date, { nullable: true })
  briefingDate!: Date | null;

  @Field(() => GraphQLJSON, { nullable: true })
  documentsJson!: unknown;
}

@ObjectType('ResearchProcurementAward')
export class ResearchProcurementAwardType {
  @Field(() => ID)
  id!: string;

  @Field()
  externalAwardId!: string;

  @Field(() => ID, { nullable: true })
  supplierId!: string | null;

  @Field(() => String, { nullable: true })
  supplierName!: string | null;

  @Field(() => String, { nullable: true })
  title!: string | null;

  @Field(() => String, { nullable: true })
  status!: string | null;

  @Field(() => Date, { nullable: true })
  awardDate!: Date | null;

  @Field(() => Decimal, { nullable: true })
  valueAmount!: Decimal | null;

  @Field(() => String, { nullable: true })
  valueCurrency!: string | null;
}

@ObjectType('ResearchProcurementContract')
export class ResearchProcurementContractType {
  @Field(() => ID)
  id!: string;

  @Field()
  externalContractId!: string;

  @Field(() => ID, { nullable: true })
  awardId!: string | null;

  @Field(() => ID, { nullable: true })
  supplierId!: string | null;

  @Field(() => String, { nullable: true })
  title!: string | null;

  @Field(() => String, { nullable: true })
  status!: string | null;

  @Field(() => Date, { nullable: true })
  signedDate!: Date | null;

  @Field(() => Date, { nullable: true })
  periodStartDate!: Date | null;

  @Field(() => Date, { nullable: true })
  periodEndDate!: Date | null;

  @Field(() => Decimal, { nullable: true })
  valueAmount!: Decimal | null;

  @Field(() => String, { nullable: true })
  valueCurrency!: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  amendmentsJson!: unknown;
}

@ObjectType('ResearchProcurementProcess')
export class ResearchProcurementProcessType {
  @Field(() => ID)
  id!: string;

  @Field()
  ocid!: string;

  @Field(() => String, { nullable: true })
  demarcationCode!: string | null;

  @Field()
  buyerName!: string;

  @Field(() => String, { nullable: true })
  buyerIdentifier!: string | null;

  @Field()
  title!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => ProcurementProcessStatus)
  status!: ProcurementProcessStatus;

  @Field(() => String, { nullable: true })
  procurementMethod!: string | null;

  @Field(() => String, { nullable: true })
  mainCategory!: string | null;

  @Field()
  isIctRelated!: boolean;

  @Field(() => IctProcurementCategory, { nullable: true })
  ictCategory!: IctProcurementCategory | null;

  @Field(() => Date, { nullable: true })
  publishedDate!: Date | null;

  @Field(() => Date, { nullable: true })
  tenderStartDate!: Date | null;

  @Field(() => Date, { nullable: true })
  tenderEndDate!: Date | null;

  @Field()
  sourceUrl!: string;

  @Field()
  coverageLimitationNote!: string;

  @Field()
  isSynthetic!: boolean;

  @Field()
  retrievedAt!: Date;

  @Field(() => [ResearchProcurementTenderType])
  tenders!: ResearchProcurementTenderType[];

  @Field(() => [ResearchProcurementAwardType])
  awards!: ResearchProcurementAwardType[];

  @Field(() => [ResearchProcurementContractType])
  contracts!: ResearchProcurementContractType[];
}

export const ResearchProcurementProcessConnection = connectionOf(
  ResearchProcurementProcessType,
  'ResearchProcurementProcess',
);

@ObjectType('ResearchSupplierSummary')
export class ResearchSupplierSummaryType {
  @Field(() => ID)
  id!: string;

  @Field(() => String, { nullable: true })
  identifierScheme!: string | null;

  @Field(() => String, { nullable: true })
  identifierId!: string | null;

  @Field()
  legalName!: string;

  @Field(() => String, { nullable: true })
  provinceCode!: string | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  awardCount!: number;

  @Field(() => Int)
  contractCount!: number;

  @Field(() => Decimal, { nullable: true })
  disclosedAwardTotal!: Decimal | null;

  @Field(() => Decimal, { nullable: true })
  disclosedContractTotal!: Decimal | null;

  @Field(() => [String])
  municipalitiesServed!: string[];

  @Field()
  firstSeenAt!: Date;

  @Field()
  lastSeenAt!: Date;
}

export const ResearchSupplierConnection = connectionOf(ResearchSupplierSummaryType, 'ResearchSupplier');

@ObjectType('ResearchSupplierAwardRecord')
export class ResearchSupplierAwardRecordType {
  @Field(() => ID)
  id!: string;

  @Field()
  ocid!: string;

  @Field(() => String, { nullable: true })
  demarcationCode!: string | null;

  @Field()
  buyerName!: string;

  @Field()
  processTitle!: string;

  @Field(() => String, { nullable: true })
  awardTitle!: string | null;

  @Field(() => String, { nullable: true })
  status!: string | null;

  @Field(() => Date, { nullable: true })
  awardDate!: Date | null;

  @Field(() => Decimal, { nullable: true })
  valueAmount!: Decimal | null;

  @Field(() => String, { nullable: true })
  valueCurrency!: string | null;

  @Field()
  isIctRelated!: boolean;
}

@ObjectType('ResearchSupplierProfile')
export class ResearchSupplierProfileType {
  @Field(() => ResearchSupplierSummaryType)
  supplier!: ResearchSupplierSummaryType;

  @Field(() => [ResearchSupplierAwardRecordType])
  awards!: ResearchSupplierAwardRecordType[];

  @Field()
  coverageLimitationNote!: string;
}

@ArgsType()
export class ResearchProcurementArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 120)
  search?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{2,10}$/)
  demarcationCode?: string;

  @Field(() => ProcurementProcessStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ProcurementProcessStatus)
  status?: ProcurementProcessStatus;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isIctRelated?: boolean;

  @Field(() => IctProcurementCategory, { nullable: true })
  @IsOptional()
  @IsEnum(IctProcurementCategory)
  ictCategory?: IctProcurementCategory;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  closingWithinDays?: number;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  includeSynthetic = false;
}

@ArgsType()
export class ResearchSuppliersArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Length(1, 120)
  search?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{2,10}$/)
  demarcationCode?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isIctOnly?: boolean;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  includeSynthetic = false;
}

@InputType('TriggerOcdsSyncInput')
export class TriggerOcdsSyncInput {
  @Field()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateFrom!: string;

  @Field()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateTo!: string;

  @Field(() => Int, { defaultValue: 50 })
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 50;

  @Field(() => Int, { defaultValue: 5 })
  @IsInt()
  @Min(1)
  @Max(20)
  maxPages = 5;
}

@InputType('TriggerBenchmarkComputationInput')
export class TriggerBenchmarkComputationInput {
  @Field(() => [Int], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(2020, { each: true })
  @Max(2100, { each: true })
  financialYears?: number[];

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  peerGroupCodes?: string[];

  @Field(() => Int, { defaultValue: 2022 })
  @IsInt()
  @Min(2011)
  @Max(2100)
  demographicYear = 2022;
}
