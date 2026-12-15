import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { type OnModuleInit } from '@nestjs/common';
import {
  AnalyticsJob,
  QueueName,
  researchComputeBenchmarksEnvelopeSchema,
  researchComputeIndicatorsEnvelopeSchema,
  researchReconcileMetrosEnvelopeSchema,
  researchRefreshViewsEnvelopeSchema,
} from '@m360/shared-types';
import { recordWorkerJob, withSpan } from '@m360/telemetry';
import { UnrecoverableError, type Job } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { ResearchIndicatorService } from '../services/research-indicator.service.js';

/**
 * BullMQ worker processing `QueueName.Analytics` (`research.compute_indicators`, `research.reconcile_metros`).
 * Concurrency fixed at 1 to avoid conflicting indicator refreshes (DATA_ENGINEERING.md §5).
 */
@Processor(QueueName.Analytics)
export class ResearchAnalyticsProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    private readonly logger: PinoLogger,
    private readonly indicatorService: ResearchIndicatorService,
  ) {
    super();
    this.logger.setContext(ResearchAnalyticsProcessor.name);
  }

  onModuleInit(): void {
    this.worker.concurrency = 1;
  }

  async process(job: Job): Promise<unknown> {
    const startedAt = performance.now();
    try {
      const result = await withSpan(
        'm360-worker',
        `job.${QueueName.Analytics}.${job.name}`,
        { 'messaging.system': 'bullmq', 'messaging.destination.name': QueueName.Analytics },
        async () => {
          if (job.name === AnalyticsJob.ResearchComputeIndicators) {
            const parsed = researchComputeIndicatorsEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid research.compute_indicators envelope');
            return this.indicatorService.computeIndicators({
              ...(parsed.data.payload.demarcationCodes
                ? { demarcationCodes: parsed.data.payload.demarcationCodes }
                : {}),
              ...(parsed.data.payload.financialYears
                ? { financialYears: parsed.data.payload.financialYears }
                : {}),
            });
          }

          if (job.name === AnalyticsJob.ResearchReconcileMetros) {
            const parsed = researchReconcileMetrosEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid research.reconcile_metros envelope');
            return this.indicatorService.reconcileMetrosAgainstSource({
              financialYearEnd: parsed.data.payload.financialYearEnd,
              toleranceRand: parsed.data.payload.toleranceRand,
            });
          }

          if (job.name === AnalyticsJob.ResearchRefreshViews) {
            const parsed = researchRefreshViewsEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid research.refresh_views envelope');
            return this.indicatorService.refreshGoldViews(parsed.data.payload.concurrently);
          }

          if (job.name === AnalyticsJob.ResearchComputeBenchmarks) {
            const parsed = researchComputeBenchmarksEnvelopeSchema.safeParse(job.data);
            if (!parsed.success) throw new UnrecoverableError('Invalid research.compute_benchmarks envelope');
            return this.indicatorService.computeBenchmarks({
              ...(parsed.data.payload.financialYears
                ? { financialYears: parsed.data.payload.financialYears }
                : {}),
              ...(parsed.data.payload.peerGroupCodes
                ? { peerGroupCodes: parsed.data.payload.peerGroupCodes }
                : {}),
              demographicYear: parsed.data.payload.demographicYear,
            });
          }

          throw new UnrecoverableError(`Unknown job name on ${QueueName.Analytics}: ${job.name}`);
        },
      );

      recordWorkerJob({
        queue: QueueName.Analytics,
        jobName: job.name,
        outcome: 'completed',
        durationMs: performance.now() - startedAt,
      });
      return result;
    } catch (err) {
      recordWorkerJob({
        queue: QueueName.Analytics,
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
      { queue: QueueName.Analytics, jobId: job?.id, jobName: job?.name, error: error.message },
      'research analytics job failed',
    );
  }
}
