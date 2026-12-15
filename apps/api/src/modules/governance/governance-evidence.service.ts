import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  EvidenceCategory,
  EvidenceItemStatus,
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceEvidenceRepository,
  GovernanceInvalidTransitionError,
  GovernanceVersionImmutableError,
  IdempotencyRepository,
  OutboxRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventRepository,
  SecurityEventSeverity,
  type EvidenceItemWithRelations,
  type EvidencePortfolioWithRelations,
  type EvidenceReferenceRecord,
  type EvidenceVerificationWithRelations,
  type GovernanceReportSnapshotWithRelations,
} from '@m360/database';
import {
  generateSyntheticGovernanceSprint4Dataset,
  GOVERNANCE_METRO_CODES,
  type GovernanceMetroCode,
} from '@m360/governance-engine';
import type { AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import { recordGovernanceEvidenceVerification, recordGovernanceOperation } from '@m360/telemetry';
import { Decimal } from 'decimal.js';
import { ZodError } from 'zod';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AddEvidenceReferenceGqlInput,
  ApproveGovernanceReportSnapshotGqlInput,
  CaptureGovernanceReportSnapshotGqlInput,
  CreateEvidencePortfolioGqlInput,
  EvidenceItemType,
  EvidencePortfoliosArgs,
  EvidencePortfolioType,
  EvidenceReferenceType,
  EvidenceVerificationResultsArgs,
  EvidenceVerificationType,
  GovernanceReportSnapshotsArgs,
  GovernanceReportSnapshotTypeObj,
  GovernanceSprint4SyntheticImportResultType,
  GovernanceVerificationFindingType,
  ImportSyntheticGovernanceSprint4GqlInput,
  ReconcileEvidenceResultType,
  ReconcilePerformanceEvidenceGqlInput,
  RegisterEvidenceGqlInput,
  VerifyEvidenceGqlInput,
} from './governance-evidence.types.js';

function toDec(val: { toString(): string } | string | null | undefined): Decimal | null {
  if (val === null || val === undefined) return null;
  return new Decimal(val.toString());
}

function parseFindings(raw: unknown): GovernanceVerificationFindingType[] {
  if (!Array.isArray(raw)) return [];
  const findings: GovernanceVerificationFindingType[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (
        typeof rec['code'] === 'string' &&
        typeof rec['severity'] === 'string' &&
        typeof rec['title'] === 'string' &&
        typeof rec['detail'] === 'string'
      ) {
        findings.push({
          code: rec['code'],
          severity: rec['severity'],
          indicatorOnly: rec['indicatorOnly'] !== false,
          title: rec['title'],
          detail: rec['detail'],
          affectedRefs: Array.isArray(rec['affectedRefs'])
            ? rec['affectedRefs'].filter((r): r is string => typeof r === 'string')
            : [],
        });
      }
    }
  }
  return findings;
}

function parseCategories(raw: unknown): EvidenceCategory[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(Object.values(EvidenceCategory));
  return raw.filter((v): v is EvidenceCategory => typeof v === 'string' && allowed.has(v));
}

function mapReference(ref: EvidenceReferenceRecord): EvidenceReferenceType {
  return {
    id: ref.id,
    evidenceItemId: ref.evidenceItemId,
    targetEntityType: ref.targetEntityType,
    targetEntityId: ref.targetEntityId,
    sourceSystemCode: ref.sourceSystemCode,
    sourceRecordRef: ref.sourceRecordRef,
    reportingPeriodCode: ref.reportingPeriodCode,
    notes: ref.notes,
    referenceSha256: ref.referenceSha256,
    createdBy: ref.createdBy,
    isSynthetic: ref.isSynthetic,
    createdAt: ref.createdAt,
  };
}

