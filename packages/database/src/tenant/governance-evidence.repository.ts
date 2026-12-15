import { createHash, randomUUID } from 'node:crypto';

import {
  addEvidenceReferenceInputSchema,
  approveGovernanceReportSnapshotInputSchema,
  assertDistinctGovernanceActors,
  captureGovernanceReportSnapshotInputSchema,
  computeEvidenceReferenceSha256,
  computeEvidenceVerificationSha256,
  computeReportSnapshotSha256,
  computeVerificationExceptionFingerprint,
  createEvidencePortfolioInputSchema,
  evaluateEvidenceCompleteness,
  GOVERNANCE_VERIFICATION_DISCLAIMER,
  reconcilePerformanceEvidence,
  reconcilePerformanceEvidenceInputSchema,
  registerEvidenceItemInputSchema,
  reviewEvidenceItemInputSchema,
  type AddEvidenceReferenceInput,
  type ApproveGovernanceReportSnapshotInput,
  type CaptureGovernanceReportSnapshotInput,
  type CreateEvidencePortfolioInput,
  type EvidenceCategoryCode,
  type EvidenceVerificationStatusCode,
  type GovernanceReportSnapshotTypeCode,
  type PerformanceVerificationFindingCode,
  type PortfolioCompletenessStatusCode,
  type ReconcilePerformanceEvidenceInput,
  type RegisterEvidenceItemInput,
  type ReviewEvidenceItemInput,
  type SyntheticGovernanceSprint4Dataset,
  type VerificationTierCode,
} from '@m360/governance-engine';
import Decimal from 'decimal.js';

import {
  EvidenceItemStatus,
  ExceptionCategory,
  ExceptionPriority,
  Prisma,
  ReportSnapshotApprovalStatus,
  RuleFactType,
  RuleSeverity,
  RuleVersionStatus,
} from '../generated/tenant-prisma/client.js';
import { ExceptionRepository } from './exception.repository.js';
import {
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceInvalidTransitionError,
  GovernanceVersionImmutableError,
} from './governance-strategy.repository.js';
import type { TenantTx } from './tenant-context.js';

const GOVERNANCE_VERIFICATION_RULE_CODE = 'M360-GOV-VER-001';

const PORTFOLIO_INCLUDE = {
  indicatorResult: {
    select: {
      id: true,
      reportingPeriodCode: true,
      resultValue: true,
      outcome: true,
      isLocked: true,
      recordedBy: true,
      indicatorVersion: {
        select: {
          id: true,
          versionNumber: true,
          indicatorDefinition: {
            select: {
              id: true,
              code: true,
              name: true,
              targetDirection: true,
              unitOfMeasure: true,
              responsibleDepartment: true,
            },
          },
        },
      },
      performancePlanVersion: {
        select: {
          id: true,
          versionNumber: true,
          title: true,
          performancePlan: { select: { id: true, code: true, name: true, financialYearEnd: true } },
        },
      },
    },
  },
  performanceSubmission: {
    select: {
      id: true,
      submissionRef: true,
      status: true,
      submittedBy: true,
    },
  },
  items: {
    include: {
      document: {
        select: {
          id: true,
          filename: true,
          contentType: true,
          byteSize: true,
          sha256: true,
        },
      },
      references: {
        orderBy: [{ createdAt: 'asc' as const }],
      },
    },
    orderBy: [{ createdAt: 'asc' as const }],
  },
  verifications: {
    include: {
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
    orderBy: [{ verifiedAt: 'desc' as const }],
  },
} satisfies Prisma.EvidencePortfolioInclude;

const VERIFICATION_INCLUDE = {
  portfolio: {
    select: {
      id: true,
      portfolioRef: true,
      title: true,
      completenessStatus: true,
    },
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
            select: {
              id: true,
              code: true,
              name: true,
              responsibleDepartment: true,
            },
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
} satisfies Prisma.EvidenceVerificationInclude;

const SNAPSHOT_INCLUDE = {
  performancePlanVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      performancePlan: {
        select: {
          id: true,
          code: true,
          name: true,
          financialYearEnd: true,
        },
      },
    },
  },
} satisfies Prisma.GovernanceReportSnapshotInclude;

export type EvidencePortfolioWithRelations = Prisma.EvidencePortfolioGetPayload<{
  include: typeof PORTFOLIO_INCLUDE;
}>;
export type EvidenceVerificationWithRelations = Prisma.EvidenceVerificationGetPayload<{
  include: typeof VERIFICATION_INCLUDE;
}>;
export type GovernanceReportSnapshotWithRelations = Prisma.GovernanceReportSnapshotGetPayload<{
  include: typeof SNAPSHOT_INCLUDE;
}>;
export type EvidenceItemWithRelations = Prisma.EvidenceItemGetPayload<{
  include: {
    document: { select: { id: true; filename: true; contentType: true; byteSize: true; sha256: true } };
    references: true;
  };
}>;
export type EvidenceReferenceRecord = Prisma.EvidenceReferenceGetPayload<Record<string, never>>;

export interface ListEvidencePortfoliosOptions {
  completenessStatus?: PortfolioCompletenessStatusCode;
  indicatorResultId?: string;
  reportingPeriodCode?: string;
  search?: string;
  limit: number;
  afterId?: string | null;
}

export interface ListEvidenceVerificationsOptions {
  portfolioId?: string;
  indicatorResultId?: string;
  verificationStatus?: EvidenceVerificationStatusCode;
  verificationTier?: VerificationTierCode;
  limit: number;
  afterId?: string | null;
}

export interface ListReportSnapshotsOptions {
  performancePlanVersionId?: string;
  snapshotType?: GovernanceReportSnapshotTypeCode;
  reportingPeriodCode?: string;
  approvalStatus?: 'draft' | 'approved' | 'superseded';
  limit: number;
  afterId?: string | null;
}

export interface GovernanceSprint4SyntheticImportSummary {
  metroCode: string;
  portfoliosImported: number;
  itemsImported: number;
  referencesImported: number;
  verificationsRecorded: number;
  exceptionsRaisedOrLinked: number;
  reportSnapshotsImported: number;
}

