import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  CircuitBreakerState,
  ConnectorRepository,
  ConnectorStatus,
  IntegrationEventStatus,
  IntegrationHealthRepository,
  IntegrationHealthStatus,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
  SyncExecutionRepository,
  SyncTriggerType,
} from '@m360/database';
import {
  computeSha256Hex,
  ConnectorError,
  CsvFileConnector,
  EnvSecretResolver,
  JsonFileConnector,
  SsrfSafeHttpClient,
  WebhookReceiverConnector,
  type SourceRecordBatch,
  type WebhookConnectorConfig,
  type WebhookIngestHeaders,
} from '@m360/integration-sdk';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import type { TenantObjectStorage } from '@m360/storage';
import { recordConnectSync, recordConnectWebhook, withSpan } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { TENANT_OBJECT_STORAGE } from '../../infrastructure/storage.module.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { EntitlementService } from '../tenancy/entitlement.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import { TenantResolutionService } from '../tenancy/tenant-resolution.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type { FileIngestionResult, IngestFileBody, WebhookReceiptResult } from './connect.types.js';

function sanitiseKeySegment(raw: string): string {
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100);
  return safe || 'item';
}

/**
 * Handles synchronous REST operational ingestion for M360 Connect:
 * 1. HMAC-SHA256 authenticated inbound webhooks with timestamp + delivery-ID replay protection,
 *    persisting gzipped Bronze payloads to per-tenant S3 storage BEFORE acknowledging receipt.
 * 2. Authenticated CSV / JSON / NDJSON operational file ingestion with streaming SDK parsing,
 *    SHA-256 deduplication, schema-drift detection, and transactional outbox publication.
 */
@Injectable()
export class ConnectIngestionService {
  private readonly connectorRepo = new ConnectorRepository();
  private readonly syncRepo = new SyncExecutionRepository();
  private readonly healthRepo = new IntegrationHealthRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly secretResolver = new EnvSecretResolver();
  private readonly webhookConnector = new WebhookReceiverConnector();
  private readonly csvConnector = new CsvFileConnector();
  private readonly jsonConnector = new JsonFileConnector();

  constructor(
    private readonly tenantResolution: TenantResolutionService,
    private readonly tenancy: TenantContextService,
    private readonly entitlements: EntitlementService,
    private readonly securityEvents: SecurityEventService,
    @Inject(TENANT_OBJECT_STORAGE) private readonly storage: TenantObjectStorage,
  ) {}

