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
import { GovernanceSdbipService } from './governance-sdbip.service.js';
import {
  ApprovePerformancePlanVersionGqlInput,
  ConfigureIndicatorBaselineGqlInput,
  ConfigureIndicatorTargetGqlInput,
  CreateIndicatorDefinitionGqlInput,
  CreateIndicatorVersionGqlInput,
  CreatePerformancePlanGqlInput,
  CreatePerformancePlanVersionGqlInput,
  GovernanceSdbipOverviewType,
  GovernanceSdbipSyntheticImportResultType,
  ImportSyntheticSdbipBaselineGqlInput,
  IndicatorBaselinesArgs,
  IndicatorBaselineType,
  IndicatorDefinitionConnection,
  IndicatorDefinitionsArgs,
  IndicatorDefinitionType,
  IndicatorTargetsArgs,
  IndicatorTargetType,
  IndicatorVersionType,
  PerformancePlanConnection,
  PerformancePlansArgs,
  PerformancePlanType,
  PerformancePlanVersionType,
  PerformanceScorecardsArgs,
  ScorecardTypeDto,
  UpsertScorecardGqlInput,
} from './governance-sdbip.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 5 Sprint 2 — M360 Governance SDBIP Management,
 * Versioned Performance Indicators, Baselines, Targets & Organisational Scorecards.
 * Independently gated by `@RequireModule('governance')` + `@RequireFeature('governance.indicator_tracking')`.
 */
@RequireTenant()
@RequireModule('governance')
@RequireFeature('governance.indicator_tracking')
@Resolver()
export class GovernanceSdbipResolver {
  constructor(private readonly sdbip: GovernanceSdbipService) {}

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => GovernanceSdbipOverviewType, {
    description:
      'Returns M360 Governance Sprint 2 SDBIP plans, indicator catalogue, baselines, targets, scorecards, and allocated budget KPIs.',
  })
  governanceSdbipOverview(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<GovernanceSdbipOverviewType> {
    return this.sdbip.getOverview(tenant, ability);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => PerformancePlanConnection, {
    complexity: connectionComplexity,
    description: 'Lists versioned annual municipal SDBIP performance plans (SA FY 1 July – 30 June).',
  })
  performancePlans(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: PerformancePlansArgs,
  ): Promise<Connection<PerformancePlanType>> {
    return this.sdbip.listPerformancePlans(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => IndicatorDefinitionConnection, {
    complexity: connectionComplexity,
    description:
      'Lists configurable municipal performance indicators with their versioned methodologies and prior-year baselines.',
  })
  indicatorDefinitions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndicatorDefinitionsArgs,
  ): Promise<Connection<IndicatorDefinitionType>> {
    return this.sdbip.listIndicators(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => [IndicatorBaselineType], {
    description: 'Lists prior-year performance baselines across configured indicators.',
  })
  indicatorBaselines(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndicatorBaselinesArgs,
  ): Promise<IndicatorBaselineType[]> {
    return this.sdbip.listBaselines(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => [IndicatorTargetType], {
    description: 'Lists annual, quarterly, and monthly SDBIP performance targets with budget references.',
  })
  indicatorTargets(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndicatorTargetsArgs,
  ): Promise<IndicatorTargetType[]> {
    return this.sdbip.listTargets(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => [ScorecardTypeDto], {
    description:
      'Lists organisational scorecards (executive, departmental, entity, regional, ward, programme; no arbitrary composite scores).',
  })
  performanceScorecards(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: PerformanceScorecardsArgs,
  ): Promise<ScorecardTypeDto[]> {
    return this.sdbip.listScorecards(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => PerformancePlanType, {
    description: 'Creates a new annual municipal SDBIP performance plan with an initial draft v1 snapshot.',
  })
  createPerformancePlan(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreatePerformancePlanGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformancePlanType> {
    return this.sdbip.createPerformancePlan(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => PerformancePlanVersionType, {
    description:
      'Creates a new draft SDBIP version (e.g., mid-year adjusted SDBIP), optionally cloning targets from an existing version.',
  })
  createPerformancePlanVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreatePerformancePlanVersionGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformancePlanVersionType> {
    return this.sdbip.createPerformancePlanVersion(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('submit', 'StrategicPlan'))
  @Mutation(() => PerformancePlanVersionType, {
    description: 'Submits a draft SDBIP version for independent maker-checker approval.',
  })
  submitPerformancePlanVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('planVersionId', { type: () => ID }) planVersionId: string,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformancePlanVersionType> {
    return this.sdbip.submitPerformancePlanVersion(tenant, principal, ability, planVersionId, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'StrategicPlan'))
  @Mutation(() => PerformancePlanVersionType, {
    description:
      'Approves a submitted SDBIP version with mayoral approval reference, enforcing dual-layer maker-checker SoD and btree_gist non-overlap.',
  })
  approvePerformancePlanVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ApprovePerformancePlanVersionGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<PerformancePlanVersionType> {
    return this.sdbip.approvePerformancePlanVersion(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => IndicatorDefinitionType, {
    description:
      'Creates a versioned municipal performance indicator definition and its initial v1 calculation methodology.',
  })
  createIndicatorDefinition(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndicatorDefinitionGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndicatorDefinitionType> {
    return this.sdbip.createIndicatorDefinition(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => IndicatorVersionType, {
    description:
      'Creates a new effective-dated technical calculation methodology version for an existing indicator.',
  })
  createIndicatorVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndicatorVersionGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndicatorVersionType> {
    return this.sdbip.createIndicatorVersion(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => IndicatorBaselineType, {
    description: 'Creates or updates a prior-year baseline for an indicator definition.',
  })
  configureIndicatorBaseline(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ConfigureIndicatorBaselineGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndicatorBaselineType> {
    return this.sdbip.configureIndicatorBaseline(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => IndicatorTargetType, {
    description:
      'Creates or updates an annual, quarterly, or monthly SDBIP target on a draft performance plan version.',
  })
  configureIndicatorTarget(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ConfigureIndicatorTargetGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndicatorTargetType> {
    return this.sdbip.configureIndicatorTarget(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => ScorecardTypeDto, {
    description:
      'Creates or updates an organisational scorecard (composite scoring disabled by default per Phase 5 §15).',
  })
  upsertScorecard(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertScorecardGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ScorecardTypeDto> {
    return this.sdbip.upsertScorecard(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'StrategicPlan'))
  @Mutation(() => GovernanceSdbipSyntheticImportResultType, {
    description:
      'Idempotently imports a clearly labelled synthetic FY2026/27 SDBIP, indicator, baseline, target, and scorecard demonstration baseline for any of the 8 SA metros (demo tenants only; AGENTS.md C7).',
  })
  importSyntheticSdbipBaseline(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticSdbipBaselineGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<GovernanceSdbipSyntheticImportResultType> {
    return this.sdbip.importSyntheticSdbipBaseline(tenant, principal, ability, input, correlationId);
  }
}