function parseRequiredCategories(json: Prisma.JsonValue): EvidenceCategoryCode[] {
  if (!Array.isArray(json)) return [];
  return json.filter((entry): entry is EvidenceCategoryCode => typeof entry === 'string');
}

function parseWarnings(json: Prisma.JsonValue): string[] {
  if (!Array.isArray(json)) return [];
  return json.filter((entry): entry is string => typeof entry === 'string');
}

function mapExceptionCategory(codes: readonly PerformanceVerificationFindingCode[]): ExceptionCategory {
  if (
    codes.includes('missing_evidence') ||
    codes.includes('inadequate_evidence') ||
    codes.includes('unsupported_reported_result')
  ) {
    return ExceptionCategory.evidence_gap;
  }
  if (codes.includes('duplicate_supporting_record')) {
    return ExceptionCategory.duplicate_transaction;
  }
  if (codes.includes('reported_vs_calculated_variance') || codes.includes('methodology_mismatch')) {
    return ExceptionCategory.reconciliation_gap;
  }
  return ExceptionCategory.data_quality;
}

function mapSeverityAndPriority(highest: 'low' | 'medium' | 'high' | 'critical' | null): {
  severity: RuleSeverity;
  priority: ExceptionPriority;
} {
  switch (highest) {
    case 'critical':
      return { severity: RuleSeverity.critical, priority: ExceptionPriority.critical };
    case 'high':
      return { severity: RuleSeverity.high, priority: ExceptionPriority.high };
    case 'low':
      return { severity: RuleSeverity.low, priority: ExceptionPriority.low };
    default:
      return { severity: RuleSeverity.medium, priority: ExceptionPriority.medium };
  }
}

function mapPgError(error: unknown, fallbackContext: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      throw new GovernanceCodeConflictError(`Duplicate code/reference conflict during ${fallbackContext}.`);
    }
    if (error.code === 'P2003') {
      throw new GovernanceEntityNotFoundError(
        `Referenced parent record does not exist (${fallbackContext}).`,
      );
    }
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (
    msg.includes('ev_item_sod_chk') ||
    msg.includes('ev_ver_sod_chk') ||
    msg.includes('gov_rep_snap_sod_chk')
  ) {
    throw new GovernanceInvalidTransitionError(
      `Segregation of duties violation blocked by database constraint during ${fallbackContext}.`,
    );
  }
  throw error;
}

/**
 * Tenant-scoped repository for Phase 5 Sprint 4 — M360 Governance Portfolio of Evidence,
 * Performance Verification & Reconciliation (reusing Phase 1 `tenant.document` and Phase 3
 * `tenant.exception`), and Immutable Historical Report Snapshots.
 * Strictly `TenantTx`-only (`AGENTS.md` C2, C4, C7, C10).
 */
export class GovernanceEvidenceRepository {
  private readonly exceptionRepo = new ExceptionRepository();

  async listPortfolios(
    tx: TenantTx,
    opts: ListEvidencePortfoliosOptions,
  ): Promise<{ items: EvidencePortfolioWithRelations[]; hasNextPage: boolean }> {
    const rows = await tx.db.evidencePortfolio.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.completenessStatus ? { completenessStatus: opts.completenessStatus } : {}),
        ...(opts.indicatorResultId ? { indicatorResultId: opts.indicatorResultId } : {}),
        ...(opts.reportingPeriodCode
          ? { indicatorResult: { reportingPeriodCode: opts.reportingPeriodCode } }
          : {}),
        ...(opts.search
          ? {
              OR: [
                { portfolioRef: { contains: opts.search, mode: 'insensitive' } },
                { title: { contains: opts.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: PORTFOLIO_INCLUDE,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId
        ? {
            cursor: { municipalityId_id: { municipalityId: tx.tenantId, id: opts.afterId } },
            skip: 1,
          }
        : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return {
      items: hasNextPage ? rows.slice(0, opts.limit) : rows,
      hasNextPage,
    };
  }

  async findPortfolioById(tx: TenantTx, portfolioId: string): Promise<EvidencePortfolioWithRelations | null> {
    return tx.db.evidencePortfolio.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: portfolioId } },
      include: PORTFOLIO_INCLUDE,
    });
  }