function mapItem(item: EvidenceItemWithRelations): EvidenceItemType {
  return {
    id: item.id,
    portfolioId: item.portfolioId,
    itemRef: item.itemRef,
    category: item.category,
    title: item.title,
    description: item.description,
    documentId: item.documentId,
    document: item.document
      ? {
          id: item.document.id,
          filename: item.document.filename,
          contentType: item.document.contentType,
          byteSize: item.document.byteSize,
          sha256: item.document.sha256,
        }
      : null,
    sourceSystemCode: item.sourceSystemCode,
    sourceRecordRef: item.sourceRecordRef,
    reportingPeriodCode: item.reportingPeriodCode,
    checksumSha256: item.checksumSha256,
    versionNumber: item.versionNumber,
    supersedesItemId: item.supersedesItemId,
    verificationStatus: item.verificationStatus,
    verificationComment: item.verificationComment,
    uploadedBy: item.uploadedBy,
    uploadedAt: item.uploadedAt,
    verifiedBy: item.verifiedBy,
    verifiedAt: item.verifiedAt,
    isSynthetic: item.isSynthetic,
    references: item.references.map(mapReference),
  };
}

function mapVerification(ver: EvidenceVerificationWithRelations): EvidenceVerificationType {
  return {
    id: ver.id,
    verificationRef: ver.verificationRef,
    portfolioId: ver.portfolioId,
    portfolioRef: ver.portfolio.portfolioRef,
    indicatorResultId: ver.indicatorResultId,
    indicatorCode: ver.indicatorResult.indicatorVersion.indicatorDefinition.code,
    indicatorName: ver.indicatorResult.indicatorVersion.indicatorDefinition.name,
    reportingPeriodCode: ver.indicatorResult.reportingPeriodCode,
    verificationTier: ver.verificationTier,
    verificationStatus: ver.verificationStatus,
    completenessStatus: ver.completenessStatus,
    reportedValue: toDec(ver.reportedValue),
    calculatedValue: toDec(ver.calculatedValue),
    varianceValue: toDec(ver.varianceValue),
    findingsCount: ver.findingsCount,
    findings: parseFindings(ver.findingsJson),
    reviewerNotes: ver.reviewerNotes,
    nonEndorsementNotice: ver.nonEndorsementNotice,
    exceptionId: ver.exceptionId,
    exception: ver.exception
      ? {
          id: ver.exception.id,
          exceptionRef: ver.exception.exceptionRef,
          status: ver.exception.status,
          severity: ver.exception.severity,
          recurrenceCount: ver.exception.recurrenceCount,
        }
      : null,
    submittedByRef: ver.submittedByRef,
    verifiedBy: ver.verifiedBy,
    verifiedAt: ver.verifiedAt,
    verificationSha256: ver.verificationSha256,
    isSynthetic: ver.isSynthetic,
  };
}

