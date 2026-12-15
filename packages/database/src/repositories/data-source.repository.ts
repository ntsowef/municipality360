import { createHash } from 'node:crypto';

import { isBlockedIpOrHost, SsrfValidationError, validateApprovedDataSourceUrl } from '@m360/shared-types';

import type { PlatformClient } from '../client.js';
import type {
  DataSource,
  Dataset,
  DatasetVersion,
  FinancialPeriod,
  IngestionJob,
  Prisma,
  RejectedRecord,
} from '../generated/prisma/client.js';
import {
  type DataOwnershipClass,
  type DataSourceAuthType,
  type DataSourceCategory,
  type DataSourceIntegrationType,
  type FinancialPeriodLength,
  type IngestionImportMode,
  IngestionJobStatus,
  type MfaSchemaVersion,
  RejectedRecordStatus,
} from '../generated/prisma/enums.js';

export interface RegisterDataSourceInput {
  code: string;
  name: string;
  publishingOrganisation: string;
  category: DataSourceCategory;
  baseUrl: string;
  allowedHosts: string[];
  dataFormat: string;
  integrationType: DataSourceIntegrationType;
  authType?: DataSourceAuthType;
  secretRef?: string | null;
  publicationFrequency: string;
  enabled?: boolean;
  ownershipClass: DataOwnershipClass;
  usageTerms: string;
  dataQualityNotes?: string | null;
  /** Only set true in automated integration tests targeting localhost mock servers. */
  allowLocalHttpForTests?: boolean;
}

export interface UpdateDataSourceInput {
  id: string;
  name?: string;
  baseUrl?: string;
  allowedHosts?: string[];
  dataFormat?: string;
  authType?: DataSourceAuthType;
  secretRef?: string | null;
  publicationFrequency?: string;
  enabled?: boolean;
  usageTerms?: string;
  dataQualityNotes?: string | null;
  allowLocalHttpForTests?: boolean;
}

export interface UpsertDatasetInput {
  dataSourceId: string;
  code: string;
  name: string;
  description?: string | null;
  category: string;
  schemaVersion: MfaSchemaVersion;
  format: string;
  updateCycle: string;
  enabled?: boolean;
  isBlocked?: boolean;
  blockReason?: string | null;
  availablePeriodsJson?: Prisma.InputJsonValue;
  dimensionsJson?: Prisma.InputJsonValue;
  measuresJson?: Prisma.InputJsonValue;
  lastSyncedAt?: Date;
  lastAvailablePeriod?: string | null;
}

export interface RecordDatasetVersionInput {
  datasetId: string;
  versionLabel: string;
  sourceUrl: string;
  bronzeUri?: string | null;
  publishedAt?: Date | null;
  modelJson: Prisma.InputJsonValue;
}

export interface CreateIngestionJobInput {
  dataSourceId: string;
  datasetId: string;
  importMode: IngestionImportMode;
  demarcationCodes: string[];
  financialYears: number[];
  correlationId: string;
  requestedBy: string;
}

export interface RejectedRecordInput {
  batchId: string;
  jobId?: string | null;
  cube: string;
  rowRef: string;
  reasonCode: string;
  reasonDetail: string;
  rawPayloadJson: Prisma.InputJsonValue;
}

export interface ListDataSourcesFilter {
  category?: DataSourceCategory;
  enabled?: boolean;
  search?: string;
  first?: number;
  after?: string;
}

export interface ListDatasetsFilter {
  dataSourceId?: string;
  dataSourceCode?: string;
  enabled?: boolean;
  includeBlocked?: boolean;
  first?: number;
  after?: string;
}

export interface ListIngestionJobsFilter {
  dataSourceCode?: string;
  datasetCode?: string;
  status?: IngestionJobStatus;
  first?: number;
  after?: string;
}

export interface ListRejectedRecordsFilter {
  batchId?: string;
  jobId?: string;
  reasonCode?: string;
  status?: RejectedRecordStatus;
  first?: number;
  after?: string;
}

