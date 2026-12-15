import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { connectRunReconciliationEnvelopeSchema, ConnectJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  ConnectReconciliationService,
  type ConnectReconciliationOutcome,
} from '../services/connect-reconciliation.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Connect cross-system reconciliation
 * (`QueueName.ConnectReconciliation`, Phase 3 Sprint 3).
 */
@Processor(QueueName.ConnectReconciliation)
export class ConnectReconciliationProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly reconciliationService: ConnectReconciliationService,
  ) {
    super();
    this.logger.setContext(ConnectReconciliationProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<ConnectReconciliationOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.ConnectReconciliation}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.ConnectReconciliation },
        async () => {
          if (job.name !== ConnectJob.RunReconciliation) {
            throw new UnrecoverableError(
              `Unknown job name on ${QueueName.ConnectReconciliation}: ${job.name}`,
            );
          }

          const parsed = connectRunReconciliationEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid connect.run_reconciliation job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.ConnectReconciliation,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.reconciliationService.executeRun({
            tenantId: env.tenantId,
            reconciliationDefinitionId: env.payload.reconciliationDefinitionId,
            reconciliationRunId: env.payload.reconciliationRunId,
            correlationId: env.correlationId,
            ...(env.payload.overrideDestinationSyncComplete !== undefined
              ? { overrideDestinationSyncComplete: env.payload.overrideDestinationSyncComplete }
              : {}),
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
        queue: QueueName.ConnectReconciliation,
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
        queue: QueueName.ConnectReconciliation,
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
      'connect-reconciliation job failed',
    );
  }
}
