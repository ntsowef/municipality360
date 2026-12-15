import { createHash } from 'node:crypto';

import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  BenchmarkMetricBasis,
  BenchmarkRepository,
  computeRequestHash,
  DataSourceRepository,
  DocumentRepository,
  ExportJobRepository,
  FinancialViewRepository,
  IdempotencyRepository,
  OutboxRepository,
  peerGroupLabelFor,
  ProcurementRepository,
  ResearchQueryRepository,
  type DataSource,
  type DatasetWithSource,
  type ExportJob,
  type FinancialPeriodLength,
  type IngestionJobWithRelations,
  type MfaCube,
  type PlatformClient,
  type RejectedRecord,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import {
  AnalyticsJob,
  IngestJob,
  QueueName,
  SsrfValidationError,
  type DataSourceIncrementalSyncEnvelope,
  type DataSourceRunImportJobEnvelope,
  type DataSourceSyncMetadataEnvelope,
  type ProcurementSyncOcdsEnvelope,
  type PublicMfaExtractCubeEnvelope,
  type PublicMfaSyncModelsEnvelope,
  type ResearchComputeBenchmarksEnvelope,
  type ResearchRefreshViewsEnvelope,
} from '@m360/shared-types';
import type { TenantObjectStorage } from '@m360/storage';
import type { Queue } from 'bullmq';
import { Decimal } from 'decimal.js';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import type { SourceAttributionType } from '../../common/graphql/source-attribution.type.js';
import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import { TENANT_OBJECT_STORAGE } from '../../infrastructure/storage.module.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import {
  AgedDebtorGroupBy,
  ResearchFlowClass,
  type PublicDqResultType,
  type RegisterDataSourceInput,
  type RequestResearchExportInput,
  type ResearchAgedAccountReportType,
  type ResearchAnnualFinancialSummaryType,
  type ResearchBenchmarkComparisonType,
  type ResearchBudgetVsActualReportType,
  type ResearchCubeStatusType,
  type ResearchDataSourceType,
  type ResearchDataSourcesArgs,
  type ResearchDatasetType,
  type ResearchDatasetVersionType,
  type ResearchDatasetsArgs,
  type ResearchExportJobType,
  type ResearchFinancialPeriodType,
  type ResearchImportJobType,
  type ResearchImportJobsArgs,
  type ResearchIndicatorDefinitionType,
  type ResearchIndicatorValueType,
  type ResearchInfrastructureReportType,
  type ResearchIngestionMetricsType,
  type ResearchMunicipalityFilterInput,
  type ResearchMunicipalityMapPointType,
  type ResearchMunicipalityProfileType,
  type ResearchMunicipalityType,
  type ResearchNationalOverviewType,
  type ResearchProcurementArgs,
  type ResearchProcurementProcessType,
  type ResearchRejectedRecordType,
  type ResearchRejectedRecordsArgs,
  type ResearchRevenueExpenditureReportType,
  type ResearchSupplierProfileType,
  type ResearchSupplierSummaryType,
  type ResearchSuppliersArgs,
  type ResearchTrendsReportType,
  type StartResearchImportInput,
  type SyncDataSourceMetadataInput,
  type TriageRejectedRecordInput,
  type TriggerBenchmarkComputationInput,
  type TriggerIncrementalSyncInput,
  type TriggerOcdsSyncInput,
  type TriggerPublicMfaSyncInput,
  type TriggerPublicMfaSyncResultType,
  type UpdateDataSourceInput,
  type UpdateDataSourceScheduleInput,
} from './research.types.js';

const MFA_API_BASE = 'https://municipaldata.treasury.gov.za/api';
const DISCLAIMER =
  'Municipal360 is not endorsed or certified by National Treasury, the Auditor-General or any other government body. It is not an official verification authority.';
const PERIODIC_NOTICE =
  'Published periodic municipal reporting data from the National Treasury Local Government Database — not real-time operational data (AGENTS.md C6).';

function buildAttributionString(cube: string, publishedAt: Date | null, retrievedAt: Date): string {
  const pub = publishedAt ? publishedAt.toISOString().slice(0, 10) : 'unspecified';
  const ret = retrievedAt.toISOString().slice(0, 10);
  return `Source: National Treasury, Municipal Finance Data (municipaldata.treasury.gov.za), cube ${cube}, published ${pub}, retrieved ${ret}. Municipal360 is not endorsed by National Treasury.`;
}

function cubeSource(cube: MfaCube | null, fallbackName: string): SourceAttributionType {
  return {
    url: cube?.sourceUrl ?? `${MFA_API_BASE}/cubes/${fallbackName}/facts`,
    retrievedAt: cube?.lastCheckedAt ?? new Date(),
    isRealTime: false,
  };
}

function toExportType(row: ExportJob): ResearchExportJobType {
  return {
    id: row.id,
    requestedBy: row.requestedBy,
    dataset: row.dataset,
    format: row.format,
    status: row.status,
    documentId: row.documentId,
    downloadPath: row.status === 'completed' && row.documentId ? `/api/v1/exports/${row.id}/download` : null,
    rowCount: row.rowCount,
    errorSummary: row.errorSummary,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  };
}

function toDataSourceType(row: DataSource): ResearchDataSourceType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    publishingOrganisation: row.publishingOrganisation,
    category: row.category,
    baseUrl: row.baseUrl,
    allowedHosts: row.allowedHosts,
    dataFormat: row.dataFormat,
    integrationType: row.integrationType,
    authType: row.authType,
    secretRef: row.secretRef,
    publicationFrequency: row.publicationFrequency,
    enabled: row.enabled,
    lastSuccessfulImportAt: row.lastSuccessfulImportAt,
    lastAttemptedImportAt: row.lastAttemptedImportAt,
    lastAvailablePeriod: row.lastAvailablePeriod,
    consecutiveFailures: row.consecutiveFailures,
    lastErrorMessage: row.lastErrorMessage,
    ownershipClass: row.ownershipClass,
    usageTerms: row.usageTerms,
    dataQualityNotes: row.dataQualityNotes,
    syncScheduleCron: row.syncScheduleCron,
    autoIncrementalSync: row.autoIncrementalSync,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toDatasetType(row: DatasetWithSource): ResearchDatasetType {
  return {
    id: row.id,
    dataSourceId: row.dataSourceId,
    dataSourceCode: row.dataSource.code,
    code: row.code,
    name: row.name,
    description: row.description,
    category: row.category,
    schemaVersion: row.schemaVersion,
    format: row.format,
    updateCycle: row.updateCycle,
    enabled: row.enabled,
    isBlocked: row.isBlocked,
    blockReason: row.blockReason,
    availablePeriodsJson: row.availablePeriodsJson,
    dimensionsJson: row.dimensionsJson,
    measuresJson: row.measuresJson,
    lastSyncedAt: row.lastSyncedAt,
    lastAvailablePeriod: row.lastAvailablePeriod,
  };
}

function toImportJobType(row: IngestionJobWithRelations): ResearchImportJobType {
  return {
    id: row.id,
    dataSourceId: row.dataSourceId,
    dataSourceCode: row.dataSource.code,
    datasetId: row.datasetId,
    datasetCode: row.dataset.code,
    batchId: row.batchId,
    importMode: row.importMode,
    status: row.status,
    demarcationCodes: row.demarcationCodes,
    financialYears: row.financialYears,
    checkpointJson: row.checkpointJson,
    recordsExtracted: row.recordsExtracted,
    recordsLoaded: row.recordsLoaded,
    recordsRejected: row.recordsRejected,
    attemptCount: row.attemptCount,
    cancelRequested: row.cancelRequested,
    correlationId: row.correlationId,
    requestedBy: row.requestedBy,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
  };
}

function toRejectedRecordType(row: RejectedRecord): ResearchRejectedRecordType {
  return {
    id: row.id,
    batchId: row.batchId,
    jobId: row.jobId,
    cube: row.cube,
    rowRef: row.rowRef,
    reasonCode: row.reasonCode,
    reasonDetail: row.reasonDetail,
    rawPayloadJson: row.rawPayloadJson,
    status: row.status,
    triagedBy: row.triagedBy,
    triagedAt: row.triagedAt,
    triageNotes: row.triageNotes,
    quarantinedAt: row.quarantinedAt,
  };
}

function toOptDec(val: string | null): Decimal | null {
  return val !== null ? new Decimal(val) : null;
}

/**
 * Application service for M360 Research (Phase 2, RES-1..RES-10, RES-R1..RES-R6, Sprints 1–2).
 * Reads public National Treasury data from `m360_platform` (`reference.*` & `reference_views.*`), enforces v1/v2 separation
 * (Q6 / RES-R5) and source attribution (AGENTS.md C6 & C10), and manages tenant-isolated async exports.
 */
