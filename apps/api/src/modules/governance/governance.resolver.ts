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
import { GovernanceStrategyService } from './governance-strategy.service.js';
import {
  ApproveStrategicPlanVersionGqlInput,
  CreateStrategicPlanGqlInput,
  CreateStrategicPlanVersionGqlInput,
  GovernanceOverviewType,
  GovernanceSyntheticImportResultType,
  ImportSyntheticGovernanceBaselineGqlInput,
  KeyPerformanceAreasArgs,
  KeyPerformanceAreaType,
  LinkObjectiveToProgrammeGqlInput,
  ObjectiveProgrammeLinkType,
  StrategicInitiativeType,
  StrategicObjectivesArgs,
  StrategicObjectiveType,
  StrategicPlanConnection,
  StrategicPlansArgs,
  StrategicPlanTypeDto,
  StrategicPlanVersionType,
  StrategicProgrammesArgs,
  StrategicProgrammeType,
  UpsertKeyPerformanceAreaGqlInput,
  UpsertStrategicInitiativeGqlInput,
  UpsertStrategicObjectiveGqlInput,
  UpsertStrategicProgrammeGqlInput,
} from './governance.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 5 Sprint 1 — M360 Governance Strategic Planning & IDP Management.
 * Independently licensable (`@RequireModule('governance')` + `@RequireFeature('governance.strategic_planning')`)
 * with 3-layer CASL `@CheckPolicies(...)` authorisation (ADR-0021, ADR-0025).
 */
@RequireTenant()
@RequireModule('governance')
@RequireFeature('governance.strategic_planning')
@Resolver()
export class GovernanceResolver {
  constructor(private readonly governance: GovernanceStrategyService) {}

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => GovernanceOverviewType, {
    description:
      'Returns M360 Governance Sprint 1 strategic planning, IDP versioning, KPA, objective, programme, and indicative allocation KPIs.',
  })
  governanceOverview(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<GovernanceOverviewType> {
    return this.governance.getOverview(tenant, ability);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => StrategicPlanConnection, {
    complexity: connectionComplexity,
    description: 'Lists versioned municipal strategic plans and Integrated Development Plans (IDPs).',
  })
  strategicPlans(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: StrategicPlansArgs,
  ): Promise<Connection<StrategicPlanTypeDto>> {
    return this.governance.listPlans(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => StrategicPlanTypeDto, {
    nullable: true,
    description: 'Retrieves a single municipal strategic plan / IDP with its version history.',
  })
  strategicPlan(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<StrategicPlanTypeDto | null> {
    return this.governance.getPlanById(tenant, ability, id);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => [KeyPerformanceAreaType], {
    description: 'Lists configurable municipal Key Performance Areas (KPAs) for a strategic plan version.',
  })
  keyPerformanceAreas(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: KeyPerformanceAreasArgs,
  ): Promise<KeyPerformanceAreaType[]> {
    return this.governance.listKeyPerformanceAreas(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicObjective'))
  @Query(() => [StrategicObjectiveType], {
    description:
      'Lists municipal strategic objectives with KPA, departmental ownership, and linked programmes.',
  })
  strategicObjectives(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: StrategicObjectivesArgs,
  ): Promise<StrategicObjectiveType[]> {
    return this.governance.listObjectives(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicProgramme'))
  @Query(() => [StrategicProgrammeType], {
    description:
      'Lists municipal strategic programmes with initiatives, departmental ownership, and linked objectives.',
  })
  strategicProgrammes(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: StrategicProgrammesArgs,
  ): Promise<StrategicProgrammeType[]> {
    return this.governance.listProgrammes(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => StrategicPlanTypeDto, {
    description: 'Creates a multi-year municipal strategic plan or IDP with an initial draft v1 snapshot.',
  })
  createStrategicPlan(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateStrategicPlanGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicPlanTypeDto> {
    return this.governance.createStrategicPlan(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => StrategicPlanVersionType, {
    description:
      'Creates a new draft strategic plan / IDP version (optionally cloning KPAs, objectives, programmes, initiatives, and links from an existing version).',
  })
  createStrategicPlanVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateStrategicPlanVersionGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicPlanVersionType> {
    return this.governance.createStrategicPlanVersion(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('submit', 'StrategicPlan'))
  @Mutation(() => StrategicPlanVersionType, {
    description: 'Submits a draft strategic plan version for independent maker-checker approval.',
  })
  submitStrategicPlanVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('planVersionId', { type: () => ID }) planVersionId: string,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicPlanVersionType> {
    return this.governance.submitStrategicPlanVersion(
      tenant,
      principal,
      ability,
      planVersionId,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('approve', 'StrategicPlan'))
  @Mutation(() => StrategicPlanVersionType, {
    description:
      'Approves a submitted strategic plan / IDP version with council resolution reference, enforcing maker-checker SoD and non-overlapping active effective dates.',
  })
  approveStrategicPlanVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ApproveStrategicPlanVersionGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicPlanVersionType> {
    return this.governance.approveStrategicPlanVersion(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => KeyPerformanceAreaType, {
    description: 'Creates or updates a configurable Key Performance Area on a draft strategic plan version.',
  })
  upsertKeyPerformanceArea(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertKeyPerformanceAreaGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<KeyPerformanceAreaType> {
    return this.governance.upsertKeyPerformanceArea(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicObjective'))
  @Mutation(() => StrategicObjectiveType, {
    description:
      'Creates or updates a strategic objective linked to a KPA and responsible department on a draft plan version.',
  })
  upsertStrategicObjective(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertStrategicObjectiveGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicObjectiveType> {
    return this.governance.upsertStrategicObjective(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicProgramme'))
  @Mutation(() => StrategicProgrammeType, {
    description:
      'Creates or updates a strategic programme with departmental ownership and indicative allocation on a draft plan version.',
  })
  upsertStrategicProgramme(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertStrategicProgrammeGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicProgrammeType> {
    return this.governance.upsertStrategicProgramme(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicProgramme'))
  @Mutation(() => StrategicInitiativeType, {
    description: 'Creates or updates a strategic initiative/project under a draft strategic programme.',
  })
  upsertStrategicInitiative(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertStrategicInitiativeGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<StrategicInitiativeType> {
    return this.governance.upsertStrategicInitiative(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('update', 'StrategicObjective'))
  @Mutation(() => ObjectiveProgrammeLinkType, {
    description:
      'Links a strategic objective to a strategic programme within the same draft strategic plan version.',
  })
  linkObjectiveToProgramme(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: LinkObjectiveToProgrammeGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ObjectiveProgrammeLinkType> {
    return this.governance.linkObjectiveToProgramme(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'StrategicPlan'))
  @Mutation(() => GovernanceSyntheticImportResultType, {
    description:
      'Idempotently imports a deterministic synthetic 8-metro M360 Governance baseline (demo tenants only; AGENTS.md C7).',
  })
  importSyntheticGovernanceBaseline(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticGovernanceBaselineGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<GovernanceSyntheticImportResultType> {
    return this.governance.importSyntheticBaseline(tenant, principal, ability, input, correlationId);
  }
}
