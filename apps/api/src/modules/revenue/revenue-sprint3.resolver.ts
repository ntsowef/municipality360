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
import { RevenueAssuranceService } from './revenue-assurance.service.js';
import {
  AdvanceRevenueExposureStageInput,
  RecordRevenueRecoveryInput,
  RequestRevenueReportInput,
  RevenueAssessmentConnection,
  RevenueAssessmentsArgs,
  RevenueAssessmentType,
  RevenueAssuranceRunResultType,
  RevenueControlTowerArgs,
  RevenueControlTowerType,
  RevenueExposuresArgs,
  RevenueFinancialExposureConnection,
  RevenueFinancialExposureType,
  RevenueRecoveriesArgs,
  RevenueRecoveryConnection,
  RevenueRecoveryType,
  RevenueReportJobConnection,
  RevenueReportJobType,
  RevenueReportsArgs,
  RunRevenueAssuranceAssessmentInput,
  VerifyRevenueRecoveryInput,
} from './revenue-sprint3.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4A — M360 Revenue Assurance (Sprint 3:
 * Revenue Control Tower, Overlap-Deduplicated Financial Exposure Lifecycle, Independently Verified
 * Revenue Recovery with SoD, and OWASP-safe Assurance Report Exports).
 */
@RequireTenant()
@RequireModule('revenue')
@Resolver()
export class RevenueSprint3Resolver {
  constructor(private readonly assurance: RevenueAssuranceService) {}

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueControlTowerType, {
    description:
      'Returns the M360 Revenue Control Tower funnel strictly separating gross, overlap-suppressed, net deduplicated exposure, confirmed errors, authorised corrections, verified adjustments, and actual recovery (AGENTS.md C5).',
  })
  revenueControlTower(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueControlTowerArgs,
  ): Promise<RevenueControlTowerType> {
    return this.assurance.getControlTower(tenant, ability, args);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueAssessmentConnection, {
    description: 'Lists persisted per-period M360 Revenue assurance assessment runs.',
    complexity: connectionComplexity,
  })
  revenueAssessments(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueAssessmentsArgs,
  ): Promise<Connection<RevenueAssessmentType>> {
    return this.assurance.listAssessments(tenant, ability, args);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueFinancialExposureConnection, {
    description:
      'Lists read-only municipal financial exposure indicators with overlap-group deduplication and linked shared exceptions.',
    complexity: connectionComplexity,
  })
  revenueExposures(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueExposuresArgs,
  ): Promise<Connection<RevenueFinancialExposureType>> {
    return this.assurance.listExposures(tenant, ability, args);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueRecoveryConnection, {
    description:
      'Lists strictly separated revenue recovery verification records (confirmed recoverable and actual recovered ZAR).',
    complexity: connectionComplexity,
  })
  revenueRecoveries(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueRecoveriesArgs,
  ): Promise<Connection<RevenueRecoveryType>> {
    return this.assurance.listRecoveries(tenant, ability, args);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueReportJobConnection, {
    description: 'Lists asynchronous M360 Revenue CSV/XLSX assurance report export jobs.',
    complexity: connectionComplexity,
  })
  revenueReports(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueReportsArgs,
  ): Promise<Connection<RevenueReportJobType>> {
    return this.assurance.listReports(tenant, principal, ability, args);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueAssuranceRunResultType, {
    description:
      'Runs an idempotent period assurance assessment, deduplicates overlapping exposures, and raises shared operational exceptions.',
  })
  runRevenueAssuranceAssessment(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RunRevenueAssuranceAssessmentInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueAssuranceRunResultType> {
    return this.assurance.runAssuranceAssessment(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueFinancialExposureType, {
    description:
      'Advances a financial exposure indicator along the investigation -> confirmed billing error -> authorised correction lifecycle with optimistic concurrency.',
  })
  advanceRevenueExposureStage(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: AdvanceRevenueExposureStageInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueFinancialExposureType> {
    return this.assurance.advanceExposureStage(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueRecoveryType, {
    description:
      'Records a pending revenue recovery claim against a confirmed/authorised exposure awaiting independent SoD verification.',
  })
  recordRevenueRecovery(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RecordRevenueRecoveryInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueRecoveryType> {
    return this.assurance.recordRecovery(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('verify', 'CustomerAccount'))
  @Mutation(() => RevenueRecoveryType, {
    description:
      'Independently verifies a pending revenue recovery claim enforcing strict Segregation of Duties (verifier != recorder and != investigator; AGENTS.md C5).',
  })
  verifyRevenueRecovery(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: VerifyRevenueRecoveryInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueRecoveryType> {
    return this.assurance.verifyRecovery(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Mutation(() => RevenueReportJobType, {
    description:
      'Queues an OWASP-safe CSV or multi-sheet XLSX M360 Revenue assurance report pack via the transactional outbox.',
  })
  requestRevenueReport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RequestRevenueReportInput,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey?: string,
  ): Promise<RevenueReportJobType> {
    return this.assurance.requestReport(tenant, principal, ability, input, correlationId, idempotencyKey);
  }
}
