import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { QueueName, RevenueJob, revenueRunReconciliationEnvelopeSchema } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  RevenueReconciliationWorkerService,
  type RevenueReconciliationWorkerOutcome,
} from '../services/revenue-reconciliation.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Revenue transactional period reconciliation
 * (`QueueName.RevenueReconciliation`, Phase 4A Sprint 2).
 */
@Processor(QueueName.RevenueReconciliation)
export class RevenueReconciliationProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly reconciliationService: RevenueReconciliationWorkerService,
  ) {
    super();
    this.logger.setContext(RevenueReconciliationProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<RevenueReconciliationWorkerOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.RevenueReconciliation}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.RevenueReconciliation },
        async () => {
          if (job.name !== RevenueJob.RunReconciliation) {
            throw new UnrecoverableError(
              `Unknown job name on ${QueueName.RevenueReconciliation}: ${job.name}`,
            );
          }

          const parsed = revenueRunReconciliationEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid revenue.run_reconciliation job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.RevenueReconciliation,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.reconciliationService.execute({
            tenantId: env.tenantId,
            periodCode: env.payload.periodCode,
            triggeredBy: env.payload.triggeredBy,
            correlationId: env.correlationId,
            ...(env.payload.prolongedEstimateThreshold !== undefined
              ? { prolongedEstimateThreshold: env.payload.prolongedEstimateThreshold }
              : {}),
            ...(env.payload.tariffVarianceToleranceZar !== undefined
              ? { tariffVarianceToleranceZar: env.payload.tariffVarianceToleranceZar }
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
        queue: QueueName.RevenueReconciliation,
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
        queue: QueueName.RevenueReconciliation,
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
      'revenue-reconciliation job failed',
    );
  }
}
