import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { CanonicalDataService } from './canonical-data.service.js';
import {
  ActivateMappingVersionInput,
  ActivateSchemaVersionInput,
  BronzeToSilverRunResultType,
  CanonicalAssetReferenceConnection,
  CanonicalAssetReferencesArgs,
  CanonicalAssetReferenceType,
  CanonicalServiceEventConnection,
  CanonicalServiceEventsArgs,
  CanonicalServiceEventType,
  CanonicalServiceRequestConnection,
  CanonicalServiceRequestsArgs,
  CanonicalServiceRequestType,
  CanonicalWorkOrderConnection,
  CanonicalWorkOrdersArgs,
  CanonicalWorkOrderType,
  CreateMappingDefinitionInput,
  CreateMappingVersionInput,
  CreateSchemaVersionInput,
  CreateSourceSchemaInput,
  CreateValidationRuleInput,
  DataQualitySummaryArgs,
  DataQualitySummaryType,
  DismissRejectedRecordInput,
  MappingDefinitionConnection,
  MappingDefinitionsArgs,
  MappingDefinitionType,
  MappingPreviewInput,
  MappingPreviewResultType,
  MappingVersionType,
  RejectedRecordConnection,
  RejectedRecordsArgs,
  RejectedRecordType,
  ReprocessRejectedRecordInput,
  ReprocessRejectedRecordResultType,
  RunBronzeToSilverTransformInput,
  SchemaVersionType,
  SourceSchemaConnection,
  SourceSchemasArgs,
  SourceSchemaType,
  ValidationResultConnection,
  ValidationResultsArgs,
  ValidationResultType,
  ValidationRuleConnection,
  ValidationRulesArgs,
  ValidationRuleType,
} from './connect-sprint2.types.js';
import { DataMappingService } from './data-mapping.service.js';
import { DataQualityService } from './data-quality.service.js';
import { SchemaRegistryService } from './schema-registry.service.js';

/**
 * Thin GraphQL presentation resolver for M360 Connect Phase 3 Sprint 2:
 * Schema Registry, Declarative Data Mapping & Preview, Canonical Silver Entities,
 * and 8-Dimension Data Quality & Rejected Record Reprocessing.
 *
 * Strictly delegates to application services (zero repository/Prisma imports).
 */
@RequireTenant()
@RequireModule('connect')
@Resolver()
export class ConnectSprint2Resolver {
  constructor(
    private readonly schemaRegistryService: SchemaRegistryService,
    private readonly dataMappingService: DataMappingService,
    private readonly canonicalDataService: CanonicalDataService,
    private readonly dataQualityService: DataQualityService,
  ) {}

