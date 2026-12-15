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
import { GovernanceEvidenceService } from './governance-evidence.service.js';
import {
  AddEvidenceReferenceGqlInput,
  ApproveGovernanceReportSnapshotGqlInput,
  CaptureGovernanceReportSnapshotGqlInput,
  CreateEvidencePortfolioGqlInput,
  EvidenceItemType,
  EvidencePortfolioConnection,
  EvidencePortfoliosArgs,
  EvidencePortfolioType,
  EvidenceReferenceType,
  EvidenceVerificationConnection,
  EvidenceVerificationResultsArgs,
  EvidenceVerificationType,
  GovernanceReportSnapshotConnection,
  GovernanceReportSnapshotsArgs,
  GovernanceReportSnapshotTypeObj,
  GovernanceSprint4SyntheticImportResultType,
  ImportSyntheticGovernanceSprint4GqlInput,
  ReconcileEvidenceResultType,
  ReconcilePerformanceEvidenceGqlInput,
  RegisterEvidenceGqlInput,
  VerifyEvidenceGqlInput,
} from './governance-evidence.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 5 Sprint 4 — M360 Governance Portfolio of Evidence,
 * Performance Verification & Reconciliation, and Immutable Historical Report Snapshots.
 * Independently gated by `@RequireModule('governance')` + `@RequireFeature('governance.audit_evidence_pack')`.
 */
@RequireTenant()
@RequireModule('governance')
@RequireFeature('governance.audit_evidence_pack')
@Resolver()
export class GovernanceEvidenceResolver {
  constructor(private readonly evidence: GovernanceEvidenceService) {}

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => EvidencePortfolioConnection, {
    complexity: connectionComplexity,
    description:
      'Lists Portfolios of Evidence with completeness status explicitly distinguishing missing evidence from inadequate evidence (Phase 5 §13).',
  })
  evidencePortfolios(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: EvidencePortfoliosArgs,
  ): Promise<Connection<EvidencePortfolioType>> {
    return this.evidence.listPortfolios(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => EvidencePortfolioType, {
    nullable: true,
    description:
      'Fetches a single Portfolio of Evidence with versioned items, S3 Document metadata, lineage references, and verification trail.',
  })
  evidencePortfolio(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<EvidencePortfolioType | null> {
    return this.evidence.getPortfolio(tenant, id);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => EvidenceVerificationConnection, {
    complexity: connectionComplexity,
    description:
      'Lists independent evidence verification and performance reconciliation results with non-punitive review indicators and linked Phase 3 exceptions (Phase 5 §14).',
  })
  evidenceVerificationResults(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: EvidenceVerificationResultsArgs,
  ): Promise<Connection<EvidenceVerificationType>> {
    return this.evidence.listVerificationResults(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => GovernanceReportSnapshotConnection, {
    complexity: connectionComplexity,
    description:
      'Lists immutable versioned historical governance report snapshots with SHA-256 payload digests and maker-checker approval metadata.',
  })
  governanceReportSnapshots(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args() args: GovernanceReportSnapshotsArgs,
  ): Promise<Connection<GovernanceReportSnapshotTypeObj>> {
    return this.evidence.listReportSnapshots(tenant, args);
  }

  @CheckPolicies((ability) => ability.can('read', 'StrategicPlan'))
  @Query(() => GovernanceReportSnapshotTypeObj, {
    nullable: true,
    description: 'Fetches a single versioned GovernanceReportSnapshot by ID.',
  })
  governanceReportSnapshot(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<GovernanceReportSnapshotTypeObj | null> {
    return this.evidence.getReportSnapshot(tenant, id);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => EvidencePortfolioType, {
    description:
      'Creates a Portfolio of Evidence bound to an IndicatorResult with required evidence categories and minimum item threshold.',
  })
  createEvidencePortfolio(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: CreateEvidencePortfolioGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<EvidencePortfolioType> {
    return this.evidence.createPortfolio(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => EvidenceItemType, {
    description:
      'Registers a versioned supporting evidence item (optionally linked to Phase 1 S3 Document storage) with SHA-256 checksum and source lineage.',
  })
  registerEvidence(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: RegisterEvidenceGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<EvidenceItemType> {
    return this.evidence.registerEvidence(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => EvidenceReferenceType, {
    description:
      'Adds a structured source transaction, calculation, or financial record lineage pointer to an EvidenceItem.',
  })
  addEvidenceReference(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: AddEvidenceReferenceGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<EvidenceReferenceType> {
    return this.evidence.addEvidenceReference(tenant, principal, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('verify', 'StrategicPlan'))
  @Mutation(() => EvidenceItemType, {
    description:
      'Independently classifies an EvidenceItem as adequate or inadequate (enforcing dual-layer SoD verifiedBy != uploadedBy and distinguishing inadequate from missing evidence).',
  })
  verifyEvidence(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: VerifyEvidenceGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<EvidenceItemType> {
    return this.evidence.verifyEvidence(tenant, principal, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('verify', 'StrategicPlan'))
  @Mutation(() => ReconcileEvidenceResultType, {
    description:
      'Reconciles reported performance against calculated performance, evidence completeness, and lineage references, raising deduplicated non-punitive review exceptions in Phase 3 Exception Management (AGENTS.md C4, C10).',
  })
  reconcilePerformanceEvidence(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: ReconcilePerformanceEvidenceGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<ReconcileEvidenceResultType> {
    return this.evidence.reconcilePerformanceEvidence(
      tenant,
      principal,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @CheckPolicies((ability) => ability.can('create', 'StrategicPlan'))
  @Mutation(() => GovernanceReportSnapshotTypeObj, {
    description:
      'Captures a deterministic, SHA-256 fingerprinted draft historical GovernanceReportSnapshot for a performance plan version and reporting period.',
  })
  captureGovernanceReportSnapshot(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: CaptureGovernanceReportSnapshotGqlInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<GovernanceReportSnapshotTypeObj> {
    return this.evidence.captureReportSnapshot(tenant, principal, input, idempotencyKey, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'StrategicPlan'))
  @Mutation(() => GovernanceReportSnapshotTypeObj, {
    description:
      'Independently approves and locks a draft GovernanceReportSnapshot (enforcing dual-layer SoD approvedBy != generatedBy and preserving prior approved versions as superseded).',
  })
  approveGovernanceReportSnapshot(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Args('input') input: ApproveGovernanceReportSnapshotGqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<GovernanceReportSnapshotTypeObj> {
    return this.evidence.approveReportSnapshot(tenant, principal, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('manage', 'StrategicPlan'))
  @Mutation(() => GovernanceSprint4SyntheticImportResultType, {
    description:
      'Idempotently imports deterministic synthetic Phase 5 Sprint 4 evidence portfolios, reconciliation exceptions, and locked report snapshots for any of the 8 SA metros (demo tenants only; AGENTS.md C7).',
  })
  importSyntheticGovernanceSprint4(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: ImportSyntheticGovernanceSprint4GqlInput,
    @CorrelationId() correlationId?: string,
  ): Promise<GovernanceSprint4SyntheticImportResultType> {
    return this.evidence.importSyntheticSprint4(tenant, principal, ability, input, correlationId);
  }
}
