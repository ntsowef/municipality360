import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  CircuitBreakerState,
  computeRequestHash,
  ConnectorRepository,
  ConnectorStatus,
  IdempotencyRepository,
  IntegrationHealthRepository,
  IntegrationHealthStatus,
  OptimisticConcurrencyError,
  OutboxRepository,
  Prisma,
  SourceSystemRepository,
  SyncExecutionRepository,
  SyncMode,
  SyncTriggerType,
  type ConnectorWithRelations,
  type IntegrationEvent,
  type SyncExecution,
  type TenantPrisma,
} from '@m360/database';
import {
  canonicalStableJson,
  computeSha256Hex,
  createDefaultConnectorRegistry,
  EnvSecretResolver,
  SsrfSafeHttpClient,
  validateSecretReference,
  type ConnectorContext,
  type ConnectorType as SdkConnectorType,
} from '@m360/integration-sdk';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectHealthCheck, withSpan } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { EntitlementService } from '../tenancy/entitlement.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ConnectorRecordType,
  ConnectorsArgs,
  ConnectorTestResultType,
  IntegrationEventsArgs,
  IntegrationEventType,
  IntegrationHealthArgs,
  IntegrationHealthOverviewType,
  RegisterConnectorInput,
  StartSynchronizationInput,
  SyncExecutionsArgs,
  SyncExecutionType,
  UpdateConnectorConfigurationInput,
} from './connect.types.js';

const FORBIDDEN_CONFIG_KEYS = new Set([
  'password',
  'secret',
  'apikey',
  'api_key',
  'accesstoken',
  'access_token',
  'clientsecret',
  'client_secret',
  'privatekey',
  'private_key',
  'authorization',
]);

function assertNoInlineSecretsInConfig(obj: unknown, path = '$'): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      assertNoInlineSecretsInConfig(item, `${path}[${idx}]`);
    });
    return;
  }
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    const lowerKey = key.toLowerCase();
    if (FORBIDDEN_CONFIG_KEYS.has(lowerKey)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Raw credential field "${path}.${key}" is forbidden in connector configJson. Use ConnectorCredentialReference.secretRef instead.`,
      );
    }
    if (typeof val === 'string' && /-----BEGIN|Bearer\s+[A-Za-z0-9._-]{10,}/i.test(val)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Inline secret or private key detected at "${path}.${key}". Store credentials in the secrets manager and pass secretRef.`,
      );
    }
    if (val && typeof val === 'object') {
      assertNoInlineSecretsInConfig(val, `${path}.${key}`);
    }
  }
}

