import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DataSourceRepository } from '@m360/database';
import { IngestJob, QueueName, type DataSourceIncrementalSyncEnvelope } from '@m360/shared-types';
import type { Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

/**
 * Registers BullMQ Job Schedulers (`upsertJobScheduler`) for public DataSources configured
 * with `autoIncrementalSync = true` and a valid 5-field cron pattern (Phase 2 Sprint 2).
 *
 * Skips background registration in `NODE_ENV=test` so integration tests stay deterministic.
 */
@Injectable()
export class DataSourceSchedulerService implements OnModuleInit {
  constructor(
    private readonly logger: PinoLogger,
    private readonly workerDb: WorkerDatabaseService,
    @InjectQueue(QueueName.Ingest) private readonly ingestQueue: Queue,
  ) {
    this.logger.setContext(DataSourceSchedulerService.name);
  }

  async onModuleInit(): Promise<void> {
    if (process.env['NODE_ENV'] === 'test' || !this.workerDb.isConfigured) {
      return;
    }
    try {
      const count = await this.reconcileSchedulers();
      this.logger.info({ scheduledSources: count }, 'reconciled public data source incremental schedules');
    } catch (err) {
      this.logger.warn(
        { error: err instanceof Error ? err.message : String(err) },
        'failed to reconcile public data source schedules on startup',
      );
    }
  }

  async reconcileSchedulers(): Promise<number> {
    const db = this.workerDb.getPlatformClient();
    const repo = new DataSourceRepository(db);
    const sources = await repo.listScheduledDataSources();

    for (const src of sources) {
      if (!src.syncScheduleCron) continue;
      const schedulerId = `m360-incremental-${src.code}`;
      const envelope: DataSourceIncrementalSyncEnvelope = {
        idempotencyKey: `sched-${src.code}`,
        correlationId: `sched-${src.code}`,
        tenantId: null,
        requestedAt: new Date().toISOString(),
        payload: { dataSourceCode: src.code },
      };
      await this.ingestQueue.upsertJobScheduler(
        schedulerId,
        { pattern: src.syncScheduleCron, tz: 'Africa/Johannesburg' },
        {
          name: IngestJob.DataSourceIncrementalSync,
          data: envelope,
          opts: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5_000 },
          },
        },
      );
    }
    return sources.length;
  }
}
