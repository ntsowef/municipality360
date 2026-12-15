import { randomUUID } from 'node:crypto';

import {
  approvePerformanceResultInputSchema,
  calculateIndicatorInputSchema,
  canTransitionSubmissionStatus,
  computeAdjustmentSha256,
  computeIndicatorResultSha256,
  computeMethodologySha256,
  declarativeCalculationConfigSchema,
  evaluateScorecardPeriod,
  evaluateTargetAttainment,
  executeDeclarativeCalculation,
  isSubmissionResultLocked,
  parseIsoDateUtc,
  registerCalculationMethodologyInputSchema,
  restatePerformanceResultInputSchema,
  reviewPerformanceResultInputSchema,
  submitPerformanceResultInputSchema,
  type ApprovePerformanceResultInput,
  type CalculateIndicatorInput,
  type CalculationFormulaKindCode,
  type CalculationSourceKindCode,
  type DeclarativeCalculationConfig,
  type PerformanceResultOutcomeCode,
  type PerformanceSubmissionStatusCode,
  type RegisterCalculationMethodologyInput,
  type RestatePerformanceResultInput,
  type ReviewPerformanceResultInput,
  type ScorecardIndicatorEntry,
  type ScorecardIndicatorResultRow,
  type ScorecardPeriodEvaluationOutput,
  type SourceDatasetVersionRef,
  type SubmitPerformanceResultInput,
  type SyntheticGovernanceSprint3Dataset,
} from '@m360/governance-engine';
import Decimal from 'decimal.js';

import {
  CalculationExecutionStatus,
  CalculationFormulaKind,
  CalculationSourceKind,
  PerformanceSubmissionStatus,
  Prisma,
} from '../generated/tenant-prisma/client.js';
import {
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceInvalidTransitionError,
  GovernanceVersionImmutableError,
} from './governance-strategy.repository.js';
import type { TenantTx } from './tenant-context.js';

const METHODOLOGY_INCLUDE = {
  indicatorVersion: {
    select: {
      id: true,
      versionNumber: true,
      status: true,
      indicatorDefinition: {
        select: {
          id: true,
          code: true,
          name: true,
          measurementType: true,
          targetDirection: true,
          unitOfMeasure: true,
          responsibleDepartment: true,
        },
      },
    },
  },
} satisfies Prisma.CalculationMethodologyInclude;

const EXECUTION_INCLUDE = {
  indicatorVersion: {
    select: {
      id: true,
      versionNumber: true,
      status: true,
      indicatorDefinition: {
        select: {
          id: true,
          code: true,
          name: true,
          measurementType: true,
          targetDirection: true,
          unitOfMeasure: true,
        },
      },
    },
  },
  calculationMethodology: {
    select: { id: true, code: true, name: true, methodologySha256: true },
  },
} satisfies Prisma.CalculationExecutionInclude;

const SUBMISSION_INCLUDE = {
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  reviews: { orderBy: [{ reviewedAt: 'asc' as const }] },
  adjustments: { orderBy: [{ approvedAt: 'desc' as const }] },
  indicatorResult: {
    include: {
      performancePlanVersion: {
        select: {
          id: true,
          versionNumber: true,
          title: true,
          status: true,
          performancePlan: { select: { id: true, code: true, name: true, financialYearEnd: true } },
        },
      },
      indicatorVersion: {
        select: {
          id: true,
          versionNumber: true,
          status: true,
          indicatorDefinition: {
            select: {
              id: true,
              code: true,
              name: true,
              measurementType: true,
              targetDirection: true,
              unitOfMeasure: true,
              responsibleDepartment: true,
            },
          },
        },
      },
      indicatorTarget: {
        select: {
          id: true,
          periodCode: true,
          targetValue: true,
          thresholdMin: true,
          thresholdMax: true,
          targetText: true,
        },
      },
      calculationExecution: {
        select: {
          id: true,
          executionRef: true,
          formulaKind: true,
          sourceKind: true,
          reproducibilitySha256: true,
          durationMs: true,
          executedAt: true,
        },
      },
    },
  },
} satisfies Prisma.PerformanceSubmissionInclude;

const RESULT_INCLUDE = {
  performancePlanVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      performancePlan: { select: { id: true, code: true, name: true, financialYearEnd: true } },
    },
  },
  indicatorVersion: {
    select: {
      id: true,
      versionNumber: true,
      status: true,
      indicatorDefinition: {
        select: {
          id: true,
          code: true,
          name: true,
          measurementType: true,
          targetDirection: true,
          unitOfMeasure: true,
          responsibleDepartment: true,
        },
      },
    },
  },
  indicatorTarget: {
    select: {
      id: true,
      periodCode: true,
      targetValue: true,
      thresholdMin: true,
      thresholdMax: true,
      targetText: true,
    },
  },
  calculationExecution: {
    select: {
      id: true,
      executionRef: true,
      formulaKind: true,
      sourceKind: true,
      reproducibilitySha256: true,
      durationMs: true,
      executedAt: true,
    },
  },
  submission: {
    select: {
      id: true,
      submissionRef: true,
      status: true,
      submittedBy: true,
      submittedAt: true,
      reviewedBy: true,
      reviewedAt: true,
      approvedBy: true,
      approvedAt: true,
      lockedAt: true,
    },
  },
  adjustments: { orderBy: [{ approvedAt: 'desc' as const }] },
} satisfies Prisma.IndicatorResultInclude;

export type CalculationMethodologyWithRelations = Prisma.CalculationMethodologyGetPayload<{
  include: typeof METHODOLOGY_INCLUDE;
}>;
export type CalculationExecutionWithRelations = Prisma.CalculationExecutionGetPayload<{
  include: typeof EXECUTION_INCLUDE;
}>;
export type IndicatorResultWithRelations = Prisma.IndicatorResultGetPayload<{
  include: typeof RESULT_INCLUDE;
}>;
export type PerformanceSubmissionWithRelations = Prisma.PerformanceSubmissionGetPayload<{
  include: typeof SUBMISSION_INCLUDE;
}>;
export type PerformanceAdjustmentRecord = Prisma.PerformanceAdjustmentGetPayload<object>;

export interface ListMethodologiesOptions {
  indicatorVersionId?: string | null;
  sourceKind?: CalculationSourceKind | null;
  activeOnly?: boolean;
  limit?: number;
  cursor?: string | null;
}

export interface ListExecutionsOptions {
  indicatorVersionId?: string | null;
  reportingPeriodCode?: string | null;
  limit?: number;
  cursor?: string | null;
}

export interface ListResultsOptions {
  performancePlanVersionId?: string | null;
  indicatorVersionId?: string | null;
  reportingPeriodCode?: string | null;
  outcome?: string | null;
  limit?: number;
  cursor?: string | null;
}

export interface ListSubmissionsOptions {
  status?: PerformanceSubmissionStatus | null;
  ownerOrgUnitId?: string | null;
  reportingPeriodCode?: string | null;
  limit?: number;
  cursor?: string | null;
}

export interface ExtractedOperationalMetrics {
  numeratorValue: string | null;
  denominatorValue: string | null;
  sourceRecordRefs: string[];
  sourceDatasetVersions: SourceDatasetVersionRef[];
}

export interface ScorecardPeriodReport {
  scorecardId: string;
  scorecardCode: string;
  scorecardName: string;
  scorecardType: string;
  performancePlanVersionId: string;
  reportingPeriodCode: string;
  allowCompositeScore: boolean;
  compositeMethodologyRef: string | null;
  evaluation: ScorecardPeriodEvaluationOutput;
}

export interface TenantBudgetRollupSnapshot {
  programmeIndicativeBudgetTotalZar: string;
  sdbipTargetAllocatedBudgetTotalZar: string;
  verifiedRevenueRecoveriesZar: string;
  unverifiedRevenueExposureZar: string;
  programmeLines: {
    programmeId: string;
    programmeCode: string;
    programmeName: string;
    responsibleDepartment: string;
    indicativeBudgetZar: string | null;
    targetAllocatedZar: string;
  }[];
}

export interface GovernanceSprint3SyntheticImportSummary {
  methodologiesImported: number;
  executionsImported: number;
  resultsImported: number;
  submissionsImported: number;
  reviewsImported: number;
  adjustmentsImported: number;
  skippedExisting: number;
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function parseOptionalDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  return new Date(iso);
}

