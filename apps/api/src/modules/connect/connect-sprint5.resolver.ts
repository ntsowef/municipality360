import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import {
  AcknowledgeEscalationInput,
  ConfigureEscalationPolicyInput,
  ConfigureSlaPolicyInput,
  CreateWorkflowDefinitionInput,
  EscalationConnection,
  EscalationHistoryArgs,
  EscalationPolicyType,
  EscalationRecordType,
  ExecuteWorkflowTransitionInput,
  PauseSlaClockInput,
  ResumeSlaClockInput,
  RunSlaMonitoringInput,
  SlaClockConnection,
  SlaClocksArgs,
  SlaClockType,
  SlaMonitoringTriggerResultType,
  SlaPoliciesArgs,
  SlaPolicyConnection,
  SlaPolicyType,
  StartWorkflowInstanceInput,
  WorkflowDefinitionConnection,
  WorkflowDefinitionsArgs,
  WorkflowDefinitionType,
  WorkflowInstanceConnection,
  WorkflowInstancesArgs,
  WorkflowInstanceType,
} from './connect-sprint5.types.js';
import { SlaEscalationService } from './sla-escalation.service.js';
import { WorkflowService } from './workflow.service.js';

/**
 * Thin GraphQL presentation resolver for M360 Connect Phase 3 Sprint 5:
 * Configurable Workflow Engine (version-pinned state machines, approval/evidence/SoD guards),
 * 3-Category SLA Management (SA public-holiday business hours, pause states, breaches),
 * and Multi-Level Escalations with Outage Flood Suppression.
 *
 * Strictly delegates to application services (zero repository/Prisma imports).
 */
@RequireTenant()
@RequireModule('connect')
@Resolver()
export class ConnectSprint5Resolver {
  constructor(
    private readonly workflowService: WorkflowService,
    private readonly slaEscalationService: SlaEscalationService,
  ) {}

  // -------------------------------------------------------------------------
  // Workflow Queries & Mutations
  // -------------------------------------------------------------------------

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => WorkflowDefinitionConnection, {
    description: 'Lists municipality-scoped versioned state-machine workflow definitions.',
    complexity: connectionComplexity,
  })
  workflowDefinitions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: WorkflowDefinitionsArgs,
  ): Promise<Connection<WorkflowDefinitionType>> {
    return this.workflowService.listDefinitions(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => WorkflowInstanceConnection, {
    description: 'Lists active and historical version-pinned workflow instances.',
    complexity: connectionComplexity,
  })
  workflowInstances(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: WorkflowInstancesArgs,
  ): Promise<Connection<WorkflowInstanceType>> {
    return this.workflowService.listInstances(tenant, principal, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => WorkflowDefinitionType, {
    description:
      'Creates or versions a configurable state-machine workflow definition without altering active pinned instances.',
  })
  createWorkflowDefinition(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateWorkflowDefinitionInput })
    input: CreateWorkflowDefinitionInput,
  ): Promise<WorkflowDefinitionType> {
    return this.workflowService.createDefinition(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => WorkflowInstanceType, {
    description: 'Starts a workflow instance pinned to the definition active version.',
  })
  startWorkflowInstance(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => StartWorkflowInstanceInput }) input: StartWorkflowInstanceInput,
  ): Promise<WorkflowInstanceType> {
    return this.workflowService.startInstance(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => WorkflowInstanceType, {
    description:
      'Executes a backend-validated workflow state transition enforcing version pinning, optimistic concurrency, roles, evidence, approvals, and SoD.',
  })
  executeWorkflowTransition(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ExecuteWorkflowTransitionInput })
    input: ExecuteWorkflowTransitionInput,
  ): Promise<WorkflowInstanceType> {
    return this.workflowService.executeTransition(tenant, principal, ability, input, correlationId);
  }

  // -------------------------------------------------------------------------
  // SLA Management & Escalation Queries & Mutations
  // -------------------------------------------------------------------------

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => SlaPolicyConnection, {
    description: 'Lists municipality-scoped SLA policies across all 3 independent SLA categories.',
    complexity: connectionComplexity,
  })
  slaPolicies(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SlaPoliciesArgs,
  ): Promise<Connection<SlaPolicyType>> {
    return this.slaEscalationService.listPolicies(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => SlaClockConnection, {
    description: 'Lists active and historical SLA clocks with pause history and deadline tracking.',
    complexity: connectionComplexity,
  })
  slaClocks(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SlaClocksArgs,
  ): Promise<Connection<SlaClockType>> {
    return this.slaEscalationService.listClocks(tenant, ability, args, false);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => SlaClockConnection, {
    description: 'Lists breached SLA clocks across integration, exception, and service-delivery categories.',
    complexity: connectionComplexity,
  })
  slaBreaches(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SlaClocksArgs,
  ): Promise<Connection<SlaClockType>> {
    return this.slaEscalationService.listClocks(tenant, ability, args, true);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => EscalationConnection, {
    description: 'Lists multi-level escalation history including outage flood-suppressed records.',
    complexity: connectionComplexity,
  })
  escalationHistory(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: EscalationHistoryArgs,
  ): Promise<Connection<EscalationRecordType>> {
    return this.slaEscalationService.listEscalations(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => SlaPolicyType, {
    description: 'Creates or versions a municipality-scoped SLA policy with SA business-hour calendar.',
  })
  configureSLAPolicy(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ConfigureSlaPolicyInput }) input: ConfigureSlaPolicyInput,
  ): Promise<SlaPolicyType> {
    return this.slaEscalationService.configurePolicy(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => SlaClockType, {
    description: 'Pauses an active SLA clock under an approved pause condition.',
  })
  pauseSlaClock(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => PauseSlaClockInput }) input: PauseSlaClockInput,
  ): Promise<SlaClockType> {
    return this.slaEscalationService.pauseClock(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => SlaClockType, {
    description: 'Resumes a paused SLA clock and shifts deadlines forward by the paused duration.',
  })
  resumeSlaClock(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ResumeSlaClockInput }) input: ResumeSlaClockInput,
  ): Promise<SlaClockType> {
    return this.slaEscalationService.resumeClock(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => EscalationPolicyType, {
    description: 'Configures a multi-level escalation ladder with outage flood-suppression thresholds.',
  })
  configureEscalationPolicy(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ConfigureEscalationPolicyInput })
    input: ConfigureEscalationPolicyInput,
  ): Promise<EscalationPolicyType> {
    return this.slaEscalationService.configureEscalationPolicy(
      tenant,
      principal,
      ability,
      input,
      correlationId,
    );
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => SlaMonitoringTriggerResultType, {
    description: 'Queues an asynchronous SLA clock and escalation monitoring pass via transactional outbox.',
  })
  runSlaMonitoringPass(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RunSlaMonitoringInput, nullable: true })
    input?: RunSlaMonitoringInput,
  ): Promise<SlaMonitoringTriggerResultType> {
    return this.slaEscalationService.triggerSlaMonitoringPass(
      tenant,
      principal,
      ability,
      input ?? {},
      correlationId,
    );
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => EscalationRecordType, {
    description: 'Acknowledges or resolves an escalated SLA/outage alert with an audit note.',
  })
  acknowledgeEscalation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => AcknowledgeEscalationInput }) input: AcknowledgeEscalationInput,
  ): Promise<EscalationRecordType> {
    return this.slaEscalationService.acknowledgeEscalation(tenant, principal, ability, input, correlationId);
  }
}