  // -------------------------------------------------------------------------
  // Schema Registry
  // -------------------------------------------------------------------------

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => SourceSchemaConnection, {
    description: 'Lists versioned source schemas registered in the active municipal tenant.',
    complexity: connectionComplexity,
  })
  sourceSchemas(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SourceSchemasArgs,
  ): Promise<Connection<SourceSchemaType>> {
    return this.schemaRegistryService.listSourceSchemas(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => SourceSchemaType, {
    description: 'Creates a versioned source schema with initial schema definition v1.',
  })
  createSourceSchema(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateSourceSchemaInput }) input: CreateSourceSchemaInput,
  ): Promise<SourceSchemaType> {
    return this.schemaRegistryService.createSourceSchema(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => SchemaVersionType, {
    description: 'Creates a new draft schema version and evaluates compatibility against the active version.',
  })
  createSchemaVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateSchemaVersionInput }) input: CreateSchemaVersionInput,
  ): Promise<SchemaVersionType> {
    return this.schemaRegistryService.createSchemaVersion(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => SchemaVersionType, {
    description:
      'Activates a schema version after verifying compatibility (blocks breaking changes unless explicitly overridden).',
  })
  activateSchemaVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ActivateSchemaVersionInput }) input: ActivateSchemaVersionInput,
  ): Promise<SchemaVersionType> {
    return this.schemaRegistryService.activateSchemaVersion(tenant, principal, ability, input, correlationId);
  }

  // -------------------------------------------------------------------------
  // Declarative Data Mapping Engine
  // -------------------------------------------------------------------------

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => MappingDefinitionConnection, {
    description: 'Lists versioned declarative source-to-canonical mapping definitions.',
    complexity: connectionComplexity,
  })
  mappingDefinitions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: MappingDefinitionsArgs,
  ): Promise<Connection<MappingDefinitionType>> {
    return this.dataMappingService.listMappingDefinitions(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => MappingPreviewResultType, {
    description: 'Executes a side-effect-free declarative mapping preview against sample source records.',
  })
  mappingPreview(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => MappingPreviewInput }) input: MappingPreviewInput,
  ): Promise<MappingPreviewResultType> {
    return this.dataMappingService.previewMapping(tenant, ability, input);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => MappingDefinitionType, {
    description: 'Creates a declarative mapping definition and version 1 (bounded JSON grammar only).',
  })
  createMappingDefinition(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateMappingDefinitionInput }) input: CreateMappingDefinitionInput,
  ): Promise<MappingDefinitionType> {
    return this.dataMappingService.createMappingDefinition(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => MappingVersionType, {
    description: 'Creates a new draft mapping version for an existing mapping definition.',
  })
  createMappingVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateMappingVersionInput }) input: CreateMappingVersionInput,
  ): Promise<MappingVersionType> {
    return this.dataMappingService.createMappingVersion(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Mutation(() => MappingPreviewResultType, {
    description:
      'Tests a draft or saved declarative mapping configuration against sample records without mutating state.',
  })
  testMapping(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => MappingPreviewInput }) input: MappingPreviewInput,
  ): Promise<MappingPreviewResultType> {
    return this.dataMappingService.previewMapping(tenant, ability, input);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => MappingVersionType, {
    description: 'Approves and activates a validated declarative mapping version.',
  })
  activateMappingVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ActivateMappingVersionInput }) input: ActivateMappingVersionInput,
  ): Promise<MappingVersionType> {
    return this.dataMappingService.activateMappingVersion(tenant, principal, ability, input, correlationId);
  }

  // -------------------------------------------------------------------------
  // Canonical Silver Municipal Records
  // -------------------------------------------------------------------------

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => CanonicalServiceRequestConnection, {
    description: 'Lists validated Silver canonical municipal service requests.',
    complexity: connectionComplexity,
  })
  canonicalServiceRequests(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: CanonicalServiceRequestsArgs,
  ): Promise<Connection<CanonicalServiceRequestType>> {
    return this.canonicalDataService.listServiceRequests(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => CanonicalWorkOrderConnection, {
    description: 'Lists validated Silver canonical municipal work orders.',
    complexity: connectionComplexity,
  })
  canonicalWorkOrders(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: CanonicalWorkOrdersArgs,
  ): Promise<Connection<CanonicalWorkOrderType>> {
    return this.canonicalDataService.listWorkOrders(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => CanonicalAssetReferenceConnection, {
    description: 'Lists validated Silver canonical municipal asset references.',
    complexity: connectionComplexity,
  })
  canonicalAssetReferences(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: CanonicalAssetReferencesArgs,
  ): Promise<Connection<CanonicalAssetReferenceType>> {
    return this.canonicalDataService.listAssetReferences(tenant, ability, args);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('read', 'SourceSystem'))
  @Query(() => CanonicalServiceEventConnection, {
    description:
      'Lists immutable canonical service lifecycle events including out-of-order ignores and reopenings.',
    complexity: connectionComplexity,
  })
  canonicalServiceEvents(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: CanonicalServiceEventsArgs,
  ): Promise<Connection<CanonicalServiceEventType>> {
    return this.canonicalDataService.listServiceEvents(tenant, ability, args);
  }

  // -------------------------------------------------------------------------
  // Data Quality Engine & Rejected Records
  // -------------------------------------------------------------------------

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ValidationRuleConnection, {
    description: 'Lists configurable 8-dimension data quality validation rules for the active municipality.',
    complexity: connectionComplexity,
  })
  validationRules(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: ValidationRulesArgs,
  ): Promise<Connection<ValidationRuleType>> {
    return this.dataQualityService.listValidationRules(tenant, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => ValidationRuleType, {
    description: 'Creates a configurable declarative data quality validation rule with initial version v1.',
  })
  createValidationRule(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateValidationRuleInput }) input: CreateValidationRuleInput,
  ): Promise<ValidationRuleType> {
    return this.dataQualityService.createValidationRule(tenant, principal, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => DataQualitySummaryType, {
    description:
      'Aggregates 8-dimension data quality scores and classification counts (accuracy is null unless externally verified).',
  })
  dataQualitySummary(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: DataQualitySummaryArgs,
  ): Promise<DataQualitySummaryType> {
    return this.dataQualityService.getDataQualitySummary(tenant, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ValidationResultConnection, {
    description: 'Lists per-record data quality rule evaluation results with diagnostic evidence.',
    complexity: connectionComplexity,
  })
  validationResults(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: ValidationResultsArgs,
  ): Promise<Connection<ValidationResultType>> {
    return this.dataQualityService.listValidationResults(tenant, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => RejectedRecordConnection, {
    description:
      'Lists quarantined and rejected operational records awaiting authorised remediation or reprocessing.',
    complexity: connectionComplexity,
  })
  rejectedRecords(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RejectedRecordsArgs,
  ): Promise<Connection<RejectedRecordType>> {
    return this.dataQualityService.listRejectedRecords(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => ReprocessRejectedRecordResultType, {
    description:
      'Applies an authorised payload correction and reprocesses a quarantined/rejected record through mapping and DQ.',
  })
  reprocessRejectedRecord(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ReprocessRejectedRecordInput }) input: ReprocessRejectedRecordInput,
  ): Promise<ReprocessRejectedRecordResultType> {
    return this.dataQualityService.reprocessRejectedRecord(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => RejectedRecordType, {
    description: 'Dismisses a quarantined/rejected record with a mandatory audited rationale.',
  })
  dismissRejectedRecord(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => DismissRejectedRecordInput }) input: DismissRejectedRecordInput,
  ): Promise<RejectedRecordType> {
    return this.dataQualityService.dismissRejectedRecord(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => BronzeToSilverRunResultType, {
    description:
      'Queues a Bronze-to-Silver mapping, DQ validation, and canonical upsert run via the transactional outbox.',
  })
  runBronzeToSilverTransform(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RunBronzeToSilverTransformInput }) input: RunBronzeToSilverTransformInput,
  ): Promise<BronzeToSilverRunResultType> {
    return this.dataQualityService.requestBronzeToSilverTransform(
      tenant,
      principal,
      ability,
      input,
      correlationId,
    );
  }
}
