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
import { IndigentLifecycleService } from './indigent-lifecycle.service.js';
import {
  CreateIndigentReassessmentInput,
  DecideIndigentAppealInput,
  DecideIndigentApplicationInput,
  DecideIndigentRenewalInput,
  ImportSyntheticIndigentSprint9Input,
  IndigentAppealRecordType,
  IndigentAppealsArgs,
  IndigentApplicationDecisionResultType,
  IndigentBeneficiariesArgs,
  IndigentBeneficiaryConnection,
  IndigentBeneficiaryType,
  IndigentLifecycleSummaryType,
  IndigentReassessmentType,
  IndigentReassessmentsArgs,
  IndigentRegistrationConnection,
  IndigentRegistrationRecordType,
  IndigentRegistrationsArgs,
  IndigentRenewalApplicationType,
  IndigentRenewalsArgs,
  IndigentSprint9SyntheticImportResultType,
  LodgeIndigentAppealInput,
  SubmitIndigentRenewalInput,
  UpdateIndigentRegistrationStatusInput,
  VerifyIndigentReassessmentInput,
} from './indigent-lifecycle.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4C — Sprint 9 M360 Indigent Management:
 * Beneficiary Register, Authorised Application Decisions (SoD), Registrations & Non-Disconnection
 * Status Management, Renewals, Reassessments (NULL != 0), and Independent Appeals (dual SoD).
 */
@RequireTenant()
@RequireModule('indigent')
@RequireFeature('indigent.application_workflow')
@Resolver()
export class IndigentLifecycleResolver {
  constructor(private readonly service: IndigentLifecycleService) {}

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentLifecycleSummaryType, {
    description:
      'Returns Sprint 9 KPIs across registered beneficiaries, active/renewal-due/expired registrations, renewals, reassessments, and appeals.',
  })
  indigentLifecycleSummary(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<IndigentLifecycleSummaryType> {
    return this.service.getLifecycleSummary(tenant, ability);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentBeneficiaryConnection, {
    description:
      'Lists POPIA-masked indigent beneficiaries (bounded cursor connection; includeUnmasked requires audited indigent:unmask).',
    complexity: connectionComplexity,
  })
  indigentBeneficiaries(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentBeneficiariesArgs,
    @CorrelationId() correlationId?: string,
  ): Promise<Connection<IndigentBeneficiaryType>> {
    return this.service.listBeneficiaries(tenant, principal, ability, args, correlationId);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentRegistrationConnection, {
    description:
      'Lists effective-dated indigent registrations with derived expiry/renewal status and C4 non-disconnection protection.',
    complexity: connectionComplexity,
  })
  indigentRegistrations(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentRegistrationsArgs,
  ): Promise<Connection<IndigentRegistrationRecordType>> {
    return this.service.listRegistrations(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentRenewalApplicationType], {
    description: 'Lists indigent renewal applications preserving NULL != 0 declared income.',
  })
  indigentRenewalApplications(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentRenewalsArgs,
  ): Promise<IndigentRenewalApplicationType[]> {
    return this.service.listRenewals(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentReassessmentType], {
    description:
      'Lists periodic and event-triggered indigent reassessments preserving NULL != 0 and human-review requirements.',
  })
  indigentReassessments(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentReassessmentsArgs,
  ): Promise<IndigentReassessmentType[]> {
    return this.service.listReassessments(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentAppealRecordType], {
    description:
      'Lists indigent appeals and round-numbered independent appeal decisions with policy window status.',
  })
  indigentAppeals(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentAppealsArgs,
  ): Promise<IndigentAppealRecordType[]> {
    return this.service.listAppeals(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentApplicationDecisionResultType, {
    description:
      'Records an authorised human approval, decline, or additional-info decision (DB SoD; approval atomically registers Beneficiary & IndigentRegistration).',
  })
  decideIndigentApplication(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: DecideIndigentApplicationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentApplicationDecisionResultType> {
    return this.service.decideApplication(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentRegistrationRecordType, {
    description:
      'Performs an authorised registration status update (suspend, deregister, reactivate) with documented reason and C4 non-disconnection guarantee.',
  })
  updateIndigentRegistrationStatus(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpdateIndigentRegistrationStatusInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentRegistrationRecordType> {
    return this.service.updateRegistrationStatus(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentRenewalApplicationType, {
    description:
      'Submits a renewal application for an active, renewal-due, or expired indigent registration (Scenario #14).',
  })
  submitIndigentRenewal(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: SubmitIndigentRenewalInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentRenewalApplicationType> {
    return this.service.submitRenewal(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentRenewalApplicationType, {
    description:
      'Authorises or declines a submitted indigent renewal application enforcing DB Segregation of Duties.',
  })
  decideIndigentRenewal(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: DecideIndigentRenewalInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentRenewalApplicationType> {
    return this.service.decideRenewal(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentReassessmentType, {
    description:
      'Initiates a periodic or event-triggered household reassessment preserving NULL != 0 and human-review requirements.',
  })
  createIndigentReassessment(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateIndigentReassessmentInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentReassessmentType> {
    return this.service.createReassessment(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('verify', 'IndigentApplication'))
  @Mutation(() => IndigentReassessmentType, {
    description:
      'Independently verifies a household reassessment enforcing DB Segregation of Duties (verifiedBy != initiatedBy).',
  })
  verifyIndigentReassessment(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: VerifyIndigentReassessmentInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentReassessmentType> {
    return this.service.verifyReassessment(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentAppealRecordType, {
    description:
      'Lodges an applicant appeal against a declined indigent application or adverse registration action (Scenario #15).',
  })
  lodgeIndigentAppeal(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: LodgeIndigentAppealInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentAppealRecordType> {
    return this.service.lodgeAppeal(tenant, principal, ability, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'IndigentPolicy'))
  @Mutation(() => IndigentAppealRecordType, {
    description:
      'Records an independent appeal determination enforcing dual DB SoD (decidedBy != originalDecisionBy & lodgedBy); overturning registers/reinstates the beneficiary.',
  })
  decideIndigentAppeal(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: DecideIndigentAppealInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentAppealRecordType> {
    return this.service.decideAppeal(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentSprint9SyntheticImportResultType, {
    description:
      'Idempotently imports deterministic zero-PII Phase 4C Sprint 9 synthetic fixtures (Scenarios #9, #10, #14, #15 & #16 continuity; blocked in production).',
  })
  importSyntheticIndigentSprint9(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticIndigentSprint9Input,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentSprint9SyntheticImportResultType> {
    return this.service.importSyntheticSprint9(tenant, principal, ability, input, correlationId);
  }
}
