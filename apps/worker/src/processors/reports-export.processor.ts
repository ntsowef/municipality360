import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { exportBuildEnvelopeSchema, QueueName, ReportsJob } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { ResearchExportService, type BuildExportResult } from '../services/research-export.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * BullMQ worker processing `QueueName.Reports` (`export.build`) for async attributed CSV/XLSX exports (E8-6).
 * Records execution history in `tenant.job_execution` and stores outputs under `tenants/<tenantId>/exports/`.
 */
@Processor(QueueName.Reports)
export class ReportsExportProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly exportService: ResearchExportService,
  ) {
    super();
    this.logger.setContext(ReportsExportProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<BuildExportResult> {
    const startedAt = performance.now();
    const runState: { executionId: string | null; tenantId: string | null } = {
      executionId: null,
      tenantId: null,
    };

    try {
      if (job.name !== ReportsJob.ExportBuild) {
        throw new UnrecoverableError(`Unknown job name on ${QueueName.Reports}: ${job.name}`);
      }
      const parsed = exportBuildEnvelopeSchema.safeParse(job.data);
      if (!parsed.success) {
        throw new UnrecoverableError('Invalid export.build envelope');
      }

      const env = parsed.data;
      runState.tenantId = env.tenantId;

      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.Reports}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.Reports },
        async () => {
          const started = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecRepo.recordStart(tx, {
              queueName: QueueName.Reports,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.executionId = started.id;

          const built = await this.exportService.executeExportJob(env.tenantId, env.payload.exportJobId);
          const elapsed = Math.max(0, performance.now() - startedAt);
          await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecRepo.recordCompletion(tx, started.id, elapsed),
          );
          return built;
        },
      );

      recordWorkerJob({
        queue: QueueName.Reports,
        jobName: job.name,
        outcome: 'completed',
        durationMs: performance.now() - startedAt,
      });
      return result;
    } catch (err) {
      const elapsed = Math.max(0, performance.now() - startedAt);
      if (runState.executionId && runState.tenantId) {
        const execId = runState.executionId;
        await this.workerDb
          .runInActiveTenant(runState.tenantId, (tx) =>
            this.jobExecRepo.recordFailure(
              tx,
              execId,
              elapsed,
              err instanceof Error ? err.message : String(err),
            ),
          )
          .catch(() => undefined);
      }
      recordWorkerJob({
        queue: QueueName.Reports,
        jobName: job.name,
        outcome: 'failed',
        durationMs: elapsed,
      });
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      { queue: QueueName.Reports, jobId: job?.id, jobName: job?.name, error: error.message },
      'reports export job failed',
    );
  }
}
