import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { JobExecutionRepository } from '@m360/database';
import { QueueName, ServiceJob, serviceRunAssuranceEnvelopeSchema } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  ServiceAssuranceWorkerService,
  type ServiceAssuranceWorkerOutcome,
} from '../services/service-assurance.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

/**
 * Dedicated BullMQ processor for tenant-scoped M360 Service Delivery Assurance passes
 * (`QueueName.ServiceAssurance`, Phase 4B Sprint 5).
 */
@Processor(QueueName.ServiceAssurance)
export class ServiceAssuranceProcessor extends WorkerHost implements OnModuleInit {
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    private readonly assuranceService: ServiceAssuranceWorkerService,
  ) {
    super();
    this.logger.setContext(ServiceAssuranceProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<ServiceAssuranceWorkerOutcome> {
    const startedAt = performance.now();
    const runState: { tenantId: string | null; jobExecId: string | null } = {
      tenantId: null,
      jobExecId: null,
    };

    try {
      const outcome = await withSpan(
        'm360-worker',
        `job.${QueueName.ServiceAssurance}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.ServiceAssurance },
        async () => {
          if (job.name !== ServiceJob.RunAssurancePass) {
            throw new UnrecoverableError(`Unknown job name on ${QueueName.ServiceAssurance}: ${job.name}`);
          }

          const parsed = serviceRunAssuranceEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid service.run_assurance_pass job envelope.');
          }

          const env = parsed.data;
          runState.tenantId = env.tenantId;

          const recorded = await this.workerDb.runInActiveTenant(env.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.ServiceAssurance,
              jobId: job.id ?? env.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: env.correlationId,
            }),
          );
          runState.jobExecId = recorded.id;

          const result = await this.assuranceService.execute({
            tenantId: env.tenantId,
            captureBacklogSnapshot: env.payload.captureBacklogSnapshot,
            evaluateSlasAndEscalations: env.payload.evaluateSlasAndEscalations,
            syncGracePeriodMinutes: env.payload.syncGracePeriodMinutes,
            triggeredBy: env.payload.triggeredBy,
            correlationId: env.correlationId,
            ...(env.payload.asOfIso !== undefined ? { asOfIso: env.payload.asOfIso } : {}),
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
        queue: QueueName.ServiceAssurance,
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
        queue: QueueName.ServiceAssurance,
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
      'service-assurance job failed',
    );
  }
}
