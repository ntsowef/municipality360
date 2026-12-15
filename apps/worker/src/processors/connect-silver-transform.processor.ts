import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { connectSilverTransformEnvelopeSchema, ConnectJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  ConnectSilverTransformService,
  type ConnectSilverTransformOutcome,
} from '../services/connect-silver-transform.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Connect Bronze-to-Silver
 * schema validation, declarative mapping, 8-dimension data quality evaluation,
 * and canonical persistence (`QueueName.ConnectSilverTransform`).
 */
@Processor(QueueName.ConnectSilverTransform)
export class ConnectSilverTransformProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly silverService: ConnectSilverTransformService,
  ) {
    super();
    this.logger.setContext(ConnectSilverTransformProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 4;
  }

  async process(job: Job): Promise<ConnectSilverTransformOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.ConnectSilverTransform}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.ConnectSilverTransform },
        async () => {
          if (job.name !== ConnectJob.TransformBronzeToSilver) {
            throw new UnrecoverableError(
              `Unknown job name on ${QueueName.ConnectSilverTransform}: ${job.name}`,
            );
          }

          const parsed = connectSilverTransformEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid connect.transform_bronze_to_silver job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.ConnectSilverTransform,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.silverService.transformExecution({
            tenantId: env.tenantId,
            connectorId: env.payload.connectorId,
            syncExecutionId: env.payload.syncExecutionId,
            ...(env.payload.mappingVersionId ? { mappingVersionId: env.payload.mappingVersionId } : {}),
            ...(env.payload.schemaVersionId ? { schemaVersionId: env.payload.schemaVersionId } : {}),
            correlationId: env.correlationId,
          });

          await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordCompletion(
              tx,
              recorded.id,
              Math.max(0, performance.now() - startedAt),
            ),
          );

          return result;
        },
      );

      recordWorkerJob({
        queue: QueueName.ConnectSilverTransform,
        jobName: job.name,
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      return outcome;
    } catch (err) {
      if (runState.tenantId && runState.jobExecId) {
        const tenantId = runState.tenantId;
        const jobExecId = runState.jobExecId;
        await this.workerDb
          .runInActiveTenant(tenantId, (tx) =>
            this.jobExecutionRepo.recordFailure(
              tx,
              jobExecId,
              Math.max(0, performance.now() - startedAt),
              err instanceof Error ? err.message : String(err),
            ),
          )
          .catch(() => undefined);
      }
      recordWorkerJob({
        queue: QueueName.ConnectSilverTransform,
        jobName: job.name,
        outcome: 'failed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(
      { jobId: job?.id, jobName: job?.name, attemptsMade: job?.attemptsMade, error: error.message },
      'connect-silver-transform job failed',
    );
  }
}
