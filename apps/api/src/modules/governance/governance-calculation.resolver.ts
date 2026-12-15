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
import { GovernanceCalculationService } from './governance-calculation.service.js';
import {
  ApprovePerformanceResultGqlInput,
  BudgetPerformanceArgs,
  BudgetPerformanceReportType,
  CalculateIndicatorGqlInput,
  CalculateIndicatorResultType,
  CalculationExecutionConnection,
  CalculationExecutionsArgs,
  CalculationExecutionType,
  CalculationMethodologiesArgs,
  CalculationMethodologyConnection,
  CalculationMethodologyType,
  GovernanceSprint3SyntheticImportResultType,
  ImportSyntheticGovernanceSprint3GqlInput,
  IndicatorResultConnection,
  IndicatorResultType,
  PerformanceResultsArgs,
  PerformanceScorecardArgs,
  PerformanceScorecardReportType,
  PerformanceSubmissionConnection,
  PerformanceSubmissionsArgs,
  PerformanceSubmissionType,
  RegisterCalculationMethodologyGqlInput,
  RestatePerformanceResultGqlInput,
  RestatePerformanceResultType,
  ReviewPerformanceResultGqlInput,
  SubmitPerformanceResultGqlInput,
  TriggerGovernanceCalculationJobGqlInput,
  TriggerGovernanceCalculationJobResultType,
} from './governance-calculation.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 5 Sprint 3 — M360 Governance Declarative
 * Indicator Calculation Engine, Performance Submissions & Approvals, Authorised Restatements,
 * Organisational Scorecard Period Evaluation, and Budget Performance Alignment.
 * Independently gated by `@RequireModule('governance')` + `@RequireFeature('governance.indicator_tracking')`.
 */
@RequireTenant()
@RequireModule('governance')
@RequireFeature('governance.indicator_tracking')
@Resolver()
export class GovernanceCalculationResolver {
  constructor(private readonly calc: GovernanceCalculationService) {}

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => CalculationMethodologyConnection, {
    complexity: connectionComplexity,
    description:
      'Lists bounded declarative indicator calculation methodologies bound to versioned indicators (no raw SQL or JS).',
  })
  calculationMethodologies(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: CalculationMethodologiesArgs,
  ): Promise<Connection<CalculationMethodologyType>> {
    return this.calc.listMethodologies(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => CalculationExecutionConnection, {
    complexity: connectionComplexity,
    description:
      'Lists immutable, historically reproducible calculation executions with lineage references and SHA-256 hashes.',
  })
  calculationExecutions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: CalculationExecutionsArgs,
  ): Promise<Connection<CalculationExecutionType>> {
    return this.calc.listExecutions(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => IndicatorResultConnection, {
    complexity: connectionComplexity,
    description:
      'Lists period indicator results including original approved values, effective restated values, zero-denominator/missing-data flags, and adjustment trails.',
  })
  performanceResults(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: PerformanceResultsArgs,
  ): Promise<Connection<IndicatorResultType>> {
    return this.calc.listResults(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => PerformanceSubmissionConnection, {
    complexity: connectionComplexity,
    description:
      'Lists performance submissions with departmental/evidence review trails, maker-checker approval metadata, and authorised restatements.',
  })
  performanceSubmissions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: PerformanceSubmissionsArgs,
  ): Promise<Connection<PerformanceSubmissionType>> {
    return this.calc.listSubmissions(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => PerformanceScorecardReportType, {
    description:
      'Evaluates an organisational scorecard for a reporting period with explicit attainment buckets and zero arbitrary composite scores (Phase 5 §15).',
  })
  performanceScorecard(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: PerformanceScorecardArgs,
  ): Promise<PerformanceScorecardReportType> {
    return this.calc.evaluateScorecard(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => BudgetPerformanceReportType, {
    description:
      'Returns exact decimal.js budget performance & variance combining periodic National Treasury facts (M360 Research), verified revenue recoveries (M360 Revenue, C5), and IDP/SDBIP programme allocations (Phase 5 §16).',
  })
  budgetPerformance(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: BudgetPerformanceArgs,
  ): Promise<BudgetPerformanceReportType> {
    return this.calc.getBudgetPerformance(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => CalculationMethodologyType, {
    description:
      'Registers a bounded, closed-grammar declarative CalculationMethodology for an IndicatorVersion (Phase 5 §11).',
  })
  registerCalculationMethodology(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: RegisterCalculationMethodologyGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<CalculationMethodologyType> {
    return this.calc.registerMethodology(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => CalculateIndicatorResultType, {
    description:
      'Executes a declarative indicator calculation with exact decimal.js precision, strict zero-denominator/missing-data guards, and historical immutability protection.',
  })
  calculateIndicator(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: CalculateIndicatorGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<CalculateIndicatorResultType> {
    return this.calc.calculateIndicator(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('submit', 'StrategicPlan'))
  @Mutation(() => PerformanceSubmissionType, {
    description:
      'Submits a calculated, authorised-import, or manual performance result into the departmental and evidence review workflow.',
  })
  submitPerformanceResult(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: SubmitPerformanceResultGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformanceSubmissionType> {
    return this.calc.submitPerformanceResult(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('update', 'StrategicPlan'))
  @Mutation(() => PerformanceSubmissionType, {
    description:
      'Records a departmental_review or evidence_review decision (approved_for_next_stage, returned_for_correction, or rejected_evidence).',
  })
  reviewPerformanceResult(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: ReviewPerformanceResultGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformanceSubmissionType> {
    return this.calc.reviewPerformanceResult(tenant, principal, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'StrategicPlan'))
  @Mutation(() => PerformanceSubmissionType, {
    description:
      'Independently approves and locks a reviewed performance result, enforcing dual-layer maker-checker SoD (approver != submitter).',
  })
  approvePerformanceResult(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: ApprovePerformanceResultGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformanceSubmissionType> {
    return this.calc.approvePerformanceResult(tenant, principal, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'StrategicPlan'))
  @Mutation(() => RestatePerformanceResultType, {
    description:
      'Records an authorised restatement (PerformanceAdjustment) on a locked/approved result while preserving the original approved value verbatim and enforcing dual-layer SoD (approver != requester).',
  })
  restatePerformanceResult(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: RestatePerformanceResultGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<RestatePerformanceResultType> {
    return this.calc.restatePerformanceResult(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => TriggerGovernanceCalculationJobResultType, {
    description:
      'Publishes a transactional outbox event to execute an asynchronous BullMQ indicator calculation job on the governance-calculation queue.',
  })
  triggerGovernanceCalculationJob(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: TriggerGovernanceCalculationJobGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<TriggerGovernanceCalculationJobResultType> {
    return this.calc.triggerCalculationJob(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'StrategicPlan'))
  @Mutation(() => GovernanceSprint3SyntheticImportResultType, {
    description:
      'Idempotently imports deterministic synthetic Phase 5 Sprint 3 calculation methodologies, executions, results, submissions, reviews, and an authorised restatement for any of the 8 SA metros (demo tenants only; AGENTS.md C7).',
  })
  importSyntheticGovernanceSprint3(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticGovernanceSprint3GqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<GovernanceSprint3SyntheticImportResultType> {
    return this.calc.importSyntheticSprint3(tenant, principal, ability, input, correlationId);
  }
}
