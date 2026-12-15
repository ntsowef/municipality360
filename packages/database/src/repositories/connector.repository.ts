import type {
  Connector,
  ConnectorConfiguration,
  ConnectorCredentialReference,
  Prisma as TenantPrisma,
  SourceSystem,
  SyncCheckpoint,
  SyncSchedule,
} from '../generated/tenant-prisma/client.js';
import type {
  CircuitBreakerState,
  ConnectorAuthType,
  ConnectorStatus,
  ConnectorType,
  IntegrationHealthStatus,
  SyncMode,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export type ConnectorWithRelations = Connector & {
  sourceSystem: SourceSystem;
  configurations: ConnectorConfiguration[];
  credentialRefs: ConnectorCredentialReference[];
  schedule: SyncSchedule | null;
  checkpoint: SyncCheckpoint | null;
};

export interface ListConnectorsOptions {
  first: number;
  afterCode?: string | null;
  sourceSystemId?: string | null;
  connectorType?: ConnectorType | null;
  status?: ConnectorStatus | null;
  /** Optional Layer-3 CASL filter on parent SourceSystem. */
  sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
}

export interface CreateConnectorInput {
  sourceSystemId: string;
  code: string;
  name: string;
  connectorType: ConnectorType;
  status: ConnectorStatus;
  dataFormat: string;
  targetEntity: string;
  expectedFreshnessMinutes: number;
  isSynthetic?: boolean;
  configJson: TenantPrisma.InputJsonValue;
  configSha256: string;
  allowedHosts: string[];
  timeoutMs: number;
  maxRetries: number;
  backoffBaseMs: number;
  rateLimitPerMinute: number;
  circuitBreakerThreshold: number;
  circuitBreakerCooldownMs: number;
  createdBy: string;
  credential?: {
    authType: ConnectorAuthType;
    secretRef: string;
    headerName?: string | null;
    rotationPolicyDays?: number | null;
    expiresAt?: Date | null;
  } | null;
  schedule?: {
    cronExpression: string;
    timezone: string;
    syncMode: SyncMode;
    enabled: boolean;
  } | null;
}

export interface UpdateConnectorConfigurationData {
  connectorId: string;
  expectedVersion: number;
  name?: string;
  status?: ConnectorStatus;
  expectedFreshnessMinutes?: number;
  configJson?: TenantPrisma.InputJsonValue;
  configSha256?: string;
  allowedHosts?: string[];
  timeoutMs?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  rateLimitPerMinute?: number;
  circuitBreakerThreshold?: number;
  circuitBreakerCooldownMs?: number;
  updatedBy: string;
  credential?: {
    authType: ConnectorAuthType;
    secretRef: string;
    headerName?: string | null;
    rotationPolicyDays?: number | null;
    expiresAt?: Date | null;
  } | null;
  schedule?: {
    cronExpression: string;
    timezone: string;
    syncMode: SyncMode;
    enabled: boolean;
  } | null;
}

export interface UpdateConnectorHealthData {
  connectorId: string;
  healthStatus: IntegrationHealthStatus;
  checkedAt: Date;
  consecutiveFailures: number;
  circuitState: CircuitBreakerState;
  circuitOpenedAt?: Date | null;
  connectorStatus?: ConnectorStatus;
  lastSyncedAt?: Date;
  lastSuccessfulSyncAt?: Date;
}

export interface UpsertCheckpointData {
  cursor?: string | null;
  watermarkAt?: Date | null;
  etag?: string | null;
  lastPage?: number | null;
  lastSchemaHash?: string | null;
  lastBatchChecksum?: string | null;
  metadataJson?: TenantPrisma.InputJsonValue | null;
}

const CONNECTOR_INCLUDE = {
  sourceSystem: true,
  configurations: {
    where: { isActive: true },
    orderBy: { version: 'desc' as const },
    take: 5,
  },
  credentialRefs: {
    where: { isActive: true },
    orderBy: { createdAt: 'desc' as const },
    take: 3,
  },
  schedule: true,
  checkpoint: true,
} as const;

/**
 * Tenant-scoped repository for `tenant.connector`, versioned `connector_configuration`,
 * `connector_credential_ref`, `sync_schedule`, and `sync_checkpoint` (forced RLS).
 */
export class ConnectorRepository {
  async list(
    tx: TenantTx,
    options: ListConnectorsOptions,
  ): Promise<{ items: ConnectorWithRelations[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.ConnectorWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.sourceSystemId) andClauses.push({ sourceSystemId: options.sourceSystemId });
    if (options.connectorType) andClauses.push({ connectorType: options.connectorType });
    if (options.status) andClauses.push({ status: options.status });
    if (options.afterCode) andClauses.push({ code: { gt: options.afterCode } });
    if (options.sourceSystemScopeWhere) {
      andClauses.push({ sourceSystem: options.sourceSystemScopeWhere });
    }

    const rows = await tx.db.connector.findMany({
      where: { AND: andClauses },
      include: CONNECTOR_INCLUDE,
      orderBy: { code: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findById(
    tx: TenantTx,
    id: string,
    sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput,
  ): Promise<ConnectorWithRelations | null> {
    const andClauses: TenantPrisma.ConnectorWhereInput[] = [{ municipalityId: tx.tenantId }, { id }];
    if (sourceSystemScopeWhere) {
      andClauses.push({ sourceSystem: sourceSystemScopeWhere });
    }
    return tx.db.connector.findFirst({
      where: { AND: andClauses },
      include: CONNECTOR_INCLUDE,
    });
  }

  async findByCode(tx: TenantTx, code: string): Promise<ConnectorWithRelations | null> {
    return tx.db.connector.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
      include: CONNECTOR_INCLUDE,
    });
  }

  async createWithInitialConfig(tx: TenantTx, data: CreateConnectorInput): Promise<ConnectorWithRelations> {
    const created = await tx.db.connector.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSystemId: data.sourceSystemId,
        code: data.code,
        name: data.name,
        connectorType: data.connectorType,
        status: data.status,
        dataFormat: data.dataFormat,
        targetEntity: data.targetEntity,
        expectedFreshnessMinutes: data.expectedFreshnessMinutes,
        readOnly: true,
        isSynthetic: data.isSynthetic ?? false,
      },
    });

    await tx.db.connectorConfiguration.create({
      data: {
        municipalityId: tx.tenantId,
        connectorId: created.id,
        version: 1,
        configJson: data.configJson,
        configSha256: data.configSha256,
        allowedHosts: data.allowedHosts,
        timeoutMs: data.timeoutMs,
        maxRetries: data.maxRetries,
        backoffBaseMs: data.backoffBaseMs,
        rateLimitPerMinute: data.rateLimitPerMinute,
        circuitBreakerThreshold: data.circuitBreakerThreshold,
        circuitBreakerCooldownMs: data.circuitBreakerCooldownMs,
        isActive: true,
        createdBy: data.createdBy,
      },
    });

    if (data.credential) {
      await tx.db.connectorCredentialReference.create({
        data: {
          municipalityId: tx.tenantId,
          connectorId: created.id,
          authType: data.credential.authType,
          secretRef: data.credential.secretRef,
          headerName: data.credential.headerName ?? null,
          rotationPolicyDays: data.credential.rotationPolicyDays ?? null,
          expiresAt: data.credential.expiresAt ?? null,
          isActive: true,
          createdBy: data.createdBy,
        },
      });
    }

    if (data.schedule) {
      await tx.db.syncSchedule.create({
        data: {
          municipalityId: tx.tenantId,
          connectorId: created.id,
          cronExpression: data.schedule.cronExpression,
          timezone: data.schedule.timezone,
          syncMode: data.schedule.syncMode,
          enabled: data.schedule.enabled,
        },
      });
    }

    await tx.db.syncCheckpoint.create({
      data: {
        municipalityId: tx.tenantId,
        connectorId: created.id,
      },
    });

    const loaded = await this.findById(tx, created.id);
    if (!loaded) {
      throw new Error(`Connector ${created.id} could not be reloaded after creation.`);
    }
    return loaded;
  }

  async updateConfiguration(
    tx: TenantTx,
    data: UpdateConnectorConfigurationData,
  ): Promise<ConnectorWithRelations> {
    const res = await tx.db.connector.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: data.connectorId,
        version: data.expectedVersion,
      },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.expectedFreshnessMinutes !== undefined
          ? { expectedFreshnessMinutes: data.expectedFreshnessMinutes }
          : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Connector ${data.connectorId} was not found or version ${data.expectedVersion} is stale.`,
      );
    }

    if (data.configJson !== undefined && data.configSha256 !== undefined) {
      const latest = await tx.db.connectorConfiguration.findFirst({
        where: { municipalityId: tx.tenantId, connectorId: data.connectorId },
        orderBy: { version: 'desc' },
      });
      await tx.db.connectorConfiguration.updateMany({
        where: { municipalityId: tx.tenantId, connectorId: data.connectorId, isActive: true },
        data: { isActive: false },
      });
      await tx.db.connectorConfiguration.create({
        data: {
          municipalityId: tx.tenantId,
          connectorId: data.connectorId,
          version: (latest?.version ?? 0) + 1,
          configJson: data.configJson,
          configSha256: data.configSha256,
          allowedHosts: data.allowedHosts ?? latest?.allowedHosts ?? [],
          timeoutMs: data.timeoutMs ?? latest?.timeoutMs ?? 15_000,
          maxRetries: data.maxRetries ?? latest?.maxRetries ?? 3,
          backoffBaseMs: data.backoffBaseMs ?? latest?.backoffBaseMs ?? 500,
          rateLimitPerMinute: data.rateLimitPerMinute ?? latest?.rateLimitPerMinute ?? 120,
          circuitBreakerThreshold: data.circuitBreakerThreshold ?? latest?.circuitBreakerThreshold ?? 5,
          circuitBreakerCooldownMs:
            data.circuitBreakerCooldownMs ?? latest?.circuitBreakerCooldownMs ?? 60_000,
          isActive: true,
          createdBy: data.updatedBy,
        },
      });
    }

    if (data.credential) {
      await tx.db.connectorCredentialReference.updateMany({
        where: { municipalityId: tx.tenantId, connectorId: data.connectorId, isActive: true },
        data: { isActive: false },
      });
      await tx.db.connectorCredentialReference.create({
        data: {
          municipalityId: tx.tenantId,
          connectorId: data.connectorId,
          authType: data.credential.authType,
          secretRef: data.credential.secretRef,
          headerName: data.credential.headerName ?? null,
          rotationPolicyDays: data.credential.rotationPolicyDays ?? null,
          lastRotatedAt: new Date(),
          expiresAt: data.credential.expiresAt ?? null,
          isActive: true,
          createdBy: data.updatedBy,
        },
      });
    }

    if (data.schedule) {
      await tx.db.syncSchedule.upsert({
        where: { municipalityId_connectorId: { municipalityId: tx.tenantId, connectorId: data.connectorId } },
        create: {
          municipalityId: tx.tenantId,
          connectorId: data.connectorId,
          cronExpression: data.schedule.cronExpression,
          timezone: data.schedule.timezone,
          syncMode: data.schedule.syncMode,
          enabled: data.schedule.enabled,
        },
        update: {
          cronExpression: data.schedule.cronExpression,
          timezone: data.schedule.timezone,
          syncMode: data.schedule.syncMode,
          enabled: data.schedule.enabled,
          version: { increment: 1 },
        },
      });
    }

    const updated = await this.findById(tx, data.connectorId);
    if (!updated) {
      throw new OptimisticConcurrencyError(`Connector ${data.connectorId} disappeared after update.`);
    }
    return updated;
  }

  async setStatus(
    tx: TenantTx,
    connectorId: string,
    status: ConnectorStatus,
  ): Promise<ConnectorWithRelations> {
    const res = await tx.db.connector.updateMany({
      where: { municipalityId: tx.tenantId, id: connectorId },
      data: { status, version: { increment: 1 } },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(`Connector ${connectorId} not found.`);
    }
    if (status === 'paused' || status === 'disabled') {
      await tx.db.syncSchedule.updateMany({
        where: { municipalityId: tx.tenantId, connectorId },
        data: { enabled: false },
      });
    }
    const updated = await this.findById(tx, connectorId);
    if (!updated) throw new OptimisticConcurrencyError(`Connector ${connectorId} disappeared.`);
    return updated;
  }

  async updateHealthState(tx: TenantTx, data: UpdateConnectorHealthData): Promise<void> {
    await tx.db.connector.updateMany({
      where: { municipalityId: tx.tenantId, id: data.connectorId },
      data: {
        lastHealthStatus: data.healthStatus,
        lastHealthCheckAt: data.checkedAt,
        consecutiveFailures: data.consecutiveFailures,
        circuitState: data.circuitState,
        ...(data.circuitOpenedAt !== undefined ? { circuitOpenedAt: data.circuitOpenedAt } : {}),
        ...(data.connectorStatus !== undefined ? { status: data.connectorStatus } : {}),
        ...(data.lastSyncedAt !== undefined ? { lastSyncedAt: data.lastSyncedAt } : {}),
        ...(data.lastSuccessfulSyncAt !== undefined
          ? { lastSuccessfulSyncAt: data.lastSuccessfulSyncAt }
          : {}),
      },
    });
  }

  async upsertCheckpoint(
    tx: TenantTx,
    connectorId: string,
    data: UpsertCheckpointData,
  ): Promise<SyncCheckpoint> {
    return tx.db.syncCheckpoint.upsert({
      where: { municipalityId_connectorId: { municipalityId: tx.tenantId, connectorId } },
      create: {
        municipalityId: tx.tenantId,
        connectorId,
        cursor: data.cursor ?? null,
        watermarkAt: data.watermarkAt ?? null,
        etag: data.etag ?? null,
        lastPage: data.lastPage ?? null,
        lastSchemaHash: data.lastSchemaHash ?? null,
        lastBatchChecksum: data.lastBatchChecksum ?? null,
        ...(data.metadataJson !== undefined && data.metadataJson !== null
          ? { metadataJson: data.metadataJson }
          : {}),
      },
      update: {
        ...(data.cursor !== undefined ? { cursor: data.cursor } : {}),
        ...(data.watermarkAt !== undefined ? { watermarkAt: data.watermarkAt } : {}),
        ...(data.etag !== undefined ? { etag: data.etag } : {}),
        ...(data.lastPage !== undefined ? { lastPage: data.lastPage } : {}),
        ...(data.lastSchemaHash !== undefined ? { lastSchemaHash: data.lastSchemaHash } : {}),
        ...(data.lastBatchChecksum !== undefined ? { lastBatchChecksum: data.lastBatchChecksum } : {}),
        ...(data.metadataJson !== undefined && data.metadataJson !== null
          ? { metadataJson: data.metadataJson }
          : {}),
      },
    });
  }
}
