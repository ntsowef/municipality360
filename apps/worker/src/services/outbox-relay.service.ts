import { randomUUID } from 'node:crypto';

import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OutboxRepository } from '@m360/database';
import {
  ConnectJob,
  DomainEvent,
  DomainEventJob,
  GovernanceJob,
  NotificationJob,
  QueueName,
  ReportsJob,
  RevenueJob,
  ServiceJob,
  type ConnectEvaluateRulesEnvelope,
  type ConnectEvaluateSlaClocksEnvelope,
  type ConnectExecuteSyncEnvelope,
  type ConnectRunReconciliationEnvelope,
  type ConnectSilverTransformEnvelope,
  type DomainEventEnvelope,
  type ExportBuildEnvelope,
  type GovernanceRunCalculationEnvelope,
  type NotificationDispatchEnvelope,
  type RevenueRunReconciliationEnvelope,
  type ServiceRunAssuranceEnvelope,
} from '@m360/shared-types';
import { recordOutboxRelayed, withSpan } from '@m360/telemetry';
import type { Queue } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WorkerDatabaseService } from './worker-database.service.js';

const LEADER_LOCK_KEY = 'm360:lock:outbox-relay';
const LEADER_LOCK_TTL_MS = 10_000;

export interface RelayPassResult {
  acquiredLock: boolean;
  relayed: number;
  failed: number;
}

