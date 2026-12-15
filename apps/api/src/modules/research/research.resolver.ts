import { Args, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import { BenchmarkMetricBasis, FinancialPeriodLength } from '@m360/database';
import type { AppAbility } from '@m360/permissions';

import { PageArgs, type Connection } from '../../common/graphql/pagination.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, OptionalTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { ResearchService } from './research.service.js';
import {
  AgedDebtorGroupBy,
  PublicDqResultConnection,
  RegisterDataSourceInput,
  RequestResearchExportInput,
  ResearchAgedAccountReportType,
  ResearchAnnualFinancialSummaryType,
  ResearchBenchmarkComparisonType,
  ResearchBudgetVsActualReportType,
  ResearchCubeStatusType,
  ResearchDataSourceConnection,
  ResearchDataSourceType,
  ResearchDataSourcesArgs,
  ResearchDatasetConnection,
  ResearchDatasetVersionType,
  ResearchDatasetsArgs,
  ResearchDqReportArgs,
  ResearchExportJobConnection,
  ResearchExportJobType,
  ResearchFinancialPeriodType,
  ResearchFlowClass,
  ResearchImportJobConnection,
  ResearchImportJobType,
  ResearchImportJobsArgs,
  ResearchIndicatorDefinitionConnection,
  ResearchIndicatorValueConnection,
  ResearchIndicatorsArgs,
  ResearchInfrastructureReportType,
  ResearchIngestionMetricsType,
  ResearchMunicipalitiesArgs,
  ResearchMunicipalityConnection,
  ResearchMunicipalityMapPointType,
  ResearchMunicipalityProfileType,
  ResearchNationalOverviewType,
  ResearchProcurementArgs,
  ResearchProcurementProcessConnection,
  ResearchProcurementProcessType,
  ResearchRejectedRecordConnection,
  ResearchRejectedRecordType,
  ResearchRejectedRecordsArgs,
  ResearchRevenueExpenditureReportType,
  ResearchSupplierConnection,
  ResearchSupplierProfileType,
  ResearchSuppliersArgs,
  ResearchTrendsReportType,
  StartResearchImportInput,
  SyncDataSourceMetadataInput,
  TriageRejectedRecordInput,
  TriggerBenchmarkComputationInput,
  TriggerIncrementalSyncInput,
  TriggerOcdsSyncInput,
  TriggerPublicMfaSyncInput,
  TriggerPublicMfaSyncResultType,
  UpdateDataSourceInput,
  UpdateDataSourceScheduleInput,
  type PublicDqResultType,
  type ResearchDatasetType,
  type ResearchIndicatorDefinitionType,
  type ResearchIndicatorValueType,
  type ResearchMunicipalityType,
  type ResearchSupplierSummaryType,
} from './research.types.js';

/**
 * Thin GraphQL presentation resolver for M360 Research (Phase 2).
 * Enforces `@RequireModule('research')`, `@RequireFeature(...)`, and CASL `@CheckPolicies(...)`.
 */
@Resolver()
export class ResearchResolver {
  constructor(private readonly service: ResearchService) {}

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchMunicipalityConnection, {
    description:
      'Lists South African municipalities (257 active) with MIIF peer group filters (RES-2, RES-9).',
  })
  researchMunicipalities(
    @CurrentAbility() ability: AppAbility,
    @Args() args: ResearchMunicipalitiesArgs,
  ): Promise<Connection<ResearchMunicipalityType>> {
    return this.service.listMunicipalities(ability, {
      ...(args.filter ? { filter: args.filter } : {}),
      first: args.first,
      after: args.after ?? null,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchMunicipalityProfileType, {
    description:
      'Returns a municipality financial research profile with versioned indicators, audit opinions, and source notices (RES-2).',
  })
  researchMunicipalityProfile(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int, nullable: true }) financialYearEnd?: number | null,
  ): Promise<ResearchMunicipalityProfileType> {
    return this.service.getMunicipalityProfile(ability, demarcationCode, financialYearEnd ?? null);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchIndicatorDefinitionConnection, {
    description:
      'Lists versioned Research indicator definitions with origin, methodology, and formula citations (E8-1, C9).',
  })
  researchIndicatorDefinitions(
    @CurrentAbility() ability: AppAbility,
    @Args() page: PageArgs,
    @Args('category', { type: () => String, nullable: true }) category?: string | null,
  ): Promise<Connection<ResearchIndicatorDefinitionType>> {
    return this.service.listIndicatorDefinitions(ability, {
      category: category ?? null,
      first: page.first,
      after: page.after ?? null,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.peer_comparisons')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchIndicatorValueConnection, {
    description:
      'Compares versioned Research indicators across municipalities, peer groups, and mSCOA v2 financial years (RES-3, RES-R5).',
  })
  researchIndicators(
    @CurrentAbility() ability: AppAbility,
    @Args() args: ResearchIndicatorsArgs,
  ): Promise<Connection<ResearchIndicatorValueType>> {
    return this.service.queryIndicators(ability, {
      ...(args.filter?.demarcationCodes ? { demarcationCodes: args.filter.demarcationCodes } : {}),
      miifCategory: args.filter?.miifCategory ?? null,
      ...(args.filter?.financialYears ? { financialYears: args.filter.financialYears } : {}),
      ...(args.filter?.indicatorCodes ? { indicatorCodes: args.filter.indicatorCodes } : {}),
      first: args.first,
      after: args.after ?? null,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchBudgetVsActualReportType, {
    description:
      'Returns operating revenue & expenditure budget vs actual per mSCOA function (line_item only, Q1/Q2, RES-4).',
  })
  researchBudgetVsActual(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int }) financialYearEnd: number,
    @Args('budgetAmountType', { type: () => String, defaultValue: 'ADJB' }) budgetAmountType: string,
    @Args('actualAmountType', { type: () => String, defaultValue: 'AUDA' }) actualAmountType: string,
  ): Promise<ResearchBudgetVsActualReportType> {
    return this.service.getBudgetVsActual(ability, {
      demarcationCode,
      financialYearEnd,
      budgetAmountType,
      actualAmountType,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchAgedAccountReportType, {
    description: 'Returns aged debtor analysis without double-counting customer groups (RES-5).',
  })
  researchAgedDebtors(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int }) financialYearEnd: number,
    @Args('amountType', { type: () => String, defaultValue: 'ACT' }) amountType: string,
    @Args('financialPeriod', { type: () => Int, nullable: true }) financialPeriod?: number | null,
    @Args('groupBy', { type: () => AgedDebtorGroupBy, defaultValue: AgedDebtorGroupBy.income_source })
    groupBy: AgedDebtorGroupBy = AgedDebtorGroupBy.income_source,
  ): Promise<ResearchAgedAccountReportType> {
    return this.service.getAgedDebtors(ability, {
      demarcationCode,
      financialYearEnd,
      amountType,
      financialPeriod: financialPeriod ?? null,
      groupBy,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchAgedAccountReportType, {
    description: 'Returns aged creditor analysis excluding top-10 creditor duplicate lines (RES-5).',
  })
  researchAgedCreditors(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int }) financialYearEnd: number,
    @Args('amountType', { type: () => String, defaultValue: 'ACT' }) amountType: string,
    @Args('financialPeriod', { type: () => Int, nullable: true }) financialPeriod?: number | null,
  ): Promise<ResearchAgedAccountReportType> {
    return this.service.getAgedCreditors(ability, {
      demarcationCode,
      financialYearEnd,
      amountType,
      financialPeriod: financialPeriod ?? null,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchTrendsReportType, {
    description:
      'Returns multi-year mSCOA v2 trends for R&M, capital spend, grants, UIFW, and AGSA audit opinions (RES-6, RES-10).',
  })
  researchTrends(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('fromYear', { type: () => Int, defaultValue: 2020 }) fromYear: number,
    @Args('toYear', { type: () => Int, defaultValue: 2025 }) toYear: number,
  ): Promise<ResearchTrendsReportType> {
    return this.service.getTrends(ability, { demarcationCode, fromYear, toYear });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => PublicDqResultConnection, {
    description: 'Returns Q1-Q9 validation and completeness check results per municipality and year (RES-7).',
  })
  researchDataQualityReport(
    @CurrentAbility() ability: AppAbility,
    @Args() args: ResearchDqReportArgs,
  ): Promise<Connection<PublicDqResultType>> {
    return this.service.getDataQualityReport(ability, {
      demarcationCode: args.demarcationCode ?? null,
      financialYearEnd: args.financialYearEnd ?? null,
      cube: args.cube ?? null,
      first: args.first,
      after: args.after ?? null,
    });
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => [ResearchCubeStatusType], {
    description:
      'Lists National Treasury cube freshness, schema drift flags, and latest batch ingestion status.',
  })
  researchPipelineStatus(@CurrentAbility() ability: AppAbility): Promise<ResearchCubeStatusType[]> {
    return this.service.listPipelineStatus(ability);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => TriggerPublicMfaSyncResultType, {
    description:
      'Enqueues a National Treasury Municipal Finance API model sync or cube extraction job (platform_admin only).',
  })
  triggerPublicMfaSync(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input') input: TriggerPublicMfaSyncInput,
  ): Promise<TriggerPublicMfaSyncResultType> {
    return this.service.triggerPublicMfaSync(ability, input, correlationId);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.peer_comparisons')
  @CheckPolicies((ability) => ability.can('create', 'ResearchExport'))
  @Mutation(() => ResearchExportJobType, {
    description:
      'Requests an asynchronous attributed CSV/XLSX Research export stored in tenant S3 (E8-6, Idempotency-Key supported).',
  })
  requestResearchExport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input') input: RequestResearchExportInput,
  ): Promise<ResearchExportJobType> {
    return this.service.requestExport(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.peer_comparisons')
  @CheckPolicies((ability) => ability.can('read', 'ResearchExport'))
  @Query(() => ResearchExportJobConnection, {
    description: 'Lists tenant-scoped asynchronous Research export jobs and download links.',
  })
  researchExports(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() page: PageArgs,
  ): Promise<Connection<ResearchExportJobType>> {
    return this.service.listExports(tenant, principal, ability, {
      first: page.first,
      after: page.after ?? null,
    });
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchDataSourceConnection, {
    description:
      'Lists registered South African public data sources with SSRF allowlists, health status, and attribution terms (Phase 2 Sprint 1).',
  })
  researchDataSources(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchDataSourcesArgs,
  ): Promise<Connection<ResearchDataSourceType>> {
    return this.service.listDataSources(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchDataSourceType, {
    description: 'Returns details and ingestion health for a single registered public data source.',
  })
  researchDataSource(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args('code') code: string,
  ): Promise<ResearchDataSourceType> {
    return this.service.getDataSourceByCode(ability, tenant, code);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchDataSourceType, {
    description:
      'Registers an authorised public data source with SSRF destination allowlist & secret-reference validation (platform_admin only).',
  })
  registerDataSource(
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RegisterDataSourceInput,
  ): Promise<ResearchDataSourceType> {
    return this.service.registerDataSource(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchDataSourceType, {
    description:
      'Updates a registered public data source configuration or enabled state (platform_admin only).',
  })
  updateDataSource(
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpdateDataSourceInput,
  ): Promise<ResearchDataSourceType> {
    return this.service.updateDataSource(ability, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchDatasetConnection, {
    description:
      'Lists discovered public datasets with schema version (v1/v2), discovered financial periods, and POPIA block indicators.',
  })
  researchDatasets(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchDatasetsArgs,
  ): Promise<Connection<ResearchDatasetType>> {
    return this.service.listDatasets(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => [ResearchDatasetVersionType], {
    description: 'Lists versioned metadata snapshots and schema drift history for a registered dataset.',
  })
  researchDatasetVersions(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args('datasetId', { type: () => ID }) datasetId: string,
    @Args('first', { type: () => Int, defaultValue: 20 }) first: number,
  ): Promise<ResearchDatasetVersionType[]> {
    return this.service.listDatasetVersions(ability, tenant, datasetId, first);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => TriggerPublicMfaSyncResultType, {
    description:
      'Enqueues dataset metadata, financial period discovery, and schema drift sync for a registered DataSource (platform_admin only).',
  })
  syncDataSourceMetadata(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input') input: SyncDataSourceMetadataInput,
  ): Promise<TriggerPublicMfaSyncResultType> {
    return this.service.syncDataSourceMetadata(ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchImportJobType, {
    description:
      'Starts a bounded, checkpointed, cancellable public dataset import job in paginated JSON or bulk CSV mode (platform_admin only).',
  })
  startResearchImport(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CorrelationId() correlationId: string,
    @Args('input') input: StartResearchImportInput,
  ): Promise<ResearchImportJobType> {
    return this.service.startResearchImport(ability, principal, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchImportJobType, {
    description:
      'Requests cancellation of an active or queued public dataset import job (platform_admin only).',
  })
  cancelResearchImportJob(
    @CurrentAbility() ability: AppAbility,
    @Args('jobId', { type: () => ID }) jobId: string,
  ): Promise<ResearchImportJobType> {
    return this.service.cancelResearchImportJob(ability, jobId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchImportJobType, {
    description:
      'Resumes/retries a failed or cancelled import job from its last checkpoint (platform_admin only).',
  })
  retryResearchImportJob(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('jobId', { type: () => ID }) jobId: string,
  ): Promise<ResearchImportJobType> {
    return this.service.retryResearchImportJob(ability, jobId, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchImportJobConnection, {
    description: 'Lists public dataset ingestion jobs with checkpoint state, counts, and status.',
  })
  researchImportJobs(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchImportJobsArgs,
  ): Promise<Connection<ResearchImportJobType>> {
    return this.service.listImportJobs(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchRejectedRecordConnection, {
    description: 'Lists quarantined malformed source records with lineage to Bronze batches and import jobs.',
  })
  researchRejectedRecords(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args() args: ResearchRejectedRecordsArgs,
  ): Promise<Connection<ResearchRejectedRecordType>> {
    return this.service.listRejectedRecords(ability, tenant, args);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => [ResearchFinancialPeriodType], {
    description:
      'Lists conformed South African municipal financial calendar periods (1 July -> 30 June, FY2020+; Phase 2 Sprint 2).',
  })
  researchFinancialPeriods(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
    @Args('financialYearEnd', { type: () => Int, nullable: true }) financialYearEnd?: number | null,
    @Args('periodLength', { type: () => FinancialPeriodLength, nullable: true })
    periodLength?: FinancialPeriodLength | null,
    @Args('includeAuditAdjustments', { type: () => Boolean, defaultValue: false })
    includeAuditAdjustments = false,
    @Args('first', { type: () => Int, defaultValue: 50 }) first = 50,
  ): Promise<ResearchFinancialPeriodType[]> {
    return this.service.listFinancialPeriods(ability, tenant, {
      financialYearEnd: financialYearEnd ?? null,
      periodLength: periodLength ?? null,
      includeAuditAdjustments,
      first,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchAnnualFinancialSummaryType, {
    description:
      'Returns anti-double-counted annual financial summary from cube-specific Silver views (NULL preserved when unavailable; Phase 2 Sprint 2).',
  })
  researchFinancialSummary(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int }) financialYearEnd: number,
  ): Promise<ResearchAnnualFinancialSummaryType> {
    return this.service.getAnnualFinancialSummary(ability, demarcationCode, financialYearEnd);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline') || ability.can('read', 'ResearchData'))
  @Query(() => ResearchIngestionMetricsType, {
    description:
      'Returns aggregate public ingestion health & volume metrics (loaded Silver rows, open quarantine count, job stats; Phase 2 Sprint 2).',
  })
  researchIngestionMetrics(
    @CurrentAbility() ability: AppAbility,
    @OptionalTenant() tenant: ResolvedTenantContext | undefined,
  ): Promise<ResearchIngestionMetricsType> {
    return this.service.getIngestionMetrics(ability, tenant);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => TriggerPublicMfaSyncResultType, {
    description:
      'Enqueues incremental delta sync detecting changed DatasetVersions and importing only modified metro slices (platform_admin only).',
  })
  triggerIncrementalSync(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input') input: TriggerIncrementalSyncInput,
  ): Promise<TriggerPublicMfaSyncResultType> {
    return this.service.triggerIncrementalSync(ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchRejectedRecordType, {
    description:
      'Triages a quarantined RejectedRecord (dismissed or reprocessed) with operator attribution and notes (platform_admin only).',
  })
  triageRejectedRecord(
    @CurrentAbility() ability: AppAbility,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: TriageRejectedRecordInput,
  ): Promise<ResearchRejectedRecordType> {
    return this.service.triageRejectedRecord(ability, principal, input);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => ResearchDataSourceType, {
    description:
      'Configures the automated 5-field cron incremental sync schedule for a registered DataSource (platform_admin only).',
  })
  updateDataSourceSchedule(
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpdateDataSourceScheduleInput,
  ): Promise<ResearchDataSourceType> {
    return this.service.updateDataSourceSchedule(ability, input);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchNationalOverviewType, {
    description:
      'Returns the national 8-metro financial overview & AGSA audit opinion distribution from Gold materialized views (Phase 2 Sprint 3).',
  })
  researchNationalOverview(
    @CurrentAbility() ability: AppAbility,
    @Args('financialYearEnd', { type: () => Int, defaultValue: 2023 }) financialYearEnd = 2023,
  ): Promise<ResearchNationalOverviewType> {
    return this.service.getNationalOverview(ability, financialYearEnd);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchRevenueExpenditureReportType, {
    description:
      'Returns mSCOA v2 operating revenue or expenditure item breakdown with budget variance, share %, and non-cash opex flags (Phase 2 Sprint 3).',
  })
  researchRevenueExpenditureAnalysis(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int }) financialYearEnd: number,
    @Args('flowClass', { type: () => ResearchFlowClass }) flowClass: ResearchFlowClass,
    @Args('actualAmountType', { type: () => String, nullable: true }) actualAmountType?: string | null,
    @Args('budgetAmountType', { type: () => String, nullable: true }) budgetAmountType?: string | null,
  ): Promise<ResearchRevenueExpenditureReportType> {
    return this.service.getRevenueExpenditureAnalysis(ability, {
      demarcationCode,
      financialYearEnd,
      flowClass,
      actualAmountType: actualAmountType ?? null,
      budgetAmountType: budgetAmountType ?? null,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchInfrastructureReportType, {
    description:
      'Returns capital NEW/RENEWAL/UPGRADING mix, top capital functions, and repairs & maintenance breakdown from Gold views (Phase 2 Sprint 3).',
  })
  researchInfrastructureIntelligence(
    @CurrentAbility() ability: AppAbility,
    @Args('demarcationCode') demarcationCode: string,
    @Args('financialYearEnd', { type: () => Int }) financialYearEnd: number,
    @Args('actualAmountType', { type: () => String, nullable: true }) actualAmountType?: string | null,
    @Args('budgetAmountType', { type: () => String, nullable: true }) budgetAmountType?: string | null,
  ): Promise<ResearchInfrastructureReportType> {
    return this.service.getInfrastructureIntelligence(ability, {
      demarcationCode,
      financialYearEnd,
      actualAmountType: actualAmountType ?? null,
      budgetAmountType: budgetAmountType ?? null,
    });
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => TriggerPublicMfaSyncResultType, {
    description:
      'Enqueues a BullMQ Analytics job to refresh Gold Research PostgreSQL materialized views concurrently (platform_admin only).',
  })
  refreshResearchViews(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('concurrently', { type: () => Boolean, defaultValue: true }) concurrently = true,
  ): Promise<TriggerPublicMfaSyncResultType> {
    return this.service.refreshResearchViews(ability, concurrently, correlationId);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.peer_comparisons')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchBenchmarkComparisonType, {
    description:
      'Returns peer-group statistical benchmark distributions (min/Q1/median/Q3/max/mean) with raw, per-capita, or per-household values and comparability warnings (Phase 2 Sprint 4).',
  })
  researchBenchmarks(
    @CurrentAbility() ability: AppAbility,
    @Args('metricCode') metricCode: string,
    @Args('financialYearEnd', { type: () => Int, defaultValue: 2023 }) financialYearEnd = 2023,
    @Args('peerGroupCode', { type: () => String, defaultValue: 'A' }) peerGroupCode = 'A',
    @Args('metricBasis', { type: () => BenchmarkMetricBasis, defaultValue: BenchmarkMetricBasis.raw })
    metricBasis: BenchmarkMetricBasis = BenchmarkMetricBasis.raw,
    @Args('demarcationCodes', { type: () => [String], nullable: true }) demarcationCodes?: string[] | null,
    @Args('demographicYear', { type: () => Int, defaultValue: 2022 }) demographicYear = 2022,
  ): Promise<ResearchBenchmarkComparisonType> {
    return this.service.getBenchmarkComparison(ability, {
      metricCode,
      financialYearEnd,
      peerGroupCode,
      metricBasis,
      demarcationCodes: demarcationCodes ?? null,
      demographicYear,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => [ResearchMunicipalityMapPointType], {
    description:
      'Returns WGS 84 civic centre map points with benchmarked financial metrics and AGSA audit opinions for MapLibre GL JS spatial comparison (Phase 2 Sprint 4).',
  })
  researchMunicipalityMapPoints(
    @CurrentAbility() ability: AppAbility,
    @Args('financialYearEnd', { type: () => Int, defaultValue: 2023 }) financialYearEnd = 2023,
    @Args('metricCode', { type: () => String, defaultValue: 'finance.operating_revenue' })
    metricCode = 'finance.operating_revenue',
    @Args('metricBasis', { type: () => BenchmarkMetricBasis, defaultValue: BenchmarkMetricBasis.per_capita })
    metricBasis: BenchmarkMetricBasis = BenchmarkMetricBasis.per_capita,
    @Args('peerGroupCode', { type: () => String, defaultValue: 'A' }) peerGroupCode = 'A',
  ): Promise<ResearchMunicipalityMapPointType[]> {
    return this.service.getMunicipalityMapPoints(ability, {
      financialYearEnd,
      metricCode,
      metricBasis,
      peerGroupCode,
    });
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchProcurementProcessConnection, {
    description:
      'Searches public OCDS municipal procurement processes with ICT classification, deadline windows, and coverage limitation disclosures (Phase 2 Sprint 4).',
  })
  researchProcurementProcesses(
    @CurrentAbility() ability: AppAbility,
    @Args() args: ResearchProcurementArgs,
  ): Promise<Connection<ResearchProcurementProcessType>> {
    return this.service.listProcurementProcesses(ability, args);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchProcurementProcessType, {
    description:
      'Returns a single OCDS procurement process with tenders, awards, contracts, amendments, and source attribution (Phase 2 Sprint 4).',
  })
  researchProcurementProcess(
    @CurrentAbility() ability: AppAbility,
    @Args('ocid') ocid: string,
  ): Promise<ResearchProcurementProcessType> {
    return this.service.getProcurementProcessByOcid(ability, ocid);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchSupplierConnection, {
    description:
      'Lists publicly disclosed procurement suppliers with award/contract counts, disclosed totals (NULL when undisclosed), and municipalities served (Phase 2 Sprint 4).',
  })
  researchSuppliers(
    @CurrentAbility() ability: AppAbility,
    @Args() args: ResearchSuppliersArgs,
  ): Promise<Connection<ResearchSupplierSummaryType>> {
    return this.service.listSuppliers(ability, args);
  }

  @RequireTenant()
  @RequireModule('research')
  @RequireFeature('research.finance_benchmarks')
  @CheckPolicies((ability) => ability.can('read', 'ResearchData'))
  @Query(() => ResearchSupplierProfileType, {
    description:
      'Returns a supplier intelligence profile with publicly disclosed OCDS awards and municipal footprint (Phase 2 Sprint 4).',
  })
  researchSupplierProfile(
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<ResearchSupplierProfileType> {
    return this.service.getSupplierProfile(ability, id);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => TriggerPublicMfaSyncResultType, {
    description:
      'Enqueues a bounded National Treasury OCDS API procurement synchronisation job (platform_admin only).',
  })
  triggerOcdsProcurementSync(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input') input: TriggerOcdsSyncInput,
  ): Promise<TriggerPublicMfaSyncResultType> {
    return this.service.triggerOcdsProcurementSync(ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'PublicPipeline'))
  @Mutation(() => TriggerPublicMfaSyncResultType, {
    description:
      'Enqueues a BullMQ Analytics job to compute and persist peer-group municipal benchmarks (platform_admin only).',
  })
  triggerBenchmarkComputation(
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { nullable: true }) input?: TriggerBenchmarkComputationInput,
  ): Promise<TriggerPublicMfaSyncResultType> {
    return this.service.triggerBenchmarkComputation(ability, input, correlationId);
  }
}
