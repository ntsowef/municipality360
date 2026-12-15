import { gzipSync } from 'node:zlib';

import { Inject, Injectable } from '@nestjs/common';
import {
  CircuitBreakerState,
  ConnectorRepository,
  ConnectorStatus,
  IntegrationEventStatus,
  IntegrationHealthRepository,
  IntegrationHealthStatus,
  OutboxRepository,
  SyncExecutionRepository,
  type TenantPrisma,
} from '@m360/database';
import {
  classifyConnectorError,
  ConnectorError,
  createDefaultConnectorRegistry,
  EnvSecretResolver,
  SsrfSafeHttpClient,
  type ConnectorContext,
  type SecretResolver,
  type SyncCheckpointState,
} from '@m360/integration-sdk';
import { DomainEvent } from '@m360/shared-types';
import type { TenantObjectStorage } from '@m360/storage';
import { recordConnectHealthCheck, recordConnectSync, withSpan } from '@m360/telemetry';
import { UnrecoverableError } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_TENANT_STORAGE } from './research-export.service.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export interface ConnectSyncExecutionOutcome {
  tenantId: string;
  connectorId: string;
  executionId: string;
  status: 'completed' | 'partial' | 'skipped_already_completed';
  recordsReceived: number;
  recordsStored: number;
  batchesProcessed: number;
  duplicateBatchesSkipped: number;
  bronzeObjectKeys: string[];
  schemaHash: string | null;
  schemaDriftDetected: boolean;
  recoveredFromFailure: boolean;
}

function sanitiseKeySegment(raw: string): string {
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100);
  return safe || 'item';
}

/**
 * Executes tenant-scoped M360 Connect connector synchronisations inside forced-RLS transactions
 * (`WorkerDatabaseService.runInActiveTenant`), streaming batches into per-tenant S3 Bronze storage,
 * deduplicating manifests, detecting schema drift, managing circuit-breaker state, and publishing
 * versioned domain events via `tenant.outbox_event`.
 */