/**
 * Transactional outbox relay (ADR-0017, E4-3):
 * - Coordinates across worker replicas using a Valkey leader lock.
 * - Polls active tenants, claims unpublished `tenant.outbox_event` rows via `FOR UPDATE SKIP LOCKED`,
 *   enqueues BullMQ jobs using `jobId = event.id` (deduplicating enqueues), and marks rows published.
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly outboxRepo = new OutboxRepository();
  private readonly instanceId = randomUUID();
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @InjectQueue(QueueName.DomainEvents) private readonly domainEventsQueue: Queue,
    @InjectQueue(QueueName.Notifications) private readonly notificationsQueue: Queue,
    @InjectQueue(QueueName.Reports) private readonly reportsQueue: Queue,
    @InjectQueue(QueueName.ConnectExecution) private readonly connectExecutionQueue: Queue,
    @InjectQueue(QueueName.ConnectSilverTransform) private readonly connectSilverTransformQueue: Queue,
    @InjectQueue(QueueName.ConnectReconciliation) private readonly connectReconciliationQueue: Queue,
    @InjectQueue(QueueName.ConnectRulesEvaluation) private readonly connectRulesEvaluationQueue: Queue,
    @InjectQueue(QueueName.ConnectSlaMonitoring) private readonly connectSlaMonitoringQueue: Queue,
    @InjectQueue(QueueName.RevenueReconciliation) private readonly revenueReconciliationQueue: Queue,
    @InjectQueue(QueueName.ServiceAssurance) private readonly serviceAssuranceQueue: Queue,
    @InjectQueue(QueueName.GovernanceCalculation) private readonly governanceCalculationQueue: Queue,
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(OutboxRelayService.name);
  }

  onModuleInit(): void {
    if (!this.workerDb.isConfigured || this.config.outbox.pollIntervalMs <= 0) {
      return;
    }
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.relayOnce()
        .catch((err: unknown) => {
          this.logger.error(
            { error: err instanceof Error ? err.message : String(err) },
            'outbox relay pass failed',
          );
        })
        .finally(() => {
          this.running = false;
        });
    }, this.config.outbox.pollIntervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async relayOnce(): Promise<RelayPassResult> {
    if (!this.workerDb.isConfigured) {
      return { acquiredLock: false, relayed: 0, failed: 0 };
    }

    const client = (await this.domainEventsQueue.getBackend().client) as unknown as {
      set: (...args: (string | number)[]) => Promise<string | null>;
      eval: (script: string, numKeys: number, ...args: string[]) => Promise<unknown>;
    };

    const acquired = await client.set(LEADER_LOCK_KEY, this.instanceId, 'PX', LEADER_LOCK_TTL_MS, 'NX');
    if (acquired !== 'OK') {
      return { acquiredLock: false, relayed: 0, failed: 0 };
    }

    let relayed = 0;
    let failed = 0;
    try {
      await withSpan('m360-worker', 'outbox.relay_pass', {}, async (span) => {
        const tenants = await this.workerDb.listActiveTenants();
        for (const tenant of tenants) {
          const counts = await this.workerDb.runInTarget(tenant, async (tx) => {
            const claimed = await this.outboxRepo.claimPendingBatch(tx, this.config.outbox.batchSize);
            const publishedIds: string[] = [];
            let tenantFailed = 0;

            for (const event of claimed) {
              const data =
                event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
                  ? (event.payload as Record<string, unknown>)
                  : { value: event.payload };

              const envelope: DomainEventEnvelope = {
                idempotencyKey: event.id,
                correlationId: event.correlationId,
                tenantId: event.municipalityId,
                requestedAt: event.createdAt.toISOString(),
                payload: {
                  eventId: event.id,
                  topic: event.topic,
                  data,
                },
              };

              try {
                if (event.topic === 'notification.dispatch') {
                  const strField = (key: string, fallback = ''): string => {
                    const val = data[key];
                    return typeof val === 'string' ? val : fallback;
                  };
                  const notifEnvelope: NotificationDispatchEnvelope = {
                    idempotencyKey: event.id,
                    correlationId: event.correlationId,
                    tenantId: event.municipalityId,
                    requestedAt: event.createdAt.toISOString(),
                    payload: {
                      notificationId: strField('notificationId'),
                      channel: data['channel'] === 'email' ? 'email' : 'in_app',
                      category: strField('category', 'general'),
                      title: strField('title'),
                      body: strField('body'),
                      ...(typeof data['recipientEmail'] === 'string'
                        ? { recipientEmail: data['recipientEmail'] }
                        : {}),
                    },
                  };
                  await this.notificationsQueue.add(NotificationJob.Dispatch, notifEnvelope, {
                    jobId: event.id,
                    attempts: 5,
                    backoff: { type: 'exponential', delay: 1_000 },
                  });
                } else if (event.topic === 'export.requested') {
                  const exportJobId = typeof data['exportJobId'] === 'string' ? data['exportJobId'] : '';
                  const exportEnvelope: ExportBuildEnvelope = {
                    idempotencyKey: event.id,
                    correlationId: event.correlationId,
                    tenantId: event.municipalityId,
                    requestedAt: event.createdAt.toISOString(),
                    payload: { exportJobId },
                  };
                  await this.reportsQueue.add(ReportsJob.ExportBuild, exportEnvelope, {
                    jobId: event.id,
                    attempts: 3,
                    backoff: { type: 'exponential', delay: 2_000 },
                  });
                } else if (event.topic === (DomainEvent.INTEGRATION_SYNC_REQUESTED as string)) {
                  const connectorId = typeof data['connectorId'] === 'string' ? data['connectorId'] : '';
                  const executionId = typeof data['executionId'] === 'string' ? data['executionId'] : '';
                  const syncMode = data['syncMode'] === 'full' ? 'full' : 'incremental';
                  const connectEnvelope: ConnectExecuteSyncEnvelope = {
                    idempotencyKey: event.id,
                    correlationId: event.correlationId,
                    tenantId: event.municipalityId,
                    requestedAt: event.createdAt.toISOString(),
                    payload: {
                      eventVersion: 1,
                      connectorId,
                      executionId,
                      syncMode,
                    },
                  };
                  await this.connectExecutionQueue.add(ConnectJob.ExecuteSync, connectEnvelope, {
                    jobId: event.id,
                    attempts: 4,
                    backoff: { type: 'exponential', delay: 2_000 },
                  });
                } else if (event.topic === (DomainEvent.DATA_INGESTED as string)) {
                  const connectorId = typeof data['connectorId'] === 'string' ? data['connectorId'] : '';
                  const syncExecutionId =
                    typeof data['syncExecutionId'] === 'string'
                      ? data['syncExecutionId']
                      : typeof data['executionId'] === 'string'
                        ? data['executionId']
                        : '';
                  if (connectorId && syncExecutionId) {
                    const silverEnvelope: ConnectSilverTransformEnvelope = {
                      idempotencyKey: event.id,
                      correlationId: event.correlationId,
                      tenantId: event.municipalityId,
                      requestedAt: event.createdAt.toISOString(),
                      payload: {
                        eventVersion: 1,
                        connectorId,
                        syncExecutionId,
                        ...(typeof data['eventId'] === 'string'
                          ? { integrationEventId: data['eventId'] }
                          : {}),
                        ...(typeof data['mappingVersionId'] === 'string'
                          ? { mappingVersionId: data['mappingVersionId'] }
                          : {}),
                        ...(typeof data['schemaVersionId'] === 'string'
                          ? { schemaVersionId: data['schemaVersionId'] }
                          : {}),
                        ...(typeof data['isSynthetic'] === 'boolean'
                          ? { isSynthetic: data['isSynthetic'] }
                          : {}),
                      },
                    };
                    await this.connectSilverTransformQueue.add(
                      ConnectJob.TransformBronzeToSilver,
                      silverEnvelope,
                      {
                        jobId: event.id,
                        attempts: 4,
                        backoff: { type: 'exponential', delay: 2_000 },
                      },
                    );
                  } else {
                    await this.domainEventsQueue.add(DomainEventJob.OutboxEvent, envelope, {
                      jobId: event.id,
                      attempts: 5,
                      backoff: { type: 'exponential', delay: 1_000 },
                    });
                  }
                } else if (event.topic === (DomainEvent.RECONCILIATION_REQUESTED as string)) {
                  const reconciliationDefinitionId =
                    typeof data['reconciliationDefinitionId'] === 'string'
                      ? data['reconciliationDefinitionId']
                      : '';
                  const reconciliationRunId =
                    typeof data['reconciliationRunId'] === 'string' ? data['reconciliationRunId'] : '';
                  if (reconciliationDefinitionId && reconciliationRunId) {
                    const reconEnvelope: ConnectRunReconciliationEnvelope = {
                      idempotencyKey: event.id,
                      correlationId: event.correlationId,
                      tenantId: event.municipalityId,
                      requestedAt: event.createdAt.toISOString(),
                      payload: {
                        eventVersion: 1,
                        reconciliationDefinitionId,
                        reconciliationRunId,
                        ...(typeof data['windowStartIso'] === 'string'
                          ? { windowStartIso: data['windowStartIso'] }
                          : {}),
                        ...(typeof data['windowEndIso'] === 'string'
                          ? { windowEndIso: data['windowEndIso'] }
                          : {}),
                        ...(typeof data['overrideDestinationSyncComplete'] === 'boolean'
                          ? { overrideDestinationSyncComplete: data['overrideDestinationSyncComplete'] }
                          : {}),
                      },
                    };
                    await this.connectReconciliationQueue.add(ConnectJob.RunReconciliation, reconEnvelope, {
                      jobId: event.id,
                      attempts: 3,
                      backoff: { type: 'exponential', delay: 2_000 },
                    });
                  } else {
                    await this.domainEventsQueue.add(DomainEventJob.OutboxEvent, envelope, {
                      jobId: event.id,
                      attempts: 5,
                      backoff: { type: 'exponential', delay: 1_000 },
                    });
                  }
                } else if (
                  event.topic === (DomainEvent.RULES_EVALUATION_REQUESTED as string) ||
                  event.topic === (DomainEvent.RECONCILIATION_COMPLETED as string)
                ) {
                  const rulesEnvelope: ConnectEvaluateRulesEnvelope = {
                    idempotencyKey: event.id,
                    correlationId: event.correlationId,
                    tenantId: event.municipalityId,
                    requestedAt: event.createdAt.toISOString(),
                    payload: {
                      eventVersion: 1,
                      ...(typeof data['reconciliationRunId'] === 'string'
                        ? { reconciliationRunId: data['reconciliationRunId'] }
                        : {}),
                      ...(typeof data['businessRuleId'] === 'string'
                        ? { businessRuleId: data['businessRuleId'] }
                        : {}),
                      triggeredBy:
                        typeof data['triggeredBy'] === 'string' ? data['triggeredBy'] : 'system:outbox-relay',
                    },
                  };
                  await this.connectRulesEvaluationQueue.add(ConnectJob.EvaluateRules, rulesEnvelope, {
                    jobId: event.id,
                    attempts: 3,
                    backoff: { type: 'exponential', delay: 2_000 },
                  });
                } else if (event.topic === (DomainEvent.SLA_EVALUATION_REQUESTED as string)) {
                  const slaCatRaw = data['slaCategory'];
                  const slaCategory =
                    slaCatRaw === 'integration_processing' ||
                    slaCatRaw === 'exception_resolution' ||
                    slaCatRaw === 'service_delivery'
                      ? slaCatRaw
                      : undefined;
                  const slaEnvelope: ConnectEvaluateSlaClocksEnvelope = {
                    idempotencyKey: event.id,
                    correlationId: event.correlationId,
                    tenantId: event.municipalityId,
                    requestedAt: event.createdAt.toISOString(),
                    payload: {
                      eventVersion: 1,
                      ...(slaCategory ? { slaCategory } : {}),
                      triggeredBy:
                        typeof data['triggeredBy'] === 'string' ? data['triggeredBy'] : 'system:outbox-relay',
                      ...(typeof data['evaluationTimeIso'] === 'string'
                        ? { evaluationTimeIso: data['evaluationTimeIso'] }
                        : {}),
                    },
                  };
                  await this.connectSlaMonitoringQueue.add(ConnectJob.EvaluateSlaClocks, slaEnvelope, {
                    jobId: event.id,
                    attempts: 3,
                    backoff: { type: 'exponential', delay: 2_000 },
                  });
                } else if (event.topic === (DomainEvent.REVENUE_RECONCILIATION_REQUESTED as string)) {
                  const periodCode = typeof data['periodCode'] === 'string' ? data['periodCode'] : '';
                  if (/^\d{4}-\d{2}$/.test(periodCode)) {
                    const revEnvelope: RevenueRunReconciliationEnvelope = {
                      idempotencyKey: event.id,
                      correlationId: event.correlationId,
                      tenantId: event.municipalityId,
                      requestedAt: event.createdAt.toISOString(),
                      payload: {
                        eventVersion: 1,
                        periodCode,
                        ...(typeof data['prolongedEstimateThreshold'] === 'number'
                          ? { prolongedEstimateThreshold: data['prolongedEstimateThreshold'] }
                          : {}),
                        ...(typeof data['tariffVarianceToleranceZar'] === 'string'
                          ? { tariffVarianceToleranceZar: data['tariffVarianceToleranceZar'] }
                          : {}),
                        triggeredBy:
                          typeof data['triggeredBy'] === 'string'
                            ? data['triggeredBy']
                            : 'system:outbox-relay',
                      },
                    };
                    await this.revenueReconciliationQueue.add(RevenueJob.RunReconciliation, revEnvelope, {
                      jobId: event.id,
                      attempts: 3,
                      backoff: { type: 'exponential', delay: 2_000 },
                    });
                  } else {
                    await this.domainEventsQueue.add(DomainEventJob.OutboxEvent, envelope, {
                      jobId: event.id,
                      attempts: 5,
                      backoff: { type: 'exponential', delay: 1_000 },
                    });
                  }
                } else if (event.topic === (DomainEvent.SERVICE_ASSURANCE_REQUESTED as string)) {
                  const serviceEnvelope: ServiceRunAssuranceEnvelope = {
                    idempotencyKey: event.id,
                    correlationId: event.correlationId,
                    tenantId: event.municipalityId,
                    requestedAt: event.createdAt.toISOString(),
                    payload: {
                      eventVersion: 1,
                      ...(typeof data['asOfIso'] === 'string' ? { asOfIso: data['asOfIso'] } : {}),
                      captureBacklogSnapshot: data['captureBacklogSnapshot'] !== false,
                      evaluateSlasAndEscalations: data['evaluateSlasAndEscalations'] !== false,
                      syncGracePeriodMinutes:
                        typeof data['syncGracePeriodMinutes'] === 'number'
                          ? data['syncGracePeriodMinutes']
                          : 60,
                      triggeredBy:
                        typeof data['triggeredBy'] === 'string' ? data['triggeredBy'] : 'system:outbox-relay',
                    },
                  };
                  await this.serviceAssuranceQueue.add(ServiceJob.RunAssurancePass, serviceEnvelope, {
                    jobId: event.id,
                    attempts: 3,
                    backoff: { type: 'exponential', delay: 2_000 },
                  });
                } else if (event.topic === (DomainEvent.GOVERNANCE_CALCULATION_REQUESTED as string)) {
                  const performancePlanVersionId =
                    typeof data['performancePlanVersionId'] === 'string'
                      ? data['performancePlanVersionId']
                      : '';
                  const indicatorVersionId =
                    typeof data['indicatorVersionId'] === 'string' ? data['indicatorVersionId'] : '';
                  const reportingPeriodCode =
                    typeof data['reportingPeriodCode'] === 'string' ? data['reportingPeriodCode'] : '';
                  const periodStart = typeof data['periodStart'] === 'string' ? data['periodStart'] : '';
                  const periodEnd = typeof data['periodEnd'] === 'string' ? data['periodEnd'] : '';
                  if (
                    performancePlanVersionId &&
                    indicatorVersionId &&
                    reportingPeriodCode &&
                    /^\d{4}-\d{2}-\d{2}$/.test(periodStart) &&
                    /^\d{4}-\d{2}-\d{2}$/.test(periodEnd)
                  ) {
                    const govEnvelope: GovernanceRunCalculationEnvelope = {
                      idempotencyKey: event.id,
                      correlationId: event.correlationId,
                      tenantId: event.municipalityId,
                      requestedAt: event.createdAt.toISOString(),
                      payload: {
                        eventVersion: 1,
                        performancePlanVersionId,
                        indicatorVersionId,
                        ...(typeof data['calculationMethodologyId'] === 'string'
                          ? { calculationMethodologyId: data['calculationMethodologyId'] }
                          : {}),
                        reportingPeriodCode,
                        periodStart,
                        periodEnd,
                        triggeredBy:
                          typeof data['triggeredBy'] === 'string'
                            ? data['triggeredBy']
                            : 'system:outbox-relay',
                        isDemonstrationResult: data['isDemonstrationResult'] !== false,
                        isSynthetic: data['isSynthetic'] === true,
                      },
                    };
                    await this.governanceCalculationQueue.add(GovernanceJob.RunCalculation, govEnvelope, {
                      jobId: event.id,
                      attempts: 3,
                      backoff: { type: 'exponential', delay: 2_000 },
                    });
                  } else {
                    await this.domainEventsQueue.add(DomainEventJob.OutboxEvent, envelope, {
                      jobId: event.id,
                      attempts: 5,
                      backoff: { type: 'exponential', delay: 1_000 },
                    });
                  }
                } else {
                  await this.domainEventsQueue.add(DomainEventJob.OutboxEvent, envelope, {
                    jobId: event.id,
                    attempts: 5,
                    backoff: { type: 'exponential', delay: 1_000 },
                  });
                }
                publishedIds.push(event.id);
              } catch (err) {
                tenantFailed += 1;
                await this.outboxRepo.markFailed(
                  tx,
                  event.id,
                  err instanceof Error ? err.message : String(err),
                );
              }
            }

            await this.outboxRepo.markPublished(tx, publishedIds);
            return { relayed: publishedIds.length, failed: tenantFailed };
          });

          relayed += counts.relayed;
          failed += counts.failed;
        }
        span.setAttributes({ 'm360.outbox.relayed': relayed, 'm360.outbox.failed': failed });
      });

      recordOutboxRelayed({ count: relayed, outcome: 'published' });
      recordOutboxRelayed({ count: failed, outcome: 'failed' });

      if (relayed > 0 || failed > 0) {
        this.logger.info({ relayed, failed }, 'outbox relay pass completed');
      }
      return { acquiredLock: true, relayed, failed };
    } finally {
      // Compare-and-delete ensures we only release our own lock.
      await client
        .eval(
          `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`,
          1,
          LEADER_LOCK_KEY,
          this.instanceId,
        )
        .catch(() => undefined);
    }
  }
}