  async createPortfolio(
    tx: TenantTx,
    rawInput: CreateEvidencePortfolioInput,
    actorSubject: string,
  ): Promise<EvidencePortfolioWithRelations> {
    const input = createEvidencePortfolioInputSchema.parse(rawInput);

    const result = await tx.db.indicatorResult.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.indicatorResultId } },
      include: { submission: { select: { id: true } } },
    });
    if (!result) {
      throw new GovernanceEntityNotFoundError(
        `IndicatorResult ${input.indicatorResultId} was not found in this municipality.`,
      );
    }

    const submissionId = input.performanceSubmissionId ?? result.submission?.id ?? null;
    if (submissionId) {
      const sub = await tx.db.performanceSubmission.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: submissionId } },
        select: { id: true },
      });
      if (!sub) {
        throw new GovernanceEntityNotFoundError(
          `PerformanceSubmission ${submissionId} was not found in this municipality.`,
        );
      }
    }

    const initialEval = evaluateEvidenceCompleteness({
      requiredCategories: input.requiredCategories,
      minimumItemCount: input.minimumItemCount,
      items: [],
    });

    try {
      return await tx.db.evidencePortfolio.create({
        data: {
          municipalityId: tx.tenantId,
          portfolioRef: input.portfolioRef,
          indicatorResultId: input.indicatorResultId,
          performanceSubmissionId: submissionId,
          title: input.title,
          description: input.description ?? null,
          requiredCategoriesJson: input.requiredCategories,
          minimumItemCount: input.minimumItemCount,
          completenessStatus: initialEval.completenessStatus,
          completenessSummary: initialEval.summary,
          createdBy: actorSubject,
          isSynthetic: input.isSynthetic,
        },
        include: PORTFOLIO_INCLUDE,
      });
    } catch (error) {
      mapPgError(error, 'createPortfolio');
    }
  }

  private async recalculatePortfolioCompleteness(
    tx: TenantTx,
    portfolioId: string,
  ): Promise<EvidencePortfolioWithRelations> {
    const portfolio = await tx.db.evidencePortfolio.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: portfolioId } },
      include: { items: true },
    });
    if (!portfolio) {
      throw new GovernanceEntityNotFoundError(`EvidencePortfolio ${portfolioId} was not found.`);
    }

    const evaluation = evaluateEvidenceCompleteness({
      requiredCategories: parseRequiredCategories(portfolio.requiredCategoriesJson),
      minimumItemCount: portfolio.minimumItemCount,
      items: portfolio.items.map((item) => ({
        id: item.id,
        itemRef: item.itemRef,
        category: item.category,
        verificationStatus: item.verificationStatus,
        reportingPeriodCode: item.reportingPeriodCode,
      })),
    });

    return tx.db.evidencePortfolio.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: portfolioId } },
      data: {
        completenessStatus: evaluation.completenessStatus,
        completenessSummary: evaluation.summary,
        version: { increment: 1 },
      },
      include: PORTFOLIO_INCLUDE,
    });
  }

  async registerEvidenceItem(
    tx: TenantTx,
    rawInput: RegisterEvidenceItemInput,
    actorSubject: string,
  ): Promise<EvidenceItemWithRelations> {
    const input = registerEvidenceItemInputSchema.parse(rawInput);

    const portfolio = await tx.db.evidencePortfolio.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.portfolioId } },
      select: { id: true },
    });
    if (!portfolio) {
      throw new GovernanceEntityNotFoundError(
        `EvidencePortfolio ${input.portfolioId} was not found in this municipality.`,
      );
    }

    let effectiveChecksum = input.checksumSha256;
    if (input.documentId) {
      const doc = await tx.db.document.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.documentId } },
        select: { id: true, sha256: true, deletedAt: true },
      });
      if (!doc || doc.deletedAt !== null) {
        throw new GovernanceEntityNotFoundError(
          `Document ${input.documentId} was not found or has been deleted in this municipality.`,
        );
      }
      effectiveChecksum = doc.sha256.toLowerCase();
    }

    let nextVersion = 1;
    if (input.supersedesItemId) {
      const prior = await tx.db.evidenceItem.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.supersedesItemId } },
      });
      if (!prior || prior.portfolioId !== input.portfolioId) {
        throw new GovernanceEntityNotFoundError(
          `Superseded EvidenceItem ${input.supersedesItemId} was not found in this portfolio.`,
        );
      }
      await tx.db.evidenceItem.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: prior.id } },
        data: { verificationStatus: EvidenceItemStatus.superseded },
      });
      nextVersion = prior.versionNumber + 1;
    } else {
      const latestSameRef = await tx.db.evidenceItem.findFirst({
        where: {
          municipalityId: tx.tenantId,
          portfolioId: input.portfolioId,
          itemRef: input.itemRef,
        },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });
      if (latestSameRef) {
        nextVersion = latestSameRef.versionNumber + 1;
      }
    }

    try {
      const item = await tx.db.evidenceItem.create({
        data: {
          municipalityId: tx.tenantId,
          portfolioId: input.portfolioId,
          itemRef: input.itemRef,
          category: input.category,
          title: input.title,
          description: input.description ?? null,
          documentId: input.documentId ?? null,
          sourceSystemCode: input.sourceSystemCode,
          sourceRecordRef: input.sourceRecordRef,
          reportingPeriodCode: input.reportingPeriodCode,
          checksumSha256: effectiveChecksum,
          versionNumber: nextVersion,
          supersedesItemId: input.supersedesItemId ?? null,
          verificationStatus: EvidenceItemStatus.pending_review,
          uploadedBy: actorSubject,
          isSynthetic: input.isSynthetic,
        },
        include: {
          document: {
            select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
          },
          references: true,
        },
      });

      await this.recalculatePortfolioCompleteness(tx, input.portfolioId);
      return item;
    } catch (error) {
      mapPgError(error, 'registerEvidenceItem');
    }
  }

  async addEvidenceReference(
    tx: TenantTx,
    rawInput: AddEvidenceReferenceInput,
    actorSubject: string,
  ): Promise<EvidenceReferenceRecord> {
    const input = addEvidenceReferenceInputSchema.parse(rawInput);

    const item = await tx.db.evidenceItem.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.evidenceItemId } },
      select: { id: true },
    });
    if (!item) {
      throw new GovernanceEntityNotFoundError(
        `EvidenceItem ${input.evidenceItemId} was not found in this municipality.`,
      );
    }

    const referenceSha256 = computeEvidenceReferenceSha256({
      evidenceItemId: input.evidenceItemId,
      targetEntityType: input.targetEntityType,
      targetEntityId: input.targetEntityId,
      sourceSystemCode: input.sourceSystemCode,
      sourceRecordRef: input.sourceRecordRef,
      reportingPeriodCode: input.reportingPeriodCode,
    });

    return tx.db.evidenceReference.create({
      data: {
        municipalityId: tx.tenantId,
        evidenceItemId: input.evidenceItemId,
        targetEntityType: input.targetEntityType,
        targetEntityId: input.targetEntityId,
        sourceSystemCode: input.sourceSystemCode,
        sourceRecordRef: input.sourceRecordRef,
        reportingPeriodCode: input.reportingPeriodCode,
        notes: input.notes ?? null,
        referenceSha256,
        createdBy: actorSubject,
        isSynthetic: input.isSynthetic,
      },
    });
  }

  async reviewEvidenceItem(
    tx: TenantTx,
    rawInput: ReviewEvidenceItemInput,
    reviewerSubject: string,
  ): Promise<EvidenceItemWithRelations> {
    const input = reviewEvidenceItemInputSchema.parse(rawInput);

    const existing = await tx.db.evidenceItem.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.evidenceItemId } },
    });
    if (!existing) {
      throw new GovernanceEntityNotFoundError(
        `EvidenceItem ${input.evidenceItemId} was not found in this municipality.`,
      );
    }
    if (existing.verificationStatus === EvidenceItemStatus.superseded) {
      throw new GovernanceVersionImmutableError(
        `EvidenceItem ${existing.itemRef} v${String(existing.versionNumber)} is superseded and cannot be reviewed.`,
      );
    }

    try {
      assertDistinctGovernanceActors(existing.uploadedBy, reviewerSubject, 'reviewEvidenceItem');
    } catch (error) {
      throw new GovernanceInvalidTransitionError(
        error instanceof Error ? error.message : 'Segregation of duties violation.',
      );
    }

    try {
      const updated = await tx.db.evidenceItem.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          verificationStatus: input.verificationStatus,
          verificationComment: input.verificationComment,
          verifiedBy: reviewerSubject,
          verifiedAt: new Date(),
        },
        include: {
          document: {
            select: { id: true, filename: true, contentType: true, byteSize: true, sha256: true },
          },
          references: true,
        },
      });
      await this.recalculatePortfolioCompleteness(tx, existing.portfolioId);
      return updated;
    } catch (error) {
      mapPgError(error, 'reviewEvidenceItem');
    }
  }

  private async ensureGovernanceVerificationRule(
    tx: TenantTx,
    actorSubject: string,
    isSynthetic: boolean,
  ): Promise<{ businessRuleId: string; ruleVersionId: string }> {
    const existing = await tx.db.businessRule.findUnique({
      where: {
        municipalityId_code: {
          municipalityId: tx.tenantId,
          code: GOVERNANCE_VERIFICATION_RULE_CODE,
        },
      },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (existing && existing.activeVersionId) {
      return { businessRuleId: existing.id, ruleVersionId: existing.activeVersionId };
    }
    if (existing && existing.versions[0]) {
      return { businessRuleId: existing.id, ruleVersionId: existing.versions[0].id };
    }

    const ruleConfig = {
      code: GOVERNANCE_VERIFICATION_RULE_CODE,
      name: 'Governance Performance Verification & Evidence Reconciliation Discrepancy',
      targetFactType: RuleFactType.reconciliation_result,
      severity: RuleSeverity.high,
      priority: 20,
      indicatorOnly: true,
      conditions: {
        all: [{ field: 'findingsCount', operator: 'GREATER_THAN', value: 0 }],
      },
      action: {
        type: 'CREATE_EXCEPTION',
        assignmentGroup: 'PERFORMANCE_ASSURANCE',
        requireIndependentVerification: true,
      },
    };
    const ruleHash = createHash('sha256').update(JSON.stringify(ruleConfig)).digest('hex');

    const rule = await tx.db.businessRule.create({
      data: {
        municipalityId: tx.tenantId,
        code: GOVERNANCE_VERIFICATION_RULE_CODE,
        name: ruleConfig.name,
        description:
          'Raises non-punitive indicators for authorised municipal review when reported performance diverges from calculated performance or Portfolio of Evidence requirements (AGENTS.md C4, Phase 5 §14).',
        targetFactType: RuleFactType.reconciliation_result,
        severity: RuleSeverity.high,
        priority: 20,
        departmentScope: 'Performance Management & Internal Audit',
        suppressionWindowMinutes: 1440,
        isActive: true,
        isSystemDefault: true,
        isSynthetic,
      },
    });

    const ver = await tx.db.ruleVersion.create({
      data: {
        municipalityId: tx.tenantId,
        businessRuleId: rule.id,
        versionNumber: 1,
        ruleConfigJson: ruleConfig,
        ruleConfigSha256: ruleHash,
        status: RuleVersionStatus.active,
        effectiveFrom: new Date('2026-07-01T00:00:00Z'),
        createdBy: actorSubject,
        publishedBy: actorSubject,
        publishedAt: new Date(),
      },
    });

    await tx.db.businessRule.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: rule.id } },
      data: { activeVersionId: ver.id },
    });

    return { businessRuleId: rule.id, ruleVersionId: ver.id };
  }

  async reconcileAndVerifyPortfolio(
    tx: TenantTx,
    rawInput: ReconcilePerformanceEvidenceInput,
    verifierSubject: string,
    opts?: { verificationRefOverride?: string; submittedByOverride?: string | null },
  ): Promise<{
    verification: EvidenceVerificationWithRelations;
    exceptionOutcome: 'none' | 'created' | 'deduplicated' | 'suppressed';
  }> {
    const input = reconcilePerformanceEvidenceInputSchema.parse(rawInput);

    const portfolio = await tx.db.evidencePortfolio.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.portfolioId } },
      include: {
        items: { include: { references: true } },
        performanceSubmission: true,
        indicatorResult: {
          include: {
            calculationExecution: {
              include: { calculationMethodology: true },
            },
            indicatorVersion: {
              include: {
                indicatorDefinition: true,
                calculationMethodologies: {
                  where: { isActive: true },
                  orderBy: { updatedAt: 'desc' },
                  take: 1,
                },
              },
            },
            adjustments: {
              orderBy: { approvedAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!portfolio) {
      throw new GovernanceEntityNotFoundError(
        `EvidencePortfolio ${input.portfolioId} was not found in this municipality.`,
      );
    }

    const res = portfolio.indicatorResult;
    const submittedByRef =
      opts?.submittedByOverride !== undefined
        ? opts.submittedByOverride
        : (portfolio.performanceSubmission?.submittedBy ?? res.recordedBy);

    try {
      assertDistinctGovernanceActors(submittedByRef, verifierSubject, 'reconcileAndVerifyPortfolio');
    } catch (error) {
      throw new GovernanceInvalidTransitionError(
        error instanceof Error ? error.message : 'Segregation of duties violation.',
      );
    }

    const latestAdjustment = res.adjustments[0] ?? null;
    const effectiveReportedValue =
      input.reportedValueOverride !== undefined && input.reportedValueOverride !== null
        ? input.reportedValueOverride
        : latestAdjustment?.revisedValue !== undefined && latestAdjustment.revisedValue !== null
          ? latestAdjustment.revisedValue.toFixed(4)
          : res.resultValue !== null
            ? res.resultValue.toFixed(4)
            : null;

    const calculatedValue =
      res.calculationExecution?.computedValue !== undefined && res.calculationExecution.computedValue !== null
        ? res.calculationExecution.computedValue.toFixed(4)
        : res.resultValue !== null
          ? res.resultValue.toFixed(4)
          : null;

    const activeMethod = res.indicatorVersion.calculationMethodologies[0] ?? null;
    const execMethod = res.calculationExecution?.calculationMethodology ?? null;

    const activeItems = portfolio.items.filter(
      (item) => item.verificationStatus !== EvidenceItemStatus.superseded,
    );
    const references = activeItems.flatMap((item) =>
      item.references.map((ref) => ({
        evidenceItemRef: item.itemRef,
        targetEntityType: ref.targetEntityType,
        targetEntityId: ref.targetEntityId,
        sourceSystemCode: ref.sourceSystemCode,
        sourceRecordRef: ref.sourceRecordRef,
        reportingPeriodCode: ref.reportingPeriodCode,
      })),
    );

    const recon = reconcilePerformanceEvidence({
      indicatorCode: res.indicatorVersion.indicatorDefinition.code,
      reportingPeriodCode: res.reportingPeriodCode,
      targetDirection: res.indicatorVersion.indicatorDefinition.targetDirection,
      reportedValue: effectiveReportedValue,
      calculatedValue,
      reportedOutcome: latestAdjustment?.revisedOutcome ?? res.outcome,
      calculatedOutcome: res.calculationExecution?.outcome ?? res.outcome,
      numericTolerance: input.numericTolerance,
      requiredCategories: parseRequiredCategories(portfolio.requiredCategoriesJson),
      minimumItemCount: portfolio.minimumItemCount,
      items: portfolio.items.map((item) => ({
        id: item.id,
        itemRef: item.itemRef,
        category: item.category,
        verificationStatus: item.verificationStatus,
        reportingPeriodCode: item.reportingPeriodCode,
      })),
      references,
      expectedMethodologySha256: activeMethod?.methodologySha256 ?? null,
      executionMethodologySha256: execMethod?.methodologySha256 ?? null,
      exclusionCount: res.calculationExecution?.exclusionCount ?? 0,
      approvedExclusionRef: input.approvedExclusionRef ?? null,
      dataQualityWarnings: parseWarnings(res.dataQualityWarningsJson),
      verificationTier: input.verificationTier,
    });

    let exceptionId: string | null = null;
    let exceptionOutcome: 'none' | 'created' | 'deduplicated' | 'suppressed' = 'none';
    let finalVerificationStatus: EvidenceVerificationStatusCode = recon.verificationStatus;

    if (recon.shouldRaiseReviewException && input.raiseExceptionIfFindings) {
      const findingCodes = recon.findings.map((f) => f.code);
      const fingerprint = computeVerificationExceptionFingerprint({
        municipalityId: tx.tenantId,
        indicatorResultId: res.id,
        reportingPeriodCode: res.reportingPeriodCode,
        findingCodes,
      });
      const ruleIds = await this.ensureGovernanceVerificationRule(
        tx,
        verifierSubject,
        input.isSynthetic || portfolio.isSynthetic,
      );
      const { severity, priority } = mapSeverityAndPriority(recon.highestSeverity);

      const excResult = await this.exceptionRepo.upsertDeduplicatedException(tx, {
        fingerprintSha256: fingerprint,
        suppressionWindowMinutes: 1440,
        department: res.indicatorVersion.indicatorDefinition.responsibleDepartment,
        category: mapExceptionCategory(findingCodes),
        severity,
        priority,
        sourceSystems: ['M360_GOVERNANCE'],
        relatedRecordRefs: [
          portfolio.portfolioRef,
          res.indicatorVersion.indicatorDefinition.code,
          res.reportingPeriodCode,
        ],
        businessRuleId: ruleIds.businessRuleId,
        ruleVersionId: ruleIds.ruleVersionId,
        ruleCode: GOVERNANCE_VERIFICATION_RULE_CODE,
        title: `Performance verification indicator for review: ${res.indicatorVersion.indicatorDefinition.code} (${res.reportingPeriodCode})`,
        summary: `${recon.findings.map((f) => `${f.code}: ${f.title}`).join('; ')}. ${GOVERNANCE_VERIFICATION_DISCLAIMER}`,
        assignmentGroup: 'PERFORMANCE_ASSURANCE',
        requireIndependentVerification: true,
        evidenceMetadataJson: {
          indicatorOnly: true,
          portfolioRef: portfolio.portfolioRef,
          indicatorCode: res.indicatorVersion.indicatorDefinition.code,
          reportingPeriodCode: res.reportingPeriodCode,
          completenessStatus: recon.completeness.completenessStatus,
          reportedValue: recon.reportedValue,
          calculatedValue: recon.calculatedValue,
          varianceValue: recon.varianceValue,
          findings: recon.findings,
        } as unknown as Prisma.InputJsonValue,
        detectedBy: verifierSubject,
        isSynthetic: input.isSynthetic || portfolio.isSynthetic,
      });

      exceptionOutcome = excResult.outcome;
      exceptionId = excResult.exception?.id ?? null;
      if (exceptionId) {
        finalVerificationStatus = 'reconciliation_exception_raised';
      }
    }

    const verificationSha256 = computeEvidenceVerificationSha256({
      portfolioId: portfolio.id,
      indicatorResultId: res.id,
      verificationTier: input.verificationTier,
      verificationStatus: finalVerificationStatus,
      completenessStatus: recon.completeness.completenessStatus,
      reportedValue: recon.reportedValue,
      calculatedValue: recon.calculatedValue,
      varianceValue: recon.varianceValue,
      findingCodes: recon.findings.map((f) => f.code),
      verifiedBy: verifierSubject,
    });

    const verificationRef =
      opts?.verificationRefOverride ??
      `VER-${res.indicatorVersion.indicatorDefinition.code}-${res.reportingPeriodCode}-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

    try {
      const verification = await tx.db.evidenceVerification.create({
        data: {
          municipalityId: tx.tenantId,
          verificationRef,
          portfolioId: portfolio.id,
          indicatorResultId: res.id,
          verificationTier: input.verificationTier,
          verificationStatus: finalVerificationStatus,
          completenessStatus: recon.completeness.completenessStatus,
          reportedValue: recon.reportedValue !== null ? new Decimal(recon.reportedValue) : null,
          calculatedValue: recon.calculatedValue !== null ? new Decimal(recon.calculatedValue) : null,
          varianceValue: recon.varianceValue !== null ? new Decimal(recon.varianceValue) : null,
          findingsCount: recon.findings.length,
          findingsJson: recon.findings as unknown as Prisma.InputJsonValue,
          reviewerNotes: input.reviewerNotes,
          nonEndorsementNotice: recon.nonEndorsementDisclaimer,
          exceptionId,
          submittedByRef: submittedByRef ?? null,
          verifiedBy: verifierSubject,
          verificationSha256,
          isSynthetic: input.isSynthetic || portfolio.isSynthetic,
        },
        include: VERIFICATION_INCLUDE,
      });

      await tx.db.evidencePortfolio.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: portfolio.id } },
        data: {
          completenessStatus: recon.completeness.completenessStatus,
          completenessSummary: recon.completeness.summary,
          version: { increment: 1 },
        },
      });

      return { verification, exceptionOutcome };
    } catch (error) {
      mapPgError(error, 'reconcileAndVerifyPortfolio');
    }
  }

  async listVerifications(
    tx: TenantTx,
    opts: ListEvidenceVerificationsOptions,
  ): Promise<{ items: EvidenceVerificationWithRelations[]; hasNextPage: boolean }> {
    const rows = await tx.db.evidenceVerification.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.portfolioId ? { portfolioId: opts.portfolioId } : {}),
        ...(opts.indicatorResultId ? { indicatorResultId: opts.indicatorResultId } : {}),
        ...(opts.verificationStatus ? { verificationStatus: opts.verificationStatus } : {}),
        ...(opts.verificationTier ? { verificationTier: opts.verificationTier } : {}),
      },
      include: VERIFICATION_INCLUDE,
      orderBy: [{ verifiedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId
        ? {
            cursor: { municipalityId_id: { municipalityId: tx.tenantId, id: opts.afterId } },
            skip: 1,
          }
        : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return {
      items: hasNextPage ? rows.slice(0, opts.limit) : rows,
      hasNextPage,
    };
  }

  async listReportSnapshots(
    tx: TenantTx,
    opts: ListReportSnapshotsOptions,
  ): Promise<{ items: GovernanceReportSnapshotWithRelations[]; hasNextPage: boolean }> {
    const rows = await tx.db.governanceReportSnapshot.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.performancePlanVersionId ? { performancePlanVersionId: opts.performancePlanVersionId } : {}),
        ...(opts.snapshotType ? { snapshotType: opts.snapshotType } : {}),
        ...(opts.reportingPeriodCode ? { reportingPeriodCode: opts.reportingPeriodCode } : {}),
        ...(opts.approvalStatus ? { approvalStatus: opts.approvalStatus } : {}),
      },
      include: SNAPSHOT_INCLUDE,
      orderBy: [{ generatedAt: 'desc' }, { versionNumber: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId
        ? {
            cursor: { municipalityId_id: { municipalityId: tx.tenantId, id: opts.afterId } },
            skip: 1,
          }
        : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return {
      items: hasNextPage ? rows.slice(0, opts.limit) : rows,
      hasNextPage,
    };
  }

  async findReportSnapshotById(
    tx: TenantTx,
    snapshotId: string,
  ): Promise<GovernanceReportSnapshotWithRelations | null> {
    return tx.db.governanceReportSnapshot.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: snapshotId } },
      include: SNAPSHOT_INCLUDE,
    });
  }

  async captureReportSnapshot(
    tx: TenantTx,
    rawInput: CaptureGovernanceReportSnapshotInput,
    actorSubject: string,
  ): Promise<GovernanceReportSnapshotWithRelations> {
    const input = captureGovernanceReportSnapshotInputSchema.parse(rawInput);

    const planVersion = await tx.db.performancePlanVersion.findUnique({
      where: {
        municipalityId_id: { municipalityId: tx.tenantId, id: input.performancePlanVersionId },
      },
      include: {
        performancePlan: { select: { code: true, name: true, financialYearEnd: true } },
      },
    });
    if (!planVersion) {
      throw new GovernanceEntityNotFoundError(
        `PerformancePlanVersion ${input.performancePlanVersionId} was not found in this municipality.`,
      );
    }

    const latestVersion = await tx.db.governanceReportSnapshot.findFirst({
      where: { municipalityId: tx.tenantId, snapshotCode: input.snapshotCode },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersion = (latestVersion?.versionNumber ?? 0) + 1;

    const results = await tx.db.indicatorResult.findMany({
      where: {
        municipalityId: tx.tenantId,
        performancePlanVersionId: input.performancePlanVersionId,
        reportingPeriodCode: input.reportingPeriodCode,
      },
      include: {
        indicatorVersion: {
          include: { indicatorDefinition: { select: { code: true, name: true, unitOfMeasure: true } } },
        },
        adjustments: { orderBy: { approvedAt: 'desc' }, take: 1 },
        evidencePortfolios: {
          include: {
            verifications: { orderBy: { verifiedAt: 'desc' }, take: 1 },
          },
          take: 1,
        },
      },
      orderBy: [{ createdAt: 'asc' }],
    });

    const indicatorSummaries = results.map((r) => {
      const latestAdj = r.adjustments[0] ?? null;
      const portfolio = r.evidencePortfolios[0] ?? null;
      const latestVer = portfolio?.verifications[0] ?? null;
      return {
        indicatorCode: r.indicatorVersion.indicatorDefinition.code,
        indicatorName: r.indicatorVersion.indicatorDefinition.name,
        unitOfMeasure: r.indicatorVersion.indicatorDefinition.unitOfMeasure,
        originalValue: r.resultValue?.toFixed(4) ?? null,
        effectiveValue: latestAdj?.revisedValue?.toFixed(4) ?? r.resultValue?.toFixed(4) ?? null,
        outcome: latestAdj?.revisedOutcome ?? r.outcome,
        isLocked: r.isLocked,
        restatementCount: r.adjustments.length,
        portfolioRef: portfolio?.portfolioRef ?? null,
        completenessStatus: portfolio?.completenessStatus ?? 'missing_evidence',
        latestVerificationStatus: latestVer?.verificationStatus ?? 'pending',
        openFindingsCount: latestVer?.findingsCount ?? 0,
      };
    });

    const payload = {
      snapshotCode: input.snapshotCode,
      snapshotType: input.snapshotType,
      planCode: planVersion.performancePlan.code,
      planVersionNumber: planVersion.versionNumber,
      reportingPeriodCode: input.reportingPeriodCode,
      financialYearEnd: input.financialYearEnd,
      totalIndicators: indicatorSummaries.length,
      completePortfolios: indicatorSummaries.filter((i) => i.completenessStatus === 'complete').length,
      missingEvidencePortfolios: indicatorSummaries.filter((i) => i.completenessStatus === 'missing_evidence')
        .length,
      inadequateEvidencePortfolios: indicatorSummaries.filter(
        (i) => i.completenessStatus === 'inadequate_evidence',
      ).length,
      indicators: indicatorSummaries,
      nonEndorsementNotice: GOVERNANCE_VERIFICATION_DISCLAIMER,
    };

    const sourceReferences = results.map((r) => ({
      indicatorResultId: r.id,
      indicatorCode: r.indicatorVersion.indicatorDefinition.code,
      resultSha256: r.resultSha256,
      reportingPeriodCode: r.reportingPeriodCode,
    }));

    const payloadSha256 = computeReportSnapshotSha256({
      snapshotCode: input.snapshotCode,
      snapshotType: input.snapshotType,
      performancePlanVersionId: input.performancePlanVersionId,
      reportingPeriodCode: input.reportingPeriodCode,
      financialYearEnd: input.financialYearEnd,
      versionNumber: nextVersion,
      payload,
      sourceReferences,
    });

    return tx.db.governanceReportSnapshot.create({
      data: {
        municipalityId: tx.tenantId,
        snapshotCode: input.snapshotCode,
        snapshotType: input.snapshotType,
        title: input.title,
        performancePlanVersionId: input.performancePlanVersionId,
        reportingPeriodCode: input.reportingPeriodCode,
        financialYearEnd: input.financialYearEnd,
        versionNumber: nextVersion,
        approvalStatus: ReportSnapshotApprovalStatus.draft,
        payloadJson: payload,
        sourceReferencesJson: sourceReferences,
        payloadSha256,
        notes: input.notes ?? null,
        generatedBy: actorSubject,
        isDemonstrationSnapshot: input.isDemonstrationSnapshot,
        isSynthetic: input.isSynthetic,
      },
      include: SNAPSHOT_INCLUDE,
    });
  }

  async approveReportSnapshot(
    tx: TenantTx,
    rawInput: ApproveGovernanceReportSnapshotInput,
    approverSubject: string,
  ): Promise<GovernanceReportSnapshotWithRelations> {
    const input = approveGovernanceReportSnapshotInputSchema.parse(rawInput);

    const existing = await tx.db.governanceReportSnapshot.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.snapshotId } },
    });
    if (!existing) {
      throw new GovernanceEntityNotFoundError(
        `GovernanceReportSnapshot ${input.snapshotId} was not found in this municipality.`,
      );
    }
    if (existing.approvalStatus !== ReportSnapshotApprovalStatus.draft) {
      throw new GovernanceVersionImmutableError(
        `GovernanceReportSnapshot ${existing.snapshotCode} v${String(existing.versionNumber)} is '${existing.approvalStatus}' and immutable.`,
      );
    }

    try {
      assertDistinctGovernanceActors(existing.generatedBy, approverSubject, 'approveReportSnapshot');
    } catch (error) {
      throw new GovernanceInvalidTransitionError(
        error instanceof Error ? error.message : 'Segregation of duties violation.',
      );
    }

    try {
      // Preserve prior approved historical versions as `superseded` rather than overwriting or deleting them
      await tx.db.governanceReportSnapshot.updateMany({
        where: {
          municipalityId: tx.tenantId,
          snapshotCode: existing.snapshotCode,
          approvalStatus: ReportSnapshotApprovalStatus.approved,
        },
        data: { approvalStatus: ReportSnapshotApprovalStatus.superseded },
      });

      return await tx.db.governanceReportSnapshot.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          approvalStatus: ReportSnapshotApprovalStatus.approved,
          approvalNotes: input.approvalNotes,
          approvedBy: approverSubject,
          approvedAt: new Date(),
        },
        include: SNAPSHOT_INCLUDE,
      });
    } catch (error) {
      mapPgError(error, 'approveReportSnapshot');
    }
  }

  /**
   * Idempotently imports a deterministic 8-metro Phase 5 Sprint 4 synthetic Portfolio of Evidence,
   * Verification/Reconciliation (including Phase 3 shared review exceptions), and locked Historical
   * Report Snapshot dataset (`is_synthetic = true`; AGENTS.md C4, C7, C10).
   */
  async importSyntheticGovernanceSprint4(
    tx: TenantTx,
    dataset: SyntheticGovernanceSprint4Dataset,
    actorSubject: string,
  ): Promise<GovernanceSprint4SyntheticImportSummary> {
    let portfoliosImported = 0;
    let itemsImported = 0;
    let referencesImported = 0;
    let verificationsRecorded = 0;
    let exceptionsRaisedOrLinked = 0;
    let reportSnapshotsImported = 0;

    for (const spec of dataset.portfolios) {
      const indicatorResult = await tx.db.indicatorResult.findFirst({
        where: {
          municipalityId: tx.tenantId,
          reportingPeriodCode: spec.reportingPeriodCode,
          indicatorVersion: {
            indicatorDefinition: { code: spec.indicatorCode },
          },
        },
        include: { submission: { select: { id: true } } },
        orderBy: { createdAt: 'desc' },
      });
      if (!indicatorResult) {
        continue;
      }

      let portfolio = await tx.db.evidencePortfolio.findUnique({
        where: {
          municipalityId_portfolioRef: {
            municipalityId: tx.tenantId,
            portfolioRef: spec.portfolioRef,
          },
        },
        select: { id: true },
      });

      if (!portfolio) {
        const createdPortfolio = await this.createPortfolio(
          tx,
          {
            portfolioRef: spec.portfolioRef,
            indicatorResultId: indicatorResult.id,
            performanceSubmissionId: indicatorResult.submission?.id ?? null,
            title: spec.title,
            description: spec.description,
            requiredCategories: spec.requiredCategories,
            minimumItemCount: spec.minimumItemCount,
            isSynthetic: true,
          },
          actorSubject,
        );
        portfolio = { id: createdPortfolio.id };
        portfoliosImported += 1;
      }

      for (const itemSpec of spec.items) {
        let item = await tx.db.evidenceItem.findUnique({
          where: {
            municipalityId_portfolioId_itemRef_versionNumber: {
              municipalityId: tx.tenantId,
              portfolioId: portfolio.id,
              itemRef: itemSpec.itemRef,
              versionNumber: 1,
            },
          },
          select: { id: true },
        });

        if (!item) {
          const createdItem = await this.registerEvidenceItem(
            tx,
            {
              portfolioId: portfolio.id,
              itemRef: itemSpec.itemRef,
              category: itemSpec.category,
              title: itemSpec.title,
              description: itemSpec.description,
              sourceSystemCode: itemSpec.sourceSystemCode,
              sourceRecordRef: itemSpec.sourceRecordRef,
              reportingPeriodCode: itemSpec.reportingPeriodCode,
              checksumSha256: itemSpec.checksumSha256,
              isSynthetic: true,
            },
            itemSpec.uploadedBy,
          );
          item = { id: createdItem.id };
          itemsImported += 1;

          if (
            (itemSpec.verificationStatus === 'adequate' || itemSpec.verificationStatus === 'inadequate') &&
            itemSpec.verifiedBy &&
            itemSpec.verificationComment
          ) {
            await this.reviewEvidenceItem(
              tx,
              {
                evidenceItemId: item.id,
                verificationStatus: itemSpec.verificationStatus,
                verificationComment: itemSpec.verificationComment,
              },
              itemSpec.verifiedBy,
            );
          }

          for (const refSpec of itemSpec.references) {
            await this.addEvidenceReference(
              tx,
              {
                evidenceItemId: item.id,
                targetEntityType: refSpec.targetEntityType,
                targetEntityId: refSpec.targetEntityId,
                sourceSystemCode: refSpec.sourceSystemCode,
                sourceRecordRef: refSpec.sourceRecordRef,
                reportingPeriodCode: refSpec.reportingPeriodCode,
                notes: refSpec.notes,
                isSynthetic: true,
              },
              itemSpec.uploadedBy,
            );
            referencesImported += 1;
          }
        }
      }

      const existingVer = await tx.db.evidenceVerification.findUnique({
        where: {
          municipalityId_verificationRef: {
            municipalityId: tx.tenantId,
            verificationRef: spec.verification.verificationRef,
          },
        },
        select: { id: true },
      });
      if (!existingVer) {
        const { verification } = await this.reconcileAndVerifyPortfolio(
          tx,
          {
            portfolioId: portfolio.id,
            verificationTier: spec.verification.verificationTier,
            reportedValueOverride: spec.verification.reportedValueOverride,
            approvedExclusionRef: spec.verification.approvedExclusionRef,
            reviewerNotes: spec.verification.reviewerNotes,
            raiseExceptionIfFindings: spec.verification.raiseException,
            isSynthetic: true,
          },
          spec.verification.verifiedBy,
          {
            verificationRefOverride: spec.verification.verificationRef,
            submittedByOverride: spec.verification.submittedByRef,
          },
        );
        verificationsRecorded += 1;
        if (verification.exceptionId) {
          exceptionsRaisedOrLinked += 1;
        }
      }
    }

    const existingSnap = await tx.db.governanceReportSnapshot.findUnique({
      where: {
        municipalityId_snapshotCode_versionNumber: {
          municipalityId: tx.tenantId,
          snapshotCode: dataset.reportSnapshot.snapshotCode,
          versionNumber: dataset.reportSnapshot.versionNumber,
        },
      },
      select: { id: true },
    });
    if (!existingSnap) {
      const planVersion = await tx.db.performancePlanVersion.findFirst({
        where: {
          municipalityId: tx.tenantId,
          performancePlan: { code: dataset.reportSnapshot.performancePlanCode },
        },
        orderBy: { versionNumber: 'desc' },
        select: { id: true },
      });
      if (planVersion) {
        const draftSnap = await this.captureReportSnapshot(
          tx,
          {
            snapshotCode: dataset.reportSnapshot.snapshotCode,
            snapshotType: dataset.reportSnapshot.snapshotType,
            title: dataset.reportSnapshot.title,
            performancePlanVersionId: planVersion.id,
            reportingPeriodCode: dataset.reportSnapshot.reportingPeriodCode,
            financialYearEnd: dataset.reportSnapshot.financialYearEnd,
            notes: dataset.reportSnapshot.notes,
            isDemonstrationSnapshot: true,
            isSynthetic: true,
          },
          dataset.reportSnapshot.generatedBy,
        );
        await this.approveReportSnapshot(
          tx,
          {
            snapshotId: draftSnap.id,
            approvalNotes: dataset.reportSnapshot.approvalNotes,
          },
          dataset.reportSnapshot.approvedBy,
        );
        reportSnapshotsImported += 1;
      }
    }

    return {
      metroCode: dataset.metroCode,
      portfoliosImported,
      itemsImported,
      referencesImported,
      verificationsRecorded,
      exceptionsRaisedOrLinked,
      reportSnapshotsImported,
    };
  }
}
