import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { ConnectorService } from './connector.service.js';
import {
  ConnectorConnection,
  ConnectorRecordType,
  ConnectorsArgs,
  ConnectorTestResultType,
  IntegrationEventConnection,
  IntegrationEventsArgs,
  IntegrationHealthArgs,
  IntegrationHealthOverviewType,
  RegisterConnectorInput,
  RegisterSourceSystemInput,
  SourceSystemConnection,
  SourceSystemsArgs,
  SourceSystemType,
  StartSynchronizationInput,
  SyncExecutionConnection,
  SyncExecutionsArgs,
  SyncExecutionType,
  UpdateConnectorConfigurationInput,
  UpdateSourceSystemInput,
  type IntegrationEventType,
} from './connect.types.js';
import { SourceSystemService } from './source-system.service.js';

/**
 * Thin GraphQL presentation resolver for M360 Connect (Phase 3 Sprint 1).
 * Every operation requires an active municipal tenant, active `connect` product & feature
 * entitlements, and CASL `@CheckPolicies(...)` authorisation (ADR-0021, ADR-0023).
 */
@RequireTenant()
@RequireModule('connect')
@Resolver()
export class ConnectResolver {
  constructor(
    private readonly sourceSystemsService: SourceSystemService,
    private readonly connectorsService: ConnectorService,
  ) {}

  // -------------------------------------------------------------------------
  // Source System Registry
  // -------------------------------------------------------------------------

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => SourceSystemConnection, {
    description:
      'Lists registered municipal source systems for the active tenant (Layer-3 source_system scoped).',
    complexity: connectionComplexity,
  })
  sourceSystems(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SourceSystemsArgs,
  ): Promise<Connection<SourceSystemType>> {
    return this.sourceSystemsService.list(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => SourceSystemType, {
    nullable: true,
    description: 'Returns a single municipal source system by ID within the active tenant.',
  })
  sourceSystem(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<SourceSystemType | null> {
    return this.sourceSystemsService.findById(tenant, ability, id);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('create', 'SourceSystem'))
  @Mutation(() => SourceSystemType, {
    description: 'Registers a read-only municipal source system (supports Idempotency-Key).',
  })
  registerSourceSystem(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => RegisterSourceSystemInput }) input: RegisterSourceSystemInput,
  ): Promise<SourceSystemType> {
    return this.sourceSystemsService.register(
      tenant,
      principal,
      ability,
      input,
      correlationId,
      idempotencyKey,
    );
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('update', 'SourceSystem'))
  @Mutation(() => SourceSystemType, {
    description: 'Updates a municipal source system with optimistic concurrency enforcement.',
  })
  updateSourceSystem(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UpdateSourceSystemInput }) input: UpdateSourceSystemInput,
  ): Promise<SourceSystemType> {
    return this.sourceSystemsService.update(tenant, principal, ability, input, correlationId);
  }

  // -------------------------------------------------------------------------
  // Connector Management & Configuration
  // -------------------------------------------------------------------------

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'Connector'))
  @Query(() => ConnectorConnection, {
    description:
      'Lists configured connectors with versioned configuration & secret references (never raw secrets).',
    complexity: connectionComplexity,
  })
  connectors(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ConnectorsArgs,
  ): Promise<Connection<ConnectorRecordType>> {
    return this.connectorsService.list(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'Connector'))
  @Query(() => ConnectorRecordType, {
    nullable: true,
    description: 'Returns a single connector with its active configuration, schedule, and checkpoint.',
  })
  connector(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<ConnectorRecordType | null> {
    return this.connectorsService.findById(tenant, ability, id);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('create', 'Connector'))
  @Mutation(() => ConnectorRecordType, {
    description:
      'Registers a connector with SDK-validated initial configuration and optional secret reference.',
  })
  registerConnector(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => RegisterConnectorInput }) input: RegisterConnectorInput,
  ): Promise<ConnectorRecordType> {
    return this.connectorsService.register(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('update', 'Connector'))
  @Mutation(() => ConnectorRecordType, {
    description:
      'Creates a new versioned connector configuration and optionally rotates credential reference or schedule.',
  })
  updateConnectorConfiguration(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UpdateConnectorConfigurationInput })
    input: UpdateConnectorConfigurationInput,
  ): Promise<ConnectorRecordType> {
    return this.connectorsService.updateConfiguration(tenant, principal, ability, input, correlationId);
  }

  // -------------------------------------------------------------------------
  // Connection Testing, Synchronisation Control & Integration Health
  // -------------------------------------------------------------------------

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => ConnectorTestResultType, {
    description:
      'Tests connector configuration & connectivity, recording an IntegrationHealthCheck snapshot.',
  })
  testConnector(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('connectorId', { type: () => ID }) connectorId: string,
  ): Promise<ConnectorTestResultType> {
    return this.connectorsService.testConnector(tenant, principal, ability, connectorId, correlationId);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => SyncExecutionType, {
    description: 'Starts an idempotent, outbox-backed connector synchronisation run.',
  })
  startSynchronization(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => StartSynchronizationInput }) input: StartSynchronizationInput,
  ): Promise<SyncExecutionType> {
    return this.connectorsService.startSynchronization(
      tenant,
      principal,
      ability,
      input,
      correlationId,
      idempotencyKey,
    );
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('update', 'Connector'))
  @Mutation(() => ConnectorRecordType, {
    description: 'Pauses a connector and disables its scheduled synchronisation.',
  })
  pauseSynchronization(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('connectorId', { type: () => ID }) connectorId: string,
  ): Promise<ConnectorRecordType> {
    return this.connectorsService.pauseSynchronization(
      tenant,
      principal,
      ability,
      connectorId,
      correlationId,
    );
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('update', 'Connector'))
  @Mutation(() => ConnectorRecordType, {
    description: 'Resumes a paused connector back to active/simulated operational state.',
  })
  resumeSynchronization(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('connectorId', { type: () => ID }) connectorId: string,
  ): Promise<ConnectorRecordType> {
    return this.connectorsService.resumeSynchronization(
      tenant,
      principal,
      ability,
      connectorId,
      correlationId,
    );
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('replay', 'SyncExecution'))
  @Mutation(() => SyncExecutionType, {
    description: 'Performs an audited, idempotent replay of a previous synchronisation execution.',
  })
  retrySynchronization(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('executionId', { type: () => ID }) executionId: string,
  ): Promise<SyncExecutionType> {
    return this.connectorsService.retrySynchronization(
      tenant,
      principal,
      ability,
      executionId,
      correlationId,
      idempotencyKey,
    );
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => IntegrationHealthOverviewType, {
    description: 'Aggregated integration health overview and per-connector freshness/circuit snapshots.',
  })
  integrationHealth(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IntegrationHealthArgs,
  ): Promise<IntegrationHealthOverviewType> {
    return this.connectorsService.getIntegrationHealth(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'SyncExecution'))
  @Query(() => SyncExecutionConnection, {
    description: 'Cursor-paginated connector synchronisation execution history.',
    complexity: connectionComplexity,
  })
  syncExecutions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SyncExecutionsArgs,
  ): Promise<Connection<SyncExecutionType>> {
    return this.connectorsService.listSyncExecutions(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'SyncExecution'))
  @Query(() => IntegrationEventConnection, {
    description: 'Cursor-paginated immutable Bronze integration events & webhook delivery manifests.',
    complexity: connectionComplexity,
  })
  integrationEvents(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IntegrationEventsArgs,
  ): Promise<Connection<IntegrationEventType>> {
    return this.connectorsService.listIntegrationEvents(tenant, ability, args);
  }
}
