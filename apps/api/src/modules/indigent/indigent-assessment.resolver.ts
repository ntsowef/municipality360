import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { IndigentAssessmentService } from './indigent-assessment.service.js';
import {
  CompleteFieldVerificationInput,
  ImportSyntheticIndigentSprint8Input,
  IndigentAssessmentSummaryType,
  IndigentByApplicationArgs,
  IndigentEligibilityAssessmentType,
  IndigentEligibilityAssessmentsArgs,
  IndigentFieldVerificationType,
  IndigentFieldVerificationsArgs,
  IndigentIncomeDeclarationType,
  IndigentSocioeconomicAssessmentType,
  IndigentSprint8SyntheticImportResultType,
  IndigentVerificationRequestType,
  IndigentVerificationRequestsArgs,
  RecordIncomeDeclarationInput,
  RequestExternalVerificationInput,
  ReviewEligibilityAssessmentInput,
  RunIndigentAssessmentInput,
  ScheduleFieldVerificationInput,
  VerifyApplicationDocumentInput,
} from './indigent-assessment.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4C — Sprint 8 M360 Indigent Management:
 * Income Declarations, Document Verification, Transparent Socioeconomic Profiling,
 * Policy-Pinned Eligibility Assessments (DB SoD & Non-Auto-Reject), Simulated External
 * Verifications (Scenario #16), and Household Field Verification Visits.
 */
@RequireTenant()
@RequireModule('indigent')
@RequireFeature('indigent.application_workflow')
@Resolver()
export class IndigentAssessmentResolver {
  constructor(private readonly service: IndigentAssessmentService) {}

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => IndigentAssessmentSummaryType, {
    description:
      'Returns Sprint 8 KPIs across income declarations, socioeconomic profiles, eligibility outcomes, external verifications, and field visits.',
  })
  indigentAssessmentSummary(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<IndigentAssessmentSummaryType> {
    return this.service.getAssessmentSummary(tenant, ability);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentIncomeDeclarationType], {
    description:
      'Lists monthly income declarations preserving NULL != 0 and Phase 1 supporting document verification status.',
  })
  indigentIncomeDeclarations(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentByApplicationArgs,
  ): Promise<IndigentIncomeDeclarationType[]> {
    return this.service.listIncomeDeclarations(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentSocioeconomicAssessmentType], {
    description:
      'Lists transparent non-composite household socioeconomic profiles (exact Decimal.js; zero-denominator safe).',
  })
  indigentSocioeconomicAssessments(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentByApplicationArgs,
  ): Promise<IndigentSocioeconomicAssessmentType[]> {
    return this.service.listSocioeconomicAssessments(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentEligibilityAssessmentType], {
    description:
      'Lists policy-pinned eligibility assessments (indicator-only; requires authorised human review; never auto-rejects).',
  })
  indigentEligibilityAssessments(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentEligibilityAssessmentsArgs,
  ): Promise<IndigentEligibilityAssessmentType[]> {
    return this.service.listEligibilityAssessments(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentVerificationRequestType], {
    description:
      'Lists authorised internal and simulated external verification requests and immutable non-auto-reject results.',
  })
  indigentVerificationRequests(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentVerificationRequestsArgs,
  ): Promise<IndigentVerificationRequestType[]> {
    return this.service.listVerificationRequests(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'IndigentApplication'))
  @Query(() => [IndigentFieldVerificationType], {
    description:
      'Lists scheduled and completed household field verification visits and Phase 1 evidence document links.',
  })
  indigentFieldVerifications(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: IndigentFieldVerificationsArgs,
  ): Promise<IndigentFieldVerificationType[]> {
    return this.service.listFieldVerifications(tenant, ability, args);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentIncomeDeclarationType, {
    description:
      'Records or updates a monthly income declaration preserving NULL != 0 for undeclared sources.',
  })
  recordIncomeDeclaration(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RecordIncomeDeclarationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentIncomeDeclarationType> {
    return this.service.recordIncomeDeclaration(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('verify', 'IndigentApplication'))
  @Mutation(() => IndigentIncomeDeclarationType, {
    description:
      'Records officer verification of a supporting or alternative evidence document (reusing Phase 1 Document).',
  })
  verifyApplicationDocument(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: VerifyApplicationDocumentInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentIncomeDeclarationType> {
    return this.service.verifyApplicationDocument(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentSocioeconomicAssessmentType, {
    description:
      'Computes and persists a transparent non-composite household socioeconomic profile for an application.',
  })
  runSocioeconomicAssessment(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RunIndigentAssessmentInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentSocioeconomicAssessmentType> {
    return this.service.runSocioeconomicAssessment(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentEligibilityAssessmentType, {
    description:
      'Evaluates eligibility strictly against the application pinned policy version snapshot (NULL != 0; non-auto-reject; publishes outbox).',
  })
  runEligibilityAssessment(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RunIndigentAssessmentInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentEligibilityAssessmentType> {
    return this.service.runEligibilityAssessment(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('verify', 'IndigentApplication'))
  @Mutation(() => IndigentEligibilityAssessmentType, {
    description:
      'Independently reviews an eligibility assessment enforcing dual-layer Segregation of Duties (reviewedBy != assessedBy).',
  })
  reviewEligibilityAssessment(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ReviewEligibilityAssessmentInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentEligibilityAssessmentType> {
    return this.service.reviewEligibilityAssessment(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentVerificationRequestType, {
    description:
      'Executes a strictly simulated external/internal verification adapter (AGENTS.md C12; provider_unavailable never auto-rejects).',
  })
  requestExternalVerification(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RequestExternalVerificationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentVerificationRequestType> {
    return this.service.requestExternalVerification(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('create', 'IndigentApplication'))
  @Mutation(() => IndigentFieldVerificationType, {
    description: 'Schedules an on-site or ward-office field verification visit for a household.',
  })
  scheduleFieldVerification(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ScheduleFieldVerificationInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentFieldVerificationType> {
    return this.service.scheduleFieldVerification(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('verify', 'IndigentApplication'))
  @Mutation(() => IndigentFieldVerificationType, {
    description:
      'Completes a household field verification visit with confirmation flags, GPS coordinates, and Phase 1 evidence documents.',
  })
  completeFieldVerification(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CompleteFieldVerificationInput,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentFieldVerificationType> {
    return this.service.completeFieldVerification(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('indigent.policy_engine')
  @CheckPolicies((ability) => ability.can('manage', 'IndigentPolicy'))
  @Mutation(() => IndigentSprint8SyntheticImportResultType, {
    description:
      'Idempotently imports zero-PII synthetic Sprint 8 income declarations, simulated verifications (incl. Scenario #16), field visits, and assessments into a demo tenant.',
  })
  importSyntheticIndigentSprint8(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticIndigentSprint8Input,
    @CorrelationId() correlationId?: string,
  ): Promise<IndigentSprint8SyntheticImportResultType> {
    return this.service.importSyntheticSprint8(tenant, principal, ability, input, correlationId);
  }
}