function mapPortfolio(p: EvidencePortfolioWithRelations): EvidencePortfolioType {
  return {
    id: p.id,
    portfolioRef: p.portfolioRef,
    indicatorResultId: p.indicatorResultId,
    performanceSubmissionId: p.performanceSubmissionId,
    indicatorCode: p.indicatorResult.indicatorVersion.indicatorDefinition.code,
    indicatorName: p.indicatorResult.indicatorVersion.indicatorDefinition.name,
    responsibleDepartment: p.indicatorResult.indicatorVersion.indicatorDefinition.responsibleDepartment,
    reportingPeriodCode: p.indicatorResult.reportingPeriodCode,
    planCode: p.indicatorResult.performancePlanVersion.performancePlan.code,
    planVersionNumber: p.indicatorResult.performancePlanVersion.versionNumber,
    title: p.title,
    description: p.description,
    requiredCategories: parseCategories(p.requiredCategoriesJson),
    minimumItemCount: p.minimumItemCount,
    completenessStatus: p.completenessStatus,
    completenessSummary: p.completenessSummary,
    createdBy: p.createdBy,
    isSynthetic: p.isSynthetic,
    version: p.version,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    items: p.items.map(mapItem),
    verifications: p.verifications.map((v) => ({
      id: v.id,
      verificationRef: v.verificationRef,
      portfolioId: v.portfolioId,
      portfolioRef: p.portfolioRef,
      indicatorResultId: v.indicatorResultId,
      indicatorCode: p.indicatorResult.indicatorVersion.indicatorDefinition.code,
      indicatorName: p.indicatorResult.indicatorVersion.indicatorDefinition.name,
      reportingPeriodCode: p.indicatorResult.reportingPeriodCode,
      verificationTier: v.verificationTier,
      verificationStatus: v.verificationStatus,
      completenessStatus: v.completenessStatus,
      reportedValue: toDec(v.reportedValue),
      calculatedValue: toDec(v.calculatedValue),
      varianceValue: toDec(v.varianceValue),
      findingsCount: v.findingsCount,
      findings: parseFindings(v.findingsJson),
      reviewerNotes: v.reviewerNotes,
      nonEndorsementNotice: v.nonEndorsementNotice,
      exceptionId: v.exceptionId,
      exception: v.exception
        ? {
            id: v.exception.id,
            exceptionRef: v.exception.exceptionRef,
            status: v.exception.status,
            severity: v.exception.severity,
            recurrenceCount: v.exception.recurrenceCount,
          }
        : null,
      submittedByRef: v.submittedByRef,
      verifiedBy: v.verifiedBy,
      verifiedAt: v.verifiedAt,
      verificationSha256: v.verificationSha256,
      isSynthetic: v.isSynthetic,
    })),
  };
}

function mapSnapshot(s: GovernanceReportSnapshotWithRelations): GovernanceReportSnapshotTypeObj {
  return {
    id: s.id,
    snapshotCode: s.snapshotCode,
    snapshotType: s.snapshotType,
    title: s.title,
    performancePlanVersionId: s.performancePlanVersionId,
    planCode: s.performancePlanVersion.performancePlan.code,
    planVersionNumber: s.performancePlanVersion.versionNumber,
    reportingPeriodCode: s.reportingPeriodCode,
    financialYearEnd: s.financialYearEnd,
    versionNumber: s.versionNumber,
    approvalStatus: s.approvalStatus,
    payloadJson: JSON.stringify(s.payloadJson),
    sourceReferencesJson: JSON.stringify(s.sourceReferencesJson),
    payloadSha256: s.payloadSha256,
    notes: s.notes,
    approvalNotes: s.approvalNotes,
    generatedBy: s.generatedBy,
    generatedAt: s.generatedAt,
    approvedBy: s.approvedBy,
    approvedAt: s.approvedAt,
    isDemonstrationSnapshot: s.isDemonstrationSnapshot,
    isSynthetic: s.isSynthetic,
  };
}

function toConnection<T extends { id: string }>(items: T[], hasNextPage: boolean): Connection<T> {
  const edges = items.map((node) => ({ cursor: encodeCursor(node.id), node }));
  return {
    edges,
    pageInfo: {
      hasNextPage,
      endCursor: edges[edges.length - 1]?.cursor ?? null,
    },
  };
}

/**
 * Application service for Phase 5 Sprint 4 — M360 Governance Portfolio of Evidence,
 * Performance Verification & Reconciliation, and Immutable Historical Report Snapshots.
 */
