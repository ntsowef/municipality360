import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import {
  DataSourceRepository,
  IngestionImportMode,
  IngestionJobStatus,
  METROS,
  MfaCopyLoader,
  MfaPipelineRepository,
  MfaSchemaVersion,
  PublicBatchStatus,
  type Prisma,
} from '@m360/database';
import type { PublicBronzeStorage } from '@m360/storage';
import { recordDataFreshness, recordIngestionBatch, withSpan } from '@m360/telemetry';

import {
  BLOCKED_MFA_CUBES,
  isV1MfaCube,
  MunicipalFinanceApiClient,
  parseMfaLastUpdated,
  PUBLIC_MFA_CLIENT,
  PUBLIC_MFA_P1_CUBES,
  PUBLIC_MFA_P2_CUBES,
} from '../adapters/public-mfa.client.js';
import { normaliseMfaFactsPage, normaliseMunicipalitiesCatalogue } from './mfa-normaliser.js';
import { PUBLIC_BRONZE_STORAGE } from './mfa-pipeline.service.js';
import { MfaValidationService } from './mfa-validation.service.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export interface SyncDataSourceMetadataInput {
  dataSourceCode: string;
  datasetCodes?: readonly string[];
  discoverPeriods?: boolean;
  syncMunicipalities?: boolean;
  /** Optional custom client override for deterministic unit/integration testing. */
  apiClientOverride?: MunicipalFinanceApiClient;
}

export interface SyncDataSourceMetadataResult {
  dataSourceCode: string;
  discoveredDatasets: number;
  syncedDatasets: number;
  versionsCreated: number;
  driftDetected: string[];
  blockedDatasets: string[];
  municipalitiesSynced: number;
  demarcationChangesSynced: number;
}

export interface IngestionJobCheckpoint {
  completedSlices: string[];
  lastPageBySlice: Record<string, number>;
  lastUpdatedAt: string;
}

export interface RunIngestionJobResult {
  jobId: string;
  status: 'completed' | 'cancelled';
  importMode: IngestionImportMode;
  slicesProcessed: number;
  recordsExtracted: number;
  recordsLoaded: number;
  recordsSuperseded: number;
  recordsRejected: number;
  batchIds: string[];
}

export interface IncrementalDeltaSyncInput {
  dataSourceCode: string;
  demarcationCodes?: readonly string[];
  financialYears?: readonly number[];
  requestedBy?: string;
  correlationId: string;
  apiClientOverride?: MunicipalFinanceApiClient;
  /** Optional callback to enqueue each newly created delta IngestionJob onto BullMQ. */
  enqueueJob?: (jobId: string) => Promise<void>;
}

export interface IncrementalDeltaSyncResult {
  dataSourceCode: string;
  datasetsChecked: number;
  changedDatasets: string[];
  jobsCreated: string[];
}

export interface BulkArchiveImportInput {
  dataSourceCode: string;
  datasetCode: string;
  archiveUrl: string;
  expectedMd5?: string;
  demarcationCodes: readonly string[];
  financialYears: readonly number[];
  correlationId: string;
  requestedBy: string;
  apiClientOverride?: MunicipalFinanceApiClient;
}

export interface BulkArchiveImportResult {
  jobId: string;
  batchId: string;
  computedMd5: string;
  totalScanned: number;
  totalMatched: number;
  recordsLoaded: number;
  recordsSuperseded: number;
  recordsRejected: number;
}

