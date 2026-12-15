import { createServer, type Server } from 'node:http';

import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { QueueName } from '@m360/shared-types';
import { recordQueueDepth, renderPrometheusMetrics } from '@m360/telemetry';
import type { Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';

/**
 * Exposes Prometheus `/metrics` for the worker process when `WORKER_METRICS_PORT > 0`
 * (disabled in tests so no listening sockets leak) and samples BullMQ queue depths on scrape (OBS-1, E1-5).
 */
@Injectable()
export class WorkerMetricsService implements OnModuleInit, OnModuleDestroy {
  private server: Server | null = null;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @InjectQueue(QueueName.Platform) private readonly platformQueue: Queue,
    @InjectQueue(QueueName.DomainEvents) private readonly domainEventsQueue: Queue,
    @InjectQueue(QueueName.ConnectExecution) private readonly connectExecutionQueue: Queue,
    @InjectQueue(QueueName.ConnectSilverTransform) private readonly connectSilverTransformQueue: Queue,
    @InjectQueue(QueueName.ConnectReconciliation) private readonly connectReconciliationQueue: Queue,
    @InjectQueue(QueueName.ConnectRulesEvaluation) private readonly connectRulesEvaluationQueue: Queue,
    @InjectQueue(QueueName.ConnectSlaMonitoring) private readonly connectSlaMonitoringQueue: Queue,
    @InjectQueue(QueueName.RevenueReconciliation) private readonly revenueReconciliationQueue: Queue,
    @InjectQueue(QueueName.ServiceAssurance) private readonly serviceAssuranceQueue: Queue,
    @InjectQueue(QueueName.GovernanceCalculation) private readonly governanceCalculationQueue: Queue,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(WorkerMetricsService.name);
  }

  async onModuleInit(): Promise<void> {
    if (this.config.metricsPort <= 0) {
      return;
    }

    this.server = createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/metrics') {
        void this.renderMetrics()
          .then((body) => {
            res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
            res.end(body);
          })
          .catch((err: unknown) => {
            this.logger.warn(
              { error: err instanceof Error ? err.message : String(err) },
              'failed to render worker metrics',
            );
            res.writeHead(500);
            res.end('# error rendering metrics\n');
          });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolveListen) => {
      this.server?.listen(this.config.metricsPort, '0.0.0.0', resolveListen);
    });
    this.logger.info({ port: this.config.metricsPort }, 'worker Prometheus /metrics endpoint listening');
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolveClose) => {
      srv.close(() => {
        resolveClose();
      });
    });
  }

  async sampleQueueDepths(): Promise<void> {
    const queues: readonly { name: string; queue: Queue }[] = [
      { name: QueueName.Platform, queue: this.platformQueue },
      { name: QueueName.DomainEvents, queue: this.domainEventsQueue },
      { name: QueueName.ConnectExecution, queue: this.connectExecutionQueue },
      { name: QueueName.ConnectSilverTransform, queue: this.connectSilverTransformQueue },
      { name: QueueName.ConnectReconciliation, queue: this.connectReconciliationQueue },
      { name: QueueName.ConnectRulesEvaluation, queue: this.connectRulesEvaluationQueue },
      { name: QueueName.ConnectSlaMonitoring, queue: this.connectSlaMonitoringQueue },
      { name: QueueName.RevenueReconciliation, queue: this.revenueReconciliationQueue },
      { name: QueueName.ServiceAssurance, queue: this.serviceAssuranceQueue },
      { name: QueueName.GovernanceCalculation, queue: this.governanceCalculationQueue },
    ];
    for (const entry of queues) {
      try {
        const counts = await entry.queue.getJobCounts('waiting', 'active', 'failed', 'delayed');
        recordQueueDepth({ queue: entry.name, state: 'waiting', count: counts['waiting'] ?? 0 });
        recordQueueDepth({ queue: entry.name, state: 'active', count: counts['active'] ?? 0 });
        recordQueueDepth({ queue: entry.name, state: 'failed', count: counts['failed'] ?? 0 });
        recordQueueDepth({ queue: entry.name, state: 'delayed', count: counts['delayed'] ?? 0 });
      } catch {
        // Queue metric sampling must never fail a scrape or crash the worker.
      }
    }
  }

  async renderMetrics(): Promise<string> {
    await this.sampleQueueDepths();
    return renderPrometheusMetrics();
  }
}
