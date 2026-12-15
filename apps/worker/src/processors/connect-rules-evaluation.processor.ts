import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { connectEvaluateRulesEnvelopeSchema, ConnectJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  ConnectRulesEvaluationService,
  type ConnectRulesEvaluationOutcome,
} from '../services/connect-rules-evaluation.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Connect Business Rules evaluation
 * and deduplicated Exception generation (`QueueName.ConnectRulesEvaluation`, Phase 3 Sprint 4).
 */
@Processor(QueueName.ConnectRulesEvaluation)
export class ConnectRulesEvaluationProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly rulesEvalService: ConnectRulesEvaluationService,
  ) {
    super();
    this.logger.setContext(ConnectRulesEvaluationProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<ConnectRulesEvaluationOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.ConnectRulesEvaluation}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.ConnectRulesEvaluation },
        async () => {
          if (job.name !== ConnectJob.EvaluateRules) {
            throw new UnrecoverableError(
              `Unknown job name on ${QueueName.ConnectRulesEvaluation}: ${job.name}`,
            );
          }

          const parsed = connectEvaluateRulesEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid connect.evaluate_rules job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.ConnectRulesEvaluation,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.rulesEvalService.evaluateActiveRules({
            tenantId: env.tenantId,
            correlationId: env.correlationId,
            idempotencyPrefix: env.idempotencyKey,
            ...(env.payload.reconciliationRunId
              ? { reconciliationRunId: env.payload.reconciliationRunId }
              : {}),
            ...(env.payload.businessRuleId ? { businessRuleId: env.payload.businessRuleId } : {}),
            triggeredBy: env.payload.triggeredBy,
            ...(env.payload.evaluationTimeIso
              ? { evaluationTime: new Date(env.payload.evaluationTimeIso) }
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
        queue: QueueName.ConnectRulesEvaluation,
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
        queue: QueueName.ConnectRulesEvaluation,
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
      'connect-rules-evaluation job failed',
    );
  }
}
