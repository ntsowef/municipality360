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
import { ServiceAssuranceService } from './service-assurance.service.js';
import {
  AcknowledgeServiceEscalationInput,
  CaptureServiceBacklogSnapshotInput,
  ImportSyntheticServiceWorkOrdersInput,
  RunServiceSlaAndEscalationPassInput,
  ServiceAssuranceTriggerResultType,
  ServiceBacklogSnapshotsArgs,
  ServiceBacklogSnapshotType,
  ServiceEscalationsArgs,
  ServiceEscalationSummaryType,
  ServiceSlaAndEscalationPassResultType,
  ServiceSlaClocksArgs,
  ServiceSlaClockSummaryType,
  ServiceSyntheticWorkOrdersImportResultType,
  ServiceWorkOrderReconciliationArgs,
  ServiceWorkOrderReconciliationReportType,
  ServiceWorkOrderRecordConnection,
  ServiceWorkOrderRecordType,
  ServiceWorkOrdersArgs,
  TriggerServiceAssuranceJobInput,
} from './service-sprint5.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4B — M360 Service Delivery Assurance (Sprint 5):
 * Work Order Reconciliation, Backlog Snapshots, SLA Monitoring & Multi-Level Escalations.
 */
@RequireTenant()
@RequireModule('service')
@Resolver()
export class ServiceSprint5Resolver {
  constructor(private readonly assurance: ServiceAssuranceService) {}

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => ServiceWorkOrderRecordConnection, {
    description:
      'Lists canonical municipal field work orders ingested via M360 Connect (bounded cursor connection).',
    complexity: connectionComplexity,
  })
  serviceWorkOrders(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceWorkOrdersArgs,
  ): Promise<Connection<ServiceWorkOrderRecordType>> {
    return this.assurance.listWorkOrders(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => ServiceWorkOrderReconciliationReportType, {
    description:
      'Evaluates read-only Service Request <-> Work Order reconciliation (missing/duplicate/stale/orphan WOs, status inconsistencies, missing completion evidence; separates legitimate multi-WO dispatches).',
  })
  serviceWorkOrderReconciliation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceWorkOrderReconciliationArgs,
  ): Promise<ServiceWorkOrderReconciliationReportType> {
    return this.assurance.getWorkOrderReconciliation(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServiceBacklogSnapshotType], {
    description:
      'Lists point-in-time municipal, per-category, and per-ward service delivery backlog snapshots.',
  })
  serviceBacklogSnapshots(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceBacklogSnapshotsArgs,
  ): Promise<ServiceBacklogSnapshotType[]> {
    return this.assurance.listBacklogSnapshots(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServiceSlaClockSummaryType], {
    description: 'Lists Phase 3 shared SLA clocks scoped strictly to the service_delivery category.',
  })
  serviceSlaClocks(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceSlaClocksArgs,
  ): Promise<ServiceSlaClockSummaryType[]> {
    return this.assurance.listSlaClocks(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServiceEscalationSummaryType], {
    description:
      'Lists Phase 3 multi-level escalations (including outage flood-suppressed advisories) for service_delivery SLAs.',
  })
  serviceEscalations(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceEscalationsArgs,
  ): Promise<ServiceEscalationSummaryType[]> {
    return this.assurance.listEscalations(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => [ServiceBacklogSnapshotType], {
    description:
      'Idempotently captures municipality-wide, per-category, and per-ward service backlog snapshots.',
  })
  captureServiceBacklogSnapshot(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CaptureServiceBacklogSnapshotInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceBacklogSnapshotType[]> {
    return this.assurance.captureBacklogSnapshot(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => ServiceSlaAndEscalationPassResultType, {
    description:
      'Enrolls open service requests onto Phase 3 SLA clocks, evaluates SA calendar/business-hour SLAs, and triggers flood-suppressed escalations.',
  })
  runServiceSlaAndEscalationPass(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RunServiceSlaAndEscalationPassInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceSlaAndEscalationPassResultType> {
    return this.assurance.runSlaAndEscalationPass(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => ServiceAssuranceTriggerResultType, {
    description:
      'Publishes a transactional outbox event triggering an asynchronous BullMQ service-assurance worker pass.',
  })
  triggerServiceAssuranceJob(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: TriggerServiceAssuranceJobInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceAssuranceTriggerResultType> {
    return this.assurance.triggerAssuranceJob(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => ServiceSyntheticWorkOrdersImportResultType, {
    description:
      'Idempotently imports deterministic synthetic CanonicalWorkOrder fixtures for Sprint 5 scenarios (blocked in production / non-demo tenants).',
  })
  importSyntheticServiceWorkOrders(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticServiceWorkOrdersInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceSyntheticWorkOrdersImportResultType> {
    return this.assurance.importSyntheticWorkOrders(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => ServiceEscalationSummaryType, {
    description: 'Acknowledges or resolves a service-delivery SLA escalation with an audited note.',
  })
  acknowledgeServiceEscalation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: AcknowledgeServiceEscalationInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceEscalationSummaryType> {
    return this.assurance.acknowledgeEscalation(tenant, principal, ability, input, correlationId);
  }
}