@Injectable()
export class ResearchService {
  private readonly queryRepo: ResearchQueryRepository;
  private readonly dataSourceRepo: DataSourceRepository;
  private readonly financialViewRepo: FinancialViewRepository;
  private readonly benchmarkRepo: BenchmarkRepository;
  private readonly procurementRepo: ProcurementRepository;
  private readonly exportRepo = new ExportJobRepository();
  private readonly docRepo = new DocumentRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    @Inject(PLATFORM_DB) platformDb: PlatformClient,
    private readonly tenancy: TenantContextService,
    @Inject(TENANT_OBJECT_STORAGE) private readonly storage: TenantObjectStorage,
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
    @InjectQueue(QueueName.Analytics) private readonly analyticsQueue: Queue,
  ) {
    this.queryRepo = new ResearchQueryRepository(platformDb);
    this.dataSourceRepo = new DataSourceRepository(platformDb);
    this.financialViewRepo = new FinancialViewRepository(platformDb);
    this.benchmarkRepo = new BenchmarkRepository(platformDb);
    this.procurementRepo = new ProcurementRepository(platformDb);
  }

  async listMunicipalities(
    ability: AppAbility,
    options: { filter?: ResearchMunicipalityFilterInput; first: number; after?: string | null },
  ): Promise<Connection<ResearchMunicipalityType>> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research data.');
    }

    const afterCode = options.after ? decodeCursor(options.after) : null;
    if (options.after && !afterCode) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.queryRepo.listMunicipalities({
      category: options.filter?.category ?? null,
      miifCategory: options.filter?.miifCategory ?? null,
      provinceCode: options.filter?.provinceCode ?? null,
      search: options.filter?.search ?? null,
      includeDisestablished: options.filter?.includeDisestablished ?? false,
      first: options.first,
      afterDemarcationCode: afterCode,
    });

    const edges = items.map((m) => {
      const peerGroupCode = m.miifCategory ?? m.category;
      return {
        cursor: encodeCursor(m.demarcationCode),
        node: {
          id: m.id,
          demarcationCode: m.demarcationCode,
          name: m.name,
          longName: m.longName,
          category: m.category,
          miifCategory: m.miifCategory,
          peerGroupCode,
          peerGroupLabel: peerGroupLabelFor(m.miifCategory, m.category),
          provinceCode: m.provinceCode,
          provinceName: m.provinceName,
          population: m.population,
          isDisestablished: m.isDisestablished,
          source: {
            url: m.sourceUrl,
            retrievedAt: m.sourceRetrievedAt,
            isRealTime: false,
          },
        },
      };
    });

    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getMunicipalityProfile(
    ability: AppAbility,
    demarcationCode: string,
    financialYearEnd?: number | null,
  ): Promise<ResearchMunicipalityProfileType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research data.');
    }

    const muni = await this.queryRepo.findMunicipalityByCode(demarcationCode);
    if (!muni) {
      throw m360Error(M360ErrorCode.NotFound, `Municipality "${demarcationCode}" not found.`);
    }

    const availableYears = await this.queryRepo.listAvailableYears(muni.demarcationCode);
    const selectedYear = financialYearEnd ?? availableYears[0] ?? null;

    if (selectedYear !== null && selectedYear < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Pre-FY2020 v1 data cannot be combined with mSCOA v2 Research profiles without an approved mapping table (RES-R5 / Q6).',
      );
    }

    const [indRes, auditOpinions, dqRes] = await Promise.all([
      selectedYear !== null
        ? this.queryRepo.queryIndicatorValues({
            demarcationCodes: [muni.demarcationCode],
            financialYears: [selectedYear],
            first: 50,
          })
        : Promise.resolve({ items: [], hasNextPage: false }),
      this.queryRepo.listAuditOpinions(muni.demarcationCode),
      this.queryRepo.queryDataQualityReport({
        demarcationCode: muni.demarcationCode,
        financialYearEnd: selectedYear,
        first: 100,
      }),
    ]);

    const peerGroupCode = muni.miifCategory ?? muni.category;
    const indicators: ResearchIndicatorValueType[] = indRes.items.map((v) => ({
      id: v.id.toString(),
      demarcationCode: v.demarcationCode,
      financialYearEnd: v.financialYearEnd,
      indicatorCode: v.indicatorVersion.definition.code,
      indicatorName: v.indicatorVersion.definition.name,
      category: v.indicatorVersion.definition.category,
      unit: v.indicatorVersion.definition.unit,
      origin: v.indicatorVersion.definition.origin,
      direction: v.indicatorVersion.definition.direction,
      isVerifiedRegulatory: v.indicatorVersion.isVerifiedRegulatory,
      value: v.value ? v.value.toString() : null,
      numerator: v.numerator ? v.numerator.toString() : null,
      denominator: v.denominator ? v.denominator.toString() : null,
      valueBasis: v.valueBasis,
      budgetBasis: v.budgetBasis,
      primaryCube: v.primaryCube,
      isProvisional: v.isProvisional,
      methodology: v.indicatorVersion.methodology,
      sourceCitation: v.indicatorVersion.definition.sourceCitation,
      source: {
        url: `${MFA_API_BASE}/cubes/${v.primaryCube}/facts`,
        retrievedAt: v.sourceRetrievedAt,
        isRealTime: false,
      },
      attributionNotice: buildAttributionString(v.primaryCube, v.sourcePublishedAt, v.sourceRetrievedAt),
    }));

    const dqWarningCount = dqRes.items.filter((d) => !d.passed || d.severity !== 'info').length;

    return {
      municipality: {
        id: muni.id,
        demarcationCode: muni.demarcationCode,
        name: muni.name,
        longName: muni.longName,
        category: muni.category,
        miifCategory: muni.miifCategory,
        peerGroupCode,
        peerGroupLabel: peerGroupLabelFor(muni.miifCategory, muni.category),
        provinceCode: muni.provinceCode,
        provinceName: muni.provinceName,
        population: muni.population,
        isDisestablished: muni.isDisestablished,
        source: {
          url: muni.sourceUrl,
          retrievedAt: muni.sourceRetrievedAt,
          isRealTime: false,
        },
      },
      availableYears,
      selectedYear,
      indicators,
      auditOpinions: auditOpinions.map((a) => ({
        financialYearEnd: a.financialYearEnd,
        opinionCode: a.opinionCode,
        opinionLabel: a.opinionLabel,
        reportUrl: a.reportUrl,
        sourceRetrievedAt: a.sourceRetrievedAt,
      })),
      dqWarningCount,
      dqTotalChecks: dqRes.items.length,
      periodicDataNotice: PERIODIC_NOTICE,
      attributionNotice: buildAttributionString('incexp_v2', null, muni.sourceRetrievedAt),
      disclaimer: DISCLAIMER,
    };
  }

  async listIndicatorDefinitions(
    ability: AppAbility,
    options: { category?: string | null; first: number; after?: string | null },
  ): Promise<Connection<ResearchIndicatorDefinitionType>> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research indicators.');
    }
    const afterCode = options.after ? decodeCursor(options.after) : null;
    if (options.after && !afterCode) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.queryRepo.listIndicatorDefinitions({
      category: options.category ?? null,
      first: options.first,
      afterCode,
    });

    const edges = items.map((d) => {
      const latest = d.versions[0];
      return {
        cursor: encodeCursor(d.code),
        node: {
          id: d.id,
          code: d.code,
          name: d.name,
          category: d.category,
          origin: d.origin,
          sourceCitation: d.sourceCitation,
          unit: d.unit,
          direction: d.direction,
          latestVersion: latest?.version ?? 1,
          schemaVersion: latest?.schemaVersion ?? 'v2',
          methodology: latest?.methodology ?? '',
          isVerifiedRegulatory: latest?.isVerifiedRegulatory ?? false,
          bodySha256: latest?.bodySha256 ?? '',
        },
      };
    });

    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async queryIndicators(
    ability: AppAbility,
    options: {
      demarcationCodes?: readonly string[];
      miifCategory?: string | null;
      financialYears?: readonly number[];
      indicatorCodes?: readonly string[];
      first: number;
      after?: string | null;
    },
  ): Promise<Connection<ResearchIndicatorValueType>> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to compare M360 Research indicators.');
    }

    // Q6 / RES-R5 guard: refuse mixed pre-mSCOA (<=2019) and mSCOA v2 (>=2020) comparisons without an approved mapping.
    if (options.financialYears && options.financialYears.some((y) => y < 2020)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Comparisons cannot join pre-FY2020 (v1) and FY2020+ (v2 mSCOA) financial years without an approved item-mapping version (RES-R5 / Q6).',
      );
    }

    let afterId: bigint | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      if (!decoded || !/^\d+$/.test(decoded)) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterId = BigInt(decoded);
    }

    const { items, hasNextPage } = await this.queryRepo.queryIndicatorValues({
      ...(options.demarcationCodes ? { demarcationCodes: options.demarcationCodes } : {}),
      miifCategory: options.miifCategory ?? null,
      ...(options.financialYears ? { financialYears: options.financialYears } : {}),
      ...(options.indicatorCodes ? { indicatorCodes: options.indicatorCodes } : {}),
      first: options.first,
      afterId,
    });

    const edges = items.map((v) => ({
      cursor: encodeCursor(v.id.toString()),
      node: {
        id: v.id.toString(),
        demarcationCode: v.demarcationCode,
        financialYearEnd: v.financialYearEnd,
        indicatorCode: v.indicatorVersion.definition.code,
        indicatorName: v.indicatorVersion.definition.name,
        category: v.indicatorVersion.definition.category,
        unit: v.indicatorVersion.definition.unit,
        origin: v.indicatorVersion.definition.origin,
        direction: v.indicatorVersion.definition.direction,
        isVerifiedRegulatory: v.indicatorVersion.isVerifiedRegulatory,
        value: v.value ? v.value.toString() : null,
        numerator: v.numerator ? v.numerator.toString() : null,
        denominator: v.denominator ? v.denominator.toString() : null,
        valueBasis: v.valueBasis,
        budgetBasis: v.budgetBasis,
        primaryCube: v.primaryCube,
        isProvisional: v.isProvisional,
        methodology: v.indicatorVersion.methodology,
        sourceCitation: v.indicatorVersion.definition.sourceCitation,
        source: {
          url: `${MFA_API_BASE}/cubes/${v.primaryCube}/facts`,
          retrievedAt: v.sourceRetrievedAt,
          isRealTime: false,
        },
        attributionNotice: buildAttributionString(v.primaryCube, v.sourcePublishedAt, v.sourceRetrievedAt),
      },
    }));

    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getBudgetVsActual(
    ability: AppAbility,
    options: {
      demarcationCode: string;
      financialYearEnd: number;
      budgetAmountType: string;
      actualAmountType: string;
    },
  ): Promise<ResearchBudgetVsActualReportType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view budget vs actual data.');
    }
    if (options.financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Budget vs actual requires mSCOA v2 data (financialYearEnd >= 2020, RES-R5).',
      );
    }
    const { rows, cube } = await this.queryRepo.queryBudgetVsActual({
      demarcationCode: options.demarcationCode,
      financialYearEnd: options.financialYearEnd,
      budgetAmountType: options.budgetAmountType,
      actualAmountType: options.actualAmountType,
      first: 100,
    });
    const src = cubeSource(cube, 'incexp_v2');
    return {
      demarcationCode: options.demarcationCode.toUpperCase(),
      financialYearEnd: options.financialYearEnd,
      budgetAmountType: options.budgetAmountType,
      actualAmountType: options.actualAmountType,
      rows,
      source: src,
      attributionNotice: buildAttributionString('incexp_v2', cube?.lastUpdatedAt ?? null, src.retrievedAt),
    };
  }

  async getAgedDebtors(
    ability: AppAbility,
    options: {
      demarcationCode: string;
      financialYearEnd: number;
      amountType: string;
      financialPeriod?: number | null;
      groupBy: AgedDebtorGroupBy;
    },
  ): Promise<ResearchAgedAccountReportType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view aged debtor analysis.');
    }
    const { rows, selectedPeriod, cube } = await this.queryRepo.queryAgedDebtors({
      demarcationCode: options.demarcationCode,
      financialYearEnd: options.financialYearEnd,
      amountType: options.amountType,
      financialPeriod: options.financialPeriod ?? null,
      groupBy: options.groupBy,
    });
    const total = rows.reduce((acc, r) => acc + Number(r.total), 0).toFixed(2);
    const src = cubeSource(cube, 'aged_debtor_v2');
    return {
      demarcationCode: options.demarcationCode.toUpperCase(),
      financialYearEnd: options.financialYearEnd,
      amountType: options.amountType,
      selectedPeriod,
      grouping: options.groupBy,
      rows,
      totalAmount: total,
      source: src,
      attributionNotice: buildAttributionString(
        'aged_debtor_v2',
        cube?.lastUpdatedAt ?? null,
        src.retrievedAt,
      ),
    };
  }

  async getAgedCreditors(
    ability: AppAbility,
    options: {
      demarcationCode: string;
      financialYearEnd: number;
      amountType: string;
      financialPeriod?: number | null;
    },
  ): Promise<ResearchAgedAccountReportType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view aged creditor analysis.');
    }
    const { rows, selectedPeriod, cube } = await this.queryRepo.queryAgedCreditors({
      demarcationCode: options.demarcationCode,
      financialYearEnd: options.financialYearEnd,
      amountType: options.amountType,
      financialPeriod: options.financialPeriod ?? null,
    });
    const total = rows.reduce((acc, r) => acc + Number(r.total), 0).toFixed(2);
    const src = cubeSource(cube, 'aged_creditor_v2');
    return {
      demarcationCode: options.demarcationCode.toUpperCase(),
      financialYearEnd: options.financialYearEnd,
      amountType: options.amountType,
      selectedPeriod,
      grouping: 'creditor_category',
      rows,
      totalAmount: total,
      source: src,
      attributionNotice: buildAttributionString(
        'aged_creditor_v2',
        cube?.lastUpdatedAt ?? null,
        src.retrievedAt,
      ),
    };
  }

  async getTrends(
    ability: AppAbility,
    options: { demarcationCode: string; fromYear: number; toYear: number },
  ): Promise<ResearchTrendsReportType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research trends.');
    }
    if (options.fromYear > options.toYear) {
      throw m360Error(M360ErrorCode.BadUserInput, 'fromYear must be <= toYear.');
    }
    const years = await this.queryRepo.queryTrends(options);
    const now = new Date();
    return {
      demarcationCode: options.demarcationCode.toUpperCase(),
      years,
      v1v2BoundaryNotice:
        'Trend series covers mSCOA v2 financial years (FY2020 onwards). Pre-FY2020 v1 data uses a non-comparable chart of accounts and is excluded without an approved mapping table (Q6 / RES-R5).',
      source: {
        url: `${MFA_API_BASE}/cubes`,
        retrievedAt: now,
        isRealTime: false,
      },
      attributionNotice: buildAttributionString('repmaint_v2 / capital_v2 / grants_v2 / uifwexp', null, now),
    };
  }

  async getDataQualityReport(
    ability: AppAbility,
    options: {
      demarcationCode?: string | null;
      financialYearEnd?: number | null;
      cube?: string | null;
      first: number;
      after?: string | null;
    },
  ): Promise<Connection<PublicDqResultType>> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view data quality reports.');
    }
    const afterId = options.after ? decodeCursor(options.after) : null;
    if (options.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.queryRepo.queryDataQualityReport({
      demarcationCode: options.demarcationCode ?? null,
      financialYearEnd: options.financialYearEnd ?? null,
      cube: options.cube ?? null,
      first: options.first,
      afterId,
    });
    const edges = items.map((d) => ({
      cursor: encodeCursor(d.id),
      node: {
        id: d.id,
        batchId: d.batchId,
        cube: d.cube,
        demarcationCode: d.demarcationCode,
        financialYearEnd: d.financialYearEnd,
        checkCode: d.checkCode,
        severity: d.severity,
        passed: d.passed,
        metricValue: d.metricValue ? d.metricValue.toString() : null,
        summary: d.summary,
        details: d.details,
        evaluatedAt: d.evaluatedAt,
      },
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async listPipelineStatus(ability: AppAbility): Promise<ResearchCubeStatusType[]> {
    if (!ability.can('manage', 'PublicPipeline') && !ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to inspect the public MFA pipeline.');
    }
    const cubes = await this.queryRepo.listPipelineStatus(30);
    return cubes.map((c) => {
      const latest = c.batches[0];
      return {
        name: c.name,
        label: c.label,
        schemaVersion: c.schemaVersion,
        updateCycle: c.updateCycle,
        lastUpdatedRaw: c.lastUpdatedRaw,
        lastUpdatedAt: c.lastUpdatedAt,
        schemaDriftDetected: c.schemaDriftDetected,
        lastCheckedAt: c.lastCheckedAt,
        latestBatchStatus: latest?.status ?? null,
        latestBatchRowsLoaded: latest?.rowsLoaded ?? 0,
      };
    });
  }

  async triggerPublicMfaSync(
    ability: AppAbility,
    input: TriggerPublicMfaSyncInput,
    correlationId: string,
  ): Promise<TriggerPublicMfaSyncResultType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only platform_admin may trigger National Treasury public reference sync jobs.',
      );
    }

    if (input.cube?.toLowerCase() === 'officials') {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Cube "officials" is permanently excluded under POPIA personal-data minimisation (AGENTS.md C8).',
      );
    }

    if (!input.cube) {
      const jobId = `mfa-sync-models-${new Date().toISOString().slice(0, 13)}`;
      const env: PublicMfaSyncModelsEnvelope = {
        idempotencyKey: jobId,
        correlationId,
        tenantId: null,
        requestedAt: new Date().toISOString(),
        payload: { syncMunicipalities: true },
      };
      await this.ingestQueue.add(IngestJob.PublicMfaSyncModels, env, {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
      });
      return { jobId, queue: QueueName.Ingest, jobName: IngestJob.PublicMfaSyncModels };
    }

    const jobId = `mfa-extract-${input.cube}-${input.financialYearEnd ?? 'all'}-${input.demarcationCode?.toUpperCase() ?? 'all'}`;
    const env: PublicMfaExtractCubeEnvelope = {
      idempotencyKey: jobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: {
        cube: input.cube,
        ...(input.financialYearEnd ? { financialYearEnd: input.financialYearEnd } : {}),
        ...(input.demarcationCode ? { demarcationCode: input.demarcationCode.toUpperCase() } : {}),
        forceRefresh: false,
      },
    };
    await this.ingestQueue.add(IngestJob.PublicMfaExtractCube, env, {
      jobId,
      attempts: 5,
      backoff: { type: 'exponential', delay: 3_000 },
    });
    return { jobId, queue: QueueName.Ingest, jobName: IngestJob.PublicMfaExtractCube };
  }

  async requestExport(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RequestResearchExportInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<ResearchExportJobType> {
    if (!ability.can('create', 'ResearchExport')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to export M360 Research data.');
    }

    const requestHash = idempotencyKey
      ? computeRequestHash('requestResearchExport', {
          dataset: input.dataset,
          format: input.format,
          filter: input.filter ?? {},
        })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<ResearchExportJobType>(
          tx,
          idempotencyKey,
          requestHash,
        );
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key already used with a different export payload.',
          );
        }
        if (decision.kind === 'replay') {
          return decision.response;
        }
      }

      const job = await this.exportRepo.create(tx, {
        requestedBy: principal.subject,
        dataset: input.dataset,
        format: input.format,
        filterJson: input.filter ?? {},
        correlationId,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'research.export_requested',
        objectType: 'ExportJob',
        objectId: job.id,
        diff: { dataset: job.dataset, format: job.format },
        correlationId,
      });

      await this.outboxRepo.publish(tx, {
        topic: 'export.requested',
        payload: { exportJobId: job.id, dataset: job.dataset, format: job.format },
        correlationId,
      });

      const result = toExportType(job);
      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, result);
      }
      return result;
    });
  }

  async listExports(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    options: { first: number; after?: string | null },
  ): Promise<Connection<ResearchExportJobType>> {
    if (!ability.can('read', 'ResearchExport')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view Research export jobs.');
    }
    let afterCreatedAt: Date | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterCreatedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.exportRepo.list(tx, {
        requestedBy: ability.can('read', 'AuditEvent') ? null : principal.subject,
        first: options.first,
        afterCreatedAt,
      }),
    );

    const edges = items.map((e) => ({
      cursor: encodeCursor(e.createdAt.toISOString()),
      node: toExportType(e),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getExportById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    exportJobId: string,
  ): Promise<ResearchExportJobType> {
    if (!ability.can('read', 'ResearchExport')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view Research export jobs.');
    }
    const found = await this.tenancy.runInTenant(tenant, (tx) => this.exportRepo.findById(tx, exportJobId));
    if (!found) {
      throw m360Error(M360ErrorCode.NotFound, 'Export job not found.');
    }
    return toExportType(found);
  }

  async downloadExport(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    exportJobId: string,
  ): Promise<{ filename: string; contentType: string; sha256: string; bytes: Buffer }> {
    if (!ability.can('read', 'ResearchExport')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to download Research exports.');
    }
    const { job, doc } = await this.tenancy.runInTenant(tenant, async (tx) => {
      const found = await this.exportRepo.findById(tx, exportJobId);
      if (!found || !found.documentId) return { job: found, doc: null };
      const d = await this.docRepo.findById(tx, found.documentId);
      return { job: found, doc: d };
    });

    if (!job || job.status !== 'completed' || !doc) {
      throw m360Error(M360ErrorCode.NotFound, 'Export artifact is not available yet.');
    }

    const bytes = await this.storage.getBytesByTenantKey(tenant.id, doc.storageKey);
    if (!bytes) {
      throw m360Error(M360ErrorCode.NotFound, 'Export payload not found in object storage.');
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== doc.sha256) {
      throw m360Error(M360ErrorCode.Internal, 'Export integrity verification failed.');
    }
    return {
      filename: doc.filename,
      contentType: doc.contentType,
      sha256: doc.sha256,
      bytes,
    };
  }

  private assertCanViewRegistry(ability: AppAbility, tenant?: ResolvedTenantContext): void {
    if (!ability.can('manage', 'PublicPipeline') && !ability.can('read', 'ResearchData')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view Research data sources, datasets, or import jobs.',
      );
    }
    if (tenant && !tenant.licensedModules.includes('research')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Product "research" is not actively licensed for this municipality.',
      );
    }
  }

  async listDataSources(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchDataSourcesArgs,
  ): Promise<Connection<ResearchDataSourceType>> {
    this.assertCanViewRegistry(ability, tenant);
    const afterCode = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterCode) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.dataSourceRepo.listDataSources({
      ...(args.category ? { category: args.category } : {}),
      ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
      ...(args.search ? { search: args.search } : {}),
      first: args.first,
      ...(afterCode ? { after: afterCode } : {}),
    });
    const edges = items.map((ds) => ({
      cursor: encodeCursor(ds.code),
      node: toDataSourceType(ds),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getDataSourceByCode(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    code: string,
  ): Promise<ResearchDataSourceType> {
    this.assertCanViewRegistry(ability, tenant);
    const found = await this.dataSourceRepo.findDataSourceByCode(code.trim().toLowerCase());
    if (!found) {
      throw m360Error(M360ErrorCode.NotFound, `Data source "${code}" not found.`);
    }
    return toDataSourceType(found);
  }

  async registerDataSource(
    ability: AppAbility,
    input: RegisterDataSourceInput,
  ): Promise<ResearchDataSourceType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may register data sources.',
      );
    }
    try {
      const created = await this.dataSourceRepo.registerDataSource({
        code: input.code,
        name: input.name,
        publishingOrganisation: input.publishingOrganisation,
        category: input.category,
        baseUrl: input.baseUrl,
        allowedHosts: input.allowedHosts,
        dataFormat: input.dataFormat,
        integrationType: input.integrationType,
        authType: input.authType,
        secretRef: input.secretRef ?? null,
        publicationFrequency: input.publicationFrequency,
        enabled: input.enabled,
        ownershipClass: input.ownershipClass,
        usageTerms: input.usageTerms,
        dataQualityNotes: input.dataQualityNotes ?? null,
      });
      return toDataSourceType(created);
    } catch (err) {
      if (err instanceof SsrfValidationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      const msg = err instanceof Error ? err.message : 'Failed to register data source.';
      if (msg.includes('secretRef') || msg.includes('Unique constraint')) {
        throw m360Error(M360ErrorCode.BadUserInput, msg);
      }
      throw err;
    }
  }

  async updateDataSource(ability: AppAbility, input: UpdateDataSourceInput): Promise<ResearchDataSourceType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Only authorised platform operators may update data sources.');
    }
    try {
      const updated = await this.dataSourceRepo.updateDataSource({
        id: input.id,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
        ...(input.allowedHosts !== undefined ? { allowedHosts: input.allowedHosts } : {}),
        ...(input.dataFormat !== undefined ? { dataFormat: input.dataFormat } : {}),
        ...(input.authType !== undefined ? { authType: input.authType } : {}),
        ...(input.secretRef !== undefined ? { secretRef: input.secretRef } : {}),
        ...(input.publicationFrequency !== undefined
          ? { publicationFrequency: input.publicationFrequency }
          : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.usageTerms !== undefined ? { usageTerms: input.usageTerms } : {}),
        ...(input.dataQualityNotes !== undefined ? { dataQualityNotes: input.dataQualityNotes } : {}),
      });
      return toDataSourceType(updated);
    } catch (err) {
      if (err instanceof SsrfValidationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      const msg = err instanceof Error ? err.message : 'Failed to update data source.';
      if (msg.includes('not found')) {
        throw m360Error(M360ErrorCode.NotFound, msg);
      }
      if (msg.includes('secretRef')) {
        throw m360Error(M360ErrorCode.BadUserInput, msg);
      }
      throw err;
    }
  }

  async listDatasets(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchDatasetsArgs,
  ): Promise<Connection<ResearchDatasetType>> {
    this.assertCanViewRegistry(ability, tenant);
    const afterCode = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterCode) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.dataSourceRepo.listDatasets({
      ...(args.dataSourceCode ? { dataSourceCode: args.dataSourceCode } : {}),
      ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
      includeBlocked: args.includeBlocked,
      first: args.first,
      ...(afterCode ? { after: afterCode } : {}),
    });
    const edges = items.map((d) => ({
      cursor: encodeCursor(d.code),
      node: toDatasetType(d),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async listDatasetVersions(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    datasetId: string,
    first = 20,
  ): Promise<ResearchDatasetVersionType[]> {
    this.assertCanViewRegistry(ability, tenant);
    const rows = await this.dataSourceRepo.listDatasetVersions(datasetId, first);
    return rows.map((v) => ({
      id: v.id,
      datasetId: v.datasetId,
      versionLabel: v.versionLabel,
      schemaHash: v.schemaHash,
      sourceUrl: v.sourceUrl,
      bronzeUri: v.bronzeUri,
      publishedAt: v.publishedAt,
      detectedAt: v.detectedAt,
      schemaDriftDetected: v.schemaDriftDetected,
    }));
  }

  async syncDataSourceMetadata(
    ability: AppAbility,
    input: SyncDataSourceMetadataInput,
    correlationId: string,
  ): Promise<TriggerPublicMfaSyncResultType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may trigger data source metadata synchronisation.',
      );
    }
    const source = await this.dataSourceRepo.findDataSourceByCode(input.dataSourceCode);
    if (!source) {
      throw m360Error(M360ErrorCode.NotFound, `Data source "${input.dataSourceCode}" not found.`);
    }
    if (!source.enabled) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Data source "${source.code}" is disabled; enable it before syncing metadata.`,
      );
    }
    const jobId = `ds-sync-${source.code}-${Date.now()}`;
    const env: DataSourceSyncMetadataEnvelope = {
      idempotencyKey: jobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: {
        dataSourceCode: source.code,
        ...(input.datasetCodes ? { datasetCodes: input.datasetCodes } : {}),
        discoverPeriods: input.discoverPeriods,
        syncMunicipalities: input.syncMunicipalities,
      },
    };
    await this.ingestQueue.add(IngestJob.DataSourceSyncMetadata, env, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 2_000 },
    });
    return { jobId, queue: QueueName.Ingest, jobName: IngestJob.DataSourceSyncMetadata };
  }

  async startResearchImport(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: StartResearchImportInput,
    correlationId: string,
  ): Promise<ResearchImportJobType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may start public dataset imports.',
      );
    }
    const dataset = await this.dataSourceRepo.findDatasetByCode(input.dataSourceCode, input.datasetCode);
    if (!dataset) {
      throw m360Error(
        M360ErrorCode.NotFound,
        `Dataset "${input.datasetCode}" under data source "${input.dataSourceCode}" not found. Run syncDataSourceMetadata first.`,
      );
    }
    if (dataset.isBlocked) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Dataset "${dataset.code}" is permanently blocked (${dataset.blockReason ?? 'POPIA policy'}).`,
      );
    }
    if (!dataset.dataSource.enabled || !dataset.enabled) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Data source "${dataset.dataSource.code}" or dataset "${dataset.code}" is disabled.`,
      );
    }

    const job = await this.dataSourceRepo.createIngestionJob({
      dataSourceId: dataset.dataSourceId,
      datasetId: dataset.id,
      importMode: input.importMode,
      demarcationCodes: input.demarcationCodes,
      financialYears: input.financialYears,
      correlationId,
      requestedBy: principal.subject,
    });

    const bullJobId = `ds-import-${job.id}`;
    const env: DataSourceRunImportJobEnvelope = {
      idempotencyKey: bullJobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: { ingestionJobId: job.id },
    };
    await this.ingestQueue.add(IngestJob.DataSourceRunImportJob, env, {
      jobId: bullJobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 3_000 },
    });

    return toImportJobType(job);
  }

  async cancelResearchImportJob(ability: AppAbility, jobId: string): Promise<ResearchImportJobType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may cancel public import jobs.',
      );
    }
    try {
      const updated = await this.dataSourceRepo.requestCancelJob(jobId);
      return toImportJobType(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to cancel import job.';
      if (msg.includes('not found')) throw m360Error(M360ErrorCode.NotFound, msg);
      throw m360Error(M360ErrorCode.BadUserInput, msg);
    }
  }

  async retryResearchImportJob(
    ability: AppAbility,
    jobId: string,
    correlationId: string,
  ): Promise<ResearchImportJobType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may retry public import jobs.',
      );
    }
    try {
      const updated = await this.dataSourceRepo.resetJobForRetry(jobId, correlationId);
      const bullJobId = `ds-import-${updated.id}-retry-${Date.now()}`;
      const env: DataSourceRunImportJobEnvelope = {
        idempotencyKey: bullJobId,
        correlationId,
        tenantId: null,
        requestedAt: new Date().toISOString(),
        payload: { ingestionJobId: updated.id },
      };
      await this.ingestQueue.add(IngestJob.DataSourceRunImportJob, env, {
        jobId: bullJobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 3_000 },
      });
      return toImportJobType(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to retry import job.';
      if (msg.includes('not found')) throw m360Error(M360ErrorCode.NotFound, msg);
      throw m360Error(M360ErrorCode.BadUserInput, msg);
    }
  }

  async listImportJobs(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchImportJobsArgs,
  ): Promise<Connection<ResearchImportJobType>> {
    this.assertCanViewRegistry(ability, tenant);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.dataSourceRepo.listIngestionJobs({
      ...(args.dataSourceCode ? { dataSourceCode: args.dataSourceCode } : {}),
      ...(args.datasetCode ? { datasetCode: args.datasetCode } : {}),
      ...(args.status ? { status: args.status } : {}),
      first: args.first,
      ...(afterId ? { after: afterId } : {}),
    });
    const edges = items.map((j) => ({
      cursor: encodeCursor(j.id),
      node: toImportJobType(j),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async listRejectedRecords(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    args: ResearchRejectedRecordsArgs,
  ): Promise<Connection<ResearchRejectedRecordType>> {
    this.assertCanViewRegistry(ability, tenant);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.dataSourceRepo.listRejectedRecords({
      ...(args.batchId ? { batchId: args.batchId } : {}),
      ...(args.jobId ? { jobId: args.jobId } : {}),
      ...(args.reasonCode ? { reasonCode: args.reasonCode } : {}),
      ...(args.status ? { status: args.status } : {}),
      first: args.first,
      ...(afterId ? { after: afterId } : {}),
    });
    const edges = items.map((r) => ({
      cursor: encodeCursor(r.id),
      node: toRejectedRecordType(r),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async listFinancialPeriods(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
    filter: {
      financialYearEnd?: number | null;
      periodLength?: FinancialPeriodLength | null;
      includeAuditAdjustments?: boolean;
      first?: number;
    },
  ): Promise<ResearchFinancialPeriodType[]> {
    this.assertCanViewRegistry(ability, tenant);
    const rows = await this.dataSourceRepo.listFinancialPeriods({
      ...(filter.financialYearEnd ? { financialYearEnd: filter.financialYearEnd } : {}),
      ...(filter.periodLength ? { periodLength: filter.periodLength } : {}),
      includeAuditAdjustments: filter.includeAuditAdjustments ?? false,
      first: filter.first ?? 50,
    });
    return rows.map((p) => ({
      id: p.id,
      financialYearEnd: p.financialYearEnd,
      periodLength: p.periodLength,
      financialPeriod: p.financialPeriod,
      periodLabel: p.periodLabel,
      startDate: p.startDate,
      endDate: p.endDate,
      quarterNumber: p.quarterNumber,
      isAnnual: p.isAnnual,
      isAuditAdjustment: p.isAuditAdjustment,
    }));
  }

  async getAnnualFinancialSummary(
    ability: AppAbility,
    demarcationCode: string,
    financialYearEnd: number,
  ): Promise<ResearchAnnualFinancialSummaryType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research data.');
    }
    if (financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Annual financial summaries cover mSCOA v2 financial years (FY2020 onwards) to prevent v1/v2 schema mixing (Q6).',
      );
    }
    const [summary, cubes] = await Promise.all([
      this.financialViewRepo.getAnnualFinancialSummary(demarcationCode, financialYearEnd),
      this.queryRepo.listPipelineStatus(),
    ]);
    const cube = cubes.find((c) => c.name === 'incexp_v2') ?? null;
    return {
      demarcationCode: summary.demarcationCode,
      financialYearEnd: summary.financialYearEnd,
      periodLabel: summary.periodLabel,
      actualBasis: summary.actualBasis,
      budgetBasis: summary.budgetBasis,
      operatingRevenueActual: toOptDec(summary.operatingRevenueActual),
      operatingRevenueBudget: toOptDec(summary.operatingRevenueBudget),
      operatingExpenditureActual: toOptDec(summary.operatingExpenditureActual),
      operatingExpenditureBudget: toOptDec(summary.operatingExpenditureBudget),
      operatingSurplusDeficit: toOptDec(summary.operatingSurplusDeficit),
      capitalAcquisitionActual: toOptDec(summary.capitalAcquisitionActual),
      capitalAcquisitionBudget: toOptDec(summary.capitalAcquisitionBudget),
      repairsMaintenanceActual: toOptDec(summary.repairsMaintenanceActual),
      cashAndEquivalents: toOptDec(summary.cashAndEquivalents),
      ppeAndInvestmentProperty: toOptDec(summary.ppeAndInvestmentProperty),
      cashflowOperatingNet: toOptDec(summary.cashflowOperatingNet),
      cashflowYearEndBalance: toOptDec(summary.cashflowYearEndBalance),
      agedDebtorsTotal: toOptDec(summary.agedDebtorsTotal),
      agedDebtorsSelectedPeriod: summary.agedDebtorsSelectedPeriod,
      agedCreditorsTotal: toOptDec(summary.agedCreditorsTotal),
      agedCreditorsSelectedPeriod: summary.agedCreditorsSelectedPeriod,
      grantsTransferred: toOptDec(summary.grantsTransferred),
      grantsActualSpend: toOptDec(summary.grantsActualSpend),
      uifwTotal: toOptDec(summary.uifwTotal),
      isProvisional: summary.isProvisional,
      source: cubeSource(cube, 'incexp_v2'),
      attributionNotice: buildAttributionString(
        'reference_views (mSCOA v2)',
        cube?.lastUpdatedAt ?? null,
        cube?.lastCheckedAt ?? new Date(),
      ),
    };
  }

  async getIngestionMetrics(
    ability: AppAbility,
    tenant: ResolvedTenantContext | undefined,
  ): Promise<ResearchIngestionMetricsType> {
    this.assertCanViewRegistry(ability, tenant);
    return this.dataSourceRepo.getIngestionMetrics();
  }

  async triggerIncrementalSync(
    ability: AppAbility,
    input: TriggerIncrementalSyncInput,
    correlationId: string,
  ): Promise<TriggerPublicMfaSyncResultType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may trigger incremental delta syncs.',
      );
    }
    const source = await this.dataSourceRepo.findDataSourceByCode(input.dataSourceCode);
    if (!source) {
      throw m360Error(M360ErrorCode.NotFound, `Data source "${input.dataSourceCode}" not found.`);
    }
    if (!source.enabled) {
      throw m360Error(M360ErrorCode.BadUserInput, `Data source "${source.code}" is disabled.`);
    }
    const jobId = `ds-delta-${source.code}-${Date.now()}`;
    const env: DataSourceIncrementalSyncEnvelope = {
      idempotencyKey: jobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: {
        dataSourceCode: source.code,
        ...(input.demarcationCodes ? { demarcationCodes: input.demarcationCodes } : {}),
        ...(input.financialYears ? { financialYears: input.financialYears } : {}),
      },
    };
    await this.ingestQueue.add(IngestJob.DataSourceIncrementalSync, env, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 3_000 },
    });
    return { jobId, queue: QueueName.Ingest, jobName: IngestJob.DataSourceIncrementalSync };
  }

  async triageRejectedRecord(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: TriageRejectedRecordInput,
  ): Promise<ResearchRejectedRecordType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may triage quarantined records.',
      );
    }
    try {
      const updated = await this.dataSourceRepo.triageRejectedRecord({
        id: input.id,
        status: input.status,
        triagedBy: principal.subject,
        triageNotes: input.triageNotes ?? null,
      });
      return toRejectedRecordType(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to triage rejected record.';
      if (msg.includes('not found')) throw m360Error(M360ErrorCode.NotFound, msg);
      throw m360Error(M360ErrorCode.BadUserInput, msg);
    }
  }

  async updateDataSourceSchedule(
    ability: AppAbility,
    input: UpdateDataSourceScheduleInput,
  ): Promise<ResearchDataSourceType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may configure data source sync schedules.',
      );
    }
    try {
      const updated = await this.dataSourceRepo.updateDataSourceSchedule({
        id: input.id,
        syncScheduleCron: input.syncScheduleCron ?? null,
        autoIncrementalSync: input.autoIncrementalSync,
      });
      return toDataSourceType(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update schedule.';
      if (msg.includes('not found')) throw m360Error(M360ErrorCode.NotFound, msg);
      throw m360Error(M360ErrorCode.BadUserInput, msg);
    }
  }

  async getNationalOverview(
    ability: AppAbility,
    financialYearEnd: number,
  ): Promise<ResearchNationalOverviewType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research data.');
    }
    if (financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'National research overview covers mSCOA v2 financial years (FY2020 onwards) to prevent v1/v2 schema mixing (Q6).',
      );
    }
    const [overview, cubes] = await Promise.all([
      this.financialViewRepo.getNationalResearchOverview(financialYearEnd),
      this.queryRepo.listPipelineStatus(),
    ]);
    const cube = cubes.find((c) => c.name === 'incexp_v2') ?? null;

    return {
      financialYearEnd: overview.financialYearEnd,
      periodLabel: overview.periodLabel,
      totalMunicipalitiesCatalogued: overview.totalMunicipalitiesCatalogued,
      activeMetrosCount: overview.activeMetrosCount,
      metrosWithFinancialData: overview.metrosWithFinancialData,
      aggregateOperatingRevenue: toOptDec(overview.aggregateOperatingRevenue),
      aggregateOperatingExpenditure: toOptDec(overview.aggregateOperatingExpenditure),
      aggregateCapitalAcquisition: toOptDec(overview.aggregateCapitalAcquisition),
      aggregateRepairsMaintenance: toOptDec(overview.aggregateRepairsMaintenance),
      aggregateUifwTotal: toOptDec(overview.aggregateUifwTotal),
      aggregateAgedDebtors: toOptDec(overview.aggregateAgedDebtors),
      auditOpinionDistribution: overview.auditOpinionDistribution,
      metros: overview.metros.map((m) => ({
        demarcationCode: m.demarcationCode,
        municipalityName: m.municipalityName,
        provinceCode: m.provinceCode,
        actualBasis: m.actualBasis,
        operatingRevenue: toOptDec(m.operatingRevenue),
        operatingExpenditure: toOptDec(m.operatingExpenditure),
        operatingSurplusDeficit: toOptDec(m.operatingSurplusDeficit),
        capitalAcquisitionTotal: toOptDec(m.capitalAcquisitionTotal),
        repairsMaintenance: toOptDec(m.repairsMaintenance),
        uifwTotal: toOptDec(m.uifwTotal),
        agedDebtorsTotal: toOptDec(m.agedDebtorsTotal),
        agedCreditorsTotal: toOptDec(m.agedCreditorsTotal),
        auditOpinionCode: m.auditOpinionCode,
        auditOpinionLabel: m.auditOpinionLabel,
      })),
      source: cubeSource(cube, 'incexp_v2'),
      periodicDataNotice: PERIODIC_NOTICE,
      disclaimer: DISCLAIMER,
      attributionNotice: buildAttributionString(
        'reference_views.mv_gold_annual_financial_profile (mSCOA v2)',
        cube?.lastUpdatedAt ?? null,
        cube?.lastCheckedAt ?? new Date(),
      ),
    };
  }

  async getRevenueExpenditureAnalysis(
    ability: AppAbility,
    options: {
      demarcationCode: string;
      financialYearEnd: number;
      flowClass: ResearchFlowClass;
      actualAmountType?: string | null;
      budgetAmountType?: string | null;
    },
  ): Promise<ResearchRevenueExpenditureReportType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research data.');
    }
    if (options.financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Revenue and expenditure analysis covers mSCOA v2 financial years (FY2020 onwards) to prevent v1/v2 schema mixing (Q6).',
      );
    }
    const [report, cubes] = await Promise.all([
      this.financialViewRepo.getRevenueExpenditureAnalysis({
        demarcationCode: options.demarcationCode,
        financialYearEnd: options.financialYearEnd,
        flowClass: options.flowClass,
        actualAmountType: options.actualAmountType ?? null,
        budgetAmountType: options.budgetAmountType ?? null,
      }),
      this.queryRepo.listPipelineStatus(),
    ]);
    const cube = cubes.find((c) => c.name === 'incexp_v2') ?? null;

    return {
      demarcationCode: report.demarcationCode,
      financialYearEnd: report.financialYearEnd,
      flowClass:
        report.flowClass === 'expenditure' ? ResearchFlowClass.expenditure : ResearchFlowClass.revenue,
      actualBasis: report.actualBasis,
      budgetBasis: report.budgetBasis,
      totalActual: toOptDec(report.totalActual),
      totalBudget: toOptDec(report.totalBudget),
      nonCashOpexTotal: toOptDec(report.nonCashOpexTotal),
      rows: report.rows.map((r) => ({
        itemCode: r.itemCode,
        itemLabel: r.itemLabel,
        isNonCashOpex: r.isNonCashOpex,
        actualAmount: toOptDec(r.actualAmount),
        budgetAmount: toOptDec(r.budgetAmount),
        varianceAmount: toOptDec(r.varianceAmount),
        variancePct: toOptDec(r.variancePct),
        shareOfActualPct: toOptDec(r.shareOfActualPct),
      })),
      source: cubeSource(cube, 'incexp_v2'),
      attributionNotice: buildAttributionString(
        'incexp_v2 (line_item only, mv_gold_revenue_expenditure_breakdown)',
        cube?.lastUpdatedAt ?? null,
        cube?.lastCheckedAt ?? new Date(),
      ),
    };
  }

  async getInfrastructureIntelligence(
    ability: AppAbility,
    options: {
      demarcationCode: string;
      financialYearEnd: number;
      actualAmountType?: string | null;
      budgetAmountType?: string | null;
    },
  ): Promise<ResearchInfrastructureReportType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research data.');
    }
    if (options.financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Infrastructure expenditure intelligence covers mSCOA v2 financial years (FY2020 onwards) to prevent v1/v2 schema mixing (Q6).',
      );
    }
    const [report, cubes] = await Promise.all([
      this.financialViewRepo.getInfrastructureIntelligence({
        demarcationCode: options.demarcationCode,
        financialYearEnd: options.financialYearEnd,
        actualAmountType: options.actualAmountType ?? null,
        budgetAmountType: options.budgetAmountType ?? null,
      }),
      this.queryRepo.listPipelineStatus(),
    ]);
    const capCube = cubes.find((c) => c.name === 'capital_v2') ?? null;

    return {
      demarcationCode: report.demarcationCode,
      financialYearEnd: report.financialYearEnd,
      actualBasis: report.actualBasis,
      budgetBasis: report.budgetBasis,
      capitalTotalActual: toOptDec(report.capitalTotalActual),
      capitalTotalBudget: toOptDec(report.capitalTotalBudget),
      renewalAndUpgradingSharePct: toOptDec(report.renewalAndUpgradingSharePct),
      repairsMaintenanceTotal: toOptDec(report.repairsMaintenanceTotal),
      ppeAndInvestmentProperty: toOptDec(report.ppeAndInvestmentProperty),
      repairsMaintenancePctPpe: toOptDec(report.repairsMaintenancePctPpe),
      capitalMix: report.capitalMix.map((m) => ({
        capitalTypeCode: m.capitalTypeCode,
        actualAmount: toOptDec(m.actualAmount),
        budgetAmount: toOptDec(m.budgetAmount),
        shareOfActualPct: toOptDec(m.shareOfActualPct),
      })),
      topCapitalFunctions: report.topCapitalFunctions.map((f) => ({
        functionCode: f.functionCode,
        functionLabel: f.functionLabel,
        newAmount: toOptDec(f.newAmount),
        renewalAmount: toOptDec(f.renewalAmount),
        upgradingAmount: toOptDec(f.upgradingAmount),
        totalAmount: new Decimal(f.totalAmount),
      })),
      repairsMaintenanceItems: report.repairsMaintenanceItems.map((rm) => ({
        itemCode: rm.itemCode,
        itemLabel: rm.itemLabel,
        actualAmount: toOptDec(rm.actualAmount),
        budgetAmount: toOptDec(rm.budgetAmount),
        shareOfActualPct: toOptDec(rm.shareOfActualPct),
      })),
      source: cubeSource(capCube, 'capital_v2'),
      attributionNotice: buildAttributionString(
        'capital_v2 (NEW/RENEWAL/UPGRADING) + repmaint_v2 + financial_position_v2',
        capCube?.lastUpdatedAt ?? null,
        capCube?.lastCheckedAt ?? new Date(),
      ),
      methodologyNotice:
        'Capital figures exclude DEPRECIATION and REPAIR_MNT rows in capital_v2. R&M % of PPE & Investment Property and Renewal/Upgrading Share are M360 analytical indicators (not official regulatory norms; AGENTS.md C9).',
    };
  }

  async refreshResearchViews(
    ability: AppAbility,
    concurrently: boolean,
    correlationId: string,
  ): Promise<TriggerPublicMfaSyncResultType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may refresh Gold Research materialized views.',
      );
    }
    const jobId = `research-refresh-views-${Date.now()}`;
    const env: ResearchRefreshViewsEnvelope = {
      idempotencyKey: jobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: { concurrently },
    };
    await this.analyticsQueue.add(AnalyticsJob.ResearchRefreshViews, env, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 3_000 },
    });
    return { jobId, queue: QueueName.Analytics, jobName: AnalyticsJob.ResearchRefreshViews };
  }

  async getBenchmarkComparison(
    ability: AppAbility,
    options: {
      metricCode: string;
      financialYearEnd: number;
      peerGroupCode?: string | null;
      metricBasis?: BenchmarkMetricBasis;
      demarcationCodes?: readonly string[] | null;
      demographicYear?: number;
    },
  ): Promise<ResearchBenchmarkComparisonType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research benchmarks.');
    }
    if (options.financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Municipal benchmarking covers mSCOA v2 financial years (FY2020 onwards) to prevent v1/v2 schema mixing (Q6).',
      );
    }
    try {
      const [cmp, cubes] = await Promise.all([
        this.benchmarkRepo.queryBenchmarkComparison({
          metricCode: options.metricCode,
          financialYearEnd: options.financialYearEnd,
          peerGroupCode: options.peerGroupCode ?? 'A',
          metricBasis: options.metricBasis ?? BenchmarkMetricBasis.raw,
          demarcationCodes: options.demarcationCodes ?? null,
          demographicYear: options.demographicYear ?? 2022,
        }),
        this.queryRepo.listPipelineStatus(),
      ]);
      const cube = cubes.find((c) => c.name === 'incexp_v2') ?? null;

      return {
        distribution: {
          metricCode: cmp.distribution.metricCode,
          metricLabel: cmp.distribution.metricLabel,
          unit: cmp.distribution.unit,
          financialYearEnd: cmp.distribution.financialYearEnd,
          peerGroupCode: cmp.distribution.peerGroupCode,
          metricBasis: cmp.distribution.metricBasis,
          demographicYear: cmp.distribution.demographicYear,
          sampleSize: cmp.distribution.sampleSize,
          minValue: toOptDec(cmp.distribution.minValue),
          p25Value: toOptDec(cmp.distribution.p25Value),
          medianValue: toOptDec(cmp.distribution.medianValue),
          p75Value: toOptDec(cmp.distribution.p75Value),
          maxValue: toOptDec(cmp.distribution.maxValue),
          meanValue: toOptDec(cmp.distribution.meanValue),
          nonComparableCount: cmp.distribution.nonComparableCount,
          methodologyNote: cmp.distribution.methodologyNote,
          computedAt: cmp.distribution.computedAt,
        },
        entries: cmp.entries.map((e) => ({
          demarcationCode: e.demarcationCode,
          municipalityName: e.municipalityName,
          provinceCode: e.provinceCode,
          peerGroupCode: e.peerGroupCode,
          value: toOptDec(e.value),
          rawValue: toOptDec(e.rawValue),
          denominatorValue: e.denominatorValue,
          denominatorLabel: e.denominatorLabel,
          demographicYear: e.demographicYear,
          demographicSource: e.demographicSource,
          valueBasis: e.valueBasis,
          isProvisional: e.isProvisional,
          boundaryChangeFlag: e.boundaryChangeFlag,
          comparabilityWarning: e.comparabilityWarning,
        })),
        source: cubeSource(cube, 'incexp_v2'),
        periodicDataNotice: PERIODIC_NOTICE,
        disclaimer: DISCLAIMER,
        attributionNotice: buildAttributionString(
          'reference_views (mSCOA v2) + Stats SA Census 2022 population denominators',
          cube?.lastUpdatedAt ?? null,
          cube?.lastCheckedAt ?? new Date(),
        ),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to compute benchmark comparison.';
      throw m360Error(M360ErrorCode.BadUserInput, msg);
    }
  }

  async getMunicipalityMapPoints(
    ability: AppAbility,
    options: {
      financialYearEnd: number;
      metricCode?: string | null;
      metricBasis?: BenchmarkMetricBasis;
      peerGroupCode?: string | null;
    },
  ): Promise<ResearchMunicipalityMapPointType[]> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Research spatial maps.');
    }
    if (options.financialYearEnd < 2020) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Spatial benchmarking covers mSCOA v2 financial years (FY2020 onwards; Q6).',
      );
    }
    const pts = await this.benchmarkRepo.getMunicipalityMapPoints(options);
    return pts.map((p) => ({
      ...p,
      metricValue: toOptDec(p.metricValue),
    }));
  }

  async listProcurementProcesses(
    ability: AppAbility,
    args: ResearchProcurementArgs,
  ): Promise<Connection<ResearchProcurementProcessType>> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view M360 Research procurement intelligence.',
      );
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.procurementRepo.listProcurementProcesses({
      search: args.search ?? null,
      demarcationCode: args.demarcationCode ?? null,
      status: args.status ?? null,
      isIctRelated: args.isIctRelated ?? null,
      ictCategory: args.ictCategory ?? null,
      closingWithinDays: args.closingWithinDays ?? null,
      includeSynthetic: args.includeSynthetic,
      first: args.first,
      afterId,
    });

    const edges = items.map((p) => ({
      cursor: encodeCursor(p.id),
      node: {
        id: p.id,
        ocid: p.ocid,
        demarcationCode: p.demarcationCode,
        buyerName: p.buyerName,
        buyerIdentifier: p.buyerIdentifier,
        title: p.title,
        description: p.description,
        status: p.status,
        procurementMethod: p.procurementMethod,
        mainCategory: p.mainCategory,
        isIctRelated: p.isIctRelated,
        ictCategory: p.ictCategory,
        publishedDate: p.publishedDate,
        tenderStartDate: p.tenderStartDate,
        tenderEndDate: p.tenderEndDate,
        sourceUrl: p.sourceUrl,
        coverageLimitationNote: p.coverageLimitationNote,
        isSynthetic: p.isSynthetic,
        retrievedAt: p.retrievedAt,
        tenders: p.tenders.map((t) => ({
          id: t.id,
          externalTenderId: t.externalTenderId,
          title: t.title,
          status: t.status,
          valueAmount: t.valueAmount ? new Decimal(t.valueAmount.toString()) : null,
          valueCurrency: t.valueCurrency,
          submissionDeadline: t.submissionDeadline,
          briefingDate: t.briefingDate,
          documentsJson: t.documentsJson,
        })),
        awards: p.awards.map((a) => ({
          id: a.id,
          externalAwardId: a.externalAwardId,
          supplierId: a.supplierId,
          supplierName: a.supplierName,
          title: a.title,
          status: a.status,
          awardDate: a.awardDate,
          valueAmount: a.valueAmount ? new Decimal(a.valueAmount.toString()) : null,
          valueCurrency: a.valueCurrency,
        })),
        contracts: p.contracts.map((c) => ({
          id: c.id,
          externalContractId: c.externalContractId,
          awardId: c.awardId,
          supplierId: c.supplierId,
          title: c.title,
          status: c.status,
          signedDate: c.signedDate,
          periodStartDate: c.periodStartDate,
          periodEndDate: c.periodEndDate,
          valueAmount: c.valueAmount ? new Decimal(c.valueAmount.toString()) : null,
          valueCurrency: c.valueCurrency,
          amendmentsJson: c.amendmentsJson,
        })),
      },
    }));

    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getProcurementProcessByOcid(
    ability: AppAbility,
    ocid: string,
  ): Promise<ResearchProcurementProcessType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view M360 Research procurement intelligence.',
      );
    }
    const p = await this.procurementRepo.getProcurementProcessByOcid(ocid);
    if (!p) {
      throw m360Error(M360ErrorCode.NotFound, `Procurement process "${ocid}" not found.`);
    }
    return {
      id: p.id,
      ocid: p.ocid,
      demarcationCode: p.demarcationCode,
      buyerName: p.buyerName,
      buyerIdentifier: p.buyerIdentifier,
      title: p.title,
      description: p.description,
      status: p.status,
      procurementMethod: p.procurementMethod,
      mainCategory: p.mainCategory,
      isIctRelated: p.isIctRelated,
      ictCategory: p.ictCategory,
      publishedDate: p.publishedDate,
      tenderStartDate: p.tenderStartDate,
      tenderEndDate: p.tenderEndDate,
      sourceUrl: p.sourceUrl,
      coverageLimitationNote: p.coverageLimitationNote,
      isSynthetic: p.isSynthetic,
      retrievedAt: p.retrievedAt,
      tenders: p.tenders.map((t) => ({
        id: t.id,
        externalTenderId: t.externalTenderId,
        title: t.title,
        status: t.status,
        valueAmount: t.valueAmount ? new Decimal(t.valueAmount.toString()) : null,
        valueCurrency: t.valueCurrency,
        submissionDeadline: t.submissionDeadline,
        briefingDate: t.briefingDate,
        documentsJson: t.documentsJson,
      })),
      awards: p.awards.map((a) => ({
        id: a.id,
        externalAwardId: a.externalAwardId,
        supplierId: a.supplierId,
        supplierName: a.supplierName,
        title: a.title,
        status: a.status,
        awardDate: a.awardDate,
        valueAmount: a.valueAmount ? new Decimal(a.valueAmount.toString()) : null,
        valueCurrency: a.valueCurrency,
      })),
      contracts: p.contracts.map((c) => ({
        id: c.id,
        externalContractId: c.externalContractId,
        awardId: c.awardId,
        supplierId: c.supplierId,
        title: c.title,
        status: c.status,
        signedDate: c.signedDate,
        periodStartDate: c.periodStartDate,
        periodEndDate: c.periodEndDate,
        valueAmount: c.valueAmount ? new Decimal(c.valueAmount.toString()) : null,
        valueCurrency: c.valueCurrency,
        amendmentsJson: c.amendmentsJson,
      })),
    };
  }

  async listSuppliers(
    ability: AppAbility,
    args: ResearchSuppliersArgs,
  ): Promise<Connection<ResearchSupplierSummaryType>> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view M360 Research supplier intelligence.',
      );
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.procurementRepo.listSuppliers({
      search: args.search ?? null,
      demarcationCode: args.demarcationCode ?? null,
      isIctOnly: args.isIctOnly ?? null,
      includeSynthetic: args.includeSynthetic,
      first: args.first,
      afterId,
    });
    const edges = items.map((s) => ({
      cursor: encodeCursor(s.id),
      node: {
        ...s,
        disclosedAwardTotal: toOptDec(s.disclosedAwardTotal),
        disclosedContractTotal: toOptDec(s.disclosedContractTotal),
      },
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async getSupplierProfile(ability: AppAbility, id: string): Promise<ResearchSupplierProfileType> {
    if (!ability.can('read', 'ResearchData')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view M360 Research supplier intelligence.',
      );
    }
    const s = await this.procurementRepo.getSupplierProfile(id);
    if (!s) {
      throw m360Error(M360ErrorCode.NotFound, `Supplier "${id}" not found.`);
    }

    const muniSet = new Set<string>();
    const awardTotals: Decimal[] = [];
    for (const a of s.awards) {
      if (a.process.demarcationCode) muniSet.add(a.process.demarcationCode);
      if (a.valueAmount !== null) awardTotals.push(new Decimal(a.valueAmount.toString()));
    }
    const contractTotals: Decimal[] = [];
    for (const c of s.contracts) {
      if (c.process.demarcationCode) muniSet.add(c.process.demarcationCode);
      if (c.valueAmount !== null) contractTotals.push(new Decimal(c.valueAmount.toString()));
    }

    return {
      supplier: {
        id: s.id,
        identifierScheme: s.identifierScheme,
        identifierId: s.identifierId,
        legalName: s.legalName,
        provinceCode: s.provinceCode,
        isSynthetic: s.isSynthetic,
        awardCount: s.awards.length,
        contractCount: s.contracts.length,
        disclosedAwardTotal:
          awardTotals.length > 0 ? awardTotals.reduce((a, b) => a.plus(b), new Decimal(0)) : null,
        disclosedContractTotal:
          contractTotals.length > 0 ? contractTotals.reduce((a, b) => a.plus(b), new Decimal(0)) : null,
        municipalitiesServed: [...muniSet].sort(),
        firstSeenAt: s.firstSeenAt,
        lastSeenAt: s.lastSeenAt,
      },
      awards: s.awards.map((a) => ({
        id: a.id,
        ocid: a.process.ocid,
        demarcationCode: a.process.demarcationCode,
        buyerName: a.process.buyerName,
        processTitle: a.process.title,
        awardTitle: a.title,
        status: a.status,
        awardDate: a.awardDate,
        valueAmount: a.valueAmount ? new Decimal(a.valueAmount.toString()) : null,
        valueCurrency: a.valueCurrency,
        isIctRelated: a.process.isIctRelated,
      })),
      coverageLimitationNote:
        'Supplier totals reflect only publicly disclosed OCDS award/contract records. Undisclosed awards are omitted rather than inferred (Phase 2 §14).',
    };
  }

  async triggerOcdsProcurementSync(
    ability: AppAbility,
    input: TriggerOcdsSyncInput,
    correlationId: string,
  ): Promise<TriggerPublicMfaSyncResultType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may trigger OCDS procurement syncs.',
      );
    }
    const jobId = `ocds-sync-${input.dateFrom}-${input.dateTo}-${Date.now()}`;
    const env: ProcurementSyncOcdsEnvelope = {
      idempotencyKey: jobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: {
        dataSourceCode: 'nt_procurement_ocds',
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        pageSize: input.pageSize,
        maxPages: input.maxPages,
      },
    };
    await this.ingestQueue.add(IngestJob.ProcurementSyncOcds, env, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 3_000 },
    });
    return { jobId, queue: QueueName.Ingest, jobName: IngestJob.ProcurementSyncOcds };
  }

  async triggerBenchmarkComputation(
    ability: AppAbility,
    input: TriggerBenchmarkComputationInput | undefined,
    correlationId: string,
  ): Promise<TriggerPublicMfaSyncResultType> {
    if (!ability.can('manage', 'PublicPipeline')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only authorised platform operators may trigger municipal benchmark computation.',
      );
    }
    const jobId = `research-benchmarks-${Date.now()}`;
    const env: ResearchComputeBenchmarksEnvelope = {
      idempotencyKey: jobId,
      correlationId,
      tenantId: null,
      requestedAt: new Date().toISOString(),
      payload: {
        ...(input?.financialYears ? { financialYears: input.financialYears } : {}),
        ...(input?.peerGroupCodes ? { peerGroupCodes: input.peerGroupCodes } : {}),
        demographicYear: input?.demographicYear ?? 2022,
      },
    };
    await this.analyticsQueue.add(AnalyticsJob.ResearchComputeBenchmarks, env, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 3_000 },
    });
    return { jobId, queue: QueueName.Analytics, jobName: AnalyticsJob.ResearchComputeBenchmarks };
  }
}
