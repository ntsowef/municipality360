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
import { IndigentBenefitsService } from './indigent-benefits.service.js';
import {
  AuthoriseIndigentBenefitAllocationInput,
  ConfirmIndigentDebtReliefAppliedInput,
  CreateIndigentBenefitAllocationInput,
  CreateIndigentDebtReliefApplicationInput,
  DecideIndigentDebtReliefApplicationInput,
  ImportSyntheticIndigentSprint10Input,
  IndigentBenefitAllocationConnection,
  IndigentBenefitAllocationRecordType,
  IndigentBenefitAllocationsArgs,
  IndigentBenefitPackageRecordType,
  IndigentBenefitPackagesArgs,
  IndigentBenefitsSummaryType,
  IndigentBenefitTypeRecordType,
  IndigentBenefitTypesArgs,
  IndigentDebtReliefApplicationsArgs,
  IndigentDebtReliefConnection,
  IndigentDebtReliefRecordType,
  IndigentSprint10SyntheticImportResultType,
  LinkBenefitAllocationAccountMeterInput,
  UpdateIndigentBenefitAllocationStatusInput,
  UpsertIndigentBenefitPackageInput,
  UpsertIndigentBenefitTypeInput,
} from './indigent-benefits.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4C — Sprint 10 M360 Indigent Management:
 * Benefit Types (C9), Versioned Benefit Packages, Account & Meter Associations (standalone
 * without requiring M360 Revenue), Benefit Allocations (SoD + C4), and Debt Relief Applications
 * (C3 read-only ERP instruction + C5 monetary separation + two-stage SoD).
 */
@RequireTenant()
@RequireModule('indigent')
@Resolver()
export class IndigentBenefitsResolver {
  constructor(private readonly service: IndigentBenefitsService) {}

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentBenefitsSummaryType, {
    description:
      'Returns Sprint 10 KPIs across benefit types, packages, allocations (incl. accountless/communal & Scenarios #12/#13 delivery states), and C3/C5 debt relief totals.',
  })
  indigentBenefitsSummary(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<IndigentBenefitsSummaryType> {
    return this.service.getBenefitsSummary(tenant, ability);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentBenefitTypeRecordType], {
    description:
      'Lists municipality-configured Free Basic Services benefit types with C9 council-resolution governance status.',
  })
  indigentBenefitTypes(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentBenefitTypesArgs,
  ): Promise<IndigentBenefitTypeRecordType[]> {
    return this.service.listBenefitTypes(tenant, ability, args);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentBenefitPackageRecordType], {
    description:
      'Lists policy-pinned Free Basic Services benefit packages (both formal account-holding and accountless/informal tiers).',
  })
  indigentBenefitPackages(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentBenefitPackagesArgs,
  ): Promise<IndigentBenefitPackageRecordType[]> {
    return this.service.listBenefitPackages(tenant, ability, args);
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentBenefitAllocationConnection, {
    description:
      'Lists effective-dated beneficiary benefit allocations (bounded cursor connection; supports account-linked, prepaid, communal standpipe & informal voucher modes).',
    complexity: connectionComplexity,
  })
  indigentBenefitAllocations(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentBenefitAllocationsArgs,
  ): Promise<Connection<IndigentBenefitAllocationRecordType>> {
    return this.service.listBenefitAllocations(tenant, ability, args);
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentDebtReliefConnection, {
    description:
      'Lists indigent arrears debt relief applications strictly separating requested, approved, and ERP-verified applied amounts (AGENTS.md C3 & C5).',
    complexity: connectionComplexity,
  })
  indigentDebtReliefApplications(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentDebtReliefApplicationsArgs,
  ): Promise<Connection<IndigentDebtReliefRecordType>> {
    return this.service.listDebtReliefApplications(tenant, ability, args);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentBenefitTypeRecordType, {
    description:
      'Creates or updates a municipal Free Basic Service benefit type schedule (enforces C9 councilResolutionRef for non-demonstration schedules).',
  })
  upsertIndigentBenefitType(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertIndigentBenefitTypeInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentBenefitTypeRecordType> {
    return this.service.upsertBenefitType(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentBenefitPackageRecordType, {
    description:
      'Creates or updates a policy-pinned BenefitPackage with deterministic SHA-256 snapshot and C9 council-resolution guard.',
  })
  upsertIndigentBenefitPackage(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertIndigentBenefitPackageInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentBenefitPackageRecordType> {
    return this.service.upsertBenefitPackage(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentBenefitAllocationRecordType, {
    description:
      'Creates a beneficiary Free Basic Service allocation in pending_authorisation state (works with or without M360 Revenue accounts/meters).',
  })
  createIndigentBenefitAllocation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndigentBenefitAllocationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    return this.service.createBenefitAllocation(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentBenefitAllocationRecordType, {
    description:
      'Independently authorises a pending BenefitAllocation to active status (DB-enforced maker != checker Segregation of Duties).',
  })
  authoriseIndigentBenefitAllocation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: AuthoriseIndigentBenefitAllocationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    return this.service.authoriseBenefitAllocation(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentBenefitAllocationRecordType, {
    description:
      'Updates allocation status or delivery stage with mandatory documented reason while guaranteeing C4 non-disconnection of essential services.',
  })
  updateIndigentBenefitAllocationStatus(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpdateIndigentBenefitAllocationStatusInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    return this.service.updateBenefitAllocationStatus(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentBenefitAllocationRecordType, {
    description:
      'Updates the account, prepaid meter, communal standpipe, or informal voucher association on a BenefitAllocation.',
  })
  linkBenefitAllocationAccountMeter(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: LinkBenefitAllocationAccountMeterInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentBenefitAllocationRecordType> {
    return this.service.linkBenefitAllocationAccountMeter(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentDebtReliefRecordType, {
    description:
      'Submits an indigent arrears debt relief application for authorised review (strictly read-only C3 workflow; never auto-writes to municipal ERP).',
  })
  createIndigentDebtReliefApplication(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndigentDebtReliefApplicationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentDebtReliefRecordType> {
    return this.service.createDebtReliefApplication(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentDebtReliefRecordType, {
    description:
      'Authorises or declines an indigent debt relief write-off instruction (Stage 1 DB SoD: decidedBy != submittedBy; preserves C3 & C5 separation).',
  })
  decideIndigentDebtReliefApplication(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: DecideIndigentDebtReliefApplicationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentDebtReliefRecordType> {
    return this.service.decideDebtReliefApplication(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.fbs_reconciliation')
  @CheckPolicies((ability) => ability.can('verify', 'IndigentApplication'))
  @Mutation(() => IndigentDebtReliefRecordType, {
    description:
      'Independently confirms external municipal ERP posting of an approved debt relief write-off with ERP journal reference (Stage 2 DB SoD: verifiedBy != decidedBy; AGENTS.md C5).',
  })
  confirmIndigentDebtReliefApplied(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ConfirmIndigentDebtReliefAppliedInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentDebtReliefRecordType> {
    return this.service.confirmDebtReliefApplied(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentSprint10SyntheticImportResultType, {
    description:
      'Idempotently imports deterministic Sprint 10 synthetic demonstration benefit schedules, packages, allocations (incl. Scenarios #12/#13 & accountless) and debt relief applications on demo tenants only (AGENTS.md C7).',
  })
  importSyntheticIndigentSprint10(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticIndigentSprint10Input,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentSprint10SyntheticImportResultType> {
    return this.service.importSyntheticSprint10(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }
}
