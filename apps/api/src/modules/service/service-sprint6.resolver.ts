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
import { ServiceControlTowerService } from './service-control-tower.service.js';
import {
  AttachServiceCompletionEvidenceInput,
  CompletionEvidenceRecordType,
  ComputeServicePerformanceRollupsInput,
  RecordServiceCitizenFeedbackInput,
  RecordServiceResolutionInput,
  RequestServiceReportInput,
  ReviewServiceCompletionEvidenceInput,
  ServiceCitizenFeedbackArgs,
  ServiceCitizenFeedbackType,
  ServiceControlTowerArgs,
  ServiceControlTowerType,
  ServicePerformanceRollupsArgs,
  ServicePerformanceRowType,
  ServiceRepeatFailuresArgs,
  ServiceRepeatFailureType,
  ServiceReportJobConnection,
  ServiceReportJobType,
  ServiceReportsArgs,
  ServiceResolutionRecordType,
  ServiceResolutionsArgs,
  UpdateServiceRepeatFailureStatusInput,
  VerifyServiceResolutionInput,
} from './service-sprint6.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4B — M360 Service Delivery Assurance (Sprint 6):
 * Ward/Regional/Departmental/Contractor Intelligence, Independent Resolution Verification &
 * Completion Evidence, Repeat Failure Detection, Zero-PII Citizen Feedback, GIS Hotspots &
 * Executive Service Delivery Control Tower + Reports.
 */
@RequireTenant()
@RequireModule('service')
@Resolver()
export class ServiceSprint6Resolver {
  constructor(private readonly controlTower: ServiceControlTowerService) {}

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => ServiceControlTowerType, {
    description:
      'Returns the executive M360 Service Delivery Control Tower snapshot with multi-dimensional KPIs, small-count suppressed GIS intelligence, repeat failures, and documented indicator methodologies.',
  })
  serviceControlTower(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceControlTowerArgs,
  ): Promise<ServiceControlTowerType> {
    return this.controlTower.getControlTower(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServiceResolutionRecordType], {
    description:
      'Lists reported municipal service resolutions alongside independent verification states and attached completion evidence.',
  })
  serviceResolutions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceResolutionsArgs,
  ): Promise<ServiceResolutionRecordType[]> {
    return this.controlTower.listResolutions(tenant, ability, args);
  }

  @RequireFeature('service.duplicate_detection')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServiceRepeatFailureType], {
    description:
      'Lists recurring infrastructure failure clusters (strictly separated from single-event open duplicate complaints; indicator-only).',
  })
  serviceRepeatFailures(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceRepeatFailuresArgs,
  ): Promise<ServiceRepeatFailureType[]> {
    return this.controlTower.listRepeatFailures(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServicePerformanceRowType], {
    description:
      'Lists persisted period-scoped ward, regional, departmental, contractor, and category service performance rollups (NULL-preserving rates).',
  })
  servicePerformanceRollups(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServicePerformanceRollupsArgs,
  ): Promise<ServicePerformanceRowType[]> {
    return this.controlTower.listPerformanceRollups(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => [ServiceCitizenFeedbackType], {
    description: 'Lists zero-PII post-service citizen feedback submissions linked to canonical requests.',
  })
  serviceCitizenFeedback(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceCitizenFeedbackArgs,
  ): Promise<ServiceCitizenFeedbackType[]> {
    return this.controlTower.listCitizenFeedback(tenant, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Query(() => ServiceReportJobConnection, {
    description:
      'Lists asynchronous M360 Service CSV/XLSX report generation jobs (bounded cursor connection).',
    complexity: connectionComplexity,
  })
  serviceReports(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ServiceReportsArgs,
  ): Promise<Connection<ServiceReportJobType>> {
    return this.controlTower.listReports(tenant, principal, ability, args);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => ServiceResolutionRecordType, {
    description:
      'Records a CRM/FSM reported service resolution in pending_verification state (never marked independently verified upon intake).',
  })
  recordServiceResolution(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RecordServiceResolutionInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceResolutionRecordType> {
    return this.controlTower.recordResolution(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => CompletionEvidenceRecordType, {
    description:
      'Attaches structured physical completion evidence (optionally linking a Phase 1 S3 document) to a service resolution.',
  })
  attachServiceCompletionEvidence(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: AttachServiceCompletionEvidenceInput,
    @CorrelationId() correlationId?: string,
  ): Promise<CompletionEvidenceRecordType> {
    return this.controlTower.attachCompletionEvidence(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('verify', 'ServiceRequest'))
  @Mutation(() => CompletionEvidenceRecordType, {
    description:
      'Accepts or rejects a completion evidence item prior to independent resolution verification.',
  })
  reviewServiceCompletionEvidence(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ReviewServiceCompletionEvidenceInput,
    @CorrelationId() correlationId?: string,
  ): Promise<CompletionEvidenceRecordType> {
    return this.controlTower.reviewCompletionEvidence(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('verify', 'ServiceRequest'))
  @Mutation(() => ServiceResolutionRecordType, {
    description:
      'Independently verifies, rejects, or reopens a reported service resolution enforcing Segregation of Duties (verifiedBy != reportedBy) and accepted completion evidence.',
  })
  verifyServiceResolution(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: VerifyServiceResolutionInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceResolutionRecordType> {
    return this.controlTower.verifyResolution(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.duplicate_detection')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => [ServiceRepeatFailureType], {
    description:
      'Detects and idempotently persists recurring infrastructure failure clusters across canonical requests and assets.',
  })
  detectServiceRepeatFailures(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceRepeatFailureType[]> {
    return this.controlTower.detectRepeatFailures(tenant, principal, ability, correlationId);
  }

  @RequireFeature('service.duplicate_detection')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => ServiceRepeatFailureType, {
    description: 'Updates the human review status of a repeat infrastructure failure indicator.',
  })
  updateServiceRepeatFailureStatus(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpdateServiceRepeatFailureStatusInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceRepeatFailureType> {
    return this.controlTower.updateRepeatFailureStatus(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceStandard'))
  @Mutation(() => [ServicePerformanceRowType], {
    description:
      'Idempotently computes and persists municipality, regional, ward, departmental, contractor, and category service performance rollups.',
  })
  computeServicePerformanceRollups(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ComputeServicePerformanceRollupsInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ServicePerformanceRowType[]> {
    return this.controlTower.computePerformanceRollups(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('manage', 'ServiceCategory'))
  @Mutation(() => ServiceCitizenFeedbackType, {
    description: 'Records zero-PII post-service citizen feedback for a canonical service request.',
  })
  recordServiceCitizenFeedback(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RecordServiceCitizenFeedbackInput,
    @CorrelationId() correlationId?: string,
  ): Promise<ServiceCitizenFeedbackType> {
    return this.controlTower.recordCitizenFeedback(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Mutation(() => ServiceReportJobType, {
    description:
      'Queues an asynchronous OWASP-escaped M360 Service CSV or multi-sheet XLSX executive assurance report via the transactional outbox.',
  })
  requestServiceReport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: RequestServiceReportInput,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey?: string,
  ): Promise<ServiceReportJobType> {
    return this.controlTower.requestReport(tenant, principal, ability, input, correlationId, idempotencyKey);
  }
}