@Injectable()
export class ConnectSyncService {
  private readonly connectorRepo = new ConnectorRepository();
  private readonly syncRepo = new SyncExecutionRepository();
  private readonly healthRepo = new IntegrationHealthRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly registry = createDefaultConnectorRegistry();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(WORKER_TENANT_STORAGE) private readonly storage: TenantObjectStorage,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ConnectSyncService.name);
  }

  async executeSync(params: {
    tenantId: string;
    connectorId: string;
    executionId: string;
    syncMode: 'incremental' | 'full';
    correlationId: string;
    secretResolver?: SecretResolver;
    signal?: AbortSignal;
  }): Promise<ConnectSyncExecutionOutcome> {
    const startedAt = performance.now();
    const secrets = params.secretResolver ?? new EnvSecretResolver();

    return withSpan(
      'm360-worker',
      'connect.execute_sync',
      { 'm360.sync_mode': params.syncMode },
      async (span) => {
        const loaded = await this.workerDb.runInActiveTenant(params.tenantId, async (tx) => {
          const execution = await this.syncRepo.findById(tx, params.executionId);
          const connector = await this.connectorRepo.findById(tx, params.connectorId);
          if (!execution || !connector) {
            return null;
          }
          if (execution.status === 'completed') {
            return { execution, connector, alreadyCompleted: true };
          }
          await this.syncRepo.markRunning(tx, execution.id);
          await this.outboxRepo.publish(tx, {
            topic: DomainEvent.INTEGRATION_STARTED,
            payload: {
              eventVersion: 1,
              connectorId: connector.id,
              connectorCode: connector.code,
              executionId: execution.id,
              syncMode: params.syncMode,
            },
            correlationId: params.correlationId,
          });
          return { execution, connector, alreadyCompleted: false };
        });

        if (!loaded) {
          throw new UnrecoverableError(
            `SyncExecution ${params.executionId} or Connector ${params.connectorId} not found in tenant ${params.tenantId}.`,
          );
        }

        const { execution, connector, alreadyCompleted } = loaded;
        span.setAttributes({ 'm360.connector_type': connector.connectorType });

        if (alreadyCompleted) {
          return {
            tenantId: params.tenantId,
            connectorId: connector.id,
            executionId: execution.id,
            status: 'skipped_already_completed',
            recordsReceived: execution.recordsReceived,
            recordsStored: execution.recordsStored,
            batchesProcessed: execution.batchesProcessed,
            duplicateBatchesSkipped: 0,
            bronzeObjectKeys: execution.bronzeObjectKeys,
            schemaHash: execution.schemaHash,
            schemaDriftDetected: execution.schemaDriftDetected,
            recoveredFromFailure: false,
          };
        }

        const activeConfig = connector.configurations[0];
        const activeCred = connector.credentialRefs[0];
        const threshold = activeConfig?.circuitBreakerThreshold ?? 5;
        const cooldownMs = activeConfig?.circuitBreakerCooldownMs ?? 60_000;

        // Check persisted circuit-breaker cooldown before hammering an unavailable system
        if (
          connector.circuitState === CircuitBreakerState.open &&
          connector.circuitOpenedAt &&
          Date.now() - connector.circuitOpenedAt.getTime() < cooldownMs
        ) {
          const cbErr = new ConnectorError(
            'CIRCUIT_OPEN',
            `Circuit breaker is open for connector "${connector.code}" until cooldown elapses.`,
            { retryable: true },
          );
          await this.handleFailure(
            params.tenantId,
            connector,
            execution.id,
            execution.triggerType,
            cbErr,
            performance.now() - startedAt,
            threshold,
            params.correlationId,
          );
          throw cbErr;
        }

        const sdkType = connector.connectorType;
        if (!this.registry.has(sdkType)) {
          const err = new ConnectorError(
            'UNSUPPORTED_CONNECTOR',
            `Connector type "${connector.connectorType}" has no registered runtime adapter.`,
            { retryable: false },
          );
          await this.handleFailure(
            params.tenantId,
            connector,
            execution.id,
            execution.triggerType,
            err,
            performance.now() - startedAt,
            threshold,
            params.correlationId,
          );
          throw new UnrecoverableError(err.message);
        }

        const rawCfg =
          activeConfig?.configJson &&
          typeof activeConfig.configJson === 'object' &&
          !Array.isArray(activeConfig.configJson)
            ? { ...(activeConfig.configJson as Record<string, unknown>) }
            : {};
        if (activeCred && !rawCfg['secretRef']) rawCfg['secretRef'] = activeCred.secretRef;
        if (activeCred && !rawCfg['authType']) rawCfg['authType'] = activeCred.authType;
        if (activeConfig && activeConfig.allowedHosts.length > 0 && !rawCfg['allowedHosts']) {
          rawCfg['allowedHosts'] = activeConfig.allowedHosts;
        }

        const allowLocalHttp =
          connector.isSynthetic &&
          (activeConfig?.allowedHosts.length ?? 0) > 0 &&
          (activeConfig?.allowedHosts.every((h) => h === '127.0.0.1' || h === 'localhost') ?? false);

        const http = new SsrfSafeHttpClient({
          connectorKey: connector.id,
          allowedHosts: activeConfig?.allowedHosts ?? [],
          timeoutMs: activeConfig?.timeoutMs ?? 15_000,
          maxRetries: activeConfig?.maxRetries ?? 3,
          backoffBaseMs: activeConfig?.backoffBaseMs ?? 250,
          rateLimitPerMinute: activeConfig?.rateLimitPerMinute ?? 120,
          circuitBreakerThreshold: threshold,
          circuitBreakerCooldownMs: cooldownMs,
          allowLocalHttpForTests: allowLocalHttp,
        });

        const sdkConnector = this.registry.get(sdkType);
        const ctx: ConnectorContext = {
          tenantId: params.tenantId,
          connectorId: connector.id,
          connectorCode: connector.code,
          sourceSystemCode: connector.sourceSystem.code,
          correlationId: params.correlationId,
          config: rawCfg,
          secrets,
          http,
          ...(params.signal ? { signal: params.signal } : {}),
        };

        const initialCheckpoint: SyncCheckpointState | undefined =
          params.syncMode === 'incremental' && connector.checkpoint
            ? {
                cursor: connector.checkpoint.cursor,
                watermarkTimestamp: connector.checkpoint.watermarkAt?.toISOString() ?? null,
                etag: connector.checkpoint.etag,
                lastPage: connector.checkpoint.lastPage,
                lastSchemaHash: connector.checkpoint.lastSchemaHash,
                lastBatchChecksum: connector.checkpoint.lastBatchChecksum,
              }
            : undefined;

        const previousSchemaHash = connector.checkpoint?.lastSchemaHash ?? null;
        let recordsReceived = 0;
        let recordsStored = 0;
        let batchesProcessed = 0;
        let duplicateBatchesSkipped = 0;
        let bytesReceived = 0n;
        let latestSchemaHash: string | null = previousSchemaHash;
        let schemaDriftDetected = false;
        let latestCheckpoint: SyncCheckpointState | undefined = initialCheckpoint;
        const bronzeObjectKeys: string[] = [];

        try {
          await this.storage.ensureBucket();
          const safeCode = sanitiseKeySegment(connector.code);

          for await (const batch of sdkConnector.fetchRecords(ctx, initialCheckpoint)) {
            const payloadBuf = Buffer.from(JSON.stringify(batch), 'utf8');
            const gzipped = gzipSync(payloadBuf);
            const relKey = `connect/${safeCode}/${execution.id}/batch-${String(batch.batchIndex).padStart(4, '0')}.json.gz`;

            const receipt = await this.storage.putBytes(
              params.tenantId,
              'bronze',
              relKey,
              gzipped,
              'application/gzip',
            );

            const { duplicate } = await this.workerDb.runInActiveTenant(params.tenantId, (tx) =>
              this.syncRepo.recordIntegrationEventIdempotent(tx, {
                connectorId: connector.id,
                syncExecutionId: execution.id,
                eventType: `${connector.connectorType}.batch`,
                externalDeliveryId: batch.deliveryId,
                sourceSchemaHash: batch.schemaHash,
                payloadSha256: batch.checksumSha256,
                recordCount: batch.records.length,
                byteSize: BigInt(batch.byteSize),
                bronzeStorageKey: receipt.key,
                processingStatus: IntegrationEventStatus.landed,
                isSynthetic: connector.isSynthetic,
              }),
            );

            recordsReceived += batch.records.length;
            bytesReceived += BigInt(batch.byteSize);
            batchesProcessed += 1;

            if (duplicate) {
              duplicateBatchesSkipped += 1;
            } else {
              recordsStored += batch.records.length;
              bronzeObjectKeys.push(receipt.key);
            }

            if (previousSchemaHash && batch.schemaHash && previousSchemaHash !== batch.schemaHash) {
              schemaDriftDetected = true;
            }
            latestSchemaHash = batch.schemaHash;
            if (batch.checkpoint) {
              latestCheckpoint = batch.checkpoint;
            }
          }

          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          const now = new Date();
          const wasUnhealthy =
            connector.lastHealthStatus === IntegrationHealthStatus.failing ||
            connector.lastHealthStatus === IntegrationHealthStatus.degraded ||
            connector.circuitState !== CircuitBreakerState.closed;

          await this.workerDb.runInActiveTenant(params.tenantId, async (tx) => {
            await this.syncRepo.markCompleted(tx, execution.id, {
              status: 'completed',
              durationMs,
              recordsReceived,
              recordsStored,
              recordsRejected: 0,
              batchesProcessed,
              bytesReceived,
              checkpointAfterJson: latestCheckpoint
                ? (latestCheckpoint as unknown as TenantPrisma.InputJsonValue)
                : null,
              bronzeObjectKeys,
              schemaHash: latestSchemaHash,
              schemaDriftDetected,
            });

            if (latestCheckpoint || latestSchemaHash) {
              await this.connectorRepo.upsertCheckpoint(tx, connector.id, {
                cursor: latestCheckpoint?.cursor ?? null,
                watermarkAt: latestCheckpoint?.watermarkTimestamp
                  ? new Date(latestCheckpoint.watermarkTimestamp)
                  : now,
                etag: latestCheckpoint?.etag ?? null,
                lastPage: latestCheckpoint?.lastPage ?? null,
                lastSchemaHash: latestSchemaHash,
                lastBatchChecksum: latestCheckpoint?.lastBatchChecksum ?? null,
              });
            }

            await this.connectorRepo.updateHealthState(tx, {
              connectorId: connector.id,
              healthStatus: IntegrationHealthStatus.healthy,
              checkedAt: now,
              consecutiveFailures: 0,
              circuitState: CircuitBreakerState.closed,
              circuitOpenedAt: null,
              connectorStatus: connector.isSynthetic ? ConnectorStatus.simulated : ConnectorStatus.active,
              lastSyncedAt: now,
              lastSuccessfulSyncAt: now,
            });

            await this.healthRepo.recordCheck(tx, {
              connectorId: connector.id,
              status: IntegrationHealthStatus.healthy,
              latencyMs: durationMs,
              httpStatus: 200,
              circuitState: CircuitBreakerState.closed,
              freshnessLagSeconds: 0,
              consecutiveFailures: 0,
              message: `Sync completed: ${recordsReceived} received (${recordsStored} new, ${duplicateBatchesSkipped} duplicate batch(es) skipped)${schemaDriftDetected ? ' [SCHEMA DRIFT DETECTED]' : ''}.`,
            });

            await this.outboxRepo.publish(tx, {
              topic: DomainEvent.DATA_INGESTED,
              payload: {
                eventVersion: 1,
                connectorId: connector.id,
                executionId: execution.id,
                recordsReceived,
                recordsStored,
                batchesProcessed,
                bronzeObjectKeys,
                schemaHash: latestSchemaHash,
                schemaDriftDetected,
                isSynthetic: connector.isSynthetic,
              },
              correlationId: params.correlationId,
            });

            await this.outboxRepo.publish(tx, {
              topic: DomainEvent.INTEGRATION_COMPLETED,
              payload: {
                eventVersion: 1,
                connectorId: connector.id,
                connectorCode: connector.code,
                executionId: execution.id,
                durationMs,
                recordsReceived,
                recordsStored,
                schemaDriftDetected,
              },
              correlationId: params.correlationId,
            });

            if (wasUnhealthy) {
              await this.outboxRepo.publish(tx, {
                topic: DomainEvent.INTEGRATION_RECOVERED,
                payload: {
                  eventVersion: 1,
                  connectorId: connector.id,
                  connectorCode: connector.code,
                  executionId: execution.id,
                  previousStatus: connector.lastHealthStatus,
                },
                correlationId: params.correlationId,
              });
            }
          });

          recordConnectSync({
            connectorType: connector.connectorType,
            triggerType: execution.triggerType,
            outcome: 'completed',
            recordsReceived,
            recordsRejected: 0,
            durationMs,
          });
          recordConnectHealthCheck({
            connectorType: connector.connectorType,
            status: 'healthy',
            latencyMs: durationMs,
          });

          this.logger.info(
            {
              tenantId: params.tenantId,
              connectorCode: connector.code,
              executionId: execution.id,
              recordsReceived,
              recordsStored,
              duplicateBatchesSkipped,
              schemaDriftDetected,
              recoveredFromFailure: wasUnhealthy,
              durationMs,
            },
            'M360 Connect sync execution completed',
          );

          return {
            tenantId: params.tenantId,
            connectorId: connector.id,
            executionId: execution.id,
            status: 'completed',
            recordsReceived,
            recordsStored,
            batchesProcessed,
            duplicateBatchesSkipped,
            bronzeObjectKeys,
            schemaHash: latestSchemaHash,
            schemaDriftDetected,
            recoveredFromFailure: wasUnhealthy,
          };
        } catch (err) {
          const classified = classifyConnectorError(err);
          await this.handleFailure(
            params.tenantId,
            connector,
            execution.id,
            execution.triggerType,
            err,
            performance.now() - startedAt,
            threshold,
            params.correlationId,
            { recordsReceived, recordsStored, batchesProcessed, bytesReceived, bronzeObjectKeys },
          );
          if (!classified.retryable) {
            throw new UnrecoverableError(`[${classified.code}] ${classified.message}`);
          }
          throw err;
        }
      },
    );
  }

  private async handleFailure(
    tenantId: string,
    connector: {
      id: string;
      code: string;
      connectorType: string;
      consecutiveFailures: number;
      circuitState: CircuitBreakerState;
      lastSuccessfulSyncAt: Date | null;
    },
    executionId: string,
    triggerType: string,
    error: unknown,
    durationMs: number,
    threshold: number,
    correlationId: string,
    partial?: {
      recordsReceived: number;
      recordsStored: number;
      batchesProcessed: number;
      bytesReceived: bigint;
      bronzeObjectKeys: string[];
    },
  ): Promise<void> {
    const classified = classifyConnectorError(error);
    const nextFailures = connector.consecutiveFailures + 1;
    const circuitOpened = nextFailures >= threshold || classified.code === 'CIRCUIT_OPEN';
    const nextCircuitState = circuitOpened ? CircuitBreakerState.open : connector.circuitState;
    const nextHealth = circuitOpened
      ? IntegrationHealthStatus.failing
      : classified.code === 'RATE_LIMITED'
        ? IntegrationHealthStatus.degraded
        : IntegrationHealthStatus.failing;
    const now = new Date();
    const freshnessLagSeconds = connector.lastSuccessfulSyncAt
      ? Math.max(0, Math.floor((now.getTime() - connector.lastSuccessfulSyncAt.getTime()) / 1000))
      : null;

    await this.workerDb.runInActiveTenant(tenantId, async (tx) => {
      await this.syncRepo.markFailed(tx, executionId, {
        durationMs,
        errorCategory: classified.code,
        errorSummary: classified.message,
        ...(partial ? partial : {}),
      });

      await this.connectorRepo.updateHealthState(tx, {
        connectorId: connector.id,
        healthStatus: nextHealth,
        checkedAt: now,
        consecutiveFailures: nextFailures,
        circuitState: nextCircuitState,
        ...(circuitOpened ? { circuitOpenedAt: now, connectorStatus: ConnectorStatus.failing } : {}),
        lastSyncedAt: now,
      });

      await this.healthRepo.recordCheck(tx, {
        connectorId: connector.id,
        status: nextHealth,
        latencyMs: Math.round(durationMs),
        httpStatus: classified.httpStatus ?? null,
        circuitState: nextCircuitState,
        freshnessLagSeconds,
        consecutiveFailures: nextFailures,
        message: `[${classified.code}] ${classified.message}`,
      });

      await this.outboxRepo.publish(tx, {
        topic: DomainEvent.INTEGRATION_FAILED,
        payload: {
          eventVersion: 1,
          connectorId: connector.id,
          connectorCode: connector.code,
          executionId,
          errorCategory: classified.code,
          retryable: classified.retryable,
          consecutiveFailures: nextFailures,
          circuitState: nextCircuitState,
        },
        correlationId,
      });
    });

    recordConnectSync({
      connectorType: connector.connectorType,
      triggerType,
      outcome: 'failed',
      recordsReceived: partial?.recordsReceived ?? 0,
      recordsRejected: 0,
      durationMs,
    });
    recordConnectHealthCheck({
      connectorType: connector.connectorType,
      status: nextHealth,
      latencyMs: durationMs,
    });
  }
}