  async receiveWebhook(
    tenantSlug: string,
    connectorCode: string,
    rawBody: Buffer,
    headers: WebhookIngestHeaders,
    correlationId: string,
  ): Promise<WebhookReceiptResult> {
    const startedAt = performance.now();
    return withSpan(
      'm360-api',
      'connect.webhook.receive',
      { 'm360.connector_code': connectorCode },
      async () => {
        const tenant = await this.tenantResolution.resolveActiveTenantBySlug(tenantSlug);
        if (!tenant) {
          recordConnectWebhook({ outcome: 'rejected' });
          throw new NotFoundException('Active municipal tenant not found.');
        }

        if (
          !this.entitlements.hasModule(tenant, 'connect') ||
          !this.entitlements.hasFeature(tenant, 'connect.ingestion_pipelines')
        ) {
          recordConnectWebhook({ outcome: 'rejected' });
          await this.securityEvents.recordBestEffort(tenant, {
            severity: SecurityEventSeverity.warning,
            category: SecurityEventCategory.entitlement,
            eventType: 'webhook.entitlement_denied',
            actor: `webhook:${connectorCode}`,
            outcome: SecurityEventOutcome.denied,
            resource: `connector:${connectorCode}`,
            correlationId,
          });
          throw new ForbiddenException('M360 Connect ingestion pipelines are not licensed for this tenant.');
        }

        const connector = await this.tenancy.runInTenant(tenant, (tx) =>
          this.connectorRepo.findByCode(tx, connectorCode.trim().toLowerCase()),
        );
        if (!connector || connector.connectorType !== 'webhook') {
          recordConnectWebhook({ outcome: 'rejected' });
          throw new NotFoundException('Webhook connector not found.');
        }
        if (connector.status === ConnectorStatus.paused || connector.status === ConnectorStatus.disabled) {
          recordConnectWebhook({ outcome: 'rejected' });
          throw new ForbiddenException(`Webhook connector "${connector.code}" is ${connector.status}.`);
        }

        const activeConfig = connector.configurations[0];
        const activeCred = connector.credentialRefs[0];
        const rawCfg =
          activeConfig?.configJson &&
          typeof activeConfig.configJson === 'object' &&
          !Array.isArray(activeConfig.configJson)
            ? { ...(activeConfig.configJson as Record<string, unknown>) }
            : {};
        if (activeCred && !rawCfg['secretRef']) {
          rawCfg['secretRef'] = activeCred.secretRef;
        }

        let ingested;
        try {
          ingested = await this.webhookConnector.ingestWebhookPayload(
            {
              tenantId: tenant.tenantId,
              municipalityCode: tenant.demarcationCode,
              connectorId: connector.id,
              connectorCode: connector.code,
              sourceSystemCode: connector.sourceSystem.code,
              correlationId,
              config: rawCfg as unknown as WebhookConnectorConfig,
              secrets: this.secretResolver,
              http: new SsrfSafeHttpClient({
                connectorKey: connector.id,
                allowedHosts: [],
              }),
            },
            rawBody,
            headers,
          );
        } catch (err) {
          recordConnectWebhook({ outcome: 'rejected' });
          if (err instanceof ConnectorError) {
            await this.securityEvents.recordBestEffort(tenant, {
              severity: SecurityEventSeverity.warning,
              category: SecurityEventCategory.auth,
              eventType: 'webhook.auth_failed',
              actor: `webhook:${connector.code}`,
              outcome: SecurityEventOutcome.denied,
              resource: `connector:${connector.id}`,
              correlationId,
              details: { errorCode: err.code, httpStatus: err.httpStatus ?? 401 },
            });
            if (err.httpStatus === 413) throw new PayloadTooLargeException(err.message);
            if (err.httpStatus === 400) throw new BadRequestException(err.message);
            throw new UnauthorizedException(err.message);
          }
          throw err;
        }

        // Fast replay check before touching object storage: duplicate deliveryId returns 200 idempotently!
        const existingEvent = await this.tenancy.runInTenant(tenant, (tx) =>
          tx.db.integrationEvent.findUnique({
            where: {
              municipalityId_connectorId_externalDeliveryId: {
                municipalityId: tx.tenantId,
                connectorId: connector.id,
                externalDeliveryId: ingested.deliveryId,
              },
            },
          }),
        );
        if (existingEvent) {
          recordConnectWebhook({ outcome: 'duplicate' });
          return {
            accepted: true,
            status: 'duplicate_ignored',
            deliveryId: ingested.deliveryId,
            executionId: existingEvent.syncExecutionId,
            eventId: existingEvent.id,
            recordCount: existingEvent.recordCount,
            bronzeStorageKey: existingEvent.bronzeStorageKey,
            payloadSha256: existingEvent.payloadSha256,
          };
        }

        // Write gzipped immutable Bronze payload to per-tenant S3 storage BEFORE acknowledging receipt!
        const gzipped = gzipSync(rawBody);
        const safeDelivery = sanitiseKeySegment(ingested.deliveryId);
        const relativeKey = `connect/${sanitiseKeySegment(connector.code)}/webhooks/${safeDelivery}.json.gz`;
        await this.storage.ensureBucket();
        const receipt = await this.storage.putBytes(
          tenant.tenantId,
          'bronze',
          relativeKey,
          gzipped,
          'application/gzip',
        );

        const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
        const previousSchemaHash = connector.checkpoint?.lastSchemaHash ?? null;
        const schemaDriftDetected =
          previousSchemaHash !== null && previousSchemaHash !== ingested.batch.schemaHash;

        const persisted = await this.tenancy.runInTenant(tenant, async (tx) => {
          const { execution } = await this.syncRepo.createOrReturnIdempotent(tx, {
            connectorId: connector.id,
            triggerType: SyncTriggerType.webhook,
            status: 'running',
            idempotencyKey: `webhook-${connector.id}-${ingested.deliveryId}`,
            correlationId,
            requestedBy: `webhook:${connector.code}`,
            isSynthetic: connector.isSynthetic,
          });

          const { event, duplicate } = await this.syncRepo.recordIntegrationEventIdempotent(tx, {
            connectorId: connector.id,
            syncExecutionId: execution.id,
            eventType: ingested.eventType,
            externalDeliveryId: ingested.deliveryId,
            sourceSchemaHash: ingested.batch.schemaHash,
            payloadSha256: ingested.batch.checksumSha256,
            recordCount: ingested.batch.records.length,
            byteSize: BigInt(ingested.batch.byteSize),
            bronzeStorageKey: receipt.key,
            sourceEventAt: new Date(ingested.timestampSeconds * 1000),
            processingStatus: IntegrationEventStatus.landed,
            isSynthetic: connector.isSynthetic,
          });

          if (duplicate) {
            return { event, executionId: event.syncExecutionId, duplicate: true };
          }

          await this.syncRepo.markCompleted(tx, execution.id, {
            status: 'completed',
            durationMs,
            recordsReceived: ingested.batch.records.length,
            recordsStored: ingested.batch.records.length,
            recordsRejected: 0,
            batchesProcessed: 1,
            bytesReceived: BigInt(ingested.batch.byteSize),
            bronzeObjectKeys: [receipt.key],
            schemaHash: ingested.batch.schemaHash,
            schemaDriftDetected,
          });

          const now = new Date();
          await this.connectorRepo.upsertCheckpoint(tx, connector.id, {
            watermarkAt: now,
            lastSchemaHash: ingested.batch.schemaHash,
            lastBatchChecksum: ingested.batch.checksumSha256,
          });

          await this.connectorRepo.updateHealthState(tx, {
            connectorId: connector.id,
            healthStatus: IntegrationHealthStatus.healthy,
            checkedAt: now,
            consecutiveFailures: 0,
            circuitState: CircuitBreakerState.closed,
            circuitOpenedAt: null,
            lastSyncedAt: now,
            lastSuccessfulSyncAt: now,
          });

          await this.healthRepo.recordCheck(tx, {
            connectorId: connector.id,
            status: IntegrationHealthStatus.healthy,
            latencyMs: durationMs,
            httpStatus: 202,
            circuitState: CircuitBreakerState.closed,
            freshnessLagSeconds: 0,
            consecutiveFailures: 0,
            message: `Webhook delivery ${ingested.deliveryId} landed (${ingested.batch.records.length} record(s)).`,
          });

          await this.outboxRepo.publish(tx, {
            topic: DomainEvent.DATA_INGESTED,
            payload: {
              eventVersion: 1,
              connectorId: connector.id,
              executionId: execution.id,
              eventId: event.id,
              bronzeStorageKey: receipt.key,
              recordCount: ingested.batch.records.length,
              schemaHash: ingested.batch.schemaHash,
              schemaDriftDetected,
              isSynthetic: connector.isSynthetic,
            },
            correlationId,
          });

          return { event, executionId: execution.id, duplicate: false };
        });

        recordConnectWebhook({ outcome: persisted.duplicate ? 'duplicate' : 'accepted' });
        recordConnectSync({
          connectorType: 'webhook',
          triggerType: 'webhook',
          outcome: 'completed',
          recordsReceived: ingested.batch.records.length,
          recordsRejected: 0,
          durationMs,
        });

        return {
          accepted: true,
          status: persisted.duplicate ? 'duplicate_ignored' : 'landed',
          deliveryId: ingested.deliveryId,
          executionId: persisted.executionId,
          eventId: persisted.event.id,
          recordCount: persisted.event.recordCount,
          bronzeStorageKey: persisted.event.bronzeStorageKey,
          payloadSha256: persisted.event.payloadSha256,
        };
      },
    );
  }

