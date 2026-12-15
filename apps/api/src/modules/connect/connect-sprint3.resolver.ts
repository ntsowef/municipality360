import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import {
  CreateReconciliationDefinitionInput,
  MatchCandidateConnection,
  MatchCandidateObjectType,
  MatchingCandidatesArgs,
  ReconciliationDefinitionConnection,
  ReconciliationDefinitionType,
  ReconciliationDefinitionsArgs,
  ReconciliationResultConnection,
  ReconciliationResultType,
  ReconciliationResultsArgs,
  ReconciliationRunConnection,
  ReconciliationRunType,
  ReconciliationRunsArgs,
  ReviewMatchCandidateInput,
  RunReconciliationInput,
} from './connect-sprint3.types.js';
import { ReconciliationService } from './reconciliation.service.js';

/**
 * Thin GraphQL presentation resolver for M360 Connect Phase 3 Sprint 3:
 * Reconciliation Definitions, Runs, Gold Results & Evidence, and Match Candidate Review Workspace.
 *
 * Strictly delegates to application services (zero repository/Prisma imports).
 */
@RequireTenant()
@RequireModule('connect')
@Resolver()
export class ConnectSprint3Resolver {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ReconciliationDefinitionConnection, {
    description: 'Lists configured cross-system reconciliation definitions and versioned matching rules.',
    complexity: connectionComplexity,
  })
  reconciliationDefinitions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ReconciliationDefinitionsArgs,
  ): Promise<Connection<ReconciliationDefinitionType>> {
    return this.reconciliationService.listDefinitions(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ReconciliationRunConnection, {
    description: 'Lists bounded cross-system reconciliation execution runs and outcome summaries.',
    complexity: connectionComplexity,
  })
  reconciliationRuns(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ReconciliationRunsArgs,
  ): Promise<Connection<ReconciliationRunType>> {
    return this.reconciliationService.listRuns(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ReconciliationResultConnection, {
    description: 'Lists Gold-layer reconciliation results with structured source/destination evidence.',
    complexity: connectionComplexity,
  })
  reconciliationResults(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ReconciliationResultsArgs,
  ): Promise<Connection<ReconciliationResultType>> {
    return this.reconciliationService.listResults(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => MatchCandidateConnection, {
    description:
      'Lists non-destructive fuzzy, potential-duplicate, and repeat-complaint candidates awaiting human review.',
    complexity: connectionComplexity,
  })
  matchingCandidates(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: MatchingCandidatesArgs,
  ): Promise<Connection<MatchCandidateObjectType>> {
    return this.reconciliationService.listMatchCandidates(tenant, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => ReconciliationDefinitionType, {
    description: 'Creates a versioned cross-system reconciliation definition and initial matching rule v1.',
  })
  createReconciliationDefinition(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => CreateReconciliationDefinitionInput })
    input: CreateReconciliationDefinitionInput,
  ): Promise<ReconciliationDefinitionType> {
    return this.reconciliationService.createDefinition(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Mutation(() => ReconciliationRunType, {
    description:
      'Queues an idempotent reconciliation run via the transactional outbox for asynchronous execution.',
  })
  runReconciliation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RunReconciliationInput }) input: RunReconciliationInput,
  ): Promise<ReconciliationRunType> {
    return this.reconciliationService.triggerRun(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('manage', 'SourceSystem'))
  @Mutation(() => MatchCandidateObjectType, {
    description:
      'Records an authorised human review decision on a match candidate without mutating source systems.',
  })
  reviewMatchCandidate(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ReviewMatchCandidateInput }) input: ReviewMatchCandidateInput,
  ): Promise<MatchCandidateObjectType> {
    return this.reconciliationService.reviewMatchCandidate(tenant, principal, ability, input, correlationId);
  }
}
