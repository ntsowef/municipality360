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
import { IndigentFoundationService } from './indigent-foundation.service.js';
import {
  ApproveIndigentPolicyVersionInput,
  CreateIndigentApplicationInput,
  CreateIndigentPolicyInput,
  CreateIndigentPolicyVersionInput,
  ImportSyntheticIndigentBaselineInput,
  IndigentApplicationConnection,
  IndigentApplicationRecordType,
  IndigentApplicationsArgs,
  IndigentHouseholdConnection,
  IndigentHouseholdMemberType,
  IndigentHouseholdType,
  IndigentHouseholdsArgs,
  IndigentOverviewType,
  IndigentPoliciesArgs,
  IndigentPolicyRecordType,
  IndigentPolicyVersionRecordType,
  IndigentSyntheticImportResultType,
  SubmitIndigentApplicationInput,
  UpsertHouseholdMemberInput,
  UpsertIndigentHouseholdInput,
} from './indigent.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4C — Sprint 7 M360 Indigent Management:
 * Versioned Indigent Policies & Eligibility Criteria, POPIA-protected Households & Members
 * (supporting residents without individual municipal accounts), and Multi-Channel Applications.
 */
@RequireTenant()
@RequireModule('indigent')
@Resolver()
export class IndigentResolver {
  constructor(private readonly service: IndigentFoundationService) {}

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentOverviewType, {
    description:
      'Returns tenant-scoped M360 Indigent Management KPIs across policies, households (including accountless households), and applications.',
  })
  indigentOverview(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<IndigentOverviewType> {
    return this.service.getOverview(tenant, ability);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('read', 'IndigentPolicy'))
  @Query(() => [IndigentPolicyRecordType], {
    description:
      'Lists configurable municipal indigent policies with their effective-dated versions and eligibility criteria.',
  })
  indigentPolicies(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentPoliciesArgs,
  ): Promise<IndigentPolicyRecordType[]> {
    return this.service.listPolicies(tenant, ability, args);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('read', 'IndigentPolicy'))
  @Query(() => IndigentPolicyVersionRecordType, {
    nullable: true,
    description: 'Fetches a single versioned municipal indigent policy and its eligibility criteria.',
  })
  indigentPolicyVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<IndigentPolicyVersionRecordType | null> {
    return this.service.getPolicyVersion(tenant, ability, id);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('read', 'Household'))
  @Query(() => IndigentHouseholdConnection, {
    description:
      'Lists registered households with POPIA-masked addresses and member names by default (bounded cursor connection).',
    complexity: connectionComplexity,
  })
  indigentHouseholds(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentHouseholdsArgs,
    @CorrelationId() correlationId?: string,
  ): Promise<Connection<IndigentHouseholdType>> {
    return this.service.listHouseholds(tenant, principal, ability, args, correlationId);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('read', 'Household'))
  @Query(() => IndigentHouseholdType, {
    nullable: true,
    description:
      'Fetches a single registered household with members (masked by default; includeUnmasked requires audited indigent:unmask).',
  })
  indigentHousehold(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
    @Args('includeUnmasked', { type: () => Boolean, defaultValue: false }) includeUnmasked: boolean,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentHouseholdType | null> {
    return this.service.getHousehold(tenant, principal, ability, id, includeUnmasked, correlationId);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentApplicationConnection, {
    description:
      'Lists multi-channel indigent applications pinned to their policy version snapshots (bounded cursor connection).',
    complexity: connectionComplexity,
  })
  indigentApplications(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentApplicationsArgs,
    @CorrelationId() correlationId?: string,
  ): Promise<Connection<IndigentApplicationRecordType>> {
    return this.service.listApplications(tenant, principal, ability, args, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentPolicyRecordType, {
    description:
      'Creates a new municipality-scoped IndigentPolicy with its initial draft version and criteria.',
  })
  createIndigentPolicy(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndigentPolicyInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentPolicyRecordType> {
    return this.service.createPolicy(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentPolicyVersionRecordType, {
    description: 'Creates a new draft version of an existing municipal IndigentPolicy.',
  })
  createIndigentPolicyVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndigentPolicyVersionInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentPolicyVersionRecordType> {
    return this.service.createPolicyVersion(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentPolicyVersionRecordType, {
    description: 'Submits a draft IndigentPolicyVersion for independent maker-checker approval.',
  })
  submitIndigentPolicyVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('policyVersionId', { type: () => ID }) policyVersionId: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentPolicyVersionRecordType> {
    return this.service.submitPolicyVersion(tenant, principal, ability, policyVersionId, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentPolicyVersionRecordType, {
    description:
      'Approves a submitted IndigentPolicyVersion enforcing Segregation of Duties (approvedBy != submittedBy), C9 councilResolutionRef, and PostgreSQL btree_gist non-overlap.',
  })
  approveIndigentPolicyVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ApproveIndigentPolicyVersionInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentPolicyVersionRecordType> {
    return this.service.approvePolicyVersion(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('create', 'Household'))
  @Mutation(() => IndigentHouseholdType, {
    description:
      'Registers or updates a POPIA-classified household (explicitly supporting accountless, informal, and backyard dwellings).',
  })
  upsertIndigentHousehold(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertIndigentHouseholdInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentHouseholdType> {
    return this.service.upsertHousehold(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('create', 'Household'))
  @Mutation(() => IndigentHouseholdMemberType, {
    description:
      'Registers or updates a household member with tenant-salted SHA-256 identity hashing and NULL-preserving declared monthly income.',
  })
  upsertHouseholdMember(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertHouseholdMemberInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentHouseholdMemberType> {
    return this.service.upsertHouseholdMember(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentApplicationRecordType, {
    description:
      'Creates a draft multi-channel indigent application pinned to the active municipal IndigentPolicyVersion snapshot.',
  })
  createIndigentApplication(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndigentApplicationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentApplicationRecordType> {
    return this.service.createApplication(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @RequireFeature('indigent.application_workflow')
  @CheckPolicies((ability) => ability.can('submit', 'IndigentApplication'))
  @Mutation(() => IndigentApplicationRecordType, {
    description:
      'Submits an indigent application for verification after validating pinned policy rules, household membership, and accountless/alternative-evidence pathways.',
  })
  submitIndigentApplication(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: SubmitIndigentApplicationInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentApplicationRecordType> {
    return this.service.submitApplication(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentSyntheticImportResultType, {
    description:
      'Idempotently imports zero-PII synthetic Sprint 7 indigent policies, households, members, and applications into a demo tenant (blocked in production per AGENTS.md C7).',
  })
  importSyntheticIndigentBaseline(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticIndigentBaselineInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentSyntheticImportResultType> {
    return this.service.importSyntheticBaseline(tenant, principal, ability, input, correlationId);
  }
}