export interface ListFinancialPeriodsFilter {
  financialYearEnd?: number;
  periodLength?: FinancialPeriodLength;
  includeAuditAdjustments?: boolean;
  first?: number;
}

export interface TriageRejectedRecordInput {
  id: string;
  status: RejectedRecordStatus;
  triagedBy: string;
  triageNotes?: string | null;
}

export interface UpdateDataSourceScheduleInput {
  id: string;
  syncScheduleCron: string | null;
  autoIncrementalSync: boolean;
}

export interface IngestionMetricsSummary {
  totalSources: number;
  enabledSources: number;
  healthySources: number;
  totalDatasets: number;
  activeDatasets: number;
  blockedDatasets: number;
  totalSilverRows: string;
  openRejectedRecords: number;
  totalImportJobs: number;
  completedImportJobs: number;
  failedImportJobs: number;
}

export type IngestionJobWithRelations = IngestionJob & {
  dataSource: DataSource;
  dataset: Dataset;
};

export type DatasetWithSource = Dataset & {
  dataSource: DataSource;
};

const SECRET_REF_RE = /^[A-Za-z0-9_./:-]{3,200}$/;
const SECRET_REF_FORBIDDEN_RE = /(?:\/\/|bearer|basic|password=|token=)/i;

function validateSecretRef(secretRef: string | null | undefined): string | null {
  if (secretRef === undefined || secretRef === null) return null;
  const trimmed = secretRef.trim();
  if (!trimmed) return null;
  if (!SECRET_REF_RE.test(trimmed) || SECRET_REF_FORBIDDEN_RE.test(trimmed)) {
    throw new Error(
      'secretRef must be a secret-manager or environment reference identifier (never an inline credential or URL).',
    );
  }
  return trimmed;
}

function validateAllowedHosts(allowedHosts: readonly string[], allowLocalHttpForTests = false): string[] {
  const cleaned = [...new Set(allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean))];
  if (cleaned.length === 0) {
    throw new SsrfValidationError('allowedHosts must contain at least one approved destination host.');
  }
  for (const host of cleaned) {
    const bare = host.startsWith('*.') ? host.slice(2) : host;
    const isTestLocal = allowLocalHttpForTests && (bare === '127.0.0.1' || bare === 'localhost');
    if (!isTestLocal && isBlockedIpOrHost(bare)) {
      throw new SsrfValidationError(
        `Allowed host "${host}" is rejected by SSRF private/loopback network policy.`,
      );
    }
  }
  return cleaned;
}

function stableJsonHash(value: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v !== null && typeof v === 'object') {
      const rec = v as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(rec).sort()) {
        sorted[k] = canonical(rec[k]);
      }
      return sorted;
    }
    return v;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

export class DataSourceRepository {
  constructor(private readonly db: PlatformClient) {}

