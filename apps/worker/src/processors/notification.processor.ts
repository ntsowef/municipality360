import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import { InboxRepository, JobExecutionRepository, NotificationRepository } from '@m360/database';
import { notificationDispatchEnvelopeSchema, NotificationJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import {
  EMAIL_NOTIFICATION_ADAPTER,
  type EmailNotificationAdapter,
} from '../adapters/email-notification.adapter.js';
import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

export const NOTIFICATION_CONSUMER_NAME = 'notification-dispatch-consumer';

export interface NotificationDispatchResult {
  notificationId: string;
  channel: 'in_app' | 'email';
  delivered: boolean;
}

/**
 * Idempotent BullMQ worker dispatching tenant notifications via email/in-app adapters,
 * recording job execution history without logging personal email addresses or bodies.
 */
@Processor(QueueName.Notifications)
export class NotificationProcessor extends WorkerHost implements OnModuleInit {
  private readonly inboxRepo = new InboxRepository();
  private readonly notifRepo = new NotificationRepository();
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    private readonly logger: PinoLogger,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly workerDb: WorkerDatabaseService,
    @Inject(EMAIL_NOTIFICATION_ADAPTER) private readonly emailAdapter: EmailNotificationAdapter,
  ) {
    super();
    this.logger.setContext(NotificationProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = this.config.concurrency;
  }

  async process(job: Job): Promise<NotificationDispatchResult> {
    const startedAt = performance.now();
    const runState: { executionId: string | null; tenantId: string | null } = {
      executionId: null,
      tenantId: null,
    };

    try {
      if (job.name !== NotificationJob.Dispatch) {
        throw new UnrecoverableError(`Unknown job name on ${QueueName.Notifications}: ${job.name}`);
      }
      const parsed = notificationDispatchEnvelopeSchema.safeParse(job.data);
      if (!parsed.success) {
        throw new UnrecoverableError('Invalid notification dispatch envelope');
      }

      const envelope = parsed.data;
      runState.tenantId = envelope.tenantId;

      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.Notifications}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.Notifications },
        async () => {
          const started = await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.jobExecutionRepo.recordStart(tx, {
              queueName: QueueName.Notifications,
              jobId: job.id ?? envelope.idempotencyKey,
              jobName: job.name,
              attempts: job.attemptsMade + 1,
              correlationId: envelope.correlationId,
            }),
          );
          runState.executionId = started.id;

          const outcome = await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.inboxRepo.processOnce(
              tx,
              NOTIFICATION_CONSUMER_NAME,
              envelope.payload.notificationId,
              async () => {
                if (envelope.payload.channel === 'email' && envelope.payload.recipientEmail) {
                  const receipt = await this.emailAdapter.send({
                    to: envelope.payload.recipientEmail,
                    subject: envelope.payload.title,
                    text: envelope.payload.body,
                    correlationId: envelope.correlationId,
                  });
                  await this.notifRepo.markDelivered(tx, envelope.payload.notificationId);
                  this.logger.info(
                    {
                      notificationId: envelope.payload.notificationId,
                      channel: envelope.payload.channel,
                      adapter: receipt.adapter,
                      correlationId: envelope.correlationId,
                    },
                    'notification delivered',
                  );
                } else {
                  await this.notifRepo.markDelivered(tx, envelope.payload.notificationId);
                }
                return true;
              },
            ),
          );

          const elapsed = Math.max(0, performance.now() - startedAt);
          await this.workerDb.runInActiveTenant(envelope.tenantId, (tx) =>
            this.jobExecutionRepo.recordCompletion(tx, started.id, elapsed),
          );

          return {
            notificationId: envelope.payload.notificationId,
            channel: envelope.payload.channel,
            delivered: outcome.processed,
          };
        },
      );

      recordWorkerJob({
        queue: QueueName.Notifications,
        jobName: job.name,
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      return result;
    } catch (err) {
      const elapsed = Math.max(0, performance.now() - startedAt);
      const errMsg = err instanceof Error ? err.message : String(err);
      if (runState.tenantId && runState.executionId) {
        const activeTenantId = runState.tenantId;
        const activeExecId = runState.executionId;
        await this.workerDb
          .runInActiveTenant(activeTenantId, (tx) =>
            this.jobExecutionRepo.recordFailure(tx, activeExecId, elapsed, errMsg),
          )
          .catch(() => undefined);
      }
      recordWorkerJob({
        queue: QueueName.Notifications,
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
      'notification job failed',
    );
  }
}