@Injectable()
export class GovernanceEvidenceService {
  private readonly repo = new GovernanceEvidenceRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();
  private readonly securityEventRepo = new SecurityEventRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  private mapDomainError(error: unknown): never {
    if (error instanceof ZodError) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      );
    }
    if (error instanceof GovernanceEntityNotFoundError) {
      throw m360Error(M360ErrorCode.NotFound, error.message);
    }
    if (error instanceof GovernanceCodeConflictError) {
      throw m360Error(M360ErrorCode.Conflict, error.message);
    }
    if (error instanceof GovernanceVersionImmutableError) {
      throw m360Error(M360ErrorCode.Conflict, error.message);
    }
    if (error instanceof GovernanceInvalidTransitionError) {
      if (error.message.toLowerCase().includes('segregation of duties')) {
        throw m360Error(M360ErrorCode.Forbidden, error.message);
      }
      throw m360Error(M360ErrorCode.BadUserInput, error.message);
    }
    throw error;
  }

  async listPortfolios(
    tenant: ResolvedTenantContext,
    args: EvidencePortfoliosArgs,
  ): Promise<Connection<EvidencePortfolioType>> {
    const start = Date.now();
    try {
      const afterId = args.after ? decodeCursor(args.after) : null;
      const result = await this.tenantContext.runInTenant(tenant, (tx) =>
        this.repo.listPortfolios(tx, {
          completenessStatus: args.completenessStatus,
          indicatorResultId: args.indicatorResultId,
          reportingPeriodCode: args.reportingPeriodCode,
          search: args.search,
          limit: args.first,
          afterId,
        }),
      );
      recordGovernanceOperation({
        operation: 'list_evidence_portfolios',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return toConnection(result.items.map(mapPortfolio), result.hasNextPage);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'list_evidence_portfolios',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async getPortfolio(tenant: ResolvedTenantContext, id: string): Promise<EvidencePortfolioType | null> {
    const row = await this.tenantContext.runInTenant(tenant, (tx) => this.repo.findPortfolioById(tx, id));
    return row ? mapPortfolio(row) : null;
  }

  async listVerificationResults(
    tenant: ResolvedTenantContext,
    args: EvidenceVerificationResultsArgs,
  ): Promise<Connection<EvidenceVerificationType>> {
    const start = Date.now();
    try {
      const afterId = args.after ? decodeCursor(args.after) : null;
      const result = await this.tenantContext.runInTenant(tenant, (tx) =>
        this.repo.listVerifications(tx, {
          portfolioId: args.portfolioId,
          indicatorResultId: args.indicatorResultId,
          verificationStatus: args.verificationStatus,
          verificationTier: args.verificationTier,
          limit: args.first,
          afterId,
        }),
      );
      recordGovernanceOperation({
        operation: 'list_evidence_verifications',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return toConnection(result.items.map(mapVerification), result.hasNextPage);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'list_evidence_verifications',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async listReportSnapshots(
    tenant: ResolvedTenantContext,
    args: GovernanceReportSnapshotsArgs,
  ): Promise<Connection<GovernanceReportSnapshotTypeObj>> {
    const start = Date.now();
    try {
      const afterId = args.after ? decodeCursor(args.after) : null;
      const result = await this.tenantContext.runInTenant(tenant, (tx) =>
        this.repo.listReportSnapshots(tx, {
          performancePlanVersionId: args.performancePlanVersionId,
          snapshotType: args.snapshotType,
          reportingPeriodCode: args.reportingPeriodCode,
          approvalStatus: args.approvalStatus,
          limit: args.first,
          afterId,
        }),
      );
      recordGovernanceOperation({
        operation: 'list_report_snapshots',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return toConnection(result.items.map(mapSnapshot), result.hasNextPage);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'list_report_snapshots',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async getReportSnapshot(
    tenant: ResolvedTenantContext,
    id: string,
  ): Promise<GovernanceReportSnapshotTypeObj | null> {
    const row = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.repo.findReportSnapshotById(tx, id),
    );
    return row ? mapSnapshot(row) : null;
  }

  async createPortfolio(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: CreateEvidencePortfolioGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<EvidencePortfolioType> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    try {
      const out = await this.tenantContext.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('createEvidencePortfolio', input);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key reused with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const existing = await this.repo.findPortfolioById(tx, (decision.response as { id: string }).id);
            if (existing) return existing;
          }
        }

        const created = await this.repo.createPortfolio(
          tx,
          {
            portfolioRef: input.portfolioRef,
            indicatorResultId: input.indicatorResultId,
            performanceSubmissionId: input.performanceSubmissionId ?? null,
            title: input.title,
            description: input.description ?? null,
            requiredCategories: input.requiredCategories,
            minimumItemCount: input.minimumItemCount,
            isSynthetic: input.isSynthetic,
          },
          principal.subject,
        );

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'governance.evidence_portfolio.created',
          objectType: 'EvidencePortfolio',
          objectId: created.id,
          diff: {
            portfolioRef: created.portfolioRef,
            indicatorResultId: created.indicatorResultId,
            completenessStatus: created.completenessStatus,
          },
          correlationId: corrId,
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: created.id });
        }
        return created;
      });
      recordGovernanceOperation({
        operation: 'create_evidence_portfolio',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapPortfolio(out);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'create_evidence_portfolio',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async registerEvidence(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: RegisterEvidenceGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<EvidenceItemType> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    try {
      const out = await this.tenantContext.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('registerEvidence', input);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key reused with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const savedId = (decision.response as { id: string }).id;
            const existing = await tx.db.evidenceItem.findUnique({
              where: { municipalityId_id: { municipalityId: tx.tenantId, id: savedId } },
              include: {
                document: {
                  select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
                },
                references: true,
              },
            });
            if (existing) return existing;
          }
        }

        const item = await this.repo.registerEvidenceItem(
          tx,
          {
            portfolioId: input.portfolioId,
            itemRef: input.itemRef,
            category: input.category,
            title: input.title,
            description: input.description ?? null,
            documentId: input.documentId ?? null,
            sourceSystemCode: input.sourceSystemCode,
            sourceRecordRef: input.sourceRecordRef,
            reportingPeriodCode: input.reportingPeriodCode,
            checksumSha256: input.checksumSha256,
            supersedesItemId: input.supersedesItemId ?? null,
            isSynthetic: input.isSynthetic,
          },
          principal.subject,
        );

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'governance.evidence_item.registered',
          objectType: 'EvidenceItem',
          objectId: item.id,
          diff: {
            portfolioId: item.portfolioId,
            itemRef: item.itemRef,
            versionNumber: item.versionNumber,
            category: item.category,
            checksumSha256: item.checksumSha256,
          },
          correlationId: corrId,
        });

        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.GOVERNANCE_EVIDENCE_REGISTERED,
          payload: {
            eventVersion: 1,
            evidenceItemId: item.id,
            portfolioId: item.portfolioId,
            category: item.category,
            versionNumber: item.versionNumber,
            isSynthetic: item.isSynthetic,
          },
          correlationId: corrId,
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: item.id });
        }
        return item;
      });

      recordGovernanceOperation({
        operation: 'register_evidence',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapItem(out);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'register_evidence',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async addEvidenceReference(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: AddEvidenceReferenceGqlInput,
    correlationId?: string,
  ): Promise<EvidenceReferenceType> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    try {
      const ref = await this.tenantContext.runInTenant(tenant, async (tx) => {
        const created = await this.repo.addEvidenceReference(
          tx,
          {
            evidenceItemId: input.evidenceItemId,
            targetEntityType: input.targetEntityType,
            targetEntityId: input.targetEntityId,
            sourceSystemCode: input.sourceSystemCode,
            sourceRecordRef: input.sourceRecordRef,
            reportingPeriodCode: input.reportingPeriodCode,
            notes: input.notes ?? null,
            isSynthetic: input.isSynthetic,
          },
          principal.subject,
        );

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'governance.evidence_reference.added',
          objectType: 'EvidenceReference',
          objectId: created.id,
          diff: {
            evidenceItemId: created.evidenceItemId,
            targetEntityType: created.targetEntityType,
            sourceSystemCode: created.sourceSystemCode,
            sourceRecordRef: created.sourceRecordRef,
          },
          correlationId: corrId,
        });
        return created;
      });
      recordGovernanceOperation({
        operation: 'add_evidence_reference',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapReference(ref);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'add_evidence_reference',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async verifyEvidence(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: VerifyEvidenceGqlInput,
    correlationId?: string,
  ): Promise<EvidenceItemType> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    if (
      input.verificationStatus !== EvidenceItemStatus.adequate &&
      input.verificationStatus !== EvidenceItemStatus.inadequate
    ) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        "verifyEvidence accepts only 'adequate' or 'inadequate' as a review decision.",
      );
    }
    try {
      const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
        try {
          const item = await this.repo.reviewEvidenceItem(
            tx,
            {
              evidenceItemId: input.evidenceItemId,
              verificationStatus: input.verificationStatus as 'adequate' | 'inadequate',
              verificationComment: input.verificationComment,
            },
            principal.subject,
          );
          await this.auditRepo.append(tx, {
            actor: principal.subject,
            action: 'governance.evidence_item.verified',
            objectType: 'EvidenceItem',
            objectId: item.id,
            diff: {
              verificationStatus: item.verificationStatus,
              portfolioId: item.portfolioId,
            },
            correlationId: corrId,
          });
          return item;
        } catch (err) {
          if (
            err instanceof GovernanceInvalidTransitionError &&
            err.message.toLowerCase().includes('segregation of duties')
          ) {
            await this.securityEventRepo.record(tx, {
              category: SecurityEventCategory.authorisation,
              severity: SecurityEventSeverity.warning,
              eventType: 'governance.evidence_item.sod_violation',
              outcome: SecurityEventOutcome.denied,
              actor: principal.subject,
              resource: `EvidenceItem:${input.evidenceItemId}`,
              details: { reason: 'Blocked self-verification of uploaded evidence item.' },
              correlationId: corrId,
            });
          }
          throw err;
        }
      });

      recordGovernanceOperation({
        operation: 'verify_evidence',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapItem(updated);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'verify_evidence',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async reconcilePerformanceEvidence(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: ReconcilePerformanceEvidenceGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ReconcileEvidenceResultType> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    try {
      const result = await this.tenantContext.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('reconcilePerformanceEvidence', input);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key reused with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const saved = decision.response as { id: string; exceptionOutcome: string };
            const existing = await tx.db.evidenceVerification.findUnique({
              where: { municipalityId_id: { municipalityId: tx.tenantId, id: saved.id } },
              include: {
                portfolio: {
                  select: { id: true, portfolioRef: true, title: true, completenessStatus: true },
                },
                indicatorResult: {
                  select: {
                    id: true,
                    reportingPeriodCode: true,
                    resultValue: true,
                    outcome: true,
                    indicatorVersion: {
                      select: {
                        id: true,
                        versionNumber: true,
                        indicatorDefinition: {
                          select: { id: true, code: true, name: true, responsibleDepartment: true },
                        },
                      },
                    },
                  },
                },
                exception: {
                  select: {
                    id: true,
                    exceptionRef: true,
                    status: true,
                    severity: true,
                    recurrenceCount: true,
                  },
                },
              },
            });
            if (existing) {
              return { verification: existing, exceptionOutcome: saved.exceptionOutcome };
            }
          }
        }

        try {
          const { verification, exceptionOutcome } = await this.repo.reconcileAndVerifyPortfolio(
            tx,
            {
              portfolioId: input.portfolioId,
              verificationTier: input.verificationTier,
              reportedValueOverride: input.reportedValueOverride ?? null,
              numericTolerance: input.numericTolerance,
              approvedExclusionRef: input.approvedExclusionRef ?? null,
              reviewerNotes: input.reviewerNotes,
              raiseExceptionIfFindings: input.raiseExceptionIfFindings,
              isSynthetic: input.isSynthetic,
            },
            principal.subject,
          );

          await this.auditRepo.append(tx, {
            actor: principal.subject,
            action: 'governance.evidence.reconciled',
            objectType: 'EvidenceVerification',
            objectId: verification.id,
            diff: {
              verificationRef: verification.verificationRef,
              verificationTier: verification.verificationTier,
              verificationStatus: verification.verificationStatus,
              completenessStatus: verification.completenessStatus,
              findingsCount: verification.findingsCount,
              exceptionId: verification.exceptionId,
              exceptionOutcome,
            },
            correlationId: corrId,
          });

          await this.outboxRepo.publish(tx, {
            topic:
              verification.exceptionId !== null
                ? DomainEvent.GOVERNANCE_RECONCILIATION_EXCEPTION_RAISED
                : DomainEvent.GOVERNANCE_EVIDENCE_VERIFIED,
            payload: {
              eventVersion: 1,
              verificationId: verification.id,
              portfolioId: verification.portfolioId,
              verificationTier: verification.verificationTier,
              verificationStatus: verification.verificationStatus,
              findingsCount: verification.findingsCount,
              exceptionId: verification.exceptionId,
              isSynthetic: verification.isSynthetic,
            },
            correlationId: corrId,
          });

          if (idempotencyKey) {
            await this.idempotencyRepo.complete(tx, idempotencyKey, {
              id: verification.id,
              exceptionOutcome,
            });
          }

          return { verification, exceptionOutcome };
        } catch (err) {
          if (
            err instanceof GovernanceInvalidTransitionError &&
            err.message.toLowerCase().includes('segregation of duties')
          ) {
            await this.securityEventRepo.record(tx, {
              category: SecurityEventCategory.authorisation,
              severity: SecurityEventSeverity.warning,
              eventType: 'governance.verification.sod_violation',
              outcome: SecurityEventOutcome.denied,
              actor: principal.subject,
              resource: `EvidencePortfolio:${input.portfolioId}`,
              details: { reason: 'Blocked self-verification of performance result / portfolio.' },
              correlationId: corrId,
            });
          }
          throw err;
        }
      });

      const parsedFindings = parseFindings(result.verification.findingsJson);
      recordGovernanceEvidenceVerification({
        verificationTier: result.verification.verificationTier,
        verificationStatus: result.verification.verificationStatus,
        findingCodes: parsedFindings.map((f) => f.code),
      });
      recordGovernanceOperation({
        operation: 'reconcile_performance_evidence',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });

      return {
        verification: mapVerification(result.verification),
        exceptionOutcome: result.exceptionOutcome,
      };
    } catch (error) {
      recordGovernanceOperation({
        operation: 'reconcile_performance_evidence',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async captureReportSnapshot(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: CaptureGovernanceReportSnapshotGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<GovernanceReportSnapshotTypeObj> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    try {
      const snap = await this.tenantContext.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const reqHash = computeRequestHash('captureGovernanceReportSnapshot', input);
          const decision = await this.idempotencyRepo.begin(tx, idempotencyKey, reqHash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key reused with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const existing = await this.repo.findReportSnapshotById(
              tx,
              (decision.response as { id: string }).id,
            );
            if (existing) return existing;
          }
        }

        const created = await this.repo.captureReportSnapshot(
          tx,
          {
            snapshotCode: input.snapshotCode,
            snapshotType: input.snapshotType,
            title: input.title,
            performancePlanVersionId: input.performancePlanVersionId,
            reportingPeriodCode: input.reportingPeriodCode,
            financialYearEnd: input.financialYearEnd,
            notes: input.notes ?? null,
            isDemonstrationSnapshot: input.isDemonstrationSnapshot,
            isSynthetic: input.isSynthetic,
          },
          principal.subject,
        );

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'governance.report_snapshot.captured',
          objectType: 'GovernanceReportSnapshot',
          objectId: created.id,
          diff: {
            snapshotCode: created.snapshotCode,
            versionNumber: created.versionNumber,
            payloadSha256: created.payloadSha256,
          },
          correlationId: corrId,
        });

        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, { id: created.id });
        }
        return created;
      });
      recordGovernanceOperation({
        operation: 'capture_report_snapshot',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapSnapshot(snap);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'capture_report_snapshot',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async approveReportSnapshot(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: ApproveGovernanceReportSnapshotGqlInput,
    correlationId?: string,
  ): Promise<GovernanceReportSnapshotTypeObj> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    try {
      const approved = await this.tenantContext.runInTenant(tenant, async (tx) => {
        try {
          const snap = await this.repo.approveReportSnapshot(
            tx,
            {
              snapshotId: input.snapshotId,
              approvalNotes: input.approvalNotes,
            },
            principal.subject,
          );

          await this.auditRepo.append(tx, {
            actor: principal.subject,
            action: 'governance.report_snapshot.approved',
            objectType: 'GovernanceReportSnapshot',
            objectId: snap.id,
            diff: {
              snapshotCode: snap.snapshotCode,
              versionNumber: snap.versionNumber,
              approvalStatus: snap.approvalStatus,
              payloadSha256: snap.payloadSha256,
            },
            correlationId: corrId,
          });

          await this.outboxRepo.publish(tx, {
            topic: DomainEvent.GOVERNANCE_REPORT_SNAPSHOT_LOCKED,
            payload: {
              eventVersion: 1,
              snapshotId: snap.id,
              snapshotCode: snap.snapshotCode,
              versionNumber: snap.versionNumber,
              payloadSha256: snap.payloadSha256,
              isSynthetic: snap.isSynthetic,
            },
            correlationId: corrId,
          });

          return snap;
        } catch (err) {
          if (
            err instanceof GovernanceInvalidTransitionError &&
            err.message.toLowerCase().includes('segregation of duties')
          ) {
            await this.securityEventRepo.record(tx, {
              category: SecurityEventCategory.authorisation,
              severity: SecurityEventSeverity.warning,
              eventType: 'governance.report_snapshot.sod_violation',
              outcome: SecurityEventOutcome.denied,
              actor: principal.subject,
              resource: `GovernanceReportSnapshot:${input.snapshotId}`,
              details: { reason: 'Blocked self-approval of generated governance report snapshot.' },
              correlationId: corrId,
            });
          }
          throw err;
        }
      });

      recordGovernanceOperation({
        operation: 'approve_report_snapshot',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapSnapshot(approved);
    } catch (error) {
      recordGovernanceOperation({
        operation: 'approve_report_snapshot',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }

  async importSyntheticSprint4(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: ImportSyntheticGovernanceSprint4GqlInput,
    correlationId?: string,
  ): Promise<GovernanceSprint4SyntheticImportResultType> {
    const start = Date.now();
    const corrId = correlationId ?? randomUUID();
    if (!tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic governance datasets may never enter a non-demo municipal tenant database (AGENTS.md C7).',
      );
    }
    const metro = input.metroCode.trim().toUpperCase() as GovernanceMetroCode;
    if (!GOVERNANCE_METRO_CODES.includes(metro)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Unsupported metroCode '${input.metroCode}'. Expected one of: ${GOVERNANCE_METRO_CODES.join(', ')}.`,
      );
    }
    try {
      const dataset = generateSyntheticGovernanceSprint4Dataset(metro);
      const summary = await this.tenantContext.runInTenant(tenant, async (tx) => {
        const res = await this.repo.importSyntheticGovernanceSprint4(tx, dataset, principal.subject);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'governance.sprint4.synthetic_imported',
          objectType: 'EvidencePortfolio',
          objectId: `synthetic:${metro}`,
          diff: { ...res },
          correlationId: corrId,
        });
        return res;
      });
      recordGovernanceOperation({
        operation: 'import_synthetic_governance_sprint4',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return summary;
    } catch (error) {
      recordGovernanceOperation({
        operation: 'import_synthetic_governance_sprint4',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      this.mapDomainError(error);
    }
  }
}
