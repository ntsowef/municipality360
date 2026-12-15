import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import {
  MfaCopyLoader,
  MfaPipelineRepository,
  MfaSchemaVersion,
  PublicBatchStatus,
  type MfaFactStageRow,
} from '@m360/database';
import { PublicBronzeStorage } from '@m360/storage';
import { PinoLogger } from 'nestjs-pino';

import {
  isV1MfaCube,
  MunicipalFinanceApiClient,
  parseMfaLastUpdated,
  PUBLIC_MFA_CLIENT,
  PUBLIC_MFA_P1_CUBES,
  PUBLIC_MFA_P2_CUBES,
} from '../adapters/public-mfa.client.js';
import { normaliseMfaFactsPage, normaliseMunicipalitiesCatalogue } from './mfa-normaliser.js';
import { MfaValidationService } from './mfa-validation.service.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export const PUBLIC_BRONZE_STORAGE = Symbol('PUBLIC_BRONZE_STORAGE');

export interface ModelSyncSummary {
  cubesChecked: number;
  newSnapshots: number;
  driftedCubes: string[];
  municipalitiesSynced: number;
  demarcationChangesSynced: number;
}

export interface ExtractCubeSummary {
  batchId: string;
  cube: string;
  snapshotId: string;
  alreadyLanded: boolean;
  pagesWritten: number;
  rowsExtracted: number;
}

export interface LoadBatchSummary {
  batchId: string;
  cube: string;
  rowsLoaded: number;
  rowsSuperseded: number;
  rowsQuarantined: number;
  dqChecksRecorded: number;
}

