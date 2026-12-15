import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import {
  dataSourceBulkArchiveImportEnvelopeSchema,
  dataSourceIncrementalSyncEnvelopeSchema,
  dataSourceRunImportJobEnvelopeSchema,
  dataSourceSyncMetadataEnvelopeSchema,
  IngestJob,
  procurementSyncOcdsEnvelopeSchema,
  publicMfaBackfillEnvelopeSchema,
  publicMfaExtractCubeEnvelopeSchema,
  publicMfaSyncModelsEnvelopeSchema,
  QueueName,
  researchExtractDocumentEnvelopeSchema,
  TransformJob,
  type DataSourceRunImportJobEnvelope,
  type PublicMfaLoadBatchEnvelope,
} from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job, type Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { DataSourceSyncService } from '../services/data-source-sync.service.js';
import { MfaPipelineService } from '../services/mfa-pipeline.service.js';
import { ProcurementSyncService } from '../services/procurement-sync.service.js';
import { ResearchDocumentExtractorService } from '../services/research-document-extractor.service.js';

/**
 * BullMQ worker processing `QueueName.Ingest` public Municipal Finance API extraction jobs
 * (`public.mfa.sync_models`, `public.mfa.extract_cube`, `public.mfa.backfill`).
 * Polite concurrency capped at 2 (docs/MUNICIPAL_FINANCE_API.md §8).
 */
