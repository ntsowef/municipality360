import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import { heartbeatEnvelopeSchema, PlatformJob, QueueName } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';

export interface HeartbeatResult {
  correlationId: string;
  processedAt: string;
}

/**
 * Platform queue. Proves the API → Valkey → worker path end to end; real workloads get their own queues
 * (ingest, transform, recon, analytics, reports) as modules arrive (docs/DATA_ENGINEERING.md §5).
 *
 * Rules every processor follows (docs/ARCHITECTURE.md §8):
 * - Validate the envelope; a malformed job is unrecoverable (no retry) and stays in the failed set for review.
 * - Be idempotent: BullMQ delivers at least once.
 * - Log with the job's correlation id.
 */
@Processor(QueueName.Platform)
export class PlatformProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    private readonly logger: PinoLogger,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {
    super();
    this.logger.setContext(PlatformProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = this.config.concurrency;
  }

  /** Always settles as a promise: failures reject, they never throw synchronously. */
  async process(job: Job): Promise<HeartbeatResult> {
    const startedAt = performance.now();
    try {
      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.Platform}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.Platform },
        () => {
          switch (job.name) {
            case PlatformJob.Heartbeat:
              return Promise.resolve(this.heartbeat(job));
            default:
              throw new UnrecoverableError(`Unknown job name on ${QueueName.Platform}: ${job.name}`);
          }
        },
      );
      recordWorkerJob({
        queue: QueueName.Platform,
        jobName: job.name,
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      return result;
    } catch (error) {
      recordWorkerJob({
        queue: QueueName.Platform,
        jobName: job.name,
        outcome: error instanceof UnrecoverableError ? 'unrecoverable' : 'failed',
        durationMs: Math.max(0, performance.now() - startedAt),
      });
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private heartbeat(job: Job): HeartbeatResult {
    const parsed = heartbeatEnvelopeSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError('Invalid heartbeat envelope');
    }
    const result = { correlationId: parsed.data.correlationId, processedAt: new Date().toISOString() };
    this.logger.info({ jobId: job.id, correlationId: result.correlationId }, 'heartbeat processed');
    return result;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(
      { jobId: job?.id, jobName: job?.name, attemptsMade: job?.attemptsMade, error: error.message },
      'job failed',
    );
  }
}