/**
 * Strictly `TenantTx`-scoped repository for Phase 5 Sprint 3 M360 Governance:
 * declarative calculation methodologies, immutable calculation executions, period indicator results,
 * multi-stage performance submissions/reviews with DB SoD, authorised restatements preserving
 * original approved values, scorecard evaluation, and read-only cross-product rollups (AGENTS.md C2).
 */
export class GovernanceCalculationRepository {
  async listMethodologies(
    tx: TenantTx,
    options: ListMethodologiesOptions = {},
  ): Promise<{ items: CalculationMethodologyWithRelations[]; hasNextPage: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const where: Prisma.CalculationMethodologyWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.indicatorVersionId ? { indicatorVersionId: options.indicatorVersionId } : {}),
      ...(options.sourceKind ? { sourceKind: options.sourceKind } : {}),
      ...(options.activeOnly ? { isActive: true } : {}),
    };
    const rows = await tx.db.calculationMethodology.findMany({
      where,
      include: METHODOLOGY_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > limit;
    return { items: hasNextPage ? rows.slice(0, limit) : rows, hasNextPage };
  }

  async registerMethodology(
    tx: TenantTx,
    rawInput: RegisterCalculationMethodologyInput,
    actorSubject: string,
  ): Promise<CalculationMethodologyWithRelations> {
    const input = registerCalculationMethodologyInputSchema.parse(rawInput);

    const indVer = await tx.db.indicatorVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.indicatorVersionId } },
      select: { id: true },
    });
    if (!indVer) {
      throw new GovernanceEntityNotFoundError(`IndicatorVersion '${input.indicatorVersionId}' not found.`);
    }

    const methodologySha256 = computeMethodologySha256({
      indicatorVersionId: input.indicatorVersionId,
      code: input.code,
      formulaKind: input.formulaKind,
      sourceKind: input.sourceKind,
      config: input.config,
    });

    try {
      return await tx.db.calculationMethodology.create({
        data: {
          municipalityId: tx.tenantId,
          indicatorVersionId: input.indicatorVersionId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          formulaKind: input.formulaKind,
          sourceKind: input.sourceKind,
          configJson: input.config,
          methodologySha256,
          isActive: input.isActive,
          isSynthetic: input.isSynthetic,
          createdBy: actorSubject,
        },
        include: METHODOLOGY_INCLUDE,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new GovernanceCodeConflictError(`CalculationMethodology code '${input.code}' already exists.`);
      }
      throw error;
    }
  }

  async listExecutions(
    tx: TenantTx,
    options: ListExecutionsOptions = {},
  ): Promise<{ items: CalculationExecutionWithRelations[]; hasNextPage: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const where: Prisma.CalculationExecutionWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.indicatorVersionId ? { indicatorVersionId: options.indicatorVersionId } : {}),
      ...(options.reportingPeriodCode ? { reportingPeriodCode: options.reportingPeriodCode } : {}),
    };
    const rows = await tx.db.calculationExecution.findMany({
      where,
      include: EXECUTION_INCLUDE,
      orderBy: [{ executedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > limit;
    return { items: hasNextPage ? rows.slice(0, limit) : rows, hasNextPage };
  }

  async listResults(
    tx: TenantTx,
    options: ListResultsOptions = {},
  ): Promise<{ items: IndicatorResultWithRelations[]; hasNextPage: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const where: Prisma.IndicatorResultWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.performancePlanVersionId
        ? { performancePlanVersionId: options.performancePlanVersionId }
        : {}),
      ...(options.indicatorVersionId ? { indicatorVersionId: options.indicatorVersionId } : {}),
      ...(options.reportingPeriodCode ? { reportingPeriodCode: options.reportingPeriodCode } : {}),
      ...(options.outcome ? { outcome: options.outcome } : {}),
    };
    const rows = await tx.db.indicatorResult.findMany({
      where,
      include: RESULT_INCLUDE,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > limit;
    return { items: hasNextPage ? rows.slice(0, limit) : rows, hasNextPage };
  }

  async findResultById(tx: TenantTx, id: string): Promise<IndicatorResultWithRelations | null> {
    return tx.db.indicatorResult.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: RESULT_INCLUDE,
    });
  }

  async listSubmissions(
    tx: TenantTx,
    options: ListSubmissionsOptions = {},
  ): Promise<{ items: PerformanceSubmissionWithRelations[]; hasNextPage: boolean }> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const where: Prisma.PerformanceSubmissionWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.status ? { status: options.status } : {}),
      ...(options.ownerOrgUnitId ? { ownerOrgUnitId: options.ownerOrgUnitId } : {}),
      ...(options.reportingPeriodCode
        ? { indicatorResult: { reportingPeriodCode: options.reportingPeriodCode } }
        : {}),
    };
    const rows = await tx.db.performanceSubmission.findMany({
      where,
      include: SUBMISSION_INCLUDE,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > limit;
    return { items: hasNextPage ? rows.slice(0, limit) : rows, hasNextPage };
  }

  async findSubmissionById(tx: TenantTx, id: string): Promise<PerformanceSubmissionWithRelations | null> {
    return tx.db.performanceSubmission.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: SUBMISSION_INCLUDE,
    });
  }

  /**
   * Read-only operational metric extraction from Phase 3/4 tenant tables using a closed,
   * bounded declarative metricKey switch (ZERO raw SQL, ZERO arbitrary expressions).
   */
  async extractOperationalMetrics(
    tx: TenantTx,
    sourceKind: CalculationSourceKindCode,
    config: DeclarativeCalculationConfig,
    periodStart: Date,
    periodEnd: Date,
  ): Promise<ExtractedOperationalMetrics> {
    const asOfIso = new Date().toISOString();
    const endExclusive = new Date(periodEnd.getTime() + 86_400_000);

    if (sourceKind === 'm360_service') {
      const baseRequestWhere: Prisma.CanonicalServiceRequestWhereInput = {
        municipalityId: tx.tenantId,
        reportedAt: { gte: periodStart, lt: endExclusive },
        ...(config.serviceCategoryFilter ? { serviceCategory: config.serviceCategoryFilter } : {}),
        ...(config.departmentFilter ? { department: config.departmentFilter } : {}),
      };

      if (config.metricKey === 'service_sla_compliance_pct') {
        const closedRequests = await tx.db.canonicalServiceRequest.findMany({
          where: { ...baseRequestWhere, resolvedAt: { not: null } },
          select: { id: true, externalReference: true },
          take: 5000,
        });
        const total = closedRequests.length;
        if (total === 0) {
          return {
            numeratorValue: '0',
            denominatorValue: '0',
            sourceRecordRefs: [],
            sourceDatasetVersions: [
              {
                sourceKind: 'm360_service',
                datasetRef: 'tenant.canonical_service_request',
                versionTag: 'live-rls-query',
                asOfTimestamp: asOfIso,
              },
            ],
          };
        }
        const verifiedResolutions = await tx.db.serviceResolution.findMany({
          where: {
            municipalityId: tx.tenantId,
            serviceRequestId: { in: closedRequests.map((r) => r.id) },
            ...(config.verifiedRecordsOnly ? { isVerifiedResolution: true } : {}),
          },
          select: { resolutionRef: true },
          take: 5000,
        });
        return {
          numeratorValue: String(verifiedResolutions.length),
          denominatorValue: String(total),
          sourceRecordRefs: closedRequests.slice(0, 50).map((r) => r.externalReference),
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_service',
              datasetRef: 'tenant.canonical_service_request+tenant.service_resolution',
              versionTag: 'live-rls-query',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }

      if (config.metricKey === 'service_mean_restoration_hours') {
        const closedRequests = await tx.db.canonicalServiceRequest.findMany({
          where: { ...baseRequestWhere, resolvedAt: { not: null } },
          select: { externalReference: true, reportedAt: true, resolvedAt: true },
          take: 5000,
        });
        let totalHours = new Decimal(0);
        for (const r of closedRequests) {
          if (r.resolvedAt && r.resolvedAt.getTime() >= r.reportedAt.getTime()) {
            const hrs = new Decimal(r.resolvedAt.getTime() - r.reportedAt.getTime()).div(3_600_000);
            totalHours = totalHours.plus(hrs);
          }
        }
        return {
          numeratorValue: totalHours.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4),
          denominatorValue: String(closedRequests.length),
          sourceRecordRefs: closedRequests.slice(0, 50).map((r) => r.externalReference),
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_service',
              datasetRef: 'tenant.canonical_service_request',
              versionTag: 'live-rls-query',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }

      if (config.metricKey === 'service_closed_request_count') {
        const count = await tx.db.canonicalServiceRequest.count({
          where: { ...baseRequestWhere, resolvedAt: { not: null } },
        });
        return {
          numeratorValue: String(count),
          denominatorValue: null,
          sourceRecordRefs: [],
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_service',
              datasetRef: 'tenant.canonical_service_request',
              versionTag: 'live-rls-query',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }
    }

    if (sourceKind === 'm360_revenue') {
      if (config.metricKey === 'revenue_billing_completeness_pct') {
        const total = await tx.db.billingRecord.count({
          where: {
            municipalityId: tx.tenantId,
            isReversed: false,
            billingDate: { gte: periodStart, lte: periodEnd },
          },
        });
        const valid = await tx.db.billingRecord.count({
          where: {
            municipalityId: tx.tenantId,
            isReversed: false,
            tariffId: { not: null },
            billingDate: { gte: periodStart, lte: periodEnd },
          },
        });
        return {
          numeratorValue: String(valid),
          denominatorValue: String(total),
          sourceRecordRefs: [],
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_revenue',
              datasetRef: 'tenant.billing_record',
              versionTag: 'live-rls-query',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }

      if (config.metricKey === 'revenue_verified_recovery_zar') {
        const recoveries = await tx.db.revenueRecovery.findMany({
          where: {
            municipalityId: tx.tenantId,
            status: 'actual_recovery_confirmed',
            verifiedAt: { gte: periodStart, lt: endExclusive },
          },
          select: { recoveryRef: true, actualRecoveredAmountZar: true },
          take: 5000,
        });
        let total = new Decimal(0);
        for (const r of recoveries) {
          total = total.plus(new Decimal(r.actualRecoveredAmountZar.toString()));
        }
        return {
          numeratorValue: total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
          denominatorValue: null,
          sourceRecordRefs: recoveries.slice(0, 50).map((r) => r.recoveryRef),
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_revenue',
              datasetRef: 'tenant.revenue_recovery',
              versionTag: 'live-rls-query-verified-only-c5',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }
    }

    if (sourceKind === 'm360_connect') {
      if (config.metricKey === 'connect_reconciliation_ratio') {
        const whereBase: Prisma.ReconciliationResultWhereInput = {
          municipalityId: tx.tenantId,
          reconciledAt: { gte: periodStart, lt: endExclusive },
          ...(config.excludeGracePeriodRecords ? { classification: { not: 'pending_synchronisation' } } : {}),
        };
        const total = await tx.db.reconciliationResult.count({ where: whereBase });
        const matched = await tx.db.reconciliationResult.count({
          where: { ...whereBase, classification: 'matched' },
        });
        return {
          numeratorValue: String(matched),
          denominatorValue: String(total),
          sourceRecordRefs: [],
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_connect',
              datasetRef: 'tenant.reconciliation_result',
              versionTag: 'live-rls-query',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }

      if (config.metricKey === 'connect_dq_completeness_pct') {
        const report = await tx.db.qualityReport.findFirst({
          where: {
            municipalityId: tx.tenantId,
            generatedAt: { gte: periodStart, lt: endExclusive },
          },
          orderBy: [{ generatedAt: 'desc' }],
          select: { id: true, validRecords: true, totalRecords: true },
        });
        if (!report) {
          return {
            numeratorValue: null,
            denominatorValue: null,
            sourceRecordRefs: [],
            sourceDatasetVersions: [],
          };
        }
        return {
          numeratorValue: String(report.validRecords),
          denominatorValue: String(report.totalRecords),
          sourceRecordRefs: [report.id],
          sourceDatasetVersions: [
            {
              sourceKind: 'm360_connect',
              datasetRef: 'tenant.quality_report',
              versionTag: 'live-rls-query',
              asOfTimestamp: asOfIso,
            },
          ],
        };
      }
    }

    return {
      numeratorValue: null,
      denominatorValue: null,
      sourceRecordRefs: [],
      sourceDatasetVersions: [],
    };
  }

  /**
   * Executes a declarative calculation, records an immutable CalculationExecution ledger entry,
   * and upserts the IndicatorResult (strictly rejecting recalculation of locked/approved results).
   */
  async calculateAndPersistResult(
    tx: TenantTx,
    rawInput: CalculateIndicatorInput,
    actorSubject: string,
    correlationId: string,
  ): Promise<{ execution: CalculationExecutionWithRelations; result: IndicatorResultWithRelations }> {
    const startedMs = Date.now();
    const input = calculateIndicatorInputSchema.parse(rawInput);
    const periodStartDate = parseIsoDateUtc(input.periodStart);
    const periodEndDate = parseIsoDateUtc(input.periodEnd);

    const planVer = await tx.db.performancePlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.performancePlanVersionId } },
      select: { id: true, performancePlan: { select: { ownerOrgUnitId: true } } },
    });
    if (!planVer) {
      throw new GovernanceEntityNotFoundError(
        `PerformancePlanVersion '${input.performancePlanVersionId}' not found.`,
      );
    }

    const indVer = await tx.db.indicatorVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.indicatorVersionId } },
      include: { indicatorDefinition: true },
    });
    if (!indVer) {
      throw new GovernanceEntityNotFoundError(`IndicatorVersion '${input.indicatorVersionId}' not found.`);
    }

    // Immutability guard: NEVER silently overwrite an approved/locked historical result (Phase 5 §11–§12)
    const existingResult = await tx.db.indicatorResult.findUnique({
      where: {
        municipalityId_performancePlanVersionId_indicatorVersionId_reportingPeriodCode: {
          municipalityId: tx.tenantId,
          performancePlanVersionId: input.performancePlanVersionId,
          indicatorVersionId: input.indicatorVersionId,
          reportingPeriodCode: input.reportingPeriodCode,
        },
      },
      include: { submission: true },
    });
    if (
      existingResult &&
      (existingResult.isLocked ||
        (existingResult.submission && isSubmissionResultLocked(existingResult.submission.status)))
    ) {
      throw new GovernanceVersionImmutableError(
        `IndicatorResult '${existingResult.id}' for period '${input.reportingPeriodCode}' is '${existingResult.submission?.status ?? 'locked'}' and immutable; use restatePerformanceResult with independent authorisation.`,
      );
    }

    // Resolve methodology (explicit or latest active methodology for IndicatorVersion)
    const methodology = input.calculationMethodologyId
      ? await tx.db.calculationMethodology.findUnique({
          where: {
            municipalityId_id: { municipalityId: tx.tenantId, id: input.calculationMethodologyId },
          },
        })
      : await tx.db.calculationMethodology.findFirst({
          where: {
            municipalityId: tx.tenantId,
            indicatorVersionId: input.indicatorVersionId,
            isActive: true,
          },
          orderBy: [{ updatedAt: 'desc' }],
        });

    if (input.calculationMethodologyId && !methodology) {
      throw new GovernanceEntityNotFoundError(
        `CalculationMethodology '${input.calculationMethodologyId}' not found.`,
      );
    }

    const target = await tx.db.indicatorTarget.findUnique({
      where: {
        municipalityId_performancePlanVersionId_indicatorVersionId_periodCode: {
          municipalityId: tx.tenantId,
          performancePlanVersionId: input.performancePlanVersionId,
          indicatorVersionId: input.indicatorVersionId,
          periodCode: input.reportingPeriodCode,
        },
      },
    });

    const formulaKind: CalculationFormulaKindCode =
      methodology?.formulaKind ??
      (indVer.indicatorDefinition.measurementType === 'percentage'
        ? 'percentage'
        : indVer.indicatorDefinition.measurementType === 'ratio'
          ? 'ratio'
          : indVer.indicatorDefinition.measurementType === 'financial_amount'
            ? 'financial_sum'
            : indVer.indicatorDefinition.measurementType === 'duration'
              ? 'average_duration'
              : indVer.indicatorDefinition.measurementType === 'cumulative'
                ? 'cumulative_sum'
                : indVer.indicatorDefinition.measurementType === 'milestone' ||
                    indVer.indicatorDefinition.measurementType === 'binary'
                  ? 'milestone_binary'
                  : indVer.indicatorDefinition.measurementType === 'qualitative'
                    ? 'qualitative_manual'
                    : 'direct_count');

    const sourceKind: CalculationSourceKindCode =
      methodology?.sourceKind ??
      (input.sourceMode === 'authorised_import' ? 'authorised_import' : 'manual_submission');

    let numeratorValue: string | null | undefined = input.suppliedNumerator;
    let denominatorValue: string | null | undefined = input.suppliedDenominator;
    let sourceRecordRefs = [...input.sourceRecordRefs];
    let sourceDatasetVersions = [...input.sourceDatasetVersions];
    let scaleDigits = formulaKind === 'financial_sum' ? 2 : 4;

    if (methodology) {
      const parsedCfg = declarativeCalculationConfigSchema.safeParse(methodology.configJson);
      if (parsedCfg.success) {
        scaleDigits = parsedCfg.data.scaleDigits;
        const hasExplicitInputs =
          input.suppliedNumerator !== undefined ||
          input.suppliedDenominator !== undefined ||
          input.suppliedSeriesValues !== undefined ||
          input.suppliedMilestoneCompleted !== undefined ||
          input.suppliedNarrativeText !== undefined;
        if (
          !hasExplicitInputs &&
          input.sourceMode === 'automated_calculation' &&
          (sourceKind === 'm360_service' || sourceKind === 'm360_revenue' || sourceKind === 'm360_connect')
        ) {
          const extracted = await this.extractOperationalMetrics(
            tx,
            sourceKind,
            parsedCfg.data,
            periodStartDate,
            periodEndDate,
          );
          numeratorValue = extracted.numeratorValue;
          denominatorValue = extracted.denominatorValue;
          if (sourceRecordRefs.length === 0) sourceRecordRefs = extracted.sourceRecordRefs;
          if (sourceDatasetVersions.length === 0) sourceDatasetVersions = extracted.sourceDatasetVersions;
        }
      }
    }

    const calcOut = executeDeclarativeCalculation({
      indicatorVersionId: input.indicatorVersionId,
      methodologySha256: methodology?.methodologySha256 ?? null,
      formulaKind,
      sourceKind,
      targetDirection: indVer.indicatorDefinition.targetDirection,
      reportingPeriodCode: input.reportingPeriodCode,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      scaleDigits,
      numeratorValue,
      denominatorValue,
      priorCumulativeValue: input.suppliedPriorCumulative,
      seriesValues: input.suppliedSeriesValues,
      milestoneCompleted: input.suppliedMilestoneCompleted,
      narrativeText: input.suppliedNarrativeText,
      exclusionCount: input.exclusionCount,
      targetValue: target?.targetValue?.toString() ?? null,
      thresholdMin: target?.thresholdMin?.toString() ?? null,
      thresholdMax: target?.thresholdMax?.toString() ?? null,
      sourceDatasetVersions,
    });

    const durationMs = Math.max(0, Date.now() - startedMs);
    const executionRef = `CALC-${indVer.indicatorDefinition.code}-${input.reportingPeriodCode}-${randomUUID().slice(0, 8).toUpperCase()}`;

    const execution = await tx.db.calculationExecution.create({
      data: {
        municipalityId: tx.tenantId,
        executionRef,
        indicatorVersionId: input.indicatorVersionId,
        calculationMethodologyId: methodology?.id ?? null,
        formulaKind: formulaKind,
        sourceKind: sourceKind,
        reportingPeriodCode: input.reportingPeriodCode,
        periodStart: periodStartDate,
        periodEnd: periodEndDate,
        sourceDatasetVersionsJson: sourceDatasetVersions,
        sourceRecordRefsJson: sourceRecordRefs,
        numeratorValue: calcOut.numeratorValue !== null ? new Prisma.Decimal(calcOut.numeratorValue) : null,
        denominatorValue:
          calcOut.denominatorValue !== null ? new Prisma.Decimal(calcOut.denominatorValue) : null,
        exclusionCount: input.exclusionCount,
        exclusionRefsJson: input.exclusionRefs,
        computedValue: calcOut.computedValue !== null ? new Prisma.Decimal(calcOut.computedValue) : null,
        computedText: calcOut.computedText,
        milestoneCompleted: calcOut.milestoneCompleted,
        outcome: calcOut.outcome,
        varianceValue: calcOut.varianceValue !== null ? new Prisma.Decimal(calcOut.varianceValue) : null,
        isZeroDenominator: calcOut.isZeroDenominator,
        dataQualityWarningsJson: calcOut.dataQualityWarnings,
        status: CalculationExecutionStatus.completed,
        durationMs,
        reproducibilitySha256: calcOut.reproducibilitySha256,
        executedBy: actorSubject,
        correlationId,
        isSynthetic: input.isSynthetic,
      },
      include: EXECUTION_INCLUDE,
    });

    const resultSha256 = computeIndicatorResultSha256({
      performancePlanVersionId: input.performancePlanVersionId,
      indicatorVersionId: input.indicatorVersionId,
      reportingPeriodCode: input.reportingPeriodCode,
      sourceMode: input.sourceMode,
      resultValue: calcOut.computedValue,
      resultText: calcOut.computedText,
      milestoneCompleted: calcOut.milestoneCompleted,
      outcome: calcOut.outcome,
      isZeroDenominator: calcOut.isZeroDenominator,
      executionSha256: calcOut.reproducibilitySha256,
    });

    const result = existingResult
      ? await tx.db.indicatorResult.update({
          where: { municipalityId_id: { municipalityId: tx.tenantId, id: existingResult.id } },
          data: {
            indicatorTargetId: target?.id ?? null,
            calculationExecutionId: execution.id,
            periodStart: periodStartDate,
            periodEnd: periodEndDate,
            sourceMode: input.sourceMode,
            resultValue: calcOut.computedValue !== null ? new Prisma.Decimal(calcOut.computedValue) : null,
            resultText: calcOut.computedText,
            milestoneCompleted: calcOut.milestoneCompleted,
            numeratorValue:
              calcOut.numeratorValue !== null ? new Prisma.Decimal(calcOut.numeratorValue) : null,
            denominatorValue:
              calcOut.denominatorValue !== null ? new Prisma.Decimal(calcOut.denominatorValue) : null,
            isZeroDenominator: calcOut.isZeroDenominator,
            outcome: calcOut.outcome,
            varianceValue: calcOut.varianceValue !== null ? new Prisma.Decimal(calcOut.varianceValue) : null,
            dataQualityWarningsJson: calcOut.dataQualityWarnings,
            resultSha256,
            isDemonstrationResult: input.isDemonstrationResult,
            isSynthetic: input.isSynthetic,
            recordedBy: actorSubject,
            version: { increment: 1 },
          },
          include: RESULT_INCLUDE,
        })
      : await tx.db.indicatorResult.create({
          data: {
            municipalityId: tx.tenantId,
            performancePlanVersionId: input.performancePlanVersionId,
            indicatorVersionId: input.indicatorVersionId,
            indicatorTargetId: target?.id ?? null,
            calculationExecutionId: execution.id,
            reportingPeriodCode: input.reportingPeriodCode,
            periodStart: periodStartDate,
            periodEnd: periodEndDate,
            sourceMode: input.sourceMode,
            resultValue: calcOut.computedValue !== null ? new Prisma.Decimal(calcOut.computedValue) : null,
            resultText: calcOut.computedText,
            milestoneCompleted: calcOut.milestoneCompleted,
            numeratorValue:
              calcOut.numeratorValue !== null ? new Prisma.Decimal(calcOut.numeratorValue) : null,
            denominatorValue:
              calcOut.denominatorValue !== null ? new Prisma.Decimal(calcOut.denominatorValue) : null,
            isZeroDenominator: calcOut.isZeroDenominator,
            outcome: calcOut.outcome,
            varianceValue: calcOut.varianceValue !== null ? new Prisma.Decimal(calcOut.varianceValue) : null,
            dataQualityWarningsJson: calcOut.dataQualityWarnings,
            isLocked: false,
            resultSha256,
            isDemonstrationResult: input.isDemonstrationResult,
            isSynthetic: input.isSynthetic,
            recordedBy: actorSubject,
          },
          include: RESULT_INCLUDE,
        });

    // Ensure a PerformanceSubmission workflow row exists in `calculated` state if none created yet
    if (!result.submission) {
      await tx.db.performanceSubmission.create({
        data: {
          municipalityId: tx.tenantId,
          indicatorResultId: result.id,
          ownerOrgUnitId:
            indVer.indicatorDefinition.ownerOrgUnitId ?? planVer.performancePlan.ownerOrgUnitId ?? null,
          submissionRef: `SUB-${indVer.indicatorDefinition.code}-${input.reportingPeriodCode}-${randomUUID().slice(0, 6).toUpperCase()}`,
          status: PerformanceSubmissionStatus.calculated,
          narrativeSummary: calcOut.explanation,
          isSynthetic: input.isSynthetic,
        },
      });
    }

    const refreshed = await this.findResultById(tx, result.id);
    if (!refreshed) {
      throw new GovernanceEntityNotFoundError(`IndicatorResult '${result.id}' not found.`);
    }

    return { execution, result: refreshed };
  }

  /**
   * Submits a calculated or manual/authorised-import performance result into the approval workflow.
   */
  async submitPerformanceResult(
    tx: TenantTx,
    rawInput: SubmitPerformanceResultInput,
    actorSubject: string,
    correlationId: string,
  ): Promise<PerformanceSubmissionWithRelations> {
    const input = submitPerformanceResultInputSchema.parse(rawInput);

    let indicatorResultId = input.indicatorResultId ?? null;
    if (!indicatorResultId) {
      const planVerId = input.performancePlanVersionId ?? '';
      const indVerId = input.indicatorVersionId ?? '';
      const periodCode = input.reportingPeriodCode ?? '';
      const periodStart = input.periodStart ?? '2026-07-01';
      const periodEnd = input.periodEnd ?? '2027-06-30';

      const calcRes = await this.calculateAndPersistResult(
        tx,
        {
          performancePlanVersionId: planVerId,
          indicatorVersionId: indVerId,
          reportingPeriodCode: periodCode,
          periodStart,
          periodEnd,
          sourceMode: input.sourceMode,
          suppliedNumerator: input.manualResultValue ?? undefined,
          suppliedNarrativeText: input.manualResultText ?? undefined,
          suppliedMilestoneCompleted: input.manualMilestoneCompleted ?? undefined,
          exclusionCount: 0,
          exclusionRefs: [],
          sourceRecordRefs: input.sourceReference ? [input.sourceReference] : [],
          sourceDatasetVersions: [],
          isDemonstrationResult: input.isDemonstrationResult,
          isSynthetic: input.isSynthetic,
        },
        actorSubject,
        correlationId,
      );
      indicatorResultId = calcRes.result.id;
    }

    const result = await tx.db.indicatorResult.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: indicatorResultId } },
      include: {
        submission: true,
        indicatorVersion: { include: { indicatorDefinition: true } },
      },
    });
    if (!result) {
      throw new GovernanceEntityNotFoundError(`IndicatorResult '${indicatorResultId}' not found.`);
    }
    if (result.isLocked) {
      throw new GovernanceVersionImmutableError(
        `IndicatorResult '${result.id}' is locked and cannot be re-submitted.`,
      );
    }

    const now = new Date();
    if (result.submission) {
      if (!canTransitionSubmissionStatus(result.submission.status, 'submitted')) {
        throw new GovernanceInvalidTransitionError(
          `PerformanceSubmission cannot transition from '${result.submission.status}' to 'submitted'.`,
        );
      }
      return tx.db.performanceSubmission.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: result.submission.id } },
        data: {
          status: PerformanceSubmissionStatus.submitted,
          ownerOrgUnitId: input.ownerOrgUnitId ?? result.submission.ownerOrgUnitId,
          narrativeSummary: input.narrativeSummary,
          correctiveActionNote: input.correctiveActionNote ?? result.submission.correctiveActionNote,
          submittedBy: actorSubject,
          submittedAt: now,
          rowVersion: { increment: 1 },
        },
        include: SUBMISSION_INCLUDE,
      });
    }

    return tx.db.performanceSubmission.create({
      data: {
        municipalityId: tx.tenantId,
        indicatorResultId: result.id,
        ownerOrgUnitId: input.ownerOrgUnitId ?? result.indicatorVersion.indicatorDefinition.ownerOrgUnitId,
        submissionRef: `SUB-${result.indicatorVersion.indicatorDefinition.code}-${result.reportingPeriodCode}-${randomUUID().slice(0, 6).toUpperCase()}`,
        status: PerformanceSubmissionStatus.submitted,
        narrativeSummary: input.narrativeSummary,
        correctiveActionNote: input.correctiveActionNote ?? null,
        submittedBy: actorSubject,
        submittedAt: now,
        isSynthetic: input.isSynthetic,
      },
      include: SUBMISSION_INCLUDE,
    });
  }

  /**
   * Records an append-only departmental or evidence review step and advances or returns the submission.
   */
  async reviewPerformanceResult(
    tx: TenantTx,
    rawInput: ReviewPerformanceResultInput,
    reviewerSubject: string,
  ): Promise<PerformanceSubmissionWithRelations> {
    const input = reviewPerformanceResultInputSchema.parse(rawInput);
    const sub = await tx.db.performanceSubmission.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.submissionId } },
    });
    if (!sub) {
      throw new GovernanceEntityNotFoundError(`PerformanceSubmission '${input.submissionId}' not found.`);
    }
    if (isSubmissionResultLocked(sub.status)) {
      throw new GovernanceVersionImmutableError(
        `PerformanceSubmission '${sub.submissionRef}' is '${sub.status}' and immutable.`,
      );
    }

    const nextStatus: PerformanceSubmissionStatusCode =
      input.decision === 'approved_for_next_stage' ? input.reviewStage : 'returned_for_correction';

    if (!canTransitionSubmissionStatus(sub.status, nextStatus)) {
      throw new GovernanceInvalidTransitionError(
        `PerformanceSubmission cannot transition from '${sub.status}' to '${nextStatus}'.`,
      );
    }

    const now = new Date();
    await tx.db.performanceReview.create({
      data: {
        municipalityId: tx.tenantId,
        submissionId: sub.id,
        reviewStage: input.reviewStage,
        decision: input.decision,
        reviewComment: input.reviewComment,
        reviewerSubject,
        reviewedAt: now,
        isSynthetic: sub.isSynthetic,
      },
    });

    return tx.db.performanceSubmission.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: sub.id } },
      data: {
        status: nextStatus,
        reviewedBy: reviewerSubject,
        reviewedAt: now,
        rowVersion: { increment: 1 },
      },
      include: SUBMISSION_INCLUDE,
    });
  }

  /**
   * Independently approves and locks a performance result (DB CHECK `perf_sub_sod_chk` also enforces SoD).
   */
  async approvePerformanceResult(
    tx: TenantTx,
    rawInput: ApprovePerformanceResultInput,
    approverSubject: string,
  ): Promise<PerformanceSubmissionWithRelations> {
    const input = approvePerformanceResultInputSchema.parse(rawInput);
    const sub = await tx.db.performanceSubmission.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.submissionId } },
    });
    if (!sub) {
      throw new GovernanceEntityNotFoundError(`PerformanceSubmission '${input.submissionId}' not found.`);
    }
    if (isSubmissionResultLocked(sub.status)) {
      throw new GovernanceVersionImmutableError(
        `PerformanceSubmission '${sub.submissionRef}' is '${sub.status}' and immutable.`,
      );
    }

    const nextStatus: PerformanceSubmissionStatusCode = input.lockImmediately ? 'locked' : 'approved';
    if (!canTransitionSubmissionStatus(sub.status, nextStatus)) {
      throw new GovernanceInvalidTransitionError(
        `PerformanceSubmission cannot transition from '${sub.status}' to '${nextStatus}'.`,
      );
    }

    const now = new Date();
    await tx.db.indicatorResult.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: sub.indicatorResultId } },
      data: {
        isLocked: true,
        lockedAt: now,
        version: { increment: 1 },
      },
    });

    return tx.db.performanceSubmission.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: sub.id } },
      data: {
        status: nextStatus,
        approvedBy: approverSubject,
        approvedAt: now,
        lockedAt: input.lockImmediately ? now : null,
        rowVersion: { increment: 1 },
      },
      include: SUBMISSION_INCLUDE,
    });
  }

  /**
   * Records an authorised restatement (`PerformanceAdjustment`) on a locked/approved result while
   * preserving the original approved `IndicatorResult` value verbatim and enforcing maker-checker SoD.
   */
  async restatePerformanceResult(
    tx: TenantTx,
    rawInput: RestatePerformanceResultInput,
    approverSubject: string,
  ): Promise<{ submission: PerformanceSubmissionWithRelations; adjustment: PerformanceAdjustmentRecord }> {
    const input = restatePerformanceResultInputSchema.parse(rawInput);
    const sub = await tx.db.performanceSubmission.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.submissionId } },
      include: {
        indicatorResult: {
          include: {
            indicatorTarget: true,
            indicatorVersion: { include: { indicatorDefinition: true } },
          },
        },
        adjustments: { orderBy: [{ approvedAt: 'desc' }], take: 1 },
      },
    });
    if (!sub) {
      throw new GovernanceEntityNotFoundError(`PerformanceSubmission '${input.submissionId}' not found.`);
    }
    if (!isSubmissionResultLocked(sub.status)) {
      throw new GovernanceInvalidTransitionError(
        `PerformanceSubmission '${sub.submissionRef}' must be approved/locked before restatement (current status: '${sub.status}').`,
      );
    }

    if (input.evidenceDocumentId) {
      const doc = await tx.db.document.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.evidenceDocumentId } },
        select: { id: true },
      });
      if (!doc) {
        throw new GovernanceEntityNotFoundError(`Document '${input.evidenceDocumentId}' not found.`);
      }
    }

    const res = sub.indicatorResult;
    const latestPriorAdj = sub.adjustments[0] ?? null;
    const originalValue =
      latestPriorAdj !== null
        ? (latestPriorAdj.revisedValue?.toString() ?? null)
        : (res.resultValue?.toString() ?? null);
    const originalText = latestPriorAdj !== null ? latestPriorAdj.revisedText : res.resultText;
    const originalOutcome = (
      latestPriorAdj !== null ? latestPriorAdj.revisedOutcome : res.outcome
    ) as PerformanceResultOutcomeCode;

    const revisedValue = input.revisedValue !== undefined ? input.revisedValue : originalValue;
    const revisedText = input.revisedText !== undefined ? input.revisedText : originalText;

    let revisedOutcome: PerformanceResultOutcomeCode;
    if (input.revisedOutcome) {
      revisedOutcome = input.revisedOutcome;
    } else {
      const evalRes = evaluateTargetAttainment({
        targetDirection: res.indicatorVersion.indicatorDefinition.targetDirection,
        actualValue: revisedValue,
        targetValue: res.indicatorTarget?.targetValue?.toString() ?? null,
        thresholdMin: res.indicatorTarget?.thresholdMin?.toString() ?? null,
        thresholdMax: res.indicatorTarget?.thresholdMax?.toString() ?? null,
        isZeroDenominator: res.isZeroDenominator,
        milestoneCompleted:
          input.revisedMilestoneCompleted !== undefined
            ? input.revisedMilestoneCompleted
            : res.milestoneCompleted,
      });
      revisedOutcome = evalRes.outcome;
    }

    const adjustmentSha256 = computeAdjustmentSha256({
      indicatorResultId: res.id,
      submissionId: sub.id,
      originalValue,
      revisedValue,
      originalText,
      revisedText,
      originalOutcome,
      revisedOutcome,
      restatementReason: input.restatementReason,
      supportingEvidenceRef: input.supportingEvidenceRef,
      requestedBy: input.requestedBy,
      approvedBy: approverSubject,
    });

    const now = new Date();
    const adjustmentRef = `ADJ-${sub.submissionRef}-${randomUUID().slice(0, 6).toUpperCase()}`;

    const adjustment = await tx.db.performanceAdjustment.create({
      data: {
        municipalityId: tx.tenantId,
        indicatorResultId: res.id,
        submissionId: sub.id,
        adjustmentRef,
        originalValue: originalValue !== null ? new Prisma.Decimal(originalValue) : null,
        revisedValue: revisedValue !== null ? new Prisma.Decimal(revisedValue) : null,
        originalText,
        revisedText,
        originalOutcome,
        revisedOutcome,
        restatementReason: input.restatementReason,
        supportingEvidenceRef: input.supportingEvidenceRef,
        evidenceDocumentId: input.evidenceDocumentId ?? null,
        requestedBy: input.requestedBy,
        requestedAt: now,
        approvedBy: approverSubject,
        approvedAt: now,
        adjustmentSha256,
        isSynthetic: sub.isSynthetic,
      },
    });

    // Note: IndicatorResult.resultValue remains untouched to preserve the original approved historical value verbatim!
    const updatedSub = await tx.db.performanceSubmission.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: sub.id } },
      data: {
        status: PerformanceSubmissionStatus.restated,
        rowVersion: { increment: 1 },
      },
      include: SUBMISSION_INCLUDE,
    });

    return { submission: updatedSub, adjustment };
  }

  /**
   * Evaluates an organisational Scorecard for a specific reporting period, respecting
   * restatements and NEVER fabricating arbitrary composite scores (Phase 5 §15).
   */
  async evaluateScorecardForPeriod(
    tx: TenantTx,
    scorecardId: string,
    reportingPeriodCode: string,
  ): Promise<ScorecardPeriodReport> {
    const scorecard = await tx.db.scorecard.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: scorecardId } },
    });
    if (!scorecard) {
      throw new GovernanceEntityNotFoundError(`Scorecard '${scorecardId}' not found.`);
    }

    const rawEntries = Array.isArray(scorecard.indicatorEntries)
      ? (scorecard.indicatorEntries as unknown as ScorecardIndicatorEntry[])
      : [];

    const indIds = rawEntries.map((e) => e.indicatorDefinitionId);
    const definitions = await tx.db.indicatorDefinition.findMany({
      where: { municipalityId: tx.tenantId, id: { in: indIds } },
      include: {
        versions: { orderBy: [{ versionNumber: 'desc' }] },
      },
    });
    const defById = new Map(definitions.map((d) => [d.id, d]));

    const allVersionIds = definitions.flatMap((d) => d.versions.map((v) => v.id));
    const [targets, results] = await Promise.all([
      tx.db.indicatorTarget.findMany({
        where: {
          municipalityId: tx.tenantId,
          performancePlanVersionId: scorecard.performancePlanVersionId,
          indicatorVersionId: { in: allVersionIds },
          periodCode: reportingPeriodCode,
        },
      }),
      tx.db.indicatorResult.findMany({
        where: {
          municipalityId: tx.tenantId,
          performancePlanVersionId: scorecard.performancePlanVersionId,
          indicatorVersionId: { in: allVersionIds },
          reportingPeriodCode,
        },
        include: {
          submission: { select: { status: true } },
          adjustments: { orderBy: [{ approvedAt: 'desc' }], take: 1 },
        },
      }),
    ]);

    const targetByIndVer = new Map(targets.map((t) => [t.indicatorVersionId, t]));
    const resultByIndVer = new Map(results.map((r) => [r.indicatorVersionId, r]));

    const rows: ScorecardIndicatorResultRow[] = [];
    for (const entry of [...rawEntries].sort((a, b) => a.displayOrder - b.displayOrder)) {
      const def = defById.get(entry.indicatorDefinitionId);
      if (!def) continue;
      const activeVer = def.versions.find((v) => v.status === 'approved') ?? def.versions[0];
      if (!activeVer) continue;

      const tgt = targetByIndVer.get(activeVer.id) ?? null;
      const res = resultByIndVer.get(activeVer.id) ?? null;
      const latestAdj = res?.adjustments[0] ?? null;

      const effectiveValue =
        latestAdj !== null
          ? (latestAdj.revisedValue?.toString() ?? null)
          : (res?.resultValue?.toString() ?? null);
      const effectiveText = latestAdj !== null ? latestAdj.revisedText : (res?.resultText ?? null);
      const effectiveOutcome: PerformanceResultOutcomeCode =
        latestAdj !== null
          ? (latestAdj.revisedOutcome as PerformanceResultOutcomeCode)
          : res
            ? (res.outcome as PerformanceResultOutcomeCode)
            : 'insufficient_data';

      rows.push({
        indicatorDefinitionId: def.id,
        indicatorCode: def.code,
        indicatorName: def.name,
        groupName: entry.groupName,
        weightPct: entry.weightPct ?? null,
        targetDirection: def.targetDirection,
        unitOfMeasure: def.unitOfMeasure,
        targetValue: tgt?.targetValue?.toString() ?? null,
        thresholdMin: tgt?.thresholdMin?.toString() ?? null,
        thresholdMax: tgt?.thresholdMax?.toString() ?? null,
        actualValue: effectiveValue,
        actualText: effectiveText,
        varianceValue: res?.varianceValue?.toString() ?? null,
        outcome: effectiveOutcome,
        submissionStatus: res?.submission?.status ?? null,
        isZeroDenominator: res?.isZeroDenominator ?? false,
        isRestated: latestAdj !== null,
      });
    }

    const evaluation = evaluateScorecardPeriod({
      allowCompositeScore: scorecard.allowCompositeScore,
      compositeMethodologyRef: scorecard.compositeMethodologyRef,
      rows,
    });

    return {
      scorecardId: scorecard.id,
      scorecardCode: scorecard.code,
      scorecardName: scorecard.name,
      scorecardType: scorecard.scorecardType,
      performancePlanVersionId: scorecard.performancePlanVersionId,
      reportingPeriodCode,
      allowCompositeScore: scorecard.allowCompositeScore,
      compositeMethodologyRef: scorecard.compositeMethodologyRef,
      evaluation,
    };
  }

  /**
   * Read-only aggregation of tenant StrategicProgramme budgets, SDBIP target allocations,
   * and M360 Revenue verified recoveries vs unverified exposure (AGENTS.md C5).
   */
  async getTenantBudgetRollup(tx: TenantTx, financialYearEnd: number): Promise<TenantBudgetRollupSnapshot> {
    const [programmes, targets, verifiedRecoveries, primaryExposures] = await Promise.all([
      tx.db.strategicProgramme.findMany({
        where: { municipalityId: tx.tenantId },
        orderBy: [{ code: 'asc' }],
        select: {
          id: true,
          code: true,
          name: true,
          responsibleDepartment: true,
          indicativeAllocationZar: true,
        },
      }),
      tx.db.indicatorTarget.findMany({
        where: {
          municipalityId: tx.tenantId,
          periodType: 'annual',
          performancePlanVersion: {
            performancePlan: { financialYearEnd },
          },
        },
        select: {
          allocatedBudgetZar: true,
          indicatorVersion: {
            select: {
              indicatorDefinition: { select: { responsibleDepartment: true } },
            },
          },
        },
      }),
      tx.db.revenueRecovery.findMany({
        where: { municipalityId: tx.tenantId, status: 'actual_recovery_confirmed' },
        select: { actualRecoveredAmountZar: true },
      }),
      tx.db.financialExposure.findMany({
        where: { municipalityId: tx.tenantId, isPrimaryInOverlapGroup: true },
        select: { deduplicatedExposureZar: true },
      }),
    ]);

    let progTotal = new Decimal(0);
    for (const p of programmes) {
      if (p.indicativeAllocationZar !== null) {
        progTotal = progTotal.plus(new Decimal(p.indicativeAllocationZar.toString()));
      }
    }

    let tgtTotal = new Decimal(0);
    const deptAlloc = new Map<string, Decimal>();
    for (const t of targets) {
      if (t.allocatedBudgetZar !== null) {
        const amt = new Decimal(t.allocatedBudgetZar.toString());
        tgtTotal = tgtTotal.plus(amt);
        const dept = t.indicatorVersion.indicatorDefinition.responsibleDepartment;
        deptAlloc.set(dept, (deptAlloc.get(dept) ?? new Decimal(0)).plus(amt));
      }
    }

    let recTotal = new Decimal(0);
    for (const r of verifiedRecoveries) {
      recTotal = recTotal.plus(new Decimal(r.actualRecoveredAmountZar.toString()));
    }

    let expTotal = new Decimal(0);
    for (const e of primaryExposures) {
      expTotal = expTotal.plus(new Decimal(e.deduplicatedExposureZar.toString()));
    }

    return {
      programmeIndicativeBudgetTotalZar: progTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      sdbipTargetAllocatedBudgetTotalZar: tgtTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      verifiedRevenueRecoveriesZar: recTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      unverifiedRevenueExposureZar: expTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      programmeLines: programmes.map((p) => ({
        programmeId: p.id,
        programmeCode: p.code,
        programmeName: p.name,
        responsibleDepartment: p.responsibleDepartment,
        indicativeBudgetZar:
          p.indicativeAllocationZar !== null
            ? new Decimal(p.indicativeAllocationZar.toString())
                .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
                .toFixed(2)
            : null,
        targetAllocatedZar: (deptAlloc.get(p.responsibleDepartment) ?? new Decimal(0))
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toFixed(2),
      })),
    };
  }

  /**
   * Idempotently imports deterministic Phase 5 Sprint 3 synthetic calculation methodologies,
   * executions, results, submissions, review trails, and authorised restatement (`0` duplicates on replay).
   */
  async importSyntheticGovernanceSprint3(
    tx: TenantTx,
    dataset: SyntheticGovernanceSprint3Dataset,
    actorSubject: string,
  ): Promise<GovernanceSprint3SyntheticImportSummary> {
    const summary: GovernanceSprint3SyntheticImportSummary = {
      methodologiesImported: 0,
      executionsImported: 0,
      resultsImported: 0,
      submissionsImported: 0,
      reviewsImported: 0,
      adjustmentsImported: 0,
      skippedExisting: 0,
    };

    const [indicators, plans, orgUnits] = await Promise.all([
      tx.db.indicatorDefinition.findMany({
        where: { municipalityId: tx.tenantId },
        include: { versions: { orderBy: [{ versionNumber: 'asc' }] } },
      }),
      tx.db.performancePlan.findMany({
        where: { municipalityId: tx.tenantId },
        include: { versions: true },
      }),
      tx.db.orgUnit.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, code: true },
      }),
    ]);

    const indVerByCode = new Map<string, string>();
    for (const ind of indicators) {
      const v1 = ind.versions.find((v) => v.versionNumber === 1) ?? ind.versions[0];
      if (v1) indVerByCode.set(ind.code, v1.id);
    }

    const planVerByKey = new Map<string, string>();
    for (const plan of plans) {
      for (const ver of plan.versions) {
        planVerByKey.set(`${plan.code}:${String(ver.versionNumber)}`, ver.id);
      }
    }

    const orgByCode = new Map(orgUnits.map((o) => [o.code, o.id]));

    // 1. Methodologies
    const methIdByCode = new Map<string, string>();
    for (const m of dataset.methodologies) {
      const indVerId = indVerByCode.get(m.indicatorCode);
      if (!indVerId) continue;
      const existing = await tx.db.calculationMethodology.findUnique({
        where: {
          municipalityId_indicatorVersionId_code: {
            municipalityId: tx.tenantId,
            indicatorVersionId: indVerId,
            code: m.code,
          },
        },
        select: { id: true },
      });
      if (existing) {
        methIdByCode.set(m.code, existing.id);
        summary.skippedExisting += 1;
        continue;
      }
      const created = await tx.db.calculationMethodology.create({
        data: {
          municipalityId: tx.tenantId,
          indicatorVersionId: indVerId,
          code: m.code,
          name: m.name,
          description: m.description,
          formulaKind: m.formulaKind,
          sourceKind: m.sourceKind,
          configJson: m.config,
          methodologySha256: m.methodologySha256,
          isActive: true,
          isSynthetic: true,
          createdBy: actorSubject,
        },
        select: { id: true },
      });
      methIdByCode.set(m.code, created.id);
      summary.methodologiesImported += 1;
    }

    // 2. Executions, Results, Submissions, Reviews, Adjustments
    for (const r of dataset.results) {
      const indVerId = indVerByCode.get(r.indicatorCode);
      const planVerId = planVerByKey.get(
        `${r.performancePlanCode}:${String(r.performancePlanVersionNumber)}`,
      );
      if (!indVerId || !planVerId) continue;

      const methId = r.methodologyCode ? (methIdByCode.get(r.methodologyCode) ?? null) : null;
      const methRow = dataset.methodologies.find((m) => m.code === r.methodologyCode);
      const formulaKind: CalculationFormulaKind =
        methRow?.formulaKind ?? (r.milestoneCompleted !== null ? 'milestone_binary' : 'cumulative_sum');
      const sourceKind: CalculationSourceKind =
        methRow?.sourceKind ??
        (r.sourceMode === 'authorised_import' ? 'authorised_import' : 'manual_submission');

      const existingExec = await tx.db.calculationExecution.findUnique({
        where: { municipalityId_executionRef: { municipalityId: tx.tenantId, executionRef: r.executionRef } },
        select: { id: true },
      });
      let execId: string;
      if (existingExec) {
        execId = existingExec.id;
        summary.skippedExisting += 1;
      } else {
        const createdExec = await tx.db.calculationExecution.create({
          data: {
            municipalityId: tx.tenantId,
            executionRef: r.executionRef,
            indicatorVersionId: indVerId,
            calculationMethodologyId: methId,
            formulaKind,
            sourceKind,
            reportingPeriodCode: r.reportingPeriodCode,
            periodStart: parseIsoDateUtc(r.periodStart),
            periodEnd: parseIsoDateUtc(r.periodEnd),
            sourceDatasetVersionsJson: r.sourceDatasetVersions,
            sourceRecordRefsJson: r.sourceRecordRefs,
            numeratorValue: r.numeratorValue !== null ? new Prisma.Decimal(r.numeratorValue) : null,
            denominatorValue: r.denominatorValue !== null ? new Prisma.Decimal(r.denominatorValue) : null,
            exclusionCount: r.exclusionCount,
            exclusionRefsJson: r.exclusionRefs,
            computedValue: r.computedValue !== null ? new Prisma.Decimal(r.computedValue) : null,
            computedText: r.computedText,
            milestoneCompleted: r.milestoneCompleted,
            outcome: r.outcome,
            varianceValue: r.varianceValue !== null ? new Prisma.Decimal(r.varianceValue) : null,
            isZeroDenominator: r.isZeroDenominator,
            dataQualityWarningsJson: r.dataQualityWarnings,
            status: CalculationExecutionStatus.completed,
            durationMs: 12,
            reproducibilitySha256: r.reproducibilitySha256,
            executedBy: actorSubject,
            isSynthetic: true,
          },
          select: { id: true },
        });
        execId = createdExec.id;
        summary.executionsImported += 1;
      }

      const target = await tx.db.indicatorTarget.findUnique({
        where: {
          municipalityId_performancePlanVersionId_indicatorVersionId_periodCode: {
            municipalityId: tx.tenantId,
            performancePlanVersionId: planVerId,
            indicatorVersionId: indVerId,
            periodCode: r.reportingPeriodCode,
          },
        },
        select: { id: true },
      });

      const existingRes = await tx.db.indicatorResult.findUnique({
        where: {
          municipalityId_performancePlanVersionId_indicatorVersionId_reportingPeriodCode: {
            municipalityId: tx.tenantId,
            performancePlanVersionId: planVerId,
            indicatorVersionId: indVerId,
            reportingPeriodCode: r.reportingPeriodCode,
          },
        },
        select: { id: true },
      });
      let resId: string;
      if (existingRes) {
        resId = existingRes.id;
        summary.skippedExisting += 1;
      } else {
        const createdRes = await tx.db.indicatorResult.create({
          data: {
            municipalityId: tx.tenantId,
            performancePlanVersionId: planVerId,
            indicatorVersionId: indVerId,
            indicatorTargetId: target?.id ?? null,
            calculationExecutionId: execId,
            reportingPeriodCode: r.reportingPeriodCode,
            periodStart: parseIsoDateUtc(r.periodStart),
            periodEnd: parseIsoDateUtc(r.periodEnd),
            sourceMode: r.sourceMode,
            resultValue: r.computedValue !== null ? new Prisma.Decimal(r.computedValue) : null,
            resultText: r.computedText,
            milestoneCompleted: r.milestoneCompleted,
            numeratorValue: r.numeratorValue !== null ? new Prisma.Decimal(r.numeratorValue) : null,
            denominatorValue: r.denominatorValue !== null ? new Prisma.Decimal(r.denominatorValue) : null,
            isZeroDenominator: r.isZeroDenominator,
            outcome: r.outcome,
            varianceValue: r.varianceValue !== null ? new Prisma.Decimal(r.varianceValue) : null,
            dataQualityWarningsJson: r.dataQualityWarnings,
            isLocked: r.isLocked,
            lockedAt: r.isLocked ? parseOptionalDate(r.approvedAtIso) : null,
            resultSha256: r.resultSha256,
            isDemonstrationResult: true,
            isSynthetic: true,
            recordedBy: actorSubject,
          },
          select: { id: true },
        });
        resId = createdRes.id;
        summary.resultsImported += 1;
      }

      const existingSub = await tx.db.performanceSubmission.findUnique({
        where: {
          municipalityId_submissionRef: { municipalityId: tx.tenantId, submissionRef: r.submissionRef },
        },
        select: { id: true },
      });
      let subId: string;
      if (existingSub) {
        subId = existingSub.id;
        summary.skippedExisting += 1;
      } else {
        const createdSub = await tx.db.performanceSubmission.create({
          data: {
            municipalityId: tx.tenantId,
            indicatorResultId: resId,
            ownerOrgUnitId: orgByCode.get(r.ownerOrgUnitCode) ?? null,
            submissionRef: r.submissionRef,
            status: r.submissionStatus,
            narrativeSummary: r.narrativeSummary,
            correctiveActionNote: r.correctiveActionNote,
            submittedBy: r.submittedBy,
            submittedAt: parseOptionalDate(r.submittedAtIso),
            reviewedBy: r.reviewedBy,
            reviewedAt: parseOptionalDate(r.reviewedAtIso),
            approvedBy: r.approvedBy,
            approvedAt: parseOptionalDate(r.approvedAtIso),
            lockedAt: r.isLocked ? parseOptionalDate(r.approvedAtIso) : null,
            isSynthetic: true,
          },
          select: { id: true },
        });
        subId = createdSub.id;
        summary.submissionsImported += 1;

        for (const rev of r.reviews) {
          await tx.db.performanceReview.create({
            data: {
              municipalityId: tx.tenantId,
              submissionId: subId,
              reviewStage: rev.reviewStage,
              decision: rev.decision,
              reviewComment: rev.reviewComment,
              reviewerSubject: rev.reviewerSubject,
              reviewedAt: new Date(rev.reviewedAtIso),
              isSynthetic: true,
            },
          });
          summary.reviewsImported += 1;
        }
      }

      if (r.adjustment) {
        const existingAdj = await tx.db.performanceAdjustment.findUnique({
          where: {
            municipalityId_adjustmentRef: {
              municipalityId: tx.tenantId,
              adjustmentRef: r.adjustment.adjustmentRef,
            },
          },
          select: { id: true },
        });
        if (existingAdj) {
          summary.skippedExisting += 1;
        } else {
          await tx.db.performanceAdjustment.create({
            data: {
              municipalityId: tx.tenantId,
              indicatorResultId: resId,
              submissionId: subId,
              adjustmentRef: r.adjustment.adjustmentRef,
              originalValue:
                r.adjustment.originalValue !== null ? new Prisma.Decimal(r.adjustment.originalValue) : null,
              revisedValue:
                r.adjustment.revisedValue !== null ? new Prisma.Decimal(r.adjustment.revisedValue) : null,
              originalText: r.adjustment.originalText,
              revisedText: r.adjustment.revisedText,
              originalOutcome: r.adjustment.originalOutcome,
              revisedOutcome: r.adjustment.revisedOutcome,
              restatementReason: r.adjustment.restatementReason,
              supportingEvidenceRef: r.adjustment.supportingEvidenceRef,
              requestedBy: r.adjustment.requestedBy,
              requestedAt: new Date(r.adjustment.requestedAtIso),
              approvedBy: r.adjustment.approvedBy,
              approvedAt: new Date(r.adjustment.approvedAtIso),
              adjustmentSha256: r.adjustment.adjustmentSha256,
              isSynthetic: true,
            },
          });
          summary.adjustmentsImported += 1;
        }
      }
    }

    return summary;
  }
}
