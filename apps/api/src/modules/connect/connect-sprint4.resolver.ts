import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { BusinessRulesService } from './business-rules.service.js';
import {
  AddInvestigationNoteInput,
  AssignExceptionInput,
  BusinessRuleConnection,
  BusinessRulesArgs,
  BusinessRuleType,
  ClassifyFalsePositiveInput,
  CreateBusinessRuleInput,
  EvaluateBusinessRulesInput,
  ExceptionsArgs,
  ExceptionStatusHistoryEntryType,
  ExceptionSummaryType,
  OperationalExceptionConnection,
  OperationalExceptionType,
  PublishBusinessRuleInput,
  ReopenExceptionInput,
  ResolveExceptionInput,
  RuleEvaluationTriggerResultType,
  RuleSimulationConnection,
  RuleSimulationResultsArgs,
  RuleSimulationType,
  RuleVersionConnection,
  RuleVersionsArgs,
  RuleVersionType,
  SimulateBusinessRuleInput,
  VerifyExceptionInput,
} from './connect-sprint4.types.js';
import { ExceptionManagementService } from './exception-management.service.js';

/**
 * Thin GraphQL presentation resolver for M360 Connect Phase 3 Sprint 4:
 * Declarative Business Rules Engine (CRUD, Simulation, Publication, Evaluation) &
 * Exception Management (Lifecycle, Investigation, SoD Verification, Deduplication).
 *
 * Strictly delegates to application services (zero repository/Prisma imports).
 */
@RequireTenant()
@RequireModule('connect')
@Resolver()
export class ConnectSprint4Resolver {
  constructor(
    private readonly businessRulesService: BusinessRulesService,
    private readonly exceptionService: ExceptionManagementService,
  ) {}

  // -------------------------------------------------------------------------
  // Business Rules Queries & Mutations
  // -------------------------------------------------------------------------

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => BusinessRuleConnection, {
    description: 'Lists municipality-scoped declarative business rules and version history.',
    complexity: connectionComplexity,
  })
  businessRules(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: BusinessRulesArgs,
  ): Promise<Connection<BusinessRuleType>> {
    return this.businessRulesService.listRules(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => RuleVersionConnection, {
    description: 'Lists immutable versions of a specific business rule.',
    complexity: connectionComplexity,
  })
  ruleVersions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RuleVersionsArgs,
  ): Promise<Connection<RuleVersionType>> {
    return this.businessRulesService.listRuleVersions(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => RuleSimulationConnection, {
    description: 'Lists historical dry-run simulation reports and per-fact evaluation traces.',
    complexity: connectionComplexity,
  })
  ruleSimulationResults(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RuleSimulationResultsArgs,
  ): Promise<Connection<RuleSimulationType>> {
    return this.businessRulesService.listSimulationResults(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => BusinessRuleType, {
    description: 'Creates a validated declarative JSON business rule with immutable Version 1.',
  })
  createBusinessRule(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateBusinessRuleInput }) input: CreateBusinessRuleInput,
  ): Promise<BusinessRuleType> {
    return this.businessRulesService.createRule(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Mutation(() => RuleSimulationType, {
    description:
      'Executes a side-effect-free historical simulation of a business rule version (zero exceptions created).',
  })
  simulateBusinessRule(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => SimulateBusinessRuleInput }) input: SimulateBusinessRuleInput,
  ): Promise<RuleSimulationType> {
    return this.businessRulesService.simulateRule(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => BusinessRuleType, {
    description: 'Publishes and activates a validated business rule version.',
  })
  publishBusinessRule(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => PublishBusinessRuleInput }) input: PublishBusinessRuleInput,
  ): Promise<BusinessRuleType> {
    return this.businessRulesService.publishRule(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => BusinessRuleType, {
    description: 'Deactivates a business rule while preserving immutable historical versions.',
  })
  deactivateBusinessRule(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('businessRuleId', { type: () => ID }) businessRuleId: string,
  ): Promise<BusinessRuleType> {
    return this.businessRulesService.deactivateRule(
      tenant,
      principal,
      ability,
      businessRuleId,
      correlationId,
    );
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => RuleEvaluationTriggerResultType, {
    description: 'Queues an asynchronous business rules evaluation pass via the transactional outbox.',
  })
  evaluateBusinessRules(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => EvaluateBusinessRulesInput, nullable: true })
    input?: EvaluateBusinessRulesInput,
  ): Promise<RuleEvaluationTriggerResultType> {
    return this.businessRulesService.triggerRuleEvaluation(
      tenant,
      principal,
      ability,
      input ?? {},
      correlationId,
    );
  }

  // -------------------------------------------------------------------------
  // Exception Management Queries & Mutations
  // -------------------------------------------------------------------------

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => OperationalExceptionConnection, {
    description: 'Lists deduplicated operational exceptions raised by M360 Connect business rules.',
    complexity: connectionComplexity,
  })
  exceptions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ExceptionsArgs,
  ): Promise<Connection<OperationalExceptionType>> {
    return this.exceptionService.listExceptions(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => OperationalExceptionType, {
    nullable: true,
    description: 'Fetches full investigation details, evidence, notes, and history for one exception.',
  })
  exception(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<OperationalExceptionType | null> {
    return this.exceptionService.getException(tenant, ability, id);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => [ExceptionStatusHistoryEntryType], {
    description: 'Returns the immutable status-transition audit trail for an exception.',
  })
  exceptionHistory(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('exceptionId', { type: () => ID }) exceptionId: string,
  ): Promise<ExceptionStatusHistoryEntryType[]> {
    return this.exceptionService.getExceptionHistory(tenant, ability, exceptionId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ExceptionSummaryType, {
    description: 'Returns open, critical, overdue, awaiting-verification, and ageing KPIs.',
  })
  exceptionSummary(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('department', { type: () => String, nullable: true }) department?: string,
  ): Promise<ExceptionSummaryType> {
    return this.exceptionService.getSummary(tenant, ability, department);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description: 'Assigns an operational exception to a municipal investigator.',
  })
  assignException(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => AssignExceptionInput }) input: AssignExceptionInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.assignOrReassign(tenant, principal, ability, input, false, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description: 'Reassigns an operational exception while recording previous assignee audit trail.',
  })
  reassignException(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => AssignExceptionInput }) input: AssignExceptionInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.assignOrReassign(tenant, principal, ability, input, true, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description:
      'Adds an investigation note and optionally transitions the exception into active investigation.',
  })
  addInvestigationNote(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => AddInvestigationNoteInput }) input: AddInvestigationNoteInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.addInvestigationNote(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description:
      'Records resolution reason, corrective action, and supporting evidence without modifying source municipal systems.',
  })
  resolveException(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ResolveExceptionInput }) input: ResolveExceptionInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.resolveException(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description:
      'Independently verifies (or rejects) a resolved exception, enforcing Separation of Duties (verifier != resolver).',
  })
  verifyException(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => VerifyExceptionInput }) input: VerifyExceptionInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.verifyException(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description: 'Reopens a resolved, verified, closed, false-positive, or dismissed exception.',
  })
  reopenException(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ReopenExceptionInput }) input: ReopenExceptionInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.reopenException(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => OperationalExceptionType, {
    description: 'Classifies an exception as a false positive or dismisses it with recorded approval reason.',
  })
  classifyFalsePositive(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ClassifyFalsePositiveInput }) input: ClassifyFalsePositiveInput,
  ): Promise<OperationalExceptionType> {
    return this.exceptionService.classifyFalsePositive(tenant, principal, ability, input, correlationId);
  }
}
