import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { GovernanceJob, governanceRunCalculationEnvelopeSchema, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  GovernanceCalculationWorkerService,
  type GovernanceCalculationWorkerOutcome,
} from '../services/governance-calculation.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Governance indicator calculations
 * (`QueueName.GovernanceCalculation`, Phase 5 Sprint 3).
 */
@Processor(QueueName.GovernanceCalculation)
export class GovernanceCalculationProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly calcService: GovernanceCalculationWorkerService,
  ) {
    super();
    this.logger.setContext(GovernanceCalculationProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<GovernanceCalculationWorkerOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.GovernanceCalculation}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.GovernanceCalculation },
        async () => {
          if (job.name !== GovernanceJob.RunCalculation) {
            throw new UnrecoverableError(
              `Unknown job name on ${QueueName.GovernanceCalculation}: ${job.name}`,
            );
          }

          const parsed = governanceRunCalculationEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid governance.run_calculation job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.GovernanceCalculation,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.calcService.execute({
            tenantId: env.tenantId,
            performancePlanVersionId: env.payload.performancePlanVersionId,
            indicatorVersionId: env.payload.indicatorVersionId,
            ...(env.payload.calculationMethodologyId !== undefined
              ? { calculationMethodologyId: env.payload.calculationMethodologyId }
              : {}),
            reportingPeriodCode: env.payload.reportingPeriodCode,
            periodStart: env.payload.periodStart,
            periodEnd: env.payload.periodEnd,
            triggeredBy: env.payload.triggeredBy,
            correlationId: env.correlationId,
            isDemonstrationResult: env.payload.isDemonstrationResult,
            isSynthetic: env.payload.isSynthetic,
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
        queue: QueueName.GovernanceCalculation,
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
        queue: QueueName.GovernanceCalculation,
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
      'governance-calculation job failed',
    );
  }
}