function strVal(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/**
 * Orchestrates the public Municipal Finance API Bronze → Silver medallion pipeline
 * (`E7-1`..`E7-6`, `E7-8`, docs/MUNICIPAL_FINANCE_API.md §8).
 */
@Injectable()
export class MfaPipelineService {
  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    @Inject(PUBLIC_MFA_CLIENT) private readonly apiClient: MunicipalFinanceApiClient,
    @Inject(PUBLIC_BRONZE_STORAGE) private readonly bronzeStorage: PublicBronzeStorage,
    private readonly validationService: MfaValidationService,
  ) {
    this.logger.setContext(MfaPipelineService.name);
  }

  /**
   * Polls cube `/model` definitions, persists Bronze model snapshots, flags schema drift,
   * syncs conformed dimensions (`mfa_item`, `mfa_function`, `demarcation_change`), and syncs all 257+ municipalities.
   */
  async syncModelsAndCatalogues(
    options: {
      cubes?: readonly string[];
      syncMunicipalities?: boolean;
    } = {},
  ): Promise<ModelSyncSummary> {
    const db = this.workerDb.getPlatformClient();
    const repo = new MfaPipelineRepository(db);
    await this.bronzeStorage.ensureBucket();

    const targetCubes = options.cubes?.length
      ? [...options.cubes]
      : ['municipalities', ...PUBLIC_MFA_P1_CUBES, ...PUBLIC_MFA_P2_CUBES];

    let newSnapshots = 0;
    const driftedCubes: string[] = [];

    for (const cubeName of targetCubes) {
      const { model, sourceUrl } = await this.apiClient.getCubeModel(cubeName);
      const lastUpdatedRaw = typeof model.last_updated === 'string' ? model.last_updated : null;
      const lastUpdatedAt = parseMfaLastUpdated(lastUpdatedRaw);
      const stamp = lastUpdatedRaw ?? new Date().toISOString().slice(0, 16);

      const bronzeReceipt = await this.bronzeStorage.putGzipJson(cubeName, stamp, 'model.json.gz', model);
      const res = await repo.upsertCubeAndDetectSnapshot({
        name: cubeName,
        label: typeof model.label === 'string' ? model.label : cubeName,
        schemaVersion: isV1MfaCube(cubeName) ? MfaSchemaVersion.v1 : MfaSchemaVersion.v2,
        updateCycle: typeof model.update_cycle === 'string' ? model.update_cycle : 'quarter',
        lastUpdatedRaw,
        lastUpdatedAt,
        modelJson: model,
        sourceUrl,
        modelBronzeUri: `s3://${bronzeReceipt.bucket}/${bronzeReceipt.key}`,
      });

      if (res.isNewSnapshot) newSnapshots += 1;
      if (res.schemaDriftDetected) {
        driftedCubes.push(cubeName);
        this.logger.warn(
          { cube: cubeName, drift: res.driftDetails },
          'Municipal Finance API schema drift detected',
        );
      }

      // Sync conformed item/function lookups when present in model
      const dims = model.dimensions;
      if ('item' in dims) {
        const items = await this.apiClient.getDimensionMembers(cubeName, 'item');
        await repo.upsertItems(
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
      if ('function' in dims) {
        const fns = await this.apiClient.getDimensionMembers(cubeName, 'function');
        await repo.upsertFunctions(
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

    if (options.syncMunicipalities ?? true) {
      const disestablished = new Set<string>();
      const changes: {
        oldDemarcationCode: string;
        newDemarcationCode: string;
        oldCodeTransition: string | null;
        newCodeTransition: string | null;
        effectiveDate: Date | null;
      }[] = [];

      for await (const page of this.apiClient.fetchFactsPages('demarcation_changes')) {
        for (const r of page.data) {
          const oldCode = strVal(r, 'old_demarcation.code').toUpperCase();
          const newCode = strVal(r, 'new_demarcation.code').toUpperCase();
          const oldTrans = strVal(r, 'old_code_transition.code') || null;
          const newTrans = strVal(r, 'new_code_transition.code') || null;
          const dateRaw = strVal(r, 'date.date');
          if (!oldCode || !newCode) continue;
          if (oldTrans === 'disestablished') {
            disestablished.add(oldCode);
          }
          changes.push({
            oldDemarcationCode: oldCode,
            newDemarcationCode: newCode,
            oldCodeTransition: oldTrans,
            newCodeTransition: newTrans,
            effectiveDate: dateRaw ? new Date(`${dateRaw}T00:00:00Z`) : null,
          });
        }
      }
      demarcationChangesSynced = await repo.upsertDemarcationChanges(changes);

      const retrievedAt = new Date();
      for await (const page of this.apiClient.fetchFactsPages('municipalities')) {
        const mapped = normaliseMunicipalitiesCatalogue(
          page.data,
          page.sourceUrl,
          retrievedAt,
          disestablished,
        );
        municipalitiesSynced += await repo.upsertMunicipalitiesBatch(mapped);
      }
    }

    return {
      cubesChecked: targetCubes.length,
      newSnapshots,
      driftedCubes,
      municipalitiesSynced,
      demarcationChangesSynced,
    };
  }

  /**
   * Extracts one slice (cube × financial year × optional municipality) from `/facts` into immutable
   * S3 Bronze gzipped JSON pages with SHA-256 manifests (`E7-3`).
   */
  async extractCubeSliceToBronze(options: {
    cube: string;
    financialYearEnd?: number | null;
    demarcationCode?: string | null;
    correlationId: string;
    forceRefresh?: boolean;
  }): Promise<ExtractCubeSummary> {
    const db = this.workerDb.getPlatformClient();
    const repo = new MfaPipelineRepository(db);
    await this.bronzeStorage.ensureBucket();

    // Ensure cube + latest snapshot exist
    const { model, sourceUrl } = await this.apiClient.getCubeModel(options.cube);
    const lastUpdatedRaw = typeof model.last_updated === 'string' ? model.last_updated : null;
    const lastUpdatedAt = parseMfaLastUpdated(lastUpdatedRaw);
    const stamp = lastUpdatedRaw ?? new Date().toISOString().slice(0, 16);
    const modelReceipt = await this.bronzeStorage.putGzipJson(options.cube, stamp, 'model.json.gz', model);
    const { snapshot } = await repo.upsertCubeAndDetectSnapshot({
      name: options.cube,
      label: typeof model.label === 'string' ? model.label : options.cube,
      schemaVersion: isV1MfaCube(options.cube) ? MfaSchemaVersion.v1 : MfaSchemaVersion.v2,
      updateCycle: typeof model.update_cycle === 'string' ? model.update_cycle : 'quarter',
      lastUpdatedRaw,
      lastUpdatedAt,
      modelJson: model,
      sourceUrl,
      modelBronzeUri: `s3://${modelReceipt.bucket}/${modelReceipt.key}`,
    });

    const scopeKey = [
      options.cube,
      snapshot.id,
      options.financialYearEnd ?? 'all-fy',
      options.demarcationCode?.toUpperCase() ?? 'all-muni',
      options.forceRefresh ? Date.now() : 'v1',
    ].join(':');
    const idempotencyKey = createHash('sha256').update(scopeKey).digest('hex');

    const { batch, created } = await repo.findOrCreateBatch({
      snapshotId: snapshot.id,
      cube: options.cube,
      financialYearEnd: options.financialYearEnd ?? null,
      demarcationCode: options.demarcationCode?.toUpperCase() ?? null,
      idempotencyKey,
      correlationId: options.correlationId,
    });

    if (
      !created &&
      (batch.status === PublicBatchStatus.landed || batch.status === PublicBatchStatus.loaded)
    ) {
      return {
        batchId: batch.id,
        cube: options.cube,
        snapshotId: snapshot.id,
        alreadyLanded: true,
        pagesWritten: 0,
        rowsExtracted: batch.rowsExtracted,
      };
    }

    let pagesWritten = 0;
    let rowsExtracted = 0;
    const fyDir = options.financialYearEnd ? String(options.financialYearEnd) : 'all';
    const muniPrefix = options.demarcationCode ? `${options.demarcationCode.toUpperCase()}-` : '';

    try {
      for await (const page of this.apiClient.fetchFactsPages(options.cube, {
        financialYearEnd: options.financialYearEnd ?? null,
        demarcationCode: options.demarcationCode ?? null,
      })) {
        const relPath = `${fyDir}/${muniPrefix}page-${String(page.page).padStart(5, '0')}.json.gz`;
        const receipt = await this.bronzeStorage.putGzipJson(options.cube, stamp, relPath, {
          cube: options.cube,
          page: page.page,
          pageSize: page.pageSize,
          totalFactCount: page.totalFactCount,
          sourceUrl: page.sourceUrl,
          retrievedAt: new Date().toISOString(),
          data: page.data,
        });

        await repo.recordRawObject({
          batchId: batch.id,
          pageNumber: page.page,
          uri: receipt.key,
          sourceUrl: page.sourceUrl,
          httpStatus: page.httpStatus,
          sha256: receipt.sha256,
          bytes: receipt.bytes,
          recordCount: page.data.length,
        });

        pagesWritten += 1;
        rowsExtracted += page.data.length;
      }

      await repo.markBatchStatus(batch.id, PublicBatchStatus.landed, { rowsExtracted });
      return {
        batchId: batch.id,
        cube: options.cube,
        snapshotId: snapshot.id,
        alreadyLanded: false,
        pagesWritten,
        rowsExtracted,
      };
    } catch (err) {
      await repo.markBatchStatus(batch.id, PublicBatchStatus.failed, {
        errorSummary: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /**
   * Streams Bronze pages back from S3 (verifying SHA-256), loads Silver via PostgreSQL COPY + supersession
   * (`MfaCopyLoader`), and immediately runs Q1-Q9 validation (`MfaValidationService`).
   */
  async loadBatchBronzeToSilver(batchId: string): Promise<LoadBatchSummary> {
    const db = this.workerDb.getPlatformClient();
    const repo = new MfaPipelineRepository(db);
    const batch = await repo.getBatchWithRawObjects(batchId);
    if (!batch) {
      throw new Error(`Public ingest batch ${batchId} not found.`);
    }

    await repo.markBatchStatus(batchId, PublicBatchStatus.loading);
    let rowsLoaded: number;
    let rowsSuperseded = 0;
    let rowsQuarantined = 0;

    try {
      if (batch.cube === 'audit_opinions') {
        const opinions: {
          demarcationCode: string;
          financialYearEnd: number;
          opinionCode: string;
          opinionLabel: string;
          reportUrl: string | null;
          lineageBatchId: string;
          sourceRetrievedAt: Date;
        }[] = [];

        for (const obj of batch.rawObjects) {
          const payload = await this.bronzeStorage.getGzipJson<{
            data: Record<string, unknown>[];
            retrievedAt?: string;
          }>(obj.uri, obj.sha256);
          const retrievedAt = payload?.retrievedAt ? new Date(payload.retrievedAt) : obj.retrievedAt;
          for (const r of payload?.data ?? []) {
            const demarcationCode = strVal(r, 'demarcation.code').toUpperCase();
            const fy = Number(r['financial_year_end.year']);
            const opinionCode = strVal(r, 'opinion.code');
            const opinionLabel = strVal(r, 'opinion.label') || opinionCode;
            if (!demarcationCode || !Number.isInteger(fy) || !opinionCode) {
              rowsQuarantined += 1;
              continue;
            }
            opinions.push({
              demarcationCode,
              financialYearEnd: fy,
              opinionCode,
              opinionLabel,
              reportUrl: strVal(r, 'opinion.report_url') || null,
              lineageBatchId: batchId,
              sourceRetrievedAt: retrievedAt,
            });
          }
        }
        rowsLoaded = await repo.upsertAuditOpinions(opinions);
      } else {
        const copyLoader = new MfaCopyLoader(this.workerDb.getPlatformConnectionString());
        const bronze = this.bronzeStorage;
        const cube = batch.cube;
        const rawObjects = batch.rawObjects;

        async function* streamStageRows(): AsyncGenerator<MfaFactStageRow> {
          for (const obj of rawObjects) {
            const payload = await bronze.getGzipJson<{ data: Record<string, unknown>[] }>(
              obj.uri,
              obj.sha256,
            );
            const normalised = normaliseMfaFactsPage(cube, payload?.data ?? []);
            rowsQuarantined += normalised.quarantinedCount;
            for (const row of normalised.stageRows) {
              yield row;
            }
          }
        }

        try {
          const res = await copyLoader.loadFactsStream(batchId, streamStageRows(), 5_000);
          rowsLoaded = res.rowsInserted;
          rowsSuperseded = res.rowsSuperseded;
        } finally {
          await copyLoader.close();
        }
      }

      await repo.markBatchStatus(batchId, PublicBatchStatus.loaded, {
        rowsLoaded,
        rowsSuperseded,
        rowsQuarantined,
      });

      const dq =
        batch.cube === 'audit_opinions' ? [] : await this.validationService.validateLoadedBatch(batchId);
      return {
        batchId,
        cube: batch.cube,
        rowsLoaded,
        rowsSuperseded,
        rowsQuarantined,
        dqChecksRecorded: dq.length,
      };
    } catch (err) {
      await repo.markBatchStatus(batchId, PublicBatchStatus.failed, {
        errorSummary: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
}
