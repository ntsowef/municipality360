import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { connectExecuteSyncEnvelopeSchema, ConnectJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { ConnectSyncService, type ConnectSyncExecutionOutcome } from '../services/connect-sync.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Connect connector executions
 * (`QueueName.ConnectExecution`), isolated from public Research scrapes (`QueueName.Ingest`).
 */
@Processor(QueueName.ConnectExecution)
export class ConnectExecutionProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly connectSync: ConnectSyncService,
  ) {
    super();
    this.logger.setContext(ConnectExecutionProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 4;
  }

  async process(job: Job): Promise<ConnectSyncExecutionOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.ConnectExecution}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.ConnectExecution },
        async () => {
          if (job.name !== ConnectJob.ExecuteSync) {
            throw new UnrecoverableError(`Unknown job name on ${QueueName.ConnectExecution}: ${job.name}`);
          }

          const parsed = connectExecuteSyncEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid connect.execute_sync job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.ConnectExecution,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.connectSync.executeSync({
            tenantId: env.tenantId,
            connectorId: env.payload.connectorId,
            executionId: env.payload.executionId,
            syncMode: env.payload.syncMode,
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
        queue: QueueName.ConnectExecution,
        jobName: job.name,
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      return outcome;
    } catch (err) {
      const elapsed = Math.max(0, performance.now() - startedAt);
      if (runState.tenantId && runState.jobExecId) {
        const activeTenant = runState.tenantId;
        const activeJobExec = runState.jobExecId;
        const summary = err instanceof Error ? err.message : String(err);
        await this.workerDb
          .runInActiveTenant(activeTenant, (tx) =>
            this.jobExecutionRepo.recordFailure(tx, activeJobExec, elapsed, summary),
          )
          .catch(() => undefined);
      }

      recordWorkerJob({
        queue: QueueName.ConnectExecution,
        jobName: job.name,
        outcome: err instanceof UnrecoverableError ? 'unrecoverable' : 'failed',
        durationMs: elapsed,
      });
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(
      {
        queue: QueueName.ConnectExecution,
        jobId: job?.id,
        jobName: job?.name,
        attemptsMade: job?.attemptsMade,
        error: error.message,
      },
      'M360 Connect execution job failed',
    );
  }
}
