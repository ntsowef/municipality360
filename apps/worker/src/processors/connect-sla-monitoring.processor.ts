import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import { InboxRepository, JobExecutionRepository } from '@m360/database';
import { connectEvaluateSlaClocksEnvelopeSchema, ConnectJob, QueueName } from '@m360/shared-types';
import { recordConnectSlaEvaluation, recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import {
  ConnectSlaMonitoringService,
  type EvaluateSlaMonitoringSummary,
} from '../services/connect-sla-monitoring.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

export const CONNECT_SLA_CONSUMER_NAME = 'connect-sla-monitoring-consumer';

/**
 * Idempotent BullMQ processor for Phase 3 Sprint 5 SLA clock & escalation monitoring
 * (`QueueName.ConnectSlaMonitoring`).
 */
@Processor(QueueName.ConnectSlaMonitoring)
export class ConnectSlaMonitoringProcessor extends WorkerHost implements OnModuleInit {
  private readonly inboxRepo = new InboxRepository();
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly workerDb: WorkerDatabaseService,
    private readonly slaService: ConnectSlaMonitoringService,
  ) {
    super();
    this.logger.setContext(ConnectSlaMonitoringProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = this.config.concurrency;
  }

  async process(job: Job): Promise<EvaluateSlaMonitoringSummary | { skipped: true }> {
    const startedAt = performance.now();
    const runState: { executionId: string | null; tenantId: string | null } = {
      executionId: null,
      tenantId: null,
    };

    try {
      if (job.name !== ConnectJob.EvaluateSlaClocks) {
        throw new UnrecoverableError(`Unknown job name on ${QueueName.ConnectSlaMonitoring}: ${job.name}`);
      }

      const parsed = connectEvaluateSlaClocksEnvelopeSchema.safeParse(job.data);
      if (!parsed.success) {
        throw new UnrecoverableError('Invalid connect.evaluate_sla_clocks job envelope');
      }
      const envelope = parsed.data;
      runState.tenantId = envelope.tenantId;

      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.ConnectSlaMonitoring}.${job.name}`,
        {
          'messaging.system': 'bullmq',
          'messaging.destination.name': QueueName.ConnectSlaMonitoring,
        },
        async () => {
          const started = await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.ConnectSlaMonitoring,
              jobId: job.id ?? envelope.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: envelope.correlationId,
            }),
          );
          runState.executionId = started.id;

          const claimed = await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.inboxRepo.processOnce(tx, CONNECT_SLA_CONSUMER_NAME, envelope.idempotencyKey, () =>
              Promise.resolve(true),
            ),
          );

          if (!claimed.processed) {
            await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
              this.jobExecutionRepo.recordCompletion(
                tx,
                started.id,
                Math.max(0, performance.now() - startedAt),
              ),
            );
            return { skipped: true as const };
          }

          const evalSummary = await this.slaService.evaluateTenantSlas({
            tenantId: envelope.tenantId,
            correlationId: envelope.correlationId,
            ...(envelope.payload.slaCategory ? { slaCategory: envelope.payload.slaCategory } : {}),
            triggeredBy: envelope.payload.triggeredBy,
            ...(envelope.payload.evaluationTimeIso
              ? { evaluationTime: new Date(envelope.payload.evaluationTimeIso) }
              : {}),
          });

          await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.jobExecutionRepo.recordCompletion(
              tx,
              started.id,
              Math.max(0, performance.now() - startedAt),
            ),
          );

          return evalSummary;
        },
      );

      recordWorkerJob({
        queue: QueueName.ConnectSlaMonitoring,
        jobName: job.name,
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      return result;
    } catch (err) {
      const elapsed = Math.max(0, performance.now() - startedAt);
      const errMsg = err instanceof Error ? err.message : String(err);
      if (runState.tenantId && runState.executionId) {
        const tId = runState.tenantId;
        const execId = runState.executionId;
        await this.workerDb
          .runInActiveTenant(tId, (tx) => this.jobExecutionRepo.recordFailure(tx, execId, elapsed, errMsg))
          .catch(() => undefined);
      }
      recordConnectSlaEvaluation({ slaCategory: 'all', outcome: 'failed' });
      recordWorkerJob({
        queue: QueueName.ConnectSlaMonitoring,
        jobName: job.name,
        outcome: 'failed',
        durationMs: elapsed,
      });
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error(
      { jobId: job?.id, jobName: job?.name, err: err.message },
      'connect-sla-monitoring job failed',
    );
  }
}
