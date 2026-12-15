import type {
  IntegrationEvent,
  Prisma as TenantPrisma,
  SyncExecution,
} from '../generated/tenant-prisma/client.js';
import type {
  IntegrationEventStatus,
  SyncExecutionStatus,
  SyncTriggerType,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface CreateSyncExecutionData {
  connectorId: string;
  triggerType: SyncTriggerType;
  status?: SyncExecutionStatus;
  idempotencyKey: string;
  correlationId: string;
  requestedBy: string;
  attemptNumber?: number;
  replayedFromExecutionId?: string | null;
  checkpointBeforeJson?: TenantPrisma.InputJsonValue | null;
  isSynthetic?: boolean;
}

export interface CompleteSyncExecutionData {
  status: 'completed' | 'partial';
  durationMs: number;
  recordsReceived: number;
  recordsStored: number;
  recordsRejected: number;
  batchesProcessed: number;
  bytesReceived: bigint;
  checkpointAfterJson?: TenantPrisma.InputJsonValue | null;
  bronzeObjectKeys: string[];
  schemaHash?: string | null;
  schemaDriftDetected: boolean;
}

export interface FailSyncExecutionData {
  durationMs: number;
  errorCategory: string;
  errorSummary: string;
  recordsReceived?: number;
  recordsStored?: number;
  recordsRejected?: number;
  batchesProcessed?: number;
  bytesReceived?: bigint;
  bronzeObjectKeys?: string[];
}

export interface ListSyncExecutionsOptions {
  first: number;
  afterStartedAt?: Date | null;
  connectorId?: string | null;
  status?: SyncExecutionStatus | null;
  triggerType?: SyncTriggerType | null;
  sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
}

export interface RecordIntegrationEventData {
  connectorId: string;
  syncExecutionId?: string | null;
  eventType: string;
  externalDeliveryId: string;
  sourceSchemaHash?: string | null;
  payloadSha256: string;
  recordCount: number;
  byteSize: bigint;
  bronzeStorageKey: string;
  sourceEventAt?: Date | null;
  processingStatus?: IntegrationEventStatus;
  errorSummary?: string | null;
  isSynthetic?: boolean;
}

export interface ListIntegrationEventsOptions {
  first: number;
  afterIngestedAt?: Date | null;
  connectorId?: string | null;
  syncExecutionId?: string | null;
  processingStatus?: IntegrationEventStatus | null;
  sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
}

/**
 * Tenant-scoped repository for `tenant.sync_execution` and `tenant.integration_event`
 * with built-in idempotency and webhook/batch replay deduplication (forced RLS).
 */
export class SyncExecutionRepository {
  async createOrReturnIdempotent(
    tx: TenantTx,
    data: CreateSyncExecutionData,
  ): Promise<{ execution: SyncExecution; alreadyExisted: boolean }> {
    const existing = await tx.db.syncExecution.findUnique({
      where: {
        municipalityId_idempotencyKey: {
          municipalityId: tx.tenantId,
          idempotencyKey: data.idempotencyKey,
        },
      },
    });
    if (existing) {
      return { execution: existing, alreadyExisted: true };
    }

    const created = await tx.db.syncExecution.create({
      data: {
        municipalityId: tx.tenantId,
        connectorId: data.connectorId,
        triggerType: data.triggerType,
        status: data.status ?? 'queued',
        idempotencyKey: data.idempotencyKey,
        correlationId: data.correlationId,
        requestedBy: data.requestedBy,
        attemptNumber: data.attemptNumber ?? 1,
        replayedFromExecutionId: data.replayedFromExecutionId ?? null,
        ...(data.checkpointBeforeJson !== undefined && data.checkpointBeforeJson !== null
          ? { checkpointBeforeJson: data.checkpointBeforeJson }
          : {}),
        bronzeObjectKeys: [],
        isSynthetic: data.isSynthetic ?? false,
      },
    });
    return { execution: created, alreadyExisted: false };
  }

  async findById(
    tx: TenantTx,
    id: string,
    sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput,
  ): Promise<SyncExecution | null> {
    const andClauses: TenantPrisma.SyncExecutionWhereInput[] = [{ municipalityId: tx.tenantId }, { id }];
    if (sourceSystemScopeWhere) {
      andClauses.push({ connector: { sourceSystem: sourceSystemScopeWhere } });
    }
    return tx.db.syncExecution.findFirst({ where: { AND: andClauses } });
  }

  async list(
    tx: TenantTx,
    options: ListSyncExecutionsOptions,
  ): Promise<{ items: SyncExecution[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.SyncExecutionWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.connectorId) andClauses.push({ connectorId: options.connectorId });
    if (options.status) andClauses.push({ status: options.status });
    if (options.triggerType) andClauses.push({ triggerType: options.triggerType });
    if (options.afterStartedAt) andClauses.push({ startedAt: { lt: options.afterStartedAt } });
    if (options.sourceSystemScopeWhere) {
      andClauses.push({ connector: { sourceSystem: options.sourceSystemScopeWhere } });
    }

    const rows = await tx.db.syncExecution.findMany({
      where: { AND: andClauses },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async markRunning(
    tx: TenantTx,
    id: string,
    checkpointBeforeJson?: TenantPrisma.InputJsonValue | null,
  ): Promise<void> {
    await tx.db.syncExecution.updateMany({
      where: { municipalityId: tx.tenantId, id },
      data: {
        status: 'running',
        startedAt: new Date(),
        ...(checkpointBeforeJson !== undefined && checkpointBeforeJson !== null
          ? { checkpointBeforeJson }
          : {}),
      },
    });
  }

  async markCompleted(
    tx: TenantTx,
    id: string,
    data: CompleteSyncExecutionData,
  ): Promise<SyncExecution | null> {
    await tx.db.syncExecution.updateMany({
      where: { municipalityId: tx.tenantId, id },
      data: {
        status: data.status,
        finishedAt: new Date(),
        durationMs: Math.max(0, Math.round(data.durationMs)),
        recordsReceived: data.recordsReceived,
        recordsStored: data.recordsStored,
        recordsRejected: data.recordsRejected,
        batchesProcessed: data.batchesProcessed,
        bytesReceived: data.bytesReceived,
        ...(data.checkpointAfterJson !== undefined && data.checkpointAfterJson !== null
          ? { checkpointAfterJson: data.checkpointAfterJson }
          : {}),
        bronzeObjectKeys: data.bronzeObjectKeys,
        schemaHash: data.schemaHash ?? null,
        schemaDriftDetected: data.schemaDriftDetected,
        errorCategory: null,
        errorSummary: null,
      },
    });
    return this.findById(tx, id);
  }

  async markFailed(tx: TenantTx, id: string, data: FailSyncExecutionData): Promise<SyncExecution | null> {
    await tx.db.syncExecution.updateMany({
      where: { municipalityId: tx.tenantId, id },
      data: {
        status: 'failed',
        finishedAt: new Date(),
        durationMs: Math.max(0, Math.round(data.durationMs)),
        errorCategory: data.errorCategory.slice(0, 60),
        errorSummary: data.errorSummary.slice(0, 2000),
        ...(data.recordsReceived !== undefined ? { recordsReceived: data.recordsReceived } : {}),
        ...(data.recordsStored !== undefined ? { recordsStored: data.recordsStored } : {}),
        ...(data.recordsRejected !== undefined ? { recordsRejected: data.recordsRejected } : {}),
        ...(data.batchesProcessed !== undefined ? { batchesProcessed: data.batchesProcessed } : {}),
        ...(data.bytesReceived !== undefined ? { bytesReceived: data.bytesReceived } : {}),
        ...(data.bronzeObjectKeys !== undefined ? { bronzeObjectKeys: data.bronzeObjectKeys } : {}),
      },
    });
    return this.findById(tx, id);
  }

  /**
   * Records an immutable Bronze manifest / webhook delivery event idempotently.
   * Duplicate `(municipality_id, connector_id, external_delivery_id)` submissions return `duplicate: true`
   * without inserting a second row.
   */
  async recordIntegrationEventIdempotent(
    tx: TenantTx,
    data: RecordIntegrationEventData,
  ): Promise<{ event: IntegrationEvent; duplicate: boolean }> {
    const existing = await tx.db.integrationEvent.findUnique({
      where: {
        municipalityId_connectorId_externalDeliveryId: {
          municipalityId: tx.tenantId,
          connectorId: data.connectorId,
          externalDeliveryId: data.externalDeliveryId,
        },
      },
    });
    if (existing) {
      return { event: existing, duplicate: true };
    }

    const created = await tx.db.integrationEvent.create({
      data: {
        municipalityId: tx.tenantId,
        connectorId: data.connectorId,
        syncExecutionId: data.syncExecutionId ?? null,
        eventType: data.eventType,
        externalDeliveryId: data.externalDeliveryId,
        sourceSchemaHash: data.sourceSchemaHash ?? null,
        payloadSha256: data.payloadSha256,
        recordCount: data.recordCount,
        byteSize: data.byteSize,
        bronzeStorageKey: data.bronzeStorageKey,
        sourceEventAt: data.sourceEventAt ?? null,
        processingStatus: data.processingStatus ?? 'landed',
        errorSummary: data.errorSummary ?? null,
        isSynthetic: data.isSynthetic ?? false,
      },
    });
    return { event: created, duplicate: false };
  }

  async listIntegrationEvents(
    tx: TenantTx,
    options: ListIntegrationEventsOptions,
  ): Promise<{ items: IntegrationEvent[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.IntegrationEventWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.connectorId) andClauses.push({ connectorId: options.connectorId });
    if (options.syncExecutionId) andClauses.push({ syncExecutionId: options.syncExecutionId });
    if (options.processingStatus) andClauses.push({ processingStatus: options.processingStatus });
    if (options.afterIngestedAt) andClauses.push({ ingestedAt: { lt: options.afterIngestedAt } });
    if (options.sourceSystemScopeWhere) {
      andClauses.push({ connector: { sourceSystem: options.sourceSystemScopeWhere } });
    }

    const rows = await tx.db.integrationEvent.findMany({
      where: { AND: andClauses },
      orderBy: [{ ingestedAt: 'desc' }, { id: 'desc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findEventsForExecution(tx: TenantTx, syncExecutionId: string): Promise<IntegrationEvent[]> {
    return tx.db.integrationEvent.findMany({
      where: { municipalityId: tx.tenantId, syncExecutionId },
      orderBy: [{ ingestedAt: 'asc' }, { id: 'asc' }],
    });
  }

  async updateSilverLineage(
    tx: TenantTx,
    executionId: string,
    data: {
      schemaVersionId?: string | null;
      mappingVersionId?: string | null;
      schemaDriftDetected?: boolean;
      recordsStored?: number;
      recordsRejected?: number;
    },
  ): Promise<void> {
    await tx.db.syncExecution.updateMany({
      where: { municipalityId: tx.tenantId, id: executionId },
      data: {
        ...(data.schemaVersionId !== undefined ? { schemaVersionId: data.schemaVersionId } : {}),
        ...(data.mappingVersionId !== undefined ? { mappingVersionId: data.mappingVersionId } : {}),
        ...(data.schemaDriftDetected !== undefined ? { schemaDriftDetected: data.schemaDriftDetected } : {}),
        ...(data.recordsStored !== undefined ? { recordsStored: data.recordsStored } : {}),
        ...(data.recordsRejected !== undefined ? { recordsRejected: data.recordsRejected } : {}),
      },
    });
  }

  async markIntegrationEventProcessed(
    tx: TenantTx,
    eventId: string,
    data: {
      processingStatus: IntegrationEventStatus;
      schemaVersionId?: string | null;
      errorSummary?: string | null;
    },
  ): Promise<void> {
    await tx.db.integrationEvent.updateMany({
      where: { municipalityId: tx.tenantId, id: eventId },
      data: {
        processingStatus: data.processingStatus,
        ...(data.schemaVersionId !== undefined ? { schemaVersionId: data.schemaVersionId } : {}),
        ...(data.errorSummary !== undefined ? { errorSummary: data.errorSummary } : {}),
      },
    });
  }
}
