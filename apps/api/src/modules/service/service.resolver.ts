import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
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
import { ServiceDeliveryService } from './service.service.js';
import {
  ImportSyntheticServiceBaselineInput,
  ServiceCategoriesArgs,
  ServiceCategoryType,
  ServiceOverviewType,
  ServiceRequestIntelligenceArgs,
  ServiceRequestIntelligenceReportType,
  ServiceRequestRecordConnection,
  ServiceRequestRecordType,
  ServiceRequestsArgs,
  ServiceRoutingConfigsArgs,
  ServiceRoutingConfigType,
  ServiceStandardsArgs,
  ServiceStandardType,
  ServiceSyntheticImportResultType,
  UpsertServiceCategoryInput,
  UpsertServiceRoutingConfigInput,
  UpsertServiceStandardInput,
} from './service.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4B — M360 Service Delivery Assurance (Sprint 4).
 * Requires an active tenant, an active `service` product licence + granular feature entitlement,
 * and CASL `@CheckPolicies(...)` authorisation (ADR-0021, ADR-0024).
 */
@RequireTenant()
@RequireModule('service')
@Resolver()
export class ServiceResolver {
  constructor(private readonly service: ServiceDeliveryService) {}

  @RequireFeature('service.catalogue_routing')
  @CheckPolicies((ability) => ability.can('read', 'ServiceCategory'))
  @Query(() => ServiceOverviewType, {
    description:
      'Returns M360 Service catalogue, standards, routing, backlog, and service request intelligence summary KPIs.',
  })
  serviceOverview(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('asOf', { type: () => String, nullable: true }) asOf?: string | null,
  ): Promise<ServiceOverviewType> {
    return this.service.getOverview(tenant, ability, asOf);
  }

  @RequireFeature('service.catalogue_routing')
  @CheckPolicies((ability) => ability.can('read', 'ServiceCategory'))
  @Query(() => [ServiceCategoryType], {
    description: 'Lists configurable municipal service categories and subcategories.',
  })
  serviceCategories(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceCategoriesArgs,
  ): Promise<ServiceCategoryType[]> {
    return this.service.listCategories(tenant, ability, args);
  }

  @RequireFeature('service.catalogue_routing')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => ServiceCategoryType, {
    description: 'Creates or updates a municipal service category or subcategory (idempotent).',
  })
  upsertServiceCategory(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertServiceCategoryInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceCategoryType> {
    return this.service.upsertCategory(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceStandard'))
  @Query(() => [ServiceStandardType], {
    description:
      'Lists versioned, effective-dated municipal service standards (explicitly labelling demonstration vs council-approved targets).',
  })
  serviceStandards(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceStandardsArgs,
  ): Promise<ServiceStandardType[]> {
    return this.service.listStandards(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => ServiceStandardType, {
    description:
      'Creates or updates a versioned municipal service standard (non-overlapping active effective dates enforced in DB).',
  })
  upsertServiceStandard(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertServiceStandardInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceStandardType> {
    return this.service.upsertStandard(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('service.catalogue_routing')
  @CheckPolicies((ability) => ability.can('read', 'ServiceCategory'))
  @Query(() => [ServiceRoutingConfigType], {
    description: 'Lists configurable departmental and geographic (ward/region) service routing rules.',
  })
  serviceRoutingConfigs(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceRoutingConfigsArgs,
  ): Promise<ServiceRoutingConfigType[]> {
    return this.service.listRoutingConfigs(tenant, ability, args);
  }

  @RequireFeature('service.catalogue_routing')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => ServiceRoutingConfigType, {
    description:
      'Creates or updates a departmental/ward service request routing configuration rule (idempotent).',
  })
  upsertServiceRoutingConfig(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertServiceRoutingConfigInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceRoutingConfigType> {
    return this.service.upsertRoutingConfig(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => ServiceRequestRecordConnection, {
    description:
      'Lists canonical municipal service requests ingested via M360 Connect (bounded cursor connection; read-only assurance).',
    complexity: connectionComplexity,
  })
  serviceRequests(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceRequestsArgs,
  ): Promise<Connection<ServiceRequestRecordType>> {
    return this.service.listServiceRequests(tenant, ability, args);
  }

  @RequireFeature('service.duplicate_detection')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => ServiceRequestIntelligenceReportType, {
    description:
      'Evaluates read-only Service Request Intelligence (incorrect routing, spatial duplicate clusters vs legitimate repeat complaints, stale requests, overdue and reopened incidents).',
  })
  serviceRequestIntelligence(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceRequestIntelligenceArgs,
  ): Promise<ServiceRequestIntelligenceReportType> {
    return this.service.getServiceRequestIntelligence(tenant, ability, args);
  }

  @RequireFeature('service.catalogue_routing')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => ServiceSyntheticImportResultType, {
    description:
      'Idempotently imports a deterministic synthetic M360 Service Sprint 4 baseline (blocked in production / non-demo tenants per AGENTS.md C7).',
  })
  importSyntheticServiceBaseline(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticServiceBaselineInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceSyntheticImportResultType> {
    return this.service.importSyntheticBaseline(tenant, principal, ability, input, correlationId);
  }
}