  async listDataSources(filter: ListDataSourcesFilter = {}): Promise<{
    items: DataSource[];
    hasNextPage: boolean;
  }> {
    const take = Math.min(Math.max(filter.first ?? 25, 1), 100);
    const where: Prisma.DataSourceWhereInput = {
      ...(filter.category ? { category: filter.category } : {}),
      ...(filter.enabled !== undefined ? { enabled: filter.enabled } : {}),
      ...(filter.search?.trim()
        ? {
            OR: [
              { code: { contains: filter.search.trim(), mode: 'insensitive' } },
              { name: { contains: filter.search.trim(), mode: 'insensitive' } },
              { publishingOrganisation: { contains: filter.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(filter.after ? { code: { gt: filter.after } } : {}),
    };
    const rows = await this.db.dataSource.findMany({
      where,
      orderBy: { code: 'asc' },
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async findDataSourceByCode(code: string): Promise<DataSource | null> {
    return this.db.dataSource.findUnique({ where: { code } });
  }

  async findDataSourceById(id: string): Promise<DataSource | null> {
    return this.db.dataSource.findUnique({ where: { id } });
  }

  async registerDataSource(input: RegisterDataSourceInput): Promise<DataSource> {
    const allowedHosts = validateAllowedHosts(input.allowedHosts, input.allowLocalHttpForTests);
    validateApprovedDataSourceUrl(input.baseUrl, {
      allowedHosts,
      ...(input.allowLocalHttpForTests ? { allowLocalHttpForTests: true } : {}),
    });
    const secretRef = validateSecretRef(input.secretRef);

    return this.db.dataSource.create({
      data: {
        code: input.code.trim().toLowerCase(),
        name: input.name.trim(),
        publishingOrganisation: input.publishingOrganisation.trim(),
        category: input.category,
        baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
        allowedHosts,
        dataFormat: input.dataFormat.trim(),
        integrationType: input.integrationType,
        authType: input.authType ?? 'none',
        secretRef,
        publicationFrequency: input.publicationFrequency.trim(),
        enabled: input.enabled ?? false,
        ownershipClass: input.ownershipClass,
        usageTerms: input.usageTerms.trim(),
        dataQualityNotes: input.dataQualityNotes?.trim() ?? null,
      },
    });
  }

  async updateDataSource(input: UpdateDataSourceInput): Promise<DataSource> {
    const existing = await this.db.dataSource.findUnique({ where: { id: input.id } });
    if (!existing) throw new Error(`DataSource "${input.id}" not found.`);

    const nextHosts =
      input.allowedHosts !== undefined
        ? validateAllowedHosts(input.allowedHosts, input.allowLocalHttpForTests)
        : existing.allowedHosts;
    const nextBaseUrl =
      input.baseUrl !== undefined ? input.baseUrl.trim().replace(/\/+$/, '') : existing.baseUrl;

    validateApprovedDataSourceUrl(nextBaseUrl, {
      allowedHosts: nextHosts,
      ...(input.allowLocalHttpForTests ? { allowLocalHttpForTests: true } : {}),
    });

    const data: Prisma.DataSourceUpdateInput = {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.baseUrl !== undefined ? { baseUrl: nextBaseUrl } : {}),
      ...(input.allowedHosts !== undefined ? { allowedHosts: nextHosts } : {}),
      ...(input.dataFormat !== undefined ? { dataFormat: input.dataFormat.trim() } : {}),
      ...(input.authType !== undefined ? { authType: input.authType } : {}),
      ...(input.secretRef !== undefined ? { secretRef: validateSecretRef(input.secretRef) } : {}),
      ...(input.publicationFrequency !== undefined
        ? { publicationFrequency: input.publicationFrequency.trim() }
        : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.usageTerms !== undefined ? { usageTerms: input.usageTerms.trim() } : {}),
      ...(input.dataQualityNotes !== undefined
        ? { dataQualityNotes: input.dataQualityNotes?.trim() ?? null }
        : {}),
    };

    return this.db.dataSource.update({ where: { id: input.id }, data });
  }

  async recordSourceAttempt(dataSourceId: string, at: Date = new Date()): Promise<void> {
    await this.db.dataSource.update({
      where: { id: dataSourceId },
      data: { lastAttemptedImportAt: at },
    });
  }

  async recordSourceSuccess(
    dataSourceId: string,
    opts: { at?: Date; lastAvailablePeriod?: string | null } = {},
  ): Promise<void> {
    const now = opts.at ?? new Date();
    await this.db.dataSource.update({
      where: { id: dataSourceId },
      data: {
        lastAttemptedImportAt: now,
        lastSuccessfulImportAt: now,
        consecutiveFailures: 0,
        lastErrorMessage: null,
        ...(opts.lastAvailablePeriod !== undefined ? { lastAvailablePeriod: opts.lastAvailablePeriod } : {}),
      },
    });
  }

  async recordSourceFailure(dataSourceId: string, errorMessage: string): Promise<void> {
    await this.db.dataSource.update({
      where: { id: dataSourceId },
      data: {
        lastAttemptedImportAt: new Date(),
        consecutiveFailures: { increment: 1 },
        lastErrorMessage: errorMessage.slice(0, 2000),
      },
    });
  }

  async upsertDataset(input: UpsertDatasetInput): Promise<Dataset> {
    return this.db.dataset.upsert({
      where: {
        dataSourceId_code: {
          dataSourceId: input.dataSourceId,
          code: input.code,
        },
      },
      create: {
        dataSourceId: input.dataSourceId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        category: input.category,
        schemaVersion: input.schemaVersion,
        format: input.format,
        updateCycle: input.updateCycle,
        enabled: input.isBlocked ? false : (input.enabled ?? true),
        isBlocked: input.isBlocked ?? false,
        blockReason: input.blockReason ?? null,
        ...(input.availablePeriodsJson !== undefined
          ? { availablePeriodsJson: input.availablePeriodsJson }
          : {}),
        ...(input.dimensionsJson !== undefined ? { dimensionsJson: input.dimensionsJson } : {}),
        ...(input.measuresJson !== undefined ? { measuresJson: input.measuresJson } : {}),
        lastSyncedAt: input.lastSyncedAt ?? new Date(),
        lastAvailablePeriod: input.lastAvailablePeriod ?? null,
      },
      update: {
        name: input.name,
        ...(input.description !== undefined ? { description: input.description } : {}),
        category: input.category,
        schemaVersion: input.schemaVersion,
        format: input.format,
        updateCycle: input.updateCycle,
        ...(input.isBlocked !== undefined
          ? {
              isBlocked: input.isBlocked,
              ...(input.isBlocked ? { enabled: false } : {}),
            }
          : {}),
        ...(input.blockReason !== undefined ? { blockReason: input.blockReason } : {}),
        ...(input.availablePeriodsJson !== undefined
          ? { availablePeriodsJson: input.availablePeriodsJson }
          : {}),
        ...(input.dimensionsJson !== undefined ? { dimensionsJson: input.dimensionsJson } : {}),
        ...(input.measuresJson !== undefined ? { measuresJson: input.measuresJson } : {}),
        lastSyncedAt: input.lastSyncedAt ?? new Date(),
        ...(input.lastAvailablePeriod !== undefined
          ? { lastAvailablePeriod: input.lastAvailablePeriod }
          : {}),
      },
    });
  }

  async recordDatasetVersion(
    input: RecordDatasetVersionInput,
  ): Promise<{ version: DatasetVersion; created: boolean; schemaDriftDetected: boolean }> {
    const schemaHash = stableJsonHash(input.modelJson);
    const existing = await this.db.datasetVersion.findUnique({
      where: {
        datasetId_versionLabel_schemaHash: {
          datasetId: input.datasetId,
          versionLabel: input.versionLabel,
          schemaHash,
        },
      },
    });
    if (existing) {
      return {
        version: existing,
        created: false,
        schemaDriftDetected: existing.schemaDriftDetected,
      };
    }

    const latest = await this.db.datasetVersion.findFirst({
      where: { datasetId: input.datasetId },
      orderBy: { detectedAt: 'desc' },
    });
    const schemaDriftDetected = Boolean(latest && latest.schemaHash !== schemaHash);

    const version = await this.db.datasetVersion.create({
      data: {
        datasetId: input.datasetId,
        versionLabel: input.versionLabel,
        schemaHash,
        sourceUrl: input.sourceUrl,
        bronzeUri: input.bronzeUri ?? null,
        publishedAt: input.publishedAt ?? null,
        schemaDriftDetected,
        modelJson: input.modelJson,
      },
    });
    return { version, created: true, schemaDriftDetected };
  }

  async listDatasets(filter: ListDatasetsFilter = {}): Promise<{
    items: DatasetWithSource[];
    hasNextPage: boolean;
  }> {
    const take = Math.min(Math.max(filter.first ?? 30, 1), 100);
    const where: Prisma.DatasetWhereInput = {
      ...(filter.dataSourceId ? { dataSourceId: filter.dataSourceId } : {}),
      ...(filter.dataSourceCode ? { dataSource: { code: filter.dataSourceCode } } : {}),
      ...(filter.enabled !== undefined ? { enabled: filter.enabled } : {}),
      ...(!filter.includeBlocked ? { isBlocked: false } : {}),
      ...(filter.after ? { code: { gt: filter.after } } : {}),
    };
    const rows = await this.db.dataset.findMany({
      where,
      include: { dataSource: true },
      orderBy: { code: 'asc' },
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async findDatasetByCode(dataSourceCode: string, datasetCode: string): Promise<DatasetWithSource | null> {
    return this.db.dataset.findFirst({
      where: { code: datasetCode, dataSource: { code: dataSourceCode } },
      include: { dataSource: true },
    });
  }

  async listDatasetVersions(datasetId: string, first = 20): Promise<DatasetVersion[]> {
    const take = Math.min(Math.max(first, 1), 100);
    return this.db.datasetVersion.findMany({
      where: { datasetId },
      orderBy: { detectedAt: 'desc' },
      take,
    });
  }

  async createIngestionJob(input: CreateIngestionJobInput): Promise<IngestionJobWithRelations> {
    return this.db.ingestionJob.create({
      data: {
        dataSourceId: input.dataSourceId,
        datasetId: input.datasetId,
        importMode: input.importMode,
        status: IngestionJobStatus.queued,
        demarcationCodes: input.demarcationCodes.map((c) => c.trim().toUpperCase()),
        financialYears: [...new Set(input.financialYears)].sort((a, b) => a - b),
        correlationId: input.correlationId,
        requestedBy: input.requestedBy,
      },
      include: { dataSource: true, dataset: true },
    });
  }

  async findIngestionJobById(id: string): Promise<IngestionJobWithRelations | null> {
    return this.db.ingestionJob.findUnique({
      where: { id },
      include: { dataSource: true, dataset: true },
    });
  }

  async listIngestionJobs(filter: ListIngestionJobsFilter = {}): Promise<{
    items: IngestionJobWithRelations[];
    hasNextPage: boolean;
  }> {
    const take = Math.min(Math.max(filter.first ?? 25, 1), 100);
    const where: Prisma.IngestionJobWhereInput = {
      ...(filter.dataSourceCode ? { dataSource: { code: filter.dataSourceCode } } : {}),
      ...(filter.datasetCode ? { dataset: { code: filter.datasetCode } } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.after ? { id: { lt: filter.after } } : {}),
    };
    const rows = await this.db.ingestionJob.findMany({
      where,
      include: { dataSource: true, dataset: true },
      orderBy: { id: 'desc' },
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async markJobRunning(id: string): Promise<IngestionJobWithRelations> {
    return this.db.ingestionJob.update({
      where: { id },
      data: {
        status: IngestionJobStatus.running,
        attemptCount: { increment: 1 },
        startedAt: new Date(),
        finishedAt: null,
        errorMessage: null,
      },
      include: { dataSource: true, dataset: true },
    });
  }

  async updateJobCheckpoint(
    id: string,
    update: {
      batchId?: string;
      checkpointJson: Prisma.InputJsonValue;
      recordsExtracted: number;
      recordsLoaded: number;
      recordsRejected: number;
    },
  ): Promise<IngestionJob> {
    return this.db.ingestionJob.update({
      where: { id },
      data: {
        ...(update.batchId ? { batchId: update.batchId } : {}),
        checkpointJson: update.checkpointJson,
        recordsExtracted: update.recordsExtracted,
        recordsLoaded: update.recordsLoaded,
        recordsRejected: update.recordsRejected,
      },
    });
  }

  async isJobCancelRequested(id: string): Promise<boolean> {
    const row = await this.db.ingestionJob.findUnique({
      where: { id },
      select: { cancelRequested: true, status: true },
    });
    return Boolean(row && (row.cancelRequested || row.status === IngestionJobStatus.cancelled));
  }

  async requestCancelJob(id: string): Promise<IngestionJobWithRelations> {
    const existing = await this.findIngestionJobById(id);
    if (!existing) throw new Error(`IngestionJob "${id}" not found.`);
    if (existing.status === IngestionJobStatus.completed) {
      throw new Error(`IngestionJob "${id}" is already completed and cannot be cancelled.`);
    }
    return this.db.ingestionJob.update({
      where: { id },
      data: {
        cancelRequested: true,
        ...(existing.status === IngestionJobStatus.queued
          ? { status: IngestionJobStatus.cancelled, finishedAt: new Date() }
          : {}),
      },
      include: { dataSource: true, dataset: true },
    });
  }

  async markJobFinished(
    id: string,
    status: 'completed' | 'failed' | 'cancelled',
    summary: {
      batchId?: string;
      checkpointJson?: Prisma.InputJsonValue;
      recordsExtracted?: number;
      recordsLoaded?: number;
      recordsRejected?: number;
      errorMessage?: string | null;
    } = {},
  ): Promise<IngestionJobWithRelations> {
    return this.db.ingestionJob.update({
      where: { id },
      data: {
        status,
        finishedAt: new Date(),
        ...(summary.batchId ? { batchId: summary.batchId } : {}),
        ...(summary.checkpointJson !== undefined ? { checkpointJson: summary.checkpointJson } : {}),
        ...(summary.recordsExtracted !== undefined ? { recordsExtracted: summary.recordsExtracted } : {}),
        ...(summary.recordsLoaded !== undefined ? { recordsLoaded: summary.recordsLoaded } : {}),
        ...(summary.recordsRejected !== undefined ? { recordsRejected: summary.recordsRejected } : {}),
        ...(summary.errorMessage !== undefined
          ? { errorMessage: summary.errorMessage ? summary.errorMessage.slice(0, 2000) : null }
          : {}),
      },
      include: { dataSource: true, dataset: true },
    });
  }

  async resetJobForRetry(id: string, correlationId: string): Promise<IngestionJobWithRelations> {
    const existing = await this.findIngestionJobById(id);
    if (!existing) throw new Error(`IngestionJob "${id}" not found.`);
    if (existing.status !== IngestionJobStatus.failed && existing.status !== IngestionJobStatus.cancelled) {
      throw new Error(
        `Only failed or cancelled ingestion jobs can be retried (current status: ${existing.status}).`,
      );
    }
    return this.db.ingestionJob.update({
      where: { id },
      data: {
        status: IngestionJobStatus.queued,
        cancelRequested: false,
        errorMessage: null,
        finishedAt: null,
        correlationId,
      },
      include: { dataSource: true, dataset: true },
    });
  }

  async recordRejectedRecords(records: readonly RejectedRecordInput[]): Promise<number> {
    if (records.length === 0) return 0;
    const res = await this.db.rejectedRecord.createMany({
      data: records.map((r) => ({
        batchId: r.batchId,
        jobId: r.jobId ?? null,
        cube: r.cube,
        rowRef: r.rowRef.slice(0, 160),
        reasonCode: r.reasonCode.slice(0, 80),
        reasonDetail: r.reasonDetail.slice(0, 2000),
        rawPayloadJson: r.rawPayloadJson,
      })),
    });
    return res.count;
  }

  async listRejectedRecords(filter: ListRejectedRecordsFilter = {}): Promise<{
    items: RejectedRecord[];
    hasNextPage: boolean;
  }> {
    const take = Math.min(Math.max(filter.first ?? 25, 1), 100);
    const where: Prisma.RejectedRecordWhereInput = {
      ...(filter.batchId ? { batchId: filter.batchId } : {}),
      ...(filter.jobId ? { jobId: filter.jobId } : {}),
      ...(filter.reasonCode ? { reasonCode: filter.reasonCode } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.after ? { id: { lt: filter.after } } : {}),
    };
    const rows = await this.db.rejectedRecord.findMany({
      where,
      orderBy: { id: 'desc' },
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async triageRejectedRecord(input: TriageRejectedRecordInput): Promise<RejectedRecord> {
    const existing = await this.db.rejectedRecord.findUnique({ where: { id: input.id } });
    if (!existing) throw new Error(`RejectedRecord "${input.id}" not found.`);
    return this.db.rejectedRecord.update({
      where: { id: input.id },
      data: {
        status: input.status,
        triagedBy: input.triagedBy,
        triagedAt: new Date(),
        triageNotes: input.triageNotes?.trim() ?? null,
      },
    });
  }

  async updateDataSourceSchedule(input: UpdateDataSourceScheduleInput): Promise<DataSource> {
    const existing = await this.db.dataSource.findUnique({ where: { id: input.id } });
    if (!existing) throw new Error(`DataSource "${input.id}" not found.`);
    const cron = input.syncScheduleCron?.trim() || null;
    if (cron !== null) {
      const parts = cron.split(/\s+/);
      if (parts.length !== 5) {
        throw new Error('syncScheduleCron must be a valid 5-field cron expression (e.g. "0 2 * * *").');
      }
    }
    if (input.autoIncrementalSync && !cron) {
      throw new Error('autoIncrementalSync requires a non-empty 5-field syncScheduleCron expression.');
    }
    return this.db.dataSource.update({
      where: { id: input.id },
      data: {
        syncScheduleCron: cron,
        autoIncrementalSync: input.autoIncrementalSync,
      },
    });
  }

  async listScheduledDataSources(): Promise<DataSource[]> {
    return this.db.dataSource.findMany({
      where: {
        enabled: true,
        autoIncrementalSync: true,
        syncScheduleCron: { not: null },
      },
      orderBy: { code: 'asc' },
    });
  }

  async listFinancialPeriods(filter: ListFinancialPeriodsFilter = {}): Promise<FinancialPeriod[]> {
    const take = Math.min(Math.max(filter.first ?? 50, 1), 200);
    return this.db.financialPeriod.findMany({
      where: {
        ...(filter.financialYearEnd ? { financialYearEnd: filter.financialYearEnd } : {}),
        ...(filter.periodLength ? { periodLength: filter.periodLength } : {}),
        ...(!filter.includeAuditAdjustments ? { isAuditAdjustment: false } : {}),
      },
      orderBy: [{ financialYearEnd: 'desc' }, { periodLength: 'asc' }, { financialPeriod: 'asc' }],
      take,
    });
  }

  async getIngestionMetrics(): Promise<IngestionMetricsSummary> {
    const [sources, datasets, openRej, jobs, factCountRes] = await Promise.all([
      this.db.dataSource.findMany({ select: { enabled: true, consecutiveFailures: true } }),
      this.db.dataset.findMany({ select: { enabled: true, isBlocked: true } }),
      this.db.rejectedRecord.count({ where: { status: RejectedRecordStatus.open } }),
      this.db.ingestionJob.findMany({ select: { status: true } }),
      this.db.$queryRaw<{ cnt: string }[]>`
        SELECT COUNT(*)::text AS cnt
        FROM "reference"."mfa_fact"
        WHERE superseded_at IS NULL
      `,
    ]);

    return {
      totalSources: sources.length,
      enabledSources: sources.filter((s) => s.enabled).length,
      healthySources: sources.filter((s) => s.enabled && s.consecutiveFailures === 0).length,
      totalDatasets: datasets.length,
      activeDatasets: datasets.filter((d) => d.enabled && !d.isBlocked).length,
      blockedDatasets: datasets.filter((d) => d.isBlocked).length,
      totalSilverRows: factCountRes[0]?.cnt ?? '0',
      openRejectedRecords: openRej,
      totalImportJobs: jobs.length,
      completedImportJobs: jobs.filter((j) => j.status === IngestionJobStatus.completed).length,
      failedImportJobs: jobs.filter((j) => j.status === IngestionJobStatus.failed).length,
    };
  }
}
