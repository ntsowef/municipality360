import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import { InboxRepository, JobExecutionRepository } from '@m360/database';
import { domainEventEnvelopeSchema, DomainEventJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

export const DOMAIN_EVENTS_CONSUMER_NAME = 'domain-events-consumer';

export interface DomainEventResult {
  eventId: string;
  topic: string;
  tenantId: string;
  correlationId: string;
  processed: boolean;
}

/**
 * Idempotent consumer for relayed `tenant.outbox_event` domain events (ADR-0017, E4-4).
 * Uses `tenant.inbox` inside `withTenant` so at-least-once BullMQ delivery yields an exactly-once effect.
 */
@Processor(QueueName.DomainEvents)
export class DomainEventsProcessor extends WorkerHost implements OnModuleInit {
  private readonly inboxRepo = new InboxRepository();
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly workerDb: WorkerDatabaseService,
  ) {
    super();
    this.logger.setContext(DomainEventsProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = this.config.concurrency;
  }

  async process(job: Job): Promise<DomainEventResult> {
    const startedAt = performance.now();
    const runState: { executionId: string | null; tenantId: string | null } = {
      executionId: null,
      tenantId: null,
    };
    try {
      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.DomainEvents}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.DomainEvents },
        async () => {
          if (job.name !== DomainEventJob.OutboxEvent) {
            throw new UnrecoverableError(`Unknown job name on ${QueueName.DomainEvents}: ${job.name}`);
          }

          const parsed = domainEventEnvelopeSchema.safeParse(job.data);
          if (!parsed.success) {
            throw new UnrecoverableError('Invalid domain event envelope');
          }

          const envelope = parsed.data;
          runState.tenantId = envelope.tenantId;

          const started = await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.DomainEvents,
              jobId: job.id ?? envelope.idempotencyKey,
              jobName: `${job.name}:${envelope.payload.topic}`,
              attempts: job.attemptsMade + 1,
              correlationId: envelope.correlationId,
            }),
          );
          runState.executionId = started.id;

          const outcome = await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.inboxRepo.processOnce(tx, DOMAIN_EVENTS_CONSUMER_NAME, envelope.payload.eventId, () => {
              this.logger.info(
                {
                  eventId: envelope.payload.eventId,
                  topic: envelope.payload.topic,
                  tenantId: envelope.tenantId,
                  correlationId: envelope.correlationId,
                },
                'domain event processed',
              );
              return Promise.resolve(true);
            }),
          );

          await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.jobExecutionRepo.recordCompletion(
              tx,
              started.id,
              Math.max(0, performance.now() - startedAt),
            ),
          );

          if (!outcome.processed) {
            this.logger.info(
              {
                eventId: envelope.payload.eventId,
                topic: envelope.payload.topic,
                tenantId: envelope.tenantId,
                correlationId: envelope.correlationId,
              },
              'duplicate domain event skipped via inbox',
            );
          }

          return {
            eventId: envelope.payload.eventId,
            topic: envelope.payload.topic,
            tenantId: envelope.tenantId,
            correlationId: envelope.correlationId,
            processed: outcome.processed,
          };
        },
      );
      recordWorkerJob({
        queue: QueueName.DomainEvents,
        jobName: job.name,
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      return result;
    } catch (err) {
      const elapsed = Math.max(0, performance.now() - startedAt);
      if (runState.tenantId && runState.executionId) {
        const activeTenant = runState.tenantId;
        const activeExec = runState.executionId;
        const summary = err instanceof Error ? err.message : String(err);
        await this.workerDb
          .runInActiveTenant(activeTenant, (tx) =>
            this.jobExecutionRepo.recordFailure(tx, activeExec, elapsed, summary),
          )
          .catch(() => undefined);
      }
      recordWorkerJob({
        queue: QueueName.DomainEvents,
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
      { jobId: job?.id, jobName: job?.name, attemptsMade: job?.attemptsMade, error: error.message },
      'domain event job failed',
    );
  }
}