  async ingestOperationalFile(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    body: IngestFileBody,
    idempotencyKeyHeader: string | undefined,
    correlationId: string,
  ): Promise<FileIngestionResult> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to ingest operational files.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    const startedAt = performance.now();
    const connector = await this.tenancy.runInTenant(tenant, (tx) =>
      this.connectorRepo.findById(tx, body.connectorId, sourceSystemScopeWhere),
    );
    if (!connector) {
      throw m360Error(M360ErrorCode.NotFound, 'Connector not found.');
    }
    if (connector.status === ConnectorStatus.paused || connector.status === ConnectorStatus.disabled) {
      throw m360Error(M360ErrorCode.Conflict, `Connector "${connector.code}" is ${connector.status}.`);
    }

    const expectedType = body.format === 'csv' ? 'csv_file' : 'json_file';
    if (connector.connectorType !== expectedType) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Connector "${connector.code}" has type "${connector.connectorType}", expected "${expectedType}" for format "${body.format}".`,
      );
    }

    const payloadBytes = Buffer.from(body.content, 'utf8');
    const payloadSha256 = computeSha256Hex(payloadBytes);
    const effectiveIdempotencyKey =
      body.idempotencyKey?.trim() ||
      idempotencyKeyHeader?.trim() ||
      `file-${connector.id}-${payloadSha256.slice(0, 32)}`;

    // Fast idempotent replay check
    const existingExec = await this.tenancy.runInTenant(tenant, (tx) =>
      tx.db.syncExecution.findUnique({
        where: {
          municipalityId_idempotencyKey: {
            municipalityId: tx.tenantId,
            idempotencyKey: effectiveIdempotencyKey,
          },
        },
      }),
    );
    if (existingExec) {
      return {
        executionId: existingExec.id,
        connectorId: connector.id,
        status: existingExec.status,
        idempotentReplay: true,
        recordsReceived: existingExec.recordsReceived,
        recordsStored: existingExec.recordsStored,
        batchesProcessed: existingExec.batchesProcessed,
        payloadSha256,
        schemaHash: existingExec.schemaHash,
        schemaDriftDetected: existingExec.schemaDriftDetected,
        bronzeObjectKeys: existingExec.bronzeObjectKeys,
      };
    }

    // Stream-parse using SDK connector
    const activeConfig = connector.configurations[0];
    const baseCfg =
      activeConfig?.configJson &&
      typeof activeConfig.configJson === 'object' &&
      !Array.isArray(activeConfig.configJson)
        ? { ...(activeConfig.configJson as Record<string, unknown>) }
        : {};

    const batches: SourceRecordBatch[] = [];
    const sdkCtx = {
      tenantId: tenant.tenantId,
      municipalityCode: tenant.demarcationCode,
      connectorId: connector.id,
      connectorCode: connector.code,
      sourceSystemCode: connector.sourceSystem.code,
      correlationId,
      secrets: this.secretResolver,
      http: new SsrfSafeHttpClient({ connectorKey: connector.id, allowedHosts: [] }),
    };

    try {
      if (body.format === 'csv') {
        const cfg = {
          delimiter: ',',
          quote: '"',
          hasHeader: true,
          trim: true,
          skipEmptyLines: true,
          batchSize: 500,
          idField: 'id',
          entityType: connector.targetEntity,
          isSynthetic: connector.isSynthetic,
          ...baseCfg,
          content: body.content,
        };
        for await (const b of this.csvConnector.fetchRecords({ ...sdkCtx, config: cfg })) {
          batches.push(b);
        }
      } else {
        const cfg = {
          format: body.format === 'ndjson' ? ('ndjson' as const) : ('json' as const),
          batchSize: 500,
          idField: 'id',
          entityType: connector.targetEntity,
          isSynthetic: connector.isSynthetic,
          ...baseCfg,
          content: body.content,
        };
        for await (const b of this.jsonConnector.fetchRecords({ ...sdkCtx, config: cfg })) {
          batches.push(b);
        }
      }
    } catch (err) {
      if (err instanceof ConnectorError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      throw err;
    }

    // Store gzipped raw original file in per-tenant Bronze S3 storage
    const safeFilename = sanitiseKeySegment(body.filename);
    const runTag = randomUUID().slice(0, 8);
    const rawRelKey = `connect/${sanitiseKeySegment(connector.code)}/files/${payloadSha256.slice(0, 16)}-${runTag}-${safeFilename}.gz`;
    await this.storage.ensureBucket();
    const rawReceipt = await this.storage.putBytes(
      tenant.tenantId,
      'bronze',
      rawRelKey,
      gzipSync(payloadBytes),
      'application/gzip',
    );

    const totalRecords = batches.reduce((acc, b) => acc + b.records.length, 0);
    const latestSchemaHash = batches.at(-1)?.schemaHash ?? null;
    const previousSchemaHash = connector.checkpoint?.lastSchemaHash ?? null;
    const schemaDriftDetected =
      previousSchemaHash !== null && latestSchemaHash !== null && previousSchemaHash !== latestSchemaHash;
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));

    const persisted = await this.tenancy.runInTenant(tenant, async (tx) => {
      const { execution, alreadyExisted } = await this.syncRepo.createOrReturnIdempotent(tx, {
        connectorId: connector.id,
        triggerType: SyncTriggerType.file_upload,
        status: 'running',
        idempotencyKey: effectiveIdempotencyKey,
        correlationId,
        requestedBy: principal.subject,
        isSynthetic: connector.isSynthetic,
      });

      if (alreadyExisted) {
        return { execution, idempotentReplay: true };
      }

      const bronzeKeys = [rawReceipt.key];
      for (const batch of batches) {
        await this.syncRepo.recordIntegrationEventIdempotent(tx, {
          connectorId: connector.id,
          syncExecutionId: execution.id,
          eventType: `file.${body.format}`,
          externalDeliveryId: `file-${payloadSha256.slice(0, 24)}-b${batch.batchIndex}`,
          sourceSchemaHash: batch.schemaHash,
          payloadSha256: batch.checksumSha256,
          recordCount: batch.records.length,
          byteSize: BigInt(batch.byteSize),
          bronzeStorageKey: rawReceipt.key,
          processingStatus: IntegrationEventStatus.landed,
          isSynthetic: connector.isSynthetic,
        });
      }

      const completed = await this.syncRepo.markCompleted(tx, execution.id, {
        status: 'completed',
        durationMs,
        recordsReceived: totalRecords,
        recordsStored: totalRecords,
        recordsRejected: 0,
        batchesProcessed: batches.length,
        bytesReceived: BigInt(payloadBytes.byteLength),
        checkpointAfterJson: {
          filename: body.filename,
          payloadSha256,
          lastSchemaHash: latestSchemaHash,
        },
        bronzeObjectKeys: bronzeKeys,
        schemaHash: latestSchemaHash,
        schemaDriftDetected,
      });

      const now = new Date();
      await this.connectorRepo.upsertCheckpoint(tx, connector.id, {
        watermarkAt: now,
        lastSchemaHash: latestSchemaHash,
        lastBatchChecksum: payloadSha256,
      });

      await this.connectorRepo.updateHealthState(tx, {
        connectorId: connector.id,
        healthStatus: IntegrationHealthStatus.healthy,
        checkedAt: now,
        consecutiveFailures: 0,
        circuitState: CircuitBreakerState.closed,
        circuitOpenedAt: null,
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
        message: `Ingested ${body.format.toUpperCase()} file "${body.filename}" (${totalRecords} records in ${batches.length} batch(es)).`,
      });

      await this.outboxRepo.publish(tx, {
        topic: DomainEvent.DATA_INGESTED,
        payload: {
          eventVersion: 1,
          connectorId: connector.id,
          executionId: execution.id,
          format: body.format,
          bronzeStorageKey: rawReceipt.key,
          recordCount: totalRecords,
          schemaHash: latestSchemaHash,
          schemaDriftDetected,
          isSynthetic: connector.isSynthetic,
        },
        correlationId,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.file.ingest',
        objectType: 'SyncExecution',
        objectId: execution.id,
        diff: {
          connectorId: connector.id,
          format: body.format,
          filename: body.filename,
          recordsReceived: totalRecords,
          payloadSha256,
          schemaDriftDetected,
        },
        correlationId,
      });

      return { execution: completed ?? execution, idempotentReplay: false };
    });

    recordConnectSync({
      connectorType: connector.connectorType,
      triggerType: 'file_upload',
      outcome: 'completed',
      recordsReceived: totalRecords,
      recordsRejected: 0,
      durationMs,
    });

    return {
      executionId: persisted.execution.id,
      connectorId: connector.id,
      status: persisted.execution.status,
      idempotentReplay: persisted.idempotentReplay,
      recordsReceived: persisted.execution.recordsReceived,
      recordsStored: persisted.execution.recordsStored,
      batchesProcessed: persisted.execution.batchesProcessed,
      payloadSha256,
      schemaHash: persisted.execution.schemaHash,
      schemaDriftDetected: persisted.execution.schemaDriftDetected,
      bronzeObjectKeys: persisted.execution.bronzeObjectKeys,
    };
  }
}