function strVal(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

function parseCheckpoint(raw: unknown): IngestionJobCheckpoint {
  if (!raw || typeof raw !== 'object') {
    return { completedSlices: [], lastPageBySlice: {}, lastUpdatedAt: new Date().toISOString() };
  }
  const obj = raw as Record<string, unknown>;
  const completedSlices = Array.isArray(obj['completedSlices'])
    ? obj['completedSlices'].filter((x): x is string => typeof x === 'string')
    : [];
  const lastPageRaw = obj['lastPageBySlice'];
  const lastPageBySlice: Record<string, number> = {};
  if (lastPageRaw && typeof lastPageRaw === 'object') {
    for (const [k, v] of Object.entries(lastPageRaw as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) {
        lastPageBySlice[k] = v;
      }
    }
  }
  return {
    completedSlices,
    lastPageBySlice,
    lastUpdatedAt: typeof obj['lastUpdatedAt'] === 'string' ? obj['lastUpdatedAt'] : new Date().toISOString(),
  };
}

/**
 * Sprint 1 Data Source Registry, Dataset Metadata/Period Discovery & Resumable Import Orchestrator.
 *
 * Bridges the new `reference.data_source`, `reference.dataset`, `reference.dataset_version`,
 * `reference.ingestion_job`, and `reference.rejected_record` tables cleanly onto the immutable
 * Bronze (`PublicBronzeStorage`) -> Silver (`MfaCopyLoader` COPY + Q1-Q9 DQ) pipeline.
 */
@Injectable()
export class DataSourceSyncService {
  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(PUBLIC_MFA_CLIENT) private readonly defaultApiClient: MunicipalFinanceApiClient,
    @Inject(PUBLIC_BRONZE_STORAGE) private readonly bronze: PublicBronzeStorage,
    private readonly validation: MfaValidationService,
  ) {}

  private clientForSource(
    baseUrl: string,
    allowedHosts: readonly string[],
    override?: MunicipalFinanceApiClient,
  ): MunicipalFinanceApiClient {
    if (override) return override;
    if (baseUrl.replace(/\/+$/, '') === this.defaultApiClient.baseUrl) {
      return this.defaultApiClient;
    }
    return new MunicipalFinanceApiClient({
      baseUrl,
      allowedHosts,
      maxConcurrency: 2,
    });
  }

  async syncTreasuryCatalogue(input: SyncDataSourceMetadataInput): Promise<SyncDataSourceMetadataResult> {
    const db = this.workerDb.getPlatformClient();
    const dsRepo = new DataSourceRepository(db);
    const mfaRepo = new MfaPipelineRepository(db);

    const source = await dsRepo.findDataSourceByCode(input.dataSourceCode);
    if (!source) {
      throw new Error(`Registered DataSource "${input.dataSourceCode}" not found.`);
    }
    if (!source.enabled) {
      throw new Error(`DataSource "${source.code}" is disabled and cannot be synced.`);
    }

    await dsRepo.recordSourceAttempt(source.id);
    const api = this.clientForSource(source.baseUrl, source.allowedHosts, input.apiClientOverride);

    return withSpan(
      'm360-worker',
      'research.data_source.sync_metadata',
      { 'm360.data_source.code': source.code },
      async () => {
        try {
          await this.bronze.ensureBucket();
          const rawCubes = await api.listAllCubesRaw();
          const blockedDatasets: string[] = [];
          const driftDetected: string[] = [];
          let syncedDatasets = 0;
          let versionsCreated = 0;
          let latestObservedPeriod: string | null = null;

          // Register blocked datasets explicitly (e.g. `officials` under POPIA / C8)
          for (const c of rawCubes) {
            if (BLOCKED_MFA_CUBES.has(c.name.toLowerCase())) {
              blockedDatasets.push(c.name);
              await dsRepo.upsertDataset({
                dataSourceId: source.id,
                code: c.name,
                name: c.label || c.name,
                category: 'excluded_personal_data',
                schemaVersion: MfaSchemaVersion.v1,
                format: 'json',
                updateCycle: 'unknown',
                enabled: false,
                isBlocked: true,
                blockReason: 'Permanently excluded under POPIA personal-data minimisation (AGENTS.md C8).',
              });
            }
          }

          const targetCodes = input.datasetCodes?.length
            ? [...new Set(input.datasetCodes)]
            : [...new Set(['municipalities', ...PUBLIC_MFA_P1_CUBES, ...PUBLIC_MFA_P2_CUBES])];
          const discoveredSet = new Set(rawCubes.map((c) => c.name));

          for (const cubeName of targetCodes) {
            if (BLOCKED_MFA_CUBES.has(cubeName.toLowerCase())) continue;
            if (rawCubes.length > 0 && !discoveredSet.has(cubeName)) continue;

            const { model, sourceUrl } = await api.getCubeModel(cubeName);
            const lastUpdatedRaw = typeof model.last_updated === 'string' ? model.last_updated : null;
            const lastUpdatedAt = parseMfaLastUpdated(lastUpdatedRaw);
            const stamp = lastUpdatedRaw ?? new Date().toISOString().slice(0, 16);
            const modelReceipt = await this.bronze.putGzipJson(cubeName, stamp, 'model.json.gz', model);
            const bronzeUri = `s3://${modelReceipt.bucket}/${modelReceipt.key}`;

            // Keep existing MfaCube & MfaSnapshot tables synchronised
            await mfaRepo.upsertCubeAndDetectSnapshot({
              name: cubeName,
              label: typeof model.label === 'string' ? model.label : cubeName,
              schemaVersion: isV1MfaCube(cubeName) ? MfaSchemaVersion.v1 : MfaSchemaVersion.v2,
              updateCycle: typeof model.update_cycle === 'string' ? model.update_cycle : 'quarter',
              lastUpdatedRaw,
              lastUpdatedAt,
              modelJson: model,
              sourceUrl,
              modelBronzeUri: bronzeUri,
            });

            // Discover financial periods if enabled
            let periods: { financialYearEnd: number; amountType: string; periodLength: string }[] = [];
            if (input.discoverPeriods !== false) {
              try {
                periods = await api.discoverFinancialPeriods(cubeName);
              } catch {
                periods = [];
              }
            }
            const maxFy = periods.reduce((acc, p) => Math.max(acc, p.financialYearEnd), 0);
            const periodLabel = maxFy > 0 ? `FY${maxFy}` : lastUpdatedRaw;
            if (maxFy > 0 && (!latestObservedPeriod || `FY${maxFy}` > latestObservedPeriod)) {
              latestObservedPeriod = `FY${maxFy}`;
            }

            const dataset = await dsRepo.upsertDataset({
              dataSourceId: source.id,
              code: cubeName,
              name: typeof model.label === 'string' ? model.label : cubeName,
              description: typeof model['description'] === 'string' ? model['description'] : null,
              category: isV1MfaCube(cubeName)
                ? 'public_finance_v1'
                : cubeName === 'audit_opinions'
                  ? 'audit'
                  : cubeName === 'demarcation_changes' || cubeName === 'municipalities'
                    ? 'reference'
                    : 'public_finance_v2',
              schemaVersion: isV1MfaCube(cubeName) ? MfaSchemaVersion.v1 : MfaSchemaVersion.v2,
              format: 'json/csv',
              updateCycle: typeof model.update_cycle === 'string' ? model.update_cycle : 'quarter',
              enabled: !isV1MfaCube(cubeName),
              isBlocked: false,
              availablePeriodsJson: periods,
              dimensionsJson: Object.keys(model.dimensions),
              measuresJson: Object.keys(model.measures ?? {}),
              lastSyncedAt: new Date(),
              lastAvailablePeriod: periodLabel,
            });

            const verRes = await dsRepo.recordDatasetVersion({
              datasetId: dataset.id,
              versionLabel: stamp,
              sourceUrl,
              bronzeUri,
              publishedAt: lastUpdatedAt,
              modelJson: model as Prisma.InputJsonValue,
            });
            if (verRes.created) versionsCreated += 1;
            if (verRes.schemaDriftDetected) driftDetected.push(cubeName);
            syncedDatasets += 1;

            if ('item' in model.dimensions) {
              const items = await api.getDimensionMembers(cubeName, 'item');
              await mfaRepo.upsertItems(
                items
                  .map((r) => ({
                    cube: cubeName,
                    code: strVal(r, 'item.code'),
                    label: strVal(r, 'item.label') || strVal(r, 'item.code'),
                    positionInReturnForm:
                      typeof r['item.position_in_return_form'] === 'number'
                        ? r['item.position_in_return_form']
                        : null,
                    returnFormStructure: strVal(r, 'item.return_form_structure') || 'unknown',
                    composition: strVal(r, 'item.composition'),
                  }))
                  .filter((i) => i.code.length > 0),
              );
            }
            if ('function' in model.dimensions) {
              const fns = await api.getDimensionMembers(cubeName, 'function');
              await mfaRepo.upsertFunctions(
                fns
                  .map((r) => ({
                    cube: cubeName,
                    code: strVal(r, 'function.code'),
                    label: strVal(r, 'function.label') || strVal(r, 'function.code'),
                    categoryLabel: strVal(r, 'function.category_label') || null,
                    subcategoryLabel: strVal(r, 'function.subcategory_label') || null,
                  }))
                  .filter((f) => f.code.length > 0),
              );
            }
          }

          let demarcationChangesSynced = 0;
          let municipalitiesSynced = 0;
          if (input.syncMunicipalities !== false && discoveredSet.has('municipalities')) {
            const disestablished = new Set<string>();
            if (discoveredSet.has('demarcation_changes')) {
              const demRows: {
                oldDemarcationCode: string;
                newDemarcationCode: string;
                oldCodeTransition: string | null;
                newCodeTransition: string | null;
                effectiveDate: Date | null;
              }[] = [];
              for await (const page of api.fetchFactsPages('demarcation_changes')) {
                for (const r of page.data) {
                  const oldCode = strVal(r, 'old_demarcation.code').toUpperCase();
                  const newCode = strVal(r, 'new_demarcation.code').toUpperCase();
                  const oldTrans = strVal(r, 'old_code_transition.code') || null;
                  if (!oldCode || !newCode) continue;
                  if (oldTrans === 'disestablished') disestablished.add(oldCode);
                  const dt = strVal(r, 'date.date');
                  const parsedDate = dt ? new Date(dt.includes('T') ? dt : `${dt}T00:00:00Z`) : null;
                  demRows.push({
                    oldDemarcationCode: oldCode,
                    newDemarcationCode: newCode,
                    oldCodeTransition: oldTrans,
                    newCodeTransition: strVal(r, 'new_code_transition.code') || null,
                    effectiveDate: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
                  });
                }
              }
              demarcationChangesSynced = await mfaRepo.upsertDemarcationChanges(demRows);
            }

            const retrievedAt = new Date();
            for await (const page of api.fetchFactsPages('municipalities')) {
              const mapped = normaliseMunicipalitiesCatalogue(
                page.data,
                page.sourceUrl,
                retrievedAt,
                disestablished,
              );
              municipalitiesSynced += await mfaRepo.upsertMunicipalitiesBatch(mapped);
            }
          }

          await dsRepo.recordSourceSuccess(source.id, {
            ...(latestObservedPeriod ? { lastAvailablePeriod: latestObservedPeriod } : {}),
          });

          return {
            dataSourceCode: source.code,
            discoveredDatasets: rawCubes.length,
            syncedDatasets,
            versionsCreated,
            driftDetected,
            blockedDatasets,
            municipalitiesSynced,
            demarcationChangesSynced,
          };
        } catch (err) {
          await dsRepo.recordSourceFailure(source.id, err instanceof Error ? err.message : String(err));
          throw err;
        }
      },
    );
  }

  /**
   * Executes a resumable, checkpointed, cancellable `IngestionJob` in either `paginated_json`
   * or `bulk_csv` (streaming `csv-parse`) mode, loading via `MfaCopyLoader` and quarantining
   * invalid rows into `reference.rejected_record`.
   */
  async runIngestionJob(
    jobId: string,
    apiClientOverride?: MunicipalFinanceApiClient,
  ): Promise<RunIngestionJobResult> {
    const db = this.workerDb.getPlatformClient();
    const dsRepo = new DataSourceRepository(db);
    const mfaRepo = new MfaPipelineRepository(db);

    const existing = await dsRepo.findIngestionJobById(jobId);
    if (!existing) throw new Error(`IngestionJob "${jobId}" not found.`);
    if (existing.dataset.isBlocked || BLOCKED_MFA_CUBES.has(existing.dataset.code.toLowerCase())) {
      throw new Error(
        `Dataset "${existing.dataset.code}" is permanently blocked (${existing.dataset.blockReason ?? 'POPIA'}).`,
      );
    }
    if (!existing.dataSource.enabled) {
      throw new Error(`DataSource "${existing.dataSource.code}" is disabled.`);
    }
    if (existing.cancelRequested || existing.status === 'cancelled') {
      await dsRepo.markJobFinished(jobId, 'cancelled');
      return {
        jobId,
        status: 'cancelled',
        importMode: existing.importMode,
        slicesProcessed: 0,
        recordsExtracted: existing.recordsExtracted,
        recordsLoaded: existing.recordsLoaded,
        recordsSuperseded: 0,
        recordsRejected: existing.recordsRejected,
        batchIds: [],
      };
    }

    const started = Date.now();
    await dsRepo.markJobRunning(jobId);
    await dsRepo.recordSourceAttempt(existing.dataSource.id);
    const api = this.clientForSource(
      existing.dataSource.baseUrl,
      existing.dataSource.allowedHosts,
      apiClientOverride,
    );

    const checkpoint = parseCheckpoint(existing.checkpointJson);
    const completedSet = new Set(checkpoint.completedSlices);
    const cube = existing.dataset.code;
    const years = existing.financialYears;
    const munis: (string | null)[] = existing.demarcationCodes.length ? existing.demarcationCodes : [null];

    let totalExtracted = existing.recordsExtracted;
    let totalLoaded = existing.recordsLoaded;
    let totalSuperseded = 0;
    let totalRejected = existing.recordsRejected;
    let slicesProcessed = 0;
    const batchIds: string[] = [];

    const copyLoader = new MfaCopyLoader(this.workerDb.getPlatformConnectionString());

    return withSpan(
      'm360-worker',
      'research.data_source.run_import_job',
      {
        'm360.data_source.code': existing.dataSource.code,
        'm360.dataset.code': cube,
        'm360.import.mode': existing.importMode,
      },
      async () => {
        try {
          await this.bronze.ensureBucket();
          let snapshot = await db.mfaSnapshot.findFirst({
            where: { cube },
            orderBy: { detectedAt: 'desc' },
          });
          if (!snapshot) {
            const { model, sourceUrl } = await api.getCubeModel(cube);
            const raw = typeof model.last_updated === 'string' ? model.last_updated : null;
            const res = await mfaRepo.upsertCubeAndDetectSnapshot({
              name: cube,
              label: typeof model.label === 'string' ? model.label : cube,
              schemaVersion: isV1MfaCube(cube) ? MfaSchemaVersion.v1 : MfaSchemaVersion.v2,
              updateCycle: typeof model.update_cycle === 'string' ? model.update_cycle : 'quarter',
              lastUpdatedRaw: raw,
              lastUpdatedAt: parseMfaLastUpdated(raw),
              modelJson: model,
              sourceUrl,
            });
            snapshot = res.snapshot;
          }

          for (const fy of years) {
            for (const muni of munis) {
              const sliceKey = `${fy}:${muni ?? 'all'}`;
              if (completedSet.has(sliceKey)) continue;

              if (await dsRepo.isJobCancelRequested(jobId)) {
                await dsRepo.markJobFinished(jobId, 'cancelled', {
                  checkpointJson: {
                    ...checkpoint,
                    completedSlices: [...completedSet],
                    lastUpdatedAt: new Date().toISOString(),
                  },
                  recordsExtracted: totalExtracted,
                  recordsLoaded: totalLoaded,
                  recordsRejected: totalRejected,
                });
                return {
                  jobId,
                  status: 'cancelled',
                  importMode: existing.importMode,
                  slicesProcessed,
                  recordsExtracted: totalExtracted,
                  recordsLoaded: totalLoaded,
                  recordsSuperseded: totalSuperseded,
                  recordsRejected: totalRejected,
                  batchIds,
                };
              }

              const idemKey = createHash('sha256')
                .update(`${cube}:${snapshot.id}:${fy}:${muni ?? 'all'}:${existing.importMode}`)
                .digest('hex');

              const { batch, created } = await mfaRepo.findOrCreateBatch({
                snapshotId: snapshot.id,
                cube,
                financialYearEnd: fy,
                demarcationCode: muni,
                idempotencyKey: idemKey,
                correlationId: existing.correlationId,
              });
              batchIds.push(batch.id);

              if (!created && batch.status === PublicBatchStatus.loaded) {
                completedSet.add(sliceKey);
                slicesProcessed += 1;
                await dsRepo.updateJobCheckpoint(jobId, {
                  batchId: batch.id,
                  checkpointJson: {
                    ...checkpoint,
                    completedSlices: [...completedSet],
                    lastUpdatedAt: new Date().toISOString(),
                  },
                  recordsExtracted: totalExtracted,
                  recordsLoaded: totalLoaded,
                  recordsRejected: totalRejected,
                });
                continue;
              }

              const rawPages: { uri: string; sha256: string; retrievedAt: Date; pageNumber: number }[] = [];
              let sliceExtracted = 0;

              if (existing.importMode === IngestionImportMode.bulk_csv) {
                for await (const chunk of api.streamFactsCsv(cube, {
                  financialYearEnd: fy,
                  demarcationCode: muni,
                  chunkSize: 2_500,
                })) {
                  if (await dsRepo.isJobCancelRequested(jobId)) {
                    await dsRepo.markJobFinished(jobId, 'cancelled', {
                      batchId: batch.id,
                      checkpointJson: {
                        ...checkpoint,
                        completedSlices: [...completedSet],
                        lastUpdatedAt: new Date().toISOString(),
                      },
                      recordsExtracted: totalExtracted,
                      recordsLoaded: totalLoaded,
                      recordsRejected: totalRejected,
                    });
                    return {
                      jobId,
                      status: 'cancelled',
                      importMode: existing.importMode,
                      slicesProcessed,
                      recordsExtracted: totalExtracted,
                      recordsLoaded: totalLoaded,
                      recordsSuperseded: totalSuperseded,
                      recordsRejected: totalRejected,
                      batchIds,
                    };
                  }
                  const rel = `${fy}/${muni ? `${muni}-` : ''}csv-chunk-${String(chunk.chunkIndex).padStart(5, '0')}.json.gz`;
                  const receipt = await this.bronze.putGzipJson(cube, snapshot.sourceLastUpdatedRaw, rel, {
                    cube,
                    format: 'csv',
                    chunkIndex: chunk.chunkIndex,
                    sourceUrl: chunk.sourceUrl,
                    retrievedAt: new Date().toISOString(),
                    data: chunk.rows,
                  });
                  const ro = await mfaRepo.recordRawObject({
                    batchId: batch.id,
                    pageNumber: chunk.chunkIndex,
                    uri: receipt.key,
                    sourceUrl: chunk.sourceUrl,
                    httpStatus: chunk.httpStatus,
                    sha256: receipt.sha256,
                    bytes: receipt.bytes,
                    recordCount: chunk.rows.length,
                  });
                  rawPages.push({
                    uri: ro.uri,
                    sha256: ro.sha256,
                    retrievedAt: ro.retrievedAt,
                    pageNumber: chunk.chunkIndex,
                  });
                  sliceExtracted += chunk.rows.length;
                }
              } else {
                const startPage = (checkpoint.lastPageBySlice[sliceKey] ?? 0) + 1;
                // Reload previously landed raw pages if resuming mid-slice
                const prevBatch = await db.publicIngestBatch.findUnique({
                  where: { id: batch.id },
                  include: { rawObjects: { orderBy: { pageNumber: 'asc' } } },
                });
                if (prevBatch && prevBatch.rawObjects.length > 0 && startPage > 1) {
                  for (const ro of prevBatch.rawObjects) {
                    rawPages.push({
                      uri: ro.uri,
                      sha256: ro.sha256,
                      retrievedAt: ro.retrievedAt,
                      pageNumber: ro.pageNumber,
                    });
                  }
                }

                for await (const page of api.fetchFactsPages(cube, {
                  financialYearEnd: fy,
                  demarcationCode: muni,
                  startPage,
                })) {
                  if (await dsRepo.isJobCancelRequested(jobId)) {
                    await dsRepo.markJobFinished(jobId, 'cancelled', {
                      batchId: batch.id,
                      checkpointJson: {
                        ...checkpoint,
                        completedSlices: [...completedSet],
                        lastUpdatedAt: new Date().toISOString(),
                      },
                      recordsExtracted: totalExtracted + sliceExtracted,
                      recordsLoaded: totalLoaded,
                      recordsRejected: totalRejected,
                    });
                    return {
                      jobId,
                      status: 'cancelled',
                      importMode: existing.importMode,
                      slicesProcessed,
                      recordsExtracted: totalExtracted + sliceExtracted,
                      recordsLoaded: totalLoaded,
                      recordsSuperseded: totalSuperseded,
                      recordsRejected: totalRejected,
                      batchIds,
                    };
                  }
                  const rel = `${fy}/${muni ? `${muni}-` : ''}page-${String(page.page).padStart(5, '0')}.json.gz`;
                  const receipt = await this.bronze.putGzipJson(cube, snapshot.sourceLastUpdatedRaw, rel, {
                    cube,
                    format: 'json',
                    page: page.page,
                    sourceUrl: page.sourceUrl,
                    retrievedAt: new Date().toISOString(),
                    data: page.data,
                  });
                  const ro = await mfaRepo.recordRawObject({
                    batchId: batch.id,
                    pageNumber: page.page,
                    uri: receipt.key,
                    sourceUrl: page.sourceUrl,
                    httpStatus: page.httpStatus,
                    sha256: receipt.sha256,
                    bytes: receipt.bytes,
                    recordCount: page.data.length,
                  });
                  rawPages.push({
                    uri: ro.uri,
                    sha256: ro.sha256,
                    retrievedAt: ro.retrievedAt,
                    pageNumber: page.page,
                  });
                  sliceExtracted += page.data.length;
                  checkpoint.lastPageBySlice[sliceKey] = page.page;
                  await dsRepo.updateJobCheckpoint(jobId, {
                    batchId: batch.id,
                    checkpointJson: {
                      ...checkpoint,
                      completedSlices: [...completedSet],
                      lastUpdatedAt: new Date().toISOString(),
                    },
                    recordsExtracted: totalExtracted + sliceExtracted,
                    recordsLoaded: totalLoaded,
                    recordsRejected: totalRejected,
                  });
                }
              }

              await mfaRepo.markBatchStatus(batch.id, PublicBatchStatus.landed, {
                rowsExtracted: sliceExtracted,
              });
              totalExtracted += sliceExtracted;

              if (cube === 'audit_opinions') {
                let opLoaded = 0;
                for (const p of rawPages) {
                  const payload = await this.bronze.getGzipJson<{ data: Record<string, unknown>[] }>(
                    p.uri,
                    p.sha256,
                  );
                  const ops = (payload?.data ?? [])
                    .map((r) => ({
                      demarcationCode: strVal(r, 'demarcation.code').toUpperCase(),
                      financialYearEnd: Number(r['financial_year_end.year']),
                      opinionCode: strVal(r, 'opinion.code'),
                      opinionLabel: strVal(r, 'opinion.label') || strVal(r, 'opinion.code'),
                      reportUrl: strVal(r, 'opinion.report_url') || null,
                      lineageBatchId: batch.id,
                      sourceRetrievedAt: p.retrievedAt,
                    }))
                    .filter(
                      (o) => o.demarcationCode && Number.isInteger(o.financialYearEnd) && o.opinionCode,
                    );
                  opLoaded += await mfaRepo.upsertAuditOpinions(ops);
                }
                await mfaRepo.markBatchStatus(batch.id, PublicBatchStatus.loaded, {
                  rowsLoaded: opLoaded,
                });
                totalLoaded += opLoaded;
              } else {
                let sliceRejected = 0;
                const bronze = this.bronze;
                async function* stageGen() {
                  for (const p of rawPages) {
                    const payload = await bronze.getGzipJson<{ data: Record<string, unknown>[] }>(
                      p.uri,
                      p.sha256,
                    );
                    const norm = normaliseMfaFactsPage(cube, payload?.data ?? [], `p${p.pageNumber}`);
                    if (norm.rejectedRecords.length > 0) {
                      sliceRejected += norm.rejectedRecords.length;
                      await dsRepo.recordRejectedRecords(
                        norm.rejectedRecords.map((rr) => ({
                          batchId: batch.id,
                          jobId,
                          cube,
                          rowRef: rr.rowRef,
                          reasonCode: rr.reasonCode,
                          reasonDetail: rr.reasonDetail,
                          rawPayloadJson: rr.rawPayload as Prisma.InputJsonValue,
                        })),
                      );
                    }
                    for (const row of norm.stageRows) yield row;
                  }
                }
                const loadRes = await copyLoader.loadFactsStream(batch.id, stageGen(), 5_000);
                await mfaRepo.markBatchStatus(batch.id, PublicBatchStatus.loaded, {
                  rowsLoaded: loadRes.rowsInserted,
                  rowsSuperseded: loadRes.rowsSuperseded,
                  rowsQuarantined: sliceRejected,
                });
                await this.validation.validateLoadedBatch(batch.id);
                totalLoaded += loadRes.rowsInserted;
                totalSuperseded += loadRes.rowsSuperseded;
                totalRejected += sliceRejected;
              }

              completedSet.add(sliceKey);
              slicesProcessed += 1;
              await dsRepo.updateJobCheckpoint(jobId, {
                batchId: batch.id,
                checkpointJson: {
                  ...checkpoint,
                  completedSlices: [...completedSet],
                  lastUpdatedAt: new Date().toISOString(),
                },
                recordsExtracted: totalExtracted,
                recordsLoaded: totalLoaded,
                recordsRejected: totalRejected,
              });
            }
          }

          await dsRepo.markJobFinished(jobId, 'completed', {
            checkpointJson: {
              ...checkpoint,
              completedSlices: [...completedSet],
              lastUpdatedAt: new Date().toISOString(),
            },
            recordsExtracted: totalExtracted,
            recordsLoaded: totalLoaded,
            recordsRejected: totalRejected,
          });
          await dsRepo.recordSourceSuccess(existing.dataSource.id, {
            lastAvailablePeriod: years.length > 0 ? `FY${Math.max(...years)}` : null,
          });

          recordIngestionBatch({
            source: existing.dataSource.code,
            dataset: cube,
            importMode: existing.importMode,
            recordsImported: totalLoaded,
            recordsRejected: totalRejected,
            durationMs: Date.now() - started,
          });
          recordDataFreshness({
            source: existing.dataSource.code,
            dataset: cube,
            lagSeconds: 0,
          });

          return {
            jobId,
            status: 'completed',
            importMode: existing.importMode,
            slicesProcessed,
            recordsExtracted: totalExtracted,
            recordsLoaded: totalLoaded,
            recordsSuperseded: totalSuperseded,
            recordsRejected: totalRejected,
            batchIds,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await dsRepo.markJobFinished(jobId, 'failed', {
            checkpointJson: {
              ...checkpoint,
              completedSlices: [...completedSet],
              lastUpdatedAt: new Date().toISOString(),
            },
            recordsExtracted: totalExtracted,
            recordsLoaded: totalLoaded,
            recordsRejected: totalRejected,
            errorMessage: msg,
          });
          await dsRepo.recordSourceFailure(existing.dataSource.id, msg);
          throw err;
        } finally {
          await copyLoader.close();
        }
      },
    );
  }

  /**
   * Incremental delta detector (Phase 2 Sprint 2):
   * Syncs upstream cube metadata versions, compares each enabled dataset against its latest completed
   * IngestionJob timestamp/version, and creates bounded delta `IngestionJob`s ONLY for cubes whose
   * upstream snapshot changed (or that have never been imported for the target metro/FY window).
   */
  async runIncrementalDeltaSync(input: IncrementalDeltaSyncInput): Promise<IncrementalDeltaSyncResult> {
    const db = this.workerDb.getPlatformClient();
    const dsRepo = new DataSourceRepository(db);

    const source = await dsRepo.findDataSourceByCode(input.dataSourceCode);
    if (!source) throw new Error(`Registered DataSource "${input.dataSourceCode}" not found.`);
    if (!source.enabled) throw new Error(`DataSource "${source.code}" is disabled.`);

    // Snapshot existing version counts per dataset before re-syncing metadata
    const beforeDatasets = await dsRepo.listDatasets({
      dataSourceId: source.id,
      enabled: true,
      includeBlocked: false,
      first: 100,
    });
    const latestVersionBefore = new Map<string, string | null>();
    for (const d of beforeDatasets.items) {
      const vers = await dsRepo.listDatasetVersions(d.id, 1);
      latestVersionBefore.set(d.code, vers[0]?.id ?? null);
    }

    await this.syncTreasuryCatalogue({
      dataSourceCode: source.code,
      discoverPeriods: true,
      syncMunicipalities: false,
      ...(input.apiClientOverride ? { apiClientOverride: input.apiClientOverride } : {}),
    });

    const afterDatasets = await dsRepo.listDatasets({
      dataSourceId: source.id,
      enabled: true,
      includeBlocked: false,
      first: 100,
    });

    const targetMunis = input.demarcationCodes?.length
      ? input.demarcationCodes.map((c) => c.trim().toUpperCase())
      : METROS.map((m) => m.demarcationCode);
    const targetYears = input.financialYears?.length ? [...input.financialYears] : [2023, 2024];

    const changedDatasets: string[] = [];
    const jobsCreated: string[] = [];

    for (const ds of afterDatasets.items) {
      if (ds.isBlocked || ds.code === 'municipalities' || ds.code === 'demarcation_changes') {
        continue;
      }
      const vers = await dsRepo.listDatasetVersions(ds.id, 1);
      const latestVerId = vers[0]?.id ?? null;
      const prevVerId = latestVersionBefore.get(ds.code) ?? null;

      const latestCompleted = await db.ingestionJob.findFirst({
        where: { datasetId: ds.id, status: IngestionJobStatus.completed },
        orderBy: { finishedAt: 'desc' },
      });

      const versionChanged = latestVerId !== null && latestVerId !== prevVerId;
      const neverCompleted = latestCompleted === null;
      const newerThanLastImport =
        latestCompleted?.finishedAt != null &&
        vers[0]?.detectedAt != null &&
        vers[0].detectedAt > latestCompleted.finishedAt;

      if (versionChanged || neverCompleted || newerThanLastImport) {
        changedDatasets.push(ds.code);
        const job = await dsRepo.createIngestionJob({
          dataSourceId: source.id,
          datasetId: ds.id,
          importMode: IngestionImportMode.bulk_csv,
          demarcationCodes: targetMunis,
          financialYears: targetYears,
          correlationId: input.correlationId,
          requestedBy: input.requestedBy ?? 'incremental-scheduler',
        });
        jobsCreated.push(job.id);
        if (input.enqueueJob) {
          await input.enqueueJob(job.id);
        }
      }
    }

    return {
      dataSourceCode: source.code,
      datasetsChecked: afterDatasets.items.length,
      changedDatasets,
      jobsCreated,
    };
  }

  /**
   * Streams an MD5-checksummed National Treasury bulk CSV archive (`munimoney-media.openup.org.za`)
   * in a single streaming pass, filtering strictly to target municipalities & FY2020+, verifying
   * MD5 before committing Silver rows via PostgreSQL `COPY FROM STDIN`, and quarantining invalid rows.
   */
  async runBulkArchiveImport(input: BulkArchiveImportInput): Promise<BulkArchiveImportResult> {
    const db = this.workerDb.getPlatformClient();
    const dsRepo = new DataSourceRepository(db);
    const mfaRepo = new MfaPipelineRepository(db);

    const dataset = await dsRepo.findDatasetByCode(input.dataSourceCode, input.datasetCode);
    if (!dataset) {
      throw new Error(
        `Dataset "${input.datasetCode}" under data source "${input.dataSourceCode}" not found.`,
      );
    }
    if (dataset.isBlocked || BLOCKED_MFA_CUBES.has(dataset.code.toLowerCase())) {
      throw new Error(`Dataset "${dataset.code}" is permanently blocked under POPIA.`);
    }
    if (!dataset.dataSource.enabled) {
      throw new Error(`DataSource "${dataset.dataSource.code}" is disabled.`);
    }

    const job = await dsRepo.createIngestionJob({
      dataSourceId: dataset.dataSourceId,
      datasetId: dataset.id,
      importMode: IngestionImportMode.bulk_csv,
      demarcationCodes: [...input.demarcationCodes],
      financialYears: [...input.financialYears],
      correlationId: input.correlationId,
      requestedBy: input.requestedBy,
    });
    await dsRepo.markJobRunning(job.id);
    await dsRepo.recordSourceAttempt(dataset.dataSourceId);

    const started = Date.now();
    const api = this.clientForSource(
      dataset.dataSource.baseUrl,
      dataset.dataSource.allowedHosts,
      input.apiClientOverride,
    );
    const copyLoader = new MfaCopyLoader(this.workerDb.getPlatformConnectionString());

    return withSpan(
      'm360-worker',
      'research.data_source.bulk_archive_import',
      { 'm360.dataset.code': dataset.code },
      async () => {
        try {
          await this.bronze.ensureBucket();
          let snapshot = await db.mfaSnapshot.findFirst({
            where: { cube: dataset.code },
            orderBy: { detectedAt: 'desc' },
          });
          if (!snapshot) {
            const res = await mfaRepo.upsertCubeAndDetectSnapshot({
              name: dataset.code,
              label: dataset.name,
              schemaVersion: dataset.schemaVersion,
              updateCycle: dataset.updateCycle,
              lastUpdatedRaw: new Date().toISOString().slice(0, 16),
              lastUpdatedAt: new Date(),
              modelJson: { dimensions: {}, measures: {} },
              sourceUrl: input.archiveUrl,
            });
            snapshot = res.snapshot;
          }

          const idemKey = createHash('sha256')
            .update(
              `bulk:${dataset.code}:${input.archiveUrl}:${input.expectedMd5 ?? 'nomd5'}:${input.demarcationCodes.join(',')}:${input.financialYears.join(',')}`,
            )
            .digest('hex');
          const { batch } = await mfaRepo.findOrCreateBatch({
            snapshotId: snapshot.id,
            cube: dataset.code,
            financialYearEnd: Math.max(...input.financialYears),
            demarcationCode: input.demarcationCodes.length === 1 ? (input.demarcationCodes[0] ?? null) : null,
            idempotencyKey: idemKey,
            correlationId: input.correlationId,
          });

          const rawPages: { uri: string; sha256: string; pageNumber: number }[] = [];
          const streamGen = api.streamBulkCsvArchive(input.archiveUrl, {
            ...(input.expectedMd5 ? { expectedMd5: input.expectedMd5 } : {}),
            demarcationCodes: input.demarcationCodes,
            financialYears: input.financialYears,
            chunkSize: 2_500,
          });

          // Manual iteration so we capture both yielded chunks AND the final return value (computedMd5)
          let summary: { computedMd5: string; totalScanned: number; totalMatched: number };
          for (;;) {
            const next = await streamGen.next();
            if (next.done) {
              summary = next.value;
              break;
            }
            const chunk = next.value;
            const rel = `bulk-archive/${batch.id}-chunk-${String(chunk.chunkIndex).padStart(5, '0')}.json.gz`;
            const receipt = await this.bronze.putGzipJson(dataset.code, snapshot.sourceLastUpdatedRaw, rel, {
              cube: dataset.code,
              format: 'bulk_archive_csv',
              chunkIndex: chunk.chunkIndex,
              sourceUrl: chunk.sourceUrl,
              retrievedAt: new Date().toISOString(),
              data: chunk.rows,
            });
            const ro = await mfaRepo.recordRawObject({
              batchId: batch.id,
              pageNumber: chunk.chunkIndex,
              uri: receipt.key,
              sourceUrl: chunk.sourceUrl,
              httpStatus: chunk.httpStatus,
              sha256: receipt.sha256,
              bytes: receipt.bytes,
              recordCount: chunk.rows.length,
            });
            rawPages.push({ uri: ro.uri, sha256: ro.sha256, pageNumber: chunk.chunkIndex });
          }

          await mfaRepo.markBatchStatus(batch.id, PublicBatchStatus.landed, {
            rowsExtracted: summary.totalMatched,
          });

          let rejectedCount = 0;
          const bronze = this.bronze;
          const datasetCode = dataset.code;
          async function* stageGen() {
            for (const p of rawPages) {
              const payload = await bronze.getGzipJson<{ data: Record<string, unknown>[] }>(p.uri, p.sha256);
              const norm = normaliseMfaFactsPage(datasetCode, payload?.data ?? [], `bulk${p.pageNumber}`);
              if (norm.rejectedRecords.length > 0) {
                rejectedCount += norm.rejectedRecords.length;
                await dsRepo.recordRejectedRecords(
                  norm.rejectedRecords.map((rr) => ({
                    batchId: batch.id,
                    jobId: job.id,
                    cube: datasetCode,
                    rowRef: rr.rowRef,
                    reasonCode: rr.reasonCode,
                    reasonDetail: rr.reasonDetail,
                    rawPayloadJson: rr.rawPayload as Prisma.InputJsonValue,
                  })),
                );
              }
              for (const row of norm.stageRows) yield row;
            }
          }

          const loadRes = await copyLoader.loadFactsStream(batch.id, stageGen(), 5_000);
          await mfaRepo.markBatchStatus(batch.id, PublicBatchStatus.loaded, {
            rowsLoaded: loadRes.rowsInserted,
            rowsSuperseded: loadRes.rowsSuperseded,
            rowsQuarantined: rejectedCount,
          });
          await this.validation.validateLoadedBatch(batch.id);

          await dsRepo.markJobFinished(job.id, 'completed', {
            batchId: batch.id,
            checkpointJson: {
              archiveUrl: input.archiveUrl,
              computedMd5: summary.computedMd5,
              totalScanned: summary.totalScanned,
              totalMatched: summary.totalMatched,
            },
            recordsExtracted: summary.totalMatched,
            recordsLoaded: loadRes.rowsInserted,
            recordsRejected: rejectedCount,
          });
          await dsRepo.recordSourceSuccess(dataset.dataSourceId, {
            lastAvailablePeriod: `FY${Math.max(...input.financialYears)}`,
          });

          recordIngestionBatch({
            source: dataset.dataSource.code,
            dataset: dataset.code,
            importMode: IngestionImportMode.bulk_csv,
            recordsImported: loadRes.rowsInserted,
            recordsRejected: rejectedCount,
            durationMs: Date.now() - started,
          });
          recordDataFreshness({
            source: dataset.dataSource.code,
            dataset: dataset.code,
            lagSeconds: 0,
          });

          return {
            jobId: job.id,
            batchId: batch.id,
            computedMd5: summary.computedMd5,
            totalScanned: summary.totalScanned,
            totalMatched: summary.totalMatched,
            recordsLoaded: loadRes.rowsInserted,
            recordsSuperseded: loadRes.rowsSuperseded,
            recordsRejected: rejectedCount,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await dsRepo.markJobFinished(job.id, 'failed', { errorMessage: msg });
          await dsRepo.recordSourceFailure(dataset.dataSourceId, msg);
          throw err;
        } finally {
          await copyLoader.close();
        }
      },
    );
  }
}