@Processor(QueueName.Ingest)
export class MfaIngestProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    private readonly logger: PinoLogger,
    private readonly pipeline: MfaPipelineService,
    private readonly dataSourceSync: DataSourceSyncService,
    private readonly procurementSync: ProcurementSyncService,
    private readonly documentExtractor: ResearchDocumentExtractorService,
    @InjectQueue(QueueName.Transform) private readonly transformQueue: Queue,
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
  ) {
    super();
    this.logger.setContext(MfaIngestProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<unknown> {
    const startedAt = performance.now();
    try {
      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.Ingest}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.Ingest },
        async () => {
          if (job.name === IngestJob.PublicMfaSyncModels) {
            const parsed = publicMfaSyncModelsEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid public.mfa.sync_models envelope');
            return this.pipeline.syncModelsAndCatalogues({
              ...(parsed.data.payload.cubes ? { cubes: parsed.data.payload.cubes } : {}),
              syncMunicipalities: parsed.data.payload.syncMunicipalities,
            });
          }

          if (job.name === IngestJob.PublicMfaExtractCube) {
            const parsed = publicMfaExtractCubeEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid public.mfa.extract_cube envelope');
            const env = parsed.data;
            const summary = await this.pipeline.extractCubeSliceToBronze({
              cube: env.payload.cube,
              financialYearEnd: env.payload.financialYearEnd ?? null,
              demarcationCode: env.payload.demarcationCode ?? null,
              correlationId: env.correlationId,
              forceRefresh: env.payload.forceRefresh,
            });

            // Automatically hand off newly landed Bronze batch to Transform queue
            if (!summary.alreadyLanded) {
              const loadEnv: PublicMfaLoadBatchEnvelope = {
                idempotencyKey: `load-${summary.batchId}`,
                correlationId: env.correlationId,
                tenantId: null,
                requestedAt: new Date().toISOString(),
                payload: { batchId: summary.batchId },
              };
              await this.transformQueue.add(TransformJob.PublicMfaLoadBatch, loadEnv, {
                jobId: loadEnv.idempotencyKey,
                attempts: 3,
                backoff: { type: 'exponential', delay: 2_000 },
              });
            }
            return summary;
          }

          if (job.name === IngestJob.PublicMfaBackfill) {
            const parsed = publicMfaBackfillEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid public.mfa.backfill envelope');
            const env = parsed.data;
            let enqueued = 0;
            const munis: (string | undefined)[] = env.payload.demarcationCodes?.length
              ? env.payload.demarcationCodes
              : [undefined];

            for (const cube of env.payload.cubes) {
              for (const fy of env.payload.financialYears) {
                for (const muni of munis) {
                  const jobId = `mfa-extract-${cube}-${fy}-${muni ?? 'all'}`;
                  await this.ingestQueue.add(
                    IngestJob.PublicMfaExtractCube,
                    {
                      idempotencyKey: jobId,
                      correlationId: env.correlationId,
                      tenantId: null,
                      requestedAt: new Date().toISOString(),
                      payload: {
                        cube,
                        financialYearEnd: fy,
                        ...(muni ? { demarcationCode: muni } : {}),
                        forceRefresh: false,
                      },
                    },
                    {
                      jobId,
                      attempts: 5,
                      backoff: { type: 'exponential', delay: 3_000 },
                    },
                  );
                  enqueued += 1;
                }
              }
            }
            return { enqueued };
          }

          if (job.name === IngestJob.DataSourceSyncMetadata) {
            const parsed = dataSourceSyncMetadataEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) {
              throw new UnrecoverableError('Invalid research.data_source.sync_metadata envelope');
            }
            return this.dataSourceSync.syncTreasuryCatalogue({
              dataSourceCode: parsed.data.payload.dataSourceCode,
              ...(parsed.data.payload.datasetCodes ? { datasetCodes: parsed.data.payload.datasetCodes } : {}),
              discoverPeriods: parsed.data.payload.discoverPeriods,
              syncMunicipalities: parsed.data.payload.syncMunicipalities,
            });
          }

          if (job.name === IngestJob.DataSourceRunImportJob) {
            const parsed = dataSourceRunImportJobEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) {
              throw new UnrecoverableError('Invalid research.data_source.run_import_job envelope');
            }
            return this.dataSourceSync.runIngestionJob(parsed.data.payload.ingestionJobId);
          }

          if (job.name === IngestJob.DataSourceIncrementalSync) {
            const parsed = dataSourceIncrementalSyncEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) {
              throw new UnrecoverableError('Invalid research.data_source.incremental_sync envelope');
            }
            const env = parsed.data;
            return this.dataSourceSync.runIncrementalDeltaSync({
              dataSourceCode: env.payload.dataSourceCode,
              ...(env.payload.demarcationCodes ? { demarcationCodes: env.payload.demarcationCodes } : {}),
              ...(env.payload.financialYears ? { financialYears: env.payload.financialYears } : {}),
              correlationId: env.correlationId,
              enqueueJob: async (ingestionJobId) => {
                const runId = `ds-import-${ingestionJobId}`;
                const runEnv: DataSourceRunImportJobEnvelope = {
                  idempotencyKey: runId,
                  correlationId: env.correlationId,
                  tenantId: null,
                  requestedAt: new Date().toISOString(),
                  payload: { ingestionJobId },
                };
                await this.ingestQueue.add(IngestJob.DataSourceRunImportJob, runEnv, {
                  jobId: runId,
                  attempts: 3,
                  backoff: { type: 'exponential', delay: 3_000 },
                });
              },
            });
          }

          if (job.name === IngestJob.DataSourceBulkArchiveImport) {
            const parsed = dataSourceBulkArchiveImportEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) {
              throw new UnrecoverableError('Invalid research.data_source.bulk_archive_import envelope');
            }
            const env = parsed.data;
            return this.dataSourceSync.runBulkArchiveImport({
              dataSourceCode: env.payload.dataSourceCode,
              datasetCode: env.payload.datasetCode,
              archiveUrl: env.payload.archiveUrl,
              ...(env.payload.expectedMd5 ? { expectedMd5: env.payload.expectedMd5 } : {}),
              demarcationCodes: env.payload.demarcationCodes,
              financialYears: env.payload.financialYears,
              correlationId: env.correlationId,
              requestedBy: env.payload.requestedBy,
            });
          }

          if (job.name === IngestJob.ProcurementSyncOcds) {
            const parsed = procurementSyncOcdsEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) {
              throw new UnrecoverableError('Invalid research.procurement.sync_ocds envelope');
            }
            return this.procurementSync.syncFromOcdsApi({
              dataSourceCode: parsed.data.payload.dataSourceCode,
              dateFrom: parsed.data.payload.dateFrom,
              dateTo: parsed.data.payload.dateTo,
              pageSize: parsed.data.payload.pageSize,
              maxPages: parsed.data.payload.maxPages,
            });
          }

          if (job.name === IngestJob.ResearchExtractDocument) {
            const parsed = researchExtractDocumentEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) {
              throw new UnrecoverableError('Invalid research.document.extract envelope');
            }
            return this.documentExtractor.extractDocument(parsed.data.payload.documentId);
          }

          throw new UnrecoverableError(`Unknown job name on ${QueueName.Ingest}: ${job.name}`);
        },
      );

      recordWorkerJob({
        queue: QueueName.Ingest,
        jobName: job.name,
        outcome: 'completed',
        durationMs: performance.now() - startedAt,
      });
      return result;
    } catch (err) {
      recordWorkerJob({
        queue: QueueName.Ingest,
        jobName: job.name,
        outcome: 'failed',
        durationMs: performance.now() - startedAt,
      });
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      { queue: QueueName.Ingest, jobId: job?.id, jobName: job?.name, error: error.message },
      'mfa ingest job failed',
    );
  }
}
