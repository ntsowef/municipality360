import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import { publicMfaLoadBatchEnvelopeSchema, QueueName, TransformJob } from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { MfaPipelineService, type LoadBatchSummary } from '../services/mfa-pipeline.service.js';

/**
 * BullMQ worker processing `QueueName.Transform` (`public.mfa.load_batch`).
 * Concurrency fixed at 2 to keep PostgreSQL COPY + stream memory bounded (DATA_ENGINEERING.md §5).
 */
@Processor(QueueName.Transform)
export class MfaTransformProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    private readonly logger: PinoLogger,
    private readonly pipeline: MfaPipelineService,
  ) {
    super();
    this.logger.setContext(MfaTransformProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 2;
  }

  async process(job: Job): Promise<LoadBatchSummary> {
    const startedAt = performance.now();
    try {
      if (job.name !== TransformJob.PublicMfaLoadBatch) {
        throw new UnrecoverableError(`Unknown job name on ${QueueName.Transform}: ${job.name}`);
      }
      const parsed = publicMfaLoadBatchEnvelopeSchema.safeParse(job.data);
      if (!parsed.success) {
        throw new UnrecoverableError('Invalid public.mfa.load_batch envelope');
      }

      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.Transform}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.Transform },
        () => this.pipeline.loadBatchBronzeToSilver(parsed.data.payload.batchId),
      );

      recordWorkerJob({
        queue: QueueName.Transform,
        jobName: job.name,
        outcome: 'completed',
        durationMs: performance.now() - startedAt,
      });
      return result;
    } catch (err) {
      recordWorkerJob({
        queue: QueueName.Transform,
        jobName: job.name,
        outcome: 'failed',
        durationMs: performance.now() - startedAt,
      });
      throw err;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      { queue: QueueName.Transform, jobId: job?.id, jobName: job?.name, error: error.message },
      'mfa transform job failed',
    );
  }
}