function mapConnector(row: ConnectorWithRelations): ConnectorRecordType {
  const activeConfig = row.configurations[0] ?? null;
  const activeCred = row.credentialRefs[0] ?? null;
  return {
    id: row.id,
    sourceSystemId: row.sourceSystemId,
    sourceSystemCode: row.sourceSystem.code,
    sourceSystemName: row.sourceSystem.name,
    code: row.code,
    name: row.name,
    connectorType: row.connectorType,
    status: row.status,
    dataFormat: row.dataFormat,
    targetEntity: row.targetEntity,
    expectedFreshnessMinutes: row.expectedFreshnessMinutes,
    readOnly: row.readOnly,
    lastSyncedAt: row.lastSyncedAt,
    lastSuccessfulSyncAt: row.lastSuccessfulSyncAt,
    lastHealthCheckAt: row.lastHealthCheckAt,
    lastHealthStatus: row.lastHealthStatus,
    consecutiveFailures: row.consecutiveFailures,
    circuitState: row.circuitState,
    circuitOpenedAt: row.circuitOpenedAt,
    isSynthetic: row.isSynthetic,
    version: row.version,
    activeConfiguration: activeConfig
      ? {
          id: activeConfig.id,
          version: activeConfig.version,
          configJson: activeConfig.configJson,
          configSha256: activeConfig.configSha256,
          allowedHosts: activeConfig.allowedHosts,
          timeoutMs: activeConfig.timeoutMs,
          maxRetries: activeConfig.maxRetries,
          backoffBaseMs: activeConfig.backoffBaseMs,
          rateLimitPerMinute: activeConfig.rateLimitPerMinute,
          circuitBreakerThreshold: activeConfig.circuitBreakerThreshold,
          circuitBreakerCooldownMs: activeConfig.circuitBreakerCooldownMs,
          isActive: activeConfig.isActive,
          createdBy: activeConfig.createdBy,
          effectiveFrom: activeConfig.effectiveFrom,
          createdAt: activeConfig.createdAt,
        }
      : null,
    activeCredentialRef: activeCred
      ? {
          id: activeCred.id,
          authType: activeCred.authType,
          secretRef: activeCred.secretRef,
          headerName: activeCred.headerName,
          rotationPolicyDays: activeCred.rotationPolicyDays,
          lastRotatedAt: activeCred.lastRotatedAt,
          expiresAt: activeCred.expiresAt,
          isActive: activeCred.isActive,
        }
      : null,
    schedule: row.schedule
      ? {
          id: row.schedule.id,
          cronExpression: row.schedule.cronExpression,
          timezone: row.schedule.timezone,
          syncMode: row.schedule.syncMode,
          enabled: row.schedule.enabled,
          nextRunAt: row.schedule.nextRunAt,
          lastTriggeredAt: row.schedule.lastTriggeredAt,
          version: row.schedule.version,
        }
      : null,
    checkpoint: row.checkpoint
      ? {
          id: row.checkpoint.id,
          cursor: row.checkpoint.cursor,
          watermarkAt: row.checkpoint.watermarkAt,
          etag: row.checkpoint.etag,
          lastPage: row.checkpoint.lastPage,
          lastSchemaHash: row.checkpoint.lastSchemaHash,
          lastBatchChecksum: row.checkpoint.lastBatchChecksum,
          updatedAt: row.checkpoint.updatedAt,
        }
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapSyncExecution(row: SyncExecution): SyncExecutionType {
  return {
    id: row.id,
    connectorId: row.connectorId,
    triggerType: row.triggerType,
    status: row.status,
    idempotencyKey: row.idempotencyKey,
    correlationId: row.correlationId,
    requestedBy: row.requestedBy,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    durationMs: row.durationMs,
    recordsReceived: row.recordsReceived,
    recordsStored: row.recordsStored,
    recordsRejected: row.recordsRejected,
    batchesProcessed: row.batchesProcessed,
    bytesReceived: row.bytesReceived,
    bronzeObjectKeys: row.bronzeObjectKeys,
    schemaHash: row.schemaHash,
    schemaDriftDetected: row.schemaDriftDetected,
    errorCategory: row.errorCategory,
    errorSummary: row.errorSummary,
    attemptNumber: row.attemptNumber,
    replayedFromExecutionId: row.replayedFromExecutionId,
    isSynthetic: row.isSynthetic,
  };
}

export function mapIntegrationEvent(row: IntegrationEvent): IntegrationEventType {
  return {
    id: row.id,
    connectorId: row.connectorId,
    syncExecutionId: row.syncExecutionId,
    eventType: row.eventType,
    externalDeliveryId: row.externalDeliveryId,
    sourceSchemaHash: row.sourceSchemaHash,
    payloadSha256: row.payloadSha256,
    recordCount: row.recordCount,
    byteSize: row.byteSize,
    bronzeStorageKey: row.bronzeStorageKey,
    sourceEventAt: row.sourceEventAt,
    ingestedAt: row.ingestedAt,
    processingStatus: row.processingStatus,
    errorSummary: row.errorSummary,
    isSynthetic: row.isSynthetic,
  };
}

/**
 * Application service managing M360 Connect connectors, versioned configurations, credential
 * references, connection testing, outbox-driven synchronisation execution, replay, and health monitoring.
 */
@Injectable()
export class ConnectorService {
  private readonly repo = new ConnectorRepository();
  private readonly sourceSystemRepo = new SourceSystemRepository();
  private readonly syncRepo = new SyncExecutionRepository();
  private readonly healthRepo = new IntegrationHealthRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();
  private readonly registry = createDefaultConnectorRegistry();
  private readonly secretResolver = new EnvSecretResolver();

  constructor(
    private readonly tenancy: TenantContextService,
    private readonly entitlements: EntitlementService,
  ) {}

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ConnectorsArgs,
  ): Promise<Connection<ConnectorRecordType>> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    let afterCode: string | null = null;
    if (args.after) {
      const decoded = decodeCursor(args.after);
      if (!decoded) throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      afterCode = decoded;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.list(tx, {
        first: args.first,
        afterCode,
        sourceSystemId: args.sourceSystemId ?? null,
        connectorType: args.connectorType ?? null,
        status: args.status ?? null,
        sourceSystemScopeWhere,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.code),
      node: mapConnector(row),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async findById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<ConnectorRecordType | null> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');
    const row = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.findById(tx, id, sourceSystemScopeWhere),
    );
    return row ? mapConnector(row) : null;
  }

  async register(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RegisterConnectorInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<ConnectorRecordType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('create', 'Connector')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to register connectors.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'manage');

    assertNoInlineSecretsInConfig(input.configJson);

    if (input.credential) {
      const refCheck = validateSecretReference(input.credential.secretRef);
      if (!refCheck.valid) {
        throw m360Error(M360ErrorCode.BadUserInput, refCheck.reason ?? 'Invalid secretRef.');
      }
    }

    const allowedHosts = [
      ...new Set((input.allowedHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean)),
    ];
    await this.validateWithSdkIfInstalled(tenant, input.connectorType, input.code, {
      configJson: input.configJson,
      allowedHosts,
      timeoutMs: input.timeoutMs ?? 15_000,
      maxRetries: input.maxRetries ?? 3,
      backoffBaseMs: input.backoffBaseMs ?? 500,
      rateLimitPerMinute: input.rateLimitPerMinute ?? 120,
      circuitBreakerThreshold: input.circuitBreakerThreshold ?? 5,
      circuitBreakerCooldownMs: input.circuitBreakerCooldownMs ?? 60_000,
      credentialSecretRef: input.credential?.secretRef ?? null,
      credentialAuthType: input.credential?.authType ?? null,
      correlationId,
    });

    const configSha256 = computeSha256Hex(canonicalStableJson(input.configJson));
    const requestHash = computeRequestHash('registerConnector', input);

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const decision = await this.idempotencyRepo.begin<ConnectorRecordType>(
            tx,
            idempotencyKey,
            requestHash,
          );
          if (decision.kind === 'replay') return decision.response;
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              decision.reason === 'IN_PROGRESS'
                ? 'Idempotency-Key request in progress.'
                : 'Idempotency-Key conflict.',
            );
          }
        }

        const sourceSystem = await this.sourceSystemRepo.findById(
          tx,
          input.sourceSystemId,
          sourceSystemScopeWhere,
        );
        if (!sourceSystem) {
          throw m360Error(M360ErrorCode.BadUserInput, 'Referenced source system not found in this tenant.');
        }

        const isSynthetic = tenant.isDemo ? true : (input.isSynthetic ?? sourceSystem.isSynthetic);
        const created = await this.repo.createWithInitialConfig(tx, {
          sourceSystemId: sourceSystem.id,
          code: input.code.trim().toLowerCase(),
          name: input.name.trim(),
          connectorType: input.connectorType,
          status: input.status ?? (isSynthetic ? ConnectorStatus.simulated : ConnectorStatus.configured),
          dataFormat: input.dataFormat ?? 'json',
          targetEntity: input.targetEntity.trim(),
          expectedFreshnessMinutes: input.expectedFreshnessMinutes ?? 60,
          isSynthetic,
          configJson: input.configJson as TenantPrisma.InputJsonValue,
          configSha256,
          allowedHosts,
          timeoutMs: input.timeoutMs ?? 15_000,
          maxRetries: input.maxRetries ?? 3,
          backoffBaseMs: input.backoffBaseMs ?? 500,
          rateLimitPerMinute: input.rateLimitPerMinute ?? 120,
          circuitBreakerThreshold: input.circuitBreakerThreshold ?? 5,
          circuitBreakerCooldownMs: input.circuitBreakerCooldownMs ?? 60_000,
          createdBy: principal.subject,
          credential: input.credential
            ? {
                authType: input.credential.authType,
                secretRef: input.credential.secretRef.trim(),
                headerName: input.credential.headerName?.trim() ?? null,
                rotationPolicyDays: input.credential.rotationPolicyDays ?? null,
                expiresAt: input.credential.expiresAt ? new Date(input.credential.expiresAt) : null,
              }
            : null,
          schedule: input.schedule
            ? {
                cronExpression: input.schedule.cronExpression.trim(),
                timezone: input.schedule.timezone?.trim() ?? 'Africa/Johannesburg',
                syncMode: input.schedule.syncMode ?? SyncMode.incremental,
                enabled: input.schedule.enabled ?? false,
              }
            : null,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connector.register',
          objectType: 'Connector',
          objectId: created.id,
          diff: {
            code: created.code,
            connectorType: created.connectorType,
            sourceSystemId: created.sourceSystemId,
            configSha256,
            hasCredentialRef: Boolean(input.credential),
          },
          correlationId,
        });

        const mapped = mapConnector(created);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, mapped);
        }
        return mapped;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw m360Error(M360ErrorCode.Conflict, `Connector code "${input.code}" already exists.`);
      }
      throw err;
    }
  }

  async updateConfiguration(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateConnectorConfigurationInput,
    correlationId: string,
  ): Promise<ConnectorRecordType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('update', 'Connector')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update connector configurations.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'manage');

    if (input.configJson !== undefined) {
      assertNoInlineSecretsInConfig(input.configJson);
    }
    if (input.credential) {
      const refCheck = validateSecretReference(input.credential.secretRef);
      if (!refCheck.valid) {
        throw m360Error(M360ErrorCode.BadUserInput, refCheck.reason ?? 'Invalid secretRef.');
      }
    }

    const existing = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.findById(tx, input.connectorId, sourceSystemScopeWhere),
    );
    if (!existing) {
      throw m360Error(M360ErrorCode.NotFound, 'Connector not found.');
    }

    const prevConfig = existing.configurations[0];
    const nextAllowedHosts = input.allowedHosts
      ? [...new Set(input.allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean))]
      : (prevConfig?.allowedHosts ?? []);

    if (input.configJson !== undefined) {
      await this.validateWithSdkIfInstalled(tenant, existing.connectorType, existing.code, {
        configJson: input.configJson,
        allowedHosts: nextAllowedHosts,
        timeoutMs: input.timeoutMs ?? prevConfig?.timeoutMs ?? 15_000,
        maxRetries: input.maxRetries ?? prevConfig?.maxRetries ?? 3,
        backoffBaseMs: input.backoffBaseMs ?? prevConfig?.backoffBaseMs ?? 500,
        rateLimitPerMinute: input.rateLimitPerMinute ?? prevConfig?.rateLimitPerMinute ?? 120,
        circuitBreakerThreshold: input.circuitBreakerThreshold ?? prevConfig?.circuitBreakerThreshold ?? 5,
        circuitBreakerCooldownMs:
          input.circuitBreakerCooldownMs ?? prevConfig?.circuitBreakerCooldownMs ?? 60_000,
        credentialSecretRef: input.credential?.secretRef ?? existing.credentialRefs[0]?.secretRef ?? null,
        credentialAuthType: input.credential?.authType ?? existing.credentialRefs[0]?.authType ?? null,
        correlationId,
      });
    }

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const configSha256 =
          input.configJson !== undefined
            ? computeSha256Hex(canonicalStableJson(input.configJson))
            : undefined;

        const updated = await this.repo.updateConfiguration(tx, {
          connectorId: input.connectorId,
          expectedVersion: input.expectedVersion,
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.expectedFreshnessMinutes !== undefined
            ? { expectedFreshnessMinutes: input.expectedFreshnessMinutes }
            : {}),
          ...(input.configJson !== undefined && configSha256 !== undefined
            ? {
                configJson: input.configJson as TenantPrisma.InputJsonValue,
                configSha256,
              }
            : {}),
          ...(input.allowedHosts !== undefined ? { allowedHosts: nextAllowedHosts } : {}),
          ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
          ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
          ...(input.backoffBaseMs !== undefined ? { backoffBaseMs: input.backoffBaseMs } : {}),
          ...(input.rateLimitPerMinute !== undefined ? { rateLimitPerMinute: input.rateLimitPerMinute } : {}),
          ...(input.circuitBreakerThreshold !== undefined
            ? { circuitBreakerThreshold: input.circuitBreakerThreshold }
            : {}),
          ...(input.circuitBreakerCooldownMs !== undefined
            ? { circuitBreakerCooldownMs: input.circuitBreakerCooldownMs }
            : {}),
          updatedBy: principal.subject,
          credential: input.credential
            ? {
                authType: input.credential.authType,
                secretRef: input.credential.secretRef.trim(),
                headerName: input.credential.headerName?.trim() ?? null,
                rotationPolicyDays: input.credential.rotationPolicyDays ?? null,
                expiresAt: input.credential.expiresAt ? new Date(input.credential.expiresAt) : null,
              }
            : null,
          schedule: input.schedule
            ? {
                cronExpression: input.schedule.cronExpression.trim(),
                timezone: input.schedule.timezone?.trim() ?? 'Africa/Johannesburg',
                syncMode: input.schedule.syncMode ?? SyncMode.incremental,
                enabled: input.schedule.enabled ?? false,
              }
            : null,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connector.config.update',
          objectType: 'Connector',
          objectId: updated.id,
          diff: {
            expectedVersion: input.expectedVersion,
            newVersion: updated.version,
            configVersion: updated.configurations[0]?.version ?? null,
            configSha256: updated.configurations[0]?.configSha256 ?? null,
            credentialRotated: Boolean(input.credential),
          },
          correlationId,
        });

        return mapConnector(updated);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async testConnector(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    connectorId: string,
    correlationId: string,
  ): Promise<ConnectorTestResultType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.connector_health');
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to test connectors.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    const connector = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.findById(tx, connectorId, sourceSystemScopeWhere),
    );
    if (!connector) {
      throw m360Error(M360ErrorCode.NotFound, 'Connector not found.');
    }

    const activeConfig = connector.configurations[0];
    const activeCred = connector.credentialRefs[0];
    const allowLocalHttp =
      (tenant.isDemo || connector.isSynthetic) &&
      activeConfig?.allowedHosts.every((h) => h === '127.0.0.1' || h === 'localhost');

    return withSpan(
      'm360-api',
      'connect.test_connector',
      { 'm360.connector_type': connector.connectorType },
      async () => {
        let connected = false;
        let status: IntegrationHealthStatus = IntegrationHealthStatus.failing;
        let latencyMs = 0;
        let httpStatus: number | null = null;
        let message = 'Connector type is not installed in runtime SDK.';

        const sdkType = connector.connectorType;
        if (this.registry.has(sdkType)) {
          const sdkConnector = this.registry.get(sdkType);
          const rawConfig =
            activeConfig?.configJson &&
            typeof activeConfig.configJson === 'object' &&
            !Array.isArray(activeConfig.configJson)
              ? { ...(activeConfig.configJson as Record<string, unknown>) }
              : {};
          if (activeCred && !rawConfig['secretRef']) {
            rawConfig['secretRef'] = activeCred.secretRef;
          }
          if (activeCred && !rawConfig['authType']) {
            rawConfig['authType'] = activeCred.authType;
          }
          if (activeConfig && activeConfig.allowedHosts.length > 0 && !rawConfig['allowedHosts']) {
            rawConfig['allowedHosts'] = activeConfig.allowedHosts;
          }

          const http = new SsrfSafeHttpClient({
            connectorKey: connector.id,
            allowedHosts: activeConfig?.allowedHosts ?? [],
            timeoutMs: activeConfig?.timeoutMs ?? 15_000,
            maxRetries: 1,
            backoffBaseMs: activeConfig?.backoffBaseMs ?? 250,
            rateLimitPerMinute: activeConfig?.rateLimitPerMinute ?? 120,
            circuitBreakerThreshold: activeConfig?.circuitBreakerThreshold ?? 5,
            circuitBreakerCooldownMs: activeConfig?.circuitBreakerCooldownMs ?? 60_000,
            allowLocalHttpForTests: allowLocalHttp,
          });

          const ctx: ConnectorContext = {
            tenantId: tenant.tenantId,
            municipalityCode: tenant.demarcationCode,
            connectorId: connector.id,
            connectorCode: connector.code,
            sourceSystemCode: connector.sourceSystem.code,
            correlationId,
            config: rawConfig,
            secrets: this.secretResolver,
            http,
          };

          const result = await sdkConnector.testConnection(ctx);
          connected = result.connected;
          status =
            result.status === 'healthy'
              ? IntegrationHealthStatus.healthy
              : result.status === 'degraded'
                ? IntegrationHealthStatus.degraded
                : IntegrationHealthStatus.failing;
          latencyMs = result.latencyMs;
          httpStatus = result.httpStatus ?? null;
          message = result.message;
        }

        const checkedAt = new Date();
        const consecutiveFailures = connected ? 0 : connector.consecutiveFailures + 1;
        const threshold = activeConfig?.circuitBreakerThreshold ?? 5;
        const circuitState = connected
          ? CircuitBreakerState.closed
          : consecutiveFailures >= threshold
            ? CircuitBreakerState.open
            : connector.circuitState;

        const freshnessLagSeconds = connector.lastSuccessfulSyncAt
          ? Math.max(0, Math.floor((checkedAt.getTime() - connector.lastSuccessfulSyncAt.getTime()) / 1000))
          : null;

        await this.tenancy.runInTenant(tenant, async (tx) => {
          await this.healthRepo.recordCheck(tx, {
            connectorId: connector.id,
            status,
            latencyMs,
            httpStatus,
            circuitState,
            freshnessLagSeconds,
            consecutiveFailures,
            message,
          });
          await this.repo.updateHealthState(tx, {
            connectorId: connector.id,
            healthStatus: status,
            checkedAt,
            consecutiveFailures,
            circuitState,
            circuitOpenedAt: circuitState === CircuitBreakerState.open ? checkedAt : null,
          });
          await this.auditRepo.append(tx, {
            actor: principal.subject,
            action: 'connector.test',
            objectType: 'Connector',
            objectId: connector.id,
            diff: { connected, status, latencyMs, httpStatus, circuitState },
            correlationId,
          });
        });

        recordConnectHealthCheck({ connectorType: connector.connectorType, status, latencyMs });

        return {
          connectorId: connector.id,
          connectorCode: connector.code,
          connected,
          status,
          latencyMs,
          httpStatus,
          circuitState,
          message,
          checkedAt,
        };
      },
    );
  }

  async startSynchronization(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: StartSynchronizationInput,
    correlationId: string,
    idempotencyKeyHeader?: string,
  ): Promise<SyncExecutionType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to start synchronisations.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    const syncMode = input.syncMode ?? SyncMode.incremental;
    const effectiveIdempotencyKey =
      input.idempotencyKey?.trim() || idempotencyKeyHeader?.trim() || `sync-${randomUUID()}`;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      const connector = await this.repo.findById(tx, input.connectorId, sourceSystemScopeWhere);
      if (!connector) {
        throw m360Error(M360ErrorCode.NotFound, 'Connector not found.');
      }
      if (connector.status === ConnectorStatus.paused || connector.status === ConnectorStatus.disabled) {
        throw m360Error(
          M360ErrorCode.Conflict,
          `Connector "${connector.code}" is ${connector.status} and cannot start synchronisation.`,
        );
      }
      if (connector.connectorType === 'webhook') {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'Webhook connectors are push-based; send signed POST requests to /api/v1/connect/hooks/:tenantSlug/:connectorCode.',
        );
      }

      const { execution, alreadyExisted } = await this.syncRepo.createOrReturnIdempotent(tx, {
        connectorId: connector.id,
        triggerType: SyncTriggerType.manual,
        status: 'queued',
        idempotencyKey: effectiveIdempotencyKey,
        correlationId,
        requestedBy: principal.subject,
        checkpointBeforeJson: connector.checkpoint
          ? {
              cursor: connector.checkpoint.cursor,
              watermarkAt: connector.checkpoint.watermarkAt?.toISOString() ?? null,
              lastPage: connector.checkpoint.lastPage,
              lastSchemaHash: connector.checkpoint.lastSchemaHash,
            }
          : null,
        isSynthetic: connector.isSynthetic,
      });

      if (!alreadyExisted) {
        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.INTEGRATION_SYNC_REQUESTED,
          payload: {
            eventVersion: 1,
            connectorId: connector.id,
            executionId: execution.id,
            syncMode,
          },
          correlationId,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.sync.start',
          objectType: 'SyncExecution',
          objectId: execution.id,
          diff: {
            connectorId: connector.id,
            connectorCode: connector.code,
            syncMode,
            idempotencyKey: effectiveIdempotencyKey,
          },
          correlationId,
        });
      }

      return mapSyncExecution(execution);
    });
  }

  async pauseSynchronization(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    connectorId: string,
    correlationId: string,
  ): Promise<ConnectorRecordType> {
    return this.setConnectorStatus(
      tenant,
      principal,
      ability,
      connectorId,
      ConnectorStatus.paused,
      'connect.sync.pause',
      correlationId,
    );
  }

  async resumeSynchronization(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    connectorId: string,
    correlationId: string,
  ): Promise<ConnectorRecordType> {
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');
    const existing = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.findById(tx, connectorId, sourceSystemScopeWhere),
    );
    if (!existing) throw m360Error(M360ErrorCode.NotFound, 'Connector not found.');
    const targetStatus = existing.isSynthetic ? ConnectorStatus.simulated : ConnectorStatus.active;
    return this.setConnectorStatus(
      tenant,
      principal,
      ability,
      connectorId,
      targetStatus,
      'connect.sync.resume',
      correlationId,
    );
  }

  private async setConnectorStatus(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    connectorId: string,
    status: ConnectorStatus,
    auditAction: string,
    correlationId: string,
  ): Promise<ConnectorRecordType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('update', 'Connector')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to modify connector sync state.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    return this.tenancy.runInTenant(tenant, async (tx) => {
      const existing = await this.repo.findById(tx, connectorId, sourceSystemScopeWhere);
      if (!existing) throw m360Error(M360ErrorCode.NotFound, 'Connector not found.');
      const updated = await this.repo.setStatus(tx, connectorId, status);
      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: auditAction,
        objectType: 'Connector',
        objectId: connectorId,
        diff: { previousStatus: existing.status, newStatus: status },
        correlationId,
      });
      return mapConnector(updated);
    });
  }

  async retrySynchronization(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    executionId: string,
    correlationId: string,
    idempotencyKeyHeader?: string,
  ): Promise<SyncExecutionType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.ingestion_pipelines');
    if (!ability.can('replay', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to replay synchronisations.');
    }
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    return this.tenancy.runInTenant(tenant, async (tx) => {
      const original = await this.syncRepo.findById(tx, executionId, sourceSystemScopeWhere);
      if (!original) {
        throw m360Error(M360ErrorCode.NotFound, 'Sync execution not found.');
      }

      const replayKey =
        idempotencyKeyHeader?.trim() || `replay-${original.id}-a${original.attemptNumber + 1}`;
      const { execution, alreadyExisted } = await this.syncRepo.createOrReturnIdempotent(tx, {
        connectorId: original.connectorId,
        triggerType: SyncTriggerType.replay,
        status: 'queued',
        idempotencyKey: replayKey,
        correlationId,
        requestedBy: principal.subject,
        attemptNumber: original.attemptNumber + 1,
        replayedFromExecutionId: original.id,
        checkpointBeforeJson: original.checkpointBeforeJson,
        isSynthetic: original.isSynthetic,
      });

      if (!alreadyExisted) {
        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.INTEGRATION_SYNC_REQUESTED,
          payload: {
            eventVersion: 1,
            connectorId: original.connectorId,
            executionId: execution.id,
            syncMode: SyncMode.incremental,
          },
          correlationId,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.sync.retry',
          objectType: 'SyncExecution',
          objectId: execution.id,
          diff: { replayedFromExecutionId: original.id, attemptNumber: execution.attemptNumber },
          correlationId,
        });
      }

      return mapSyncExecution(execution);
    });
  }

  async listSyncExecutions(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: SyncExecutionsArgs,
  ): Promise<Connection<SyncExecutionType>> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    let afterStartedAt: Date | null = null;
    if (args.after) {
      const decoded = decodeCursor(args.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterStartedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.syncRepo.list(tx, {
        first: args.first,
        afterStartedAt,
        connectorId: args.connectorId ?? null,
        status: args.status ?? null,
        triggerType: args.triggerType ?? null,
        sourceSystemScopeWhere,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.startedAt.toISOString()),
      node: mapSyncExecution(row),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listIntegrationEvents(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IntegrationEventsArgs,
  ): Promise<Connection<IntegrationEventType>> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    let afterIngestedAt: Date | null = null;
    if (args.after) {
      const decoded = decodeCursor(args.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterIngestedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.syncRepo.listIntegrationEvents(tx, {
        first: args.first,
        afterIngestedAt,
        connectorId: args.connectorId ?? null,
        syncExecutionId: args.syncExecutionId ?? null,
        processingStatus: args.processingStatus ?? null,
        sourceSystemScopeWhere,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.ingestedAt.toISOString()),
      node: mapIntegrationEvent(row),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async getIntegrationHealth(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IntegrationHealthArgs,
  ): Promise<IntegrationHealthOverviewType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.connector_health');
    const sourceSystemScopeWhere = sourceSystemWhereForAbility(ability, 'read');

    return this.tenancy.runInTenant(tenant, (tx) =>
      this.healthRepo.getOverview(tx, {
        sourceSystemId: args.sourceSystemId ?? null,
        department: args.department ?? null,
        sourceSystemScopeWhere,
      }),
    );
  }

  private async validateWithSdkIfInstalled(
    tenant: ResolvedTenantContext,
    connectorType: string,
    connectorCode: string,
    opts: {
      configJson: Record<string, unknown>;
      allowedHosts: string[];
      timeoutMs: number;
      maxRetries: number;
      backoffBaseMs: number;
      rateLimitPerMinute: number;
      circuitBreakerThreshold: number;
      circuitBreakerCooldownMs: number;
      credentialSecretRef: string | null;
      credentialAuthType: string | null;
      correlationId: string;
    },
  ): Promise<void> {
    const sdkType = connectorType as SdkConnectorType;
    if (!this.registry.has(sdkType)) {
      return;
    }

    const mergedConfig: Record<string, unknown> = { ...opts.configJson };
    if (opts.credentialSecretRef && !mergedConfig['secretRef']) {
      mergedConfig['secretRef'] = opts.credentialSecretRef;
    }
    if (opts.credentialAuthType && !mergedConfig['authType']) {
      mergedConfig['authType'] = opts.credentialAuthType;
    }
    if (opts.allowedHosts.length > 0 && !mergedConfig['allowedHosts']) {
      mergedConfig['allowedHosts'] = opts.allowedHosts;
    }

    const allowLocalHttp =
      tenant.isDemo && opts.allowedHosts.every((h) => h === '127.0.0.1' || h === 'localhost');

    const http = new SsrfSafeHttpClient({
      connectorKey: connectorCode,
      allowedHosts: opts.allowedHosts,
      timeoutMs: opts.timeoutMs,
      maxRetries: opts.maxRetries,
      backoffBaseMs: opts.backoffBaseMs,
      rateLimitPerMinute: opts.rateLimitPerMinute,
      circuitBreakerThreshold: opts.circuitBreakerThreshold,
      circuitBreakerCooldownMs: opts.circuitBreakerCooldownMs,
      allowLocalHttpForTests: allowLocalHttp,
      // Skip live DNS lookup during static config validation so offline/unroutable validation checks URL/allowlist rules deterministically; live DNS rebinding check runs on testConnection/fetchRecords!
      dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
    });

    const sdkConnector = this.registry.get(sdkType);
    const result = await sdkConnector.validateConfiguration({
      tenantId: tenant.tenantId,
      municipalityCode: tenant.demarcationCode,
      connectorId: 'validation-preview',
      connectorCode,
      sourceSystemCode: 'validation-preview',
      correlationId: opts.correlationId,
      config: mergedConfig,
      secrets: this.secretResolver,
      http,
    });

    if (!result.valid) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Invalid ${connectorType} configuration: ${result.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
      );
    }
  }
}
