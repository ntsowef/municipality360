import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  FinancialViewRepository,
  GovernanceCalculationRepository,
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceInvalidTransitionError,
  GovernanceVersionImmutableError,
  IdempotencyRepository,
  OutboxRepository,
  type CalculationExecutionWithRelations,
  type CalculationMethodologyWithRelations,
  type IndicatorResultWithRelations,
  type PerformanceAdjustmentRecord,
  type PerformanceSubmissionWithRelations,
  type PlatformClient,
} from '@m360/database';
import {
  computeBudgetPerformanceMetrics,
  declarativeCalculationConfigSchema,
  generateSyntheticGovernanceSprint3Dataset,
  getSaMunicipalFinancialYearBounds,
  GOVERNANCE_METRO_CODES,
  type GovernanceMetroCode,
} from '@m360/governance-engine';
import { assertSegregatedActors, SegregationOfDutiesError, type AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import { recordGovernanceCalculation, recordGovernanceOperation } from '@m360/telemetry';
import { Decimal } from 'decimal.js';
import { ZodError } from 'zod';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ApprovePerformanceResultGqlInput,
  BudgetPerformanceArgs,
  BudgetPerformanceReportType,
  CalculateIndicatorGqlInput,
  CalculateIndicatorResultType,
  CalculationExecutionType,
  CalculationExecutionsArgs,
  CalculationMethodologiesArgs,
  CalculationMethodologyType,
  DeclarativeCalculationConfigType,
  GovernanceSprint3SyntheticImportResultType,
  ImportSyntheticGovernanceSprint3GqlInput,
  IndicatorResultType,
  PerformanceAdjustmentType,
  PerformanceResultsArgs,
  PerformanceReviewType,
  PerformanceScorecardArgs,
  PerformanceScorecardReportType,
  PerformanceSubmissionType,
  PerformanceSubmissionsArgs,
  RegisterCalculationMethodologyGqlInput,
  RestatePerformanceResultGqlInput,
  RestatePerformanceResultType,
  ReviewPerformanceResultGqlInput,
  SourceDatasetVersionRefType,
  SubmitPerformanceResultGqlInput,
  TriggerGovernanceCalculationJobGqlInput,
  TriggerGovernanceCalculationJobResultType,
} from './governance-calculation.types.js';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function toDec(val: { toString(): string } | string | null | undefined): Decimal | null {
  if (val === null || val === undefined) return null;
  return new Decimal(val.toString());
}

function toStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string');
}

function mapDatasetVersions(raw: unknown): SourceDatasetVersionRefType[] {
  if (!Array.isArray(raw)) return [];
  const items: SourceDatasetVersionRefType[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (
        typeof rec['sourceKind'] === 'string' &&
        typeof rec['datasetRef'] === 'string' &&
        typeof rec['versionTag'] === 'string' &&
        typeof rec['asOfTimestamp'] === 'string'
      ) {
        items.push({
          sourceKind: rec['sourceKind'],
          datasetRef: rec['datasetRef'],
          versionTag: rec['versionTag'],
          asOfTimestamp: rec['asOfTimestamp'],
        });
      }
    }
  }
  return items;
}

function mapConfig(raw: unknown): DeclarativeCalculationConfigType {
  const parsed = declarativeCalculationConfigSchema.safeParse(raw);
  if (parsed.success) {
    return {
      metricKey: parsed.data.metricKey,
      serviceCategoryFilter: parsed.data.serviceCategoryFilter ?? null,
      priorityFilter: parsed.data.priorityFilter ?? null,
      departmentFilter: parsed.data.departmentFilter ?? null,
      sourceTableRef: parsed.data.sourceTableRef ?? null,
      excludeGracePeriodRecords: parsed.data.excludeGracePeriodRecords,
      verifiedRecordsOnly: parsed.data.verifiedRecordsOnly,
      scaleDigits: parsed.data.scaleDigits,
    };
  }
  return {
    metricKey: 'custom_supplied_inputs',
    serviceCategoryFilter: null,
    priorityFilter: null,
    departmentFilter: null,
    sourceTableRef: null,
    excludeGracePeriodRecords: true,
    verifiedRecordsOnly: true,
    scaleDigits: 4,
  };
}

function mapAdjustment(a: PerformanceAdjustmentRecord): PerformanceAdjustmentType {
  return {
    id: a.id,
    indicatorResultId: a.indicatorResultId,
    submissionId: a.submissionId,
    adjustmentRef: a.adjustmentRef,
    originalValue: toDec(a.originalValue),
    revisedValue: toDec(a.revisedValue),
    originalText: a.originalText,
    revisedText: a.revisedText,
    originalOutcome: a.originalOutcome,
    revisedOutcome: a.revisedOutcome,
    restatementReason: a.restatementReason,
    supportingEvidenceRef: a.supportingEvidenceRef,
    evidenceDocumentId: a.evidenceDocumentId,
    requestedBy: a.requestedBy,
    requestedAt: a.requestedAt,
    approvedBy: a.approvedBy,
    approvedAt: a.approvedAt,
    adjustmentSha256: a.adjustmentSha256,
    isSynthetic: a.isSynthetic,
  };
}

function mapMethodology(m: CalculationMethodologyWithRelations): CalculationMethodologyType {
  return {
    id: m.id,
    indicatorVersionId: m.indicatorVersionId,
    indicatorCode: m.indicatorVersion.indicatorDefinition.code,
    indicatorName: m.indicatorVersion.indicatorDefinition.name,
    indicatorVersionNumber: m.indicatorVersion.versionNumber,
    code: m.code,
    name: m.name,
    description: m.description,
    formulaKind: m.formulaKind,
    sourceKind: m.sourceKind,
    config: mapConfig(m.configJson),
    methodologySha256: m.methodologySha256,
    isActive: m.isActive,
    isSynthetic: m.isSynthetic,
    createdBy: m.createdBy,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

function mapExecution(e: CalculationExecutionWithRelations): CalculationExecutionType {
  return {
    id: e.id,
    executionRef: e.executionRef,
    indicatorVersionId: e.indicatorVersionId,
    indicatorCode: e.indicatorVersion.indicatorDefinition.code,
    indicatorName: e.indicatorVersion.indicatorDefinition.name,
    calculationMethodologyId: e.calculationMethodologyId,
    methodologyCode: e.calculationMethodology?.code ?? null,
    formulaKind: e.formulaKind,
    sourceKind: e.sourceKind,
    reportingPeriodCode: e.reportingPeriodCode,
    periodStart: isoDate(e.periodStart),
    periodEnd: isoDate(e.periodEnd),
    sourceDatasetVersions: mapDatasetVersions(e.sourceDatasetVersionsJson),
    sourceRecordRefs: toStringArray(e.sourceRecordRefsJson),
    numeratorValue: toDec(e.numeratorValue),
    denominatorValue: toDec(e.denominatorValue),
    exclusionCount: e.exclusionCount,
    exclusionRefs: toStringArray(e.exclusionRefsJson),
    computedValue: toDec(e.computedValue),
    computedText: e.computedText,
    milestoneCompleted: e.milestoneCompleted,
    outcome: e.outcome,
    varianceValue: toDec(e.varianceValue),
    isZeroDenominator: e.isZeroDenominator,
    dataQualityWarnings: toStringArray(e.dataQualityWarningsJson),
    status: e.status,
    durationMs: e.durationMs,
    reproducibilitySha256: e.reproducibilitySha256,
    executedBy: e.executedBy,
    executedAt: e.executedAt,
    correlationId: e.correlationId,
    isSynthetic: e.isSynthetic,
  };
}

function mapResult(r: IndicatorResultWithRelations): IndicatorResultType {
  const latestAdj = r.adjustments[0] ?? null;
  const effectiveValue = latestAdj !== null ? toDec(latestAdj.revisedValue) : toDec(r.resultValue);
  const effectiveText = latestAdj !== null ? latestAdj.revisedText : r.resultText;
  const effectiveOutcome = latestAdj !== null ? latestAdj.revisedOutcome : r.outcome;

  return {
    id: r.id,
    performancePlanVersionId: r.performancePlanVersionId,
    performancePlanCode: r.performancePlanVersion.performancePlan.code,
    indicatorVersionId: r.indicatorVersionId,
    indicatorCode: r.indicatorVersion.indicatorDefinition.code,
    indicatorName: r.indicatorVersion.indicatorDefinition.name,
    unitOfMeasure: r.indicatorVersion.indicatorDefinition.unitOfMeasure,
    targetDirection: r.indicatorVersion.indicatorDefinition.targetDirection,
    responsibleDepartment: r.indicatorVersion.indicatorDefinition.responsibleDepartment,
    indicatorTargetId: r.indicatorTargetId,
    targetValue: toDec(r.indicatorTarget?.targetValue),
    thresholdMin: toDec(r.indicatorTarget?.thresholdMin),
    thresholdMax: toDec(r.indicatorTarget?.thresholdMax),
    calculationExecutionId: r.calculationExecutionId,
    executionRef: r.calculationExecution?.executionRef ?? null,
    reportingPeriodCode: r.reportingPeriodCode,
    periodStart: isoDate(r.periodStart),
    periodEnd: isoDate(r.periodEnd),
    sourceMode: r.sourceMode,
    resultValue: toDec(r.resultValue),
    effectiveValue,
    resultText: r.resultText,
    effectiveText,
    milestoneCompleted: r.milestoneCompleted,
    numeratorValue: toDec(r.numeratorValue),
    denominatorValue: toDec(r.denominatorValue),
    isZeroDenominator: r.isZeroDenominator,
    outcome: r.outcome,
    effectiveOutcome,
    varianceValue: toDec(r.varianceValue),
    dataQualityWarnings: toStringArray(r.dataQualityWarningsJson),
    isLocked: r.isLocked,
    isRestated: latestAdj !== null,
    lockedAt: r.lockedAt,
    resultSha256: r.resultSha256,
    isDemonstrationResult: r.isDemonstrationResult,
    isSynthetic: r.isSynthetic,
    recordedBy: r.recordedBy,
    submission: r.submission
      ? {
          id: r.submission.id,
          submissionRef: r.submission.submissionRef,
          status: r.submission.status,
          submittedBy: r.submission.submittedBy,
          submittedAt: r.submission.submittedAt,
          approvedBy: r.submission.approvedBy,
          approvedAt: r.submission.approvedAt,
          lockedAt: r.submission.lockedAt,
        }
      : null,
    adjustments: r.adjustments.map(mapAdjustment),
    updatedAt: r.updatedAt,
  };
}

function mapSubmission(s: PerformanceSubmissionWithRelations): PerformanceSubmissionType {
  const latestAdj = s.adjustments[0] ?? null;
  const reviews: PerformanceReviewType[] = s.reviews.map((rev) => ({
    id: rev.id,
    submissionId: rev.submissionId,
    reviewStage: rev.reviewStage,
    decision: rev.decision,
    reviewComment: rev.reviewComment,
    reviewerSubject: rev.reviewerSubject,
    reviewedAt: rev.reviewedAt,
    isSynthetic: rev.isSynthetic,
  }));

  return {
    id: s.id,
    submissionRef: s.submissionRef,
    indicatorResultId: s.indicatorResultId,
    indicatorCode: s.indicatorResult.indicatorVersion.indicatorDefinition.code,
    indicatorName: s.indicatorResult.indicatorVersion.indicatorDefinition.name,
    reportingPeriodCode: s.indicatorResult.reportingPeriodCode,
    originalResultValue: toDec(s.indicatorResult.resultValue),
    effectiveResultValue:
      latestAdj !== null ? toDec(latestAdj.revisedValue) : toDec(s.indicatorResult.resultValue),
    effectiveOutcome: latestAdj !== null ? latestAdj.revisedOutcome : s.indicatorResult.outcome,
    isLocked: s.indicatorResult.isLocked,
    ownerOrgUnitId: s.ownerOrgUnitId,
    ownerOrgUnitCode: s.ownerOrgUnit?.code ?? null,
    status: s.status,
    narrativeSummary: s.narrativeSummary,
    correctiveActionNote: s.correctiveActionNote,
    submittedBy: s.submittedBy,
    submittedAt: s.submittedAt,
    reviewedBy: s.reviewedBy,
    reviewedAt: s.reviewedAt,
    approvedBy: s.approvedBy,
    approvedAt: s.approvedAt,
    lockedAt: s.lockedAt,
    rowVersion: s.rowVersion,
    isSynthetic: s.isSynthetic,
    reviews,
    adjustments: s.adjustments.map(mapAdjustment),
    updatedAt: s.updatedAt,
  };
}

function mapError(err: unknown): never {
  if (err instanceof GovernanceEntityNotFoundError) {
    throw m360Error(M360ErrorCode.NotFound, err.message);
  }
  if (err instanceof GovernanceCodeConflictError) {
    throw m360Error(M360ErrorCode.Conflict, err.message);
  }
  if (err instanceof GovernanceVersionImmutableError || err instanceof GovernanceInvalidTransitionError) {
    throw m360Error(M360ErrorCode.BadUserInput, err.message);
  }
  if (err instanceof SegregationOfDutiesError) {
    throw m360Error(M360ErrorCode.Forbidden, err.message);
  }
  if (err instanceof ZodError) {
    throw m360Error(
      M360ErrorCode.BadUserInput,
      err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  throw err;
}

/**
 * Application service for Phase 5 Sprint 3 — M360 Governance Declarative Indicator Calculation Engine,
 * Performance Submissions & Approvals (with dual-layer SoD), Authorised Restatements,
 * Organisational Scorecard Period Evaluation, and Budget Performance Alignment.
 */
@Injectable()
export class GovernanceCalculationService {
  private readonly repo = new GovernanceCalculationRepository();
  private readonly financialViews: FinancialViewRepository;
  private readonly audit = new AuditRepository();
  private readonly idempotency = new IdempotencyRepository();
  private readonly outbox = new OutboxRepository();

  constructor(
    private readonly tenantCtx: TenantContextService,
    @Inject(PLATFORM_DB) platformDb: PlatformClient,
  ) {
    this.financialViews = new FinancialViewRepository(platformDb);
  }

  async listMethodologies(
    tenant: ResolvedTenantContext,
    args: CalculationMethodologiesArgs,
  ): Promise<Connection<CalculationMethodologyType>> {
    const start = performance.now();
    try {
      const limit = args.first;
      const cursor = args.after ? decodeCursor(args.after) : null;
      const { items, hasNextPage } = await this.tenantCtx.runInTenant(tenant, (tx) =>
        this.repo.listMethodologies(tx, {
          indicatorVersionId: args.indicatorVersionId ?? null,
          sourceKind: args.sourceKind ?? null,
          activeOnly: args.activeOnly ?? true,
          limit,
          cursor,
        }),
      );
      const mapped = items.map(mapMethodology);
      const edges = mapped.map((node) => ({ node, cursor: encodeCursor(node.id) }));
      recordGovernanceOperation({
        operation: 'calculation_methodologies',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return {
        edges,
        pageInfo: {
          hasNextPage,
          endCursor: edges.length > 0 ? (edges[edges.length - 1]?.cursor ?? null) : null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'calculation_methodologies',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async registerMethodology(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: RegisterCalculationMethodologyGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<CalculationMethodologyType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-meth-${randomUUID()}`;
    try {
      const record = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('registerCalculationMethodology', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with a different registerCalculationMethodology payload.',
            );
          }
          if (decision.kind === 'replay') {
            const saved = decision.response as { id: string };
            const found = await tx.db.calculationMethodology.findUnique({
              where: { municipalityId_id: { municipalityId: tx.tenantId, id: saved.id } },
              include: {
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
              },
            });
            if (found) return found;
          }
        }

        const created = await this.repo.registerMethodology(
          tx,
          {
            indicatorVersionId: input.indicatorVersionId,
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            formulaKind: input.formulaKind,
            sourceKind: input.sourceKind,
            config: declarativeCalculationConfigSchema.parse({
              metricKey: input.config.metricKey,
              serviceCategoryFilter: input.config.serviceCategoryFilter ?? null,
              priorityFilter: input.config.priorityFilter ?? null,
              departmentFilter: input.config.departmentFilter ?? null,
              sourceTableRef: input.config.sourceTableRef ?? null,
              excludeGracePeriodRecords: input.config.excludeGracePeriodRecords,
              verifiedRecordsOnly: input.config.verifiedRecordsOnly,
              scaleDigits: input.config.scaleDigits,
            }),
            isActive: input.isActive,
            isSynthetic: tenant.isDemo ? input.isSynthetic : false,
          },
          principal.subject,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.methodology.registered',
          objectType: 'CalculationMethodology',
          objectId: created.id,
          correlationId: corrId,
          diff: {
            code: created.code,
            formulaKind: created.formulaKind,
            sourceKind: created.sourceKind,
            methodologySha256: created.methodologySha256,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: created.id });
        }
        return created;
      });

      recordGovernanceOperation({
        operation: 'register_calculation_methodology',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return mapMethodology(record);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'register_calculation_methodology',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async listExecutions(
    tenant: ResolvedTenantContext,
    args: CalculationExecutionsArgs,
  ): Promise<Connection<CalculationExecutionType>> {
    const start = performance.now();
    try {
      const limit = args.first;
      const cursor = args.after ? decodeCursor(args.after) : null;
      const { items, hasNextPage } = await this.tenantCtx.runInTenant(tenant, (tx) =>
        this.repo.listExecutions(tx, {
          indicatorVersionId: args.indicatorVersionId ?? null,
          reportingPeriodCode: args.reportingPeriodCode ?? null,
          limit,
          cursor,
        }),
      );
      const mapped = items.map(mapExecution);
      const edges = mapped.map((node) => ({ node, cursor: encodeCursor(node.id) }));
      recordGovernanceOperation({
        operation: 'calculation_executions',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return {
        edges,
        pageInfo: {
          hasNextPage,
          endCursor: edges.length > 0 ? (edges[edges.length - 1]?.cursor ?? null) : null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'calculation_executions',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async listResults(
    tenant: ResolvedTenantContext,
    args: PerformanceResultsArgs,
  ): Promise<Connection<IndicatorResultType>> {
    const start = performance.now();
    try {
      const limit = args.first;
      const cursor = args.after ? decodeCursor(args.after) : null;
      const { items, hasNextPage } = await this.tenantCtx.runInTenant(tenant, (tx) =>
        this.repo.listResults(tx, {
          performancePlanVersionId: args.performancePlanVersionId ?? null,
          indicatorVersionId: args.indicatorVersionId ?? null,
          reportingPeriodCode: args.reportingPeriodCode ?? null,
          outcome: args.outcome ?? null,
          limit,
          cursor,
        }),
      );
      const mapped = items.map(mapResult);
      const edges = mapped.map((node) => ({ node, cursor: encodeCursor(node.id) }));
      recordGovernanceOperation({
        operation: 'performance_results',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return {
        edges,
        pageInfo: {
          hasNextPage,
          endCursor: edges.length > 0 ? (edges[edges.length - 1]?.cursor ?? null) : null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'performance_results',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async listSubmissions(
    tenant: ResolvedTenantContext,
    args: PerformanceSubmissionsArgs,
  ): Promise<Connection<PerformanceSubmissionType>> {
    const start = performance.now();
    try {
      const limit = args.first;
      const cursor = args.after ? decodeCursor(args.after) : null;
      const { items, hasNextPage } = await this.tenantCtx.runInTenant(tenant, (tx) =>
        this.repo.listSubmissions(tx, {
          status: args.status ?? null,
          ownerOrgUnitId: args.ownerOrgUnitId ?? null,
          reportingPeriodCode: args.reportingPeriodCode ?? null,
          limit,
          cursor,
        }),
      );
      const mapped = items.map(mapSubmission);
      const edges = mapped.map((node) => ({ node, cursor: encodeCursor(node.id) }));
      recordGovernanceOperation({
        operation: 'performance_submissions',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return {
        edges,
        pageInfo: {
          hasNextPage,
          endCursor: edges.length > 0 ? (edges[edges.length - 1]?.cursor ?? null) : null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'performance_submissions',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async calculateIndicator(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: CalculateIndicatorGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<CalculateIndicatorResultType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-calc-${randomUUID()}`;
    try {
      const { execution, result } = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('calculateIndicator', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with a different calculateIndicator payload.',
            );
          }
          if (decision.kind === 'replay') {
            const saved = decision.response as { executionId: string; resultId: string };
            const [execRow, resRow] = await Promise.all([
              tx.db.calculationExecution.findUnique({
                where: { municipalityId_id: { municipalityId: tx.tenantId, id: saved.executionId } },
                include: {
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
                },
              }),
              this.repo.findResultById(tx, saved.resultId),
            ]);
            if (execRow && resRow) {
              return { execution: execRow, result: resRow };
            }
          }
        }

        const out = await this.repo.calculateAndPersistResult(
          tx,
          {
            performancePlanVersionId: input.performancePlanVersionId,
            indicatorVersionId: input.indicatorVersionId,
            calculationMethodologyId: input.calculationMethodologyId ?? null,
            reportingPeriodCode: input.reportingPeriodCode,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            sourceMode: input.sourceMode,
            suppliedNumerator: input.suppliedNumerator,
            suppliedDenominator: input.suppliedDenominator,
            suppliedPriorCumulative: input.suppliedPriorCumulative,
            suppliedSeriesValues: input.suppliedSeriesValues,
            suppliedMilestoneCompleted: input.suppliedMilestoneCompleted,
            suppliedNarrativeText: input.suppliedNarrativeText,
            exclusionCount: input.exclusionCount,
            exclusionRefs: input.exclusionRefs ?? [],
            sourceRecordRefs: input.sourceRecordRefs ?? [],
            sourceDatasetVersions: input.sourceDatasetVersions ?? [],
            isDemonstrationResult: input.isDemonstrationResult,
            isSynthetic: tenant.isDemo ? input.isSynthetic : false,
          },
          principal.subject,
          corrId,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.indicator.calculated',
          objectType: 'IndicatorResult',
          objectId: out.result.id,
          correlationId: corrId,
          diff: {
            executionId: out.execution.id,
            executionRef: out.execution.executionRef,
            reportingPeriodCode: out.execution.reportingPeriodCode,
            outcome: out.execution.outcome,
            isZeroDenominator: out.execution.isZeroDenominator,
            reproducibilitySha256: out.execution.reproducibilitySha256,
          },
        });

        await this.outbox.publish(tx, {
          topic: DomainEvent.GOVERNANCE_CALCULATION_COMPLETED,
          correlationId: corrId,
          payload: {
            schemaVersion: 1,
            executionId: out.execution.id,
            indicatorResultId: out.result.id,
            reportingPeriodCode: out.execution.reportingPeriodCode,
            outcome: out.execution.outcome,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, {
            executionId: out.execution.id,
            resultId: out.result.id,
          });
        }
        return out;
      });

      const durationMs = Math.max(0, performance.now() - start);
      recordGovernanceCalculation({
        sourceKind: execution.sourceKind,
        outcome: execution.outcome,
        durationMs,
      });
      recordGovernanceOperation({ operation: 'calculate_indicator', outcome: 'ok', durationMs });
      return { execution: mapExecution(execution), result: mapResult(result) };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'calculate_indicator',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async submitPerformanceResult(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: SubmitPerformanceResultGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<PerformanceSubmissionType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-sub-${randomUUID()}`;
    try {
      const sub = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('submitPerformanceResult', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with a different submitPerformanceResult payload.',
            );
          }
          if (decision.kind === 'replay') {
            const saved = decision.response as { id: string };
            const found = await this.repo.findSubmissionById(tx, saved.id);
            if (found) return found;
          }
        }

        const submitted = await this.repo.submitPerformanceResult(
          tx,
          {
            indicatorResultId: input.indicatorResultId ?? null,
            performancePlanVersionId: input.performancePlanVersionId ?? null,
            indicatorVersionId: input.indicatorVersionId ?? null,
            reportingPeriodCode: input.reportingPeriodCode ?? null,
            periodStart: input.periodStart ?? null,
            periodEnd: input.periodEnd ?? null,
            sourceMode: input.sourceMode,
            manualResultValue: input.manualResultValue ?? null,
            manualResultText: input.manualResultText ?? null,
            manualMilestoneCompleted: input.manualMilestoneCompleted ?? null,
            ownerOrgUnitId: input.ownerOrgUnitId ?? null,
            narrativeSummary: input.narrativeSummary,
            correctiveActionNote: input.correctiveActionNote ?? null,
            sourceReference: input.sourceReference ?? null,
            isDemonstrationResult: input.isDemonstrationResult,
            isSynthetic: tenant.isDemo ? input.isSynthetic : false,
          },
          principal.subject,
          corrId,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.submission.submitted',
          objectType: 'PerformanceSubmission',
          objectId: submitted.id,
          correlationId: corrId,
          diff: {
            submissionRef: submitted.submissionRef,
            status: submitted.status,
            indicatorResultId: submitted.indicatorResultId,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: submitted.id });
        }
        return submitted;
      });

      recordGovernanceOperation({
        operation: 'submit_performance_result',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return mapSubmission(sub);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'submit_performance_result',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async reviewPerformanceResult(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: ReviewPerformanceResultGqlInput,
    correlationId?: string,
  ): Promise<PerformanceSubmissionType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-rev-${randomUUID()}`;
    try {
      const reviewed = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        const updated = await this.repo.reviewPerformanceResult(
          tx,
          {
            submissionId: input.submissionId,
            reviewStage: input.reviewStage as 'departmental_review' | 'evidence_review',
            decision: input.decision,
            reviewComment: input.reviewComment,
          },
          principal.subject,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.submission.reviewed',
          objectType: 'PerformanceSubmission',
          objectId: updated.id,
          correlationId: corrId,
          diff: {
            submissionRef: updated.submissionRef,
            reviewStage: input.reviewStage,
            decision: input.decision,
            status: updated.status,
          },
        });
        return updated;
      });

      recordGovernanceOperation({
        operation: 'review_performance_result',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return mapSubmission(reviewed);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'review_performance_result',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async approvePerformanceResult(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: ApprovePerformanceResultGqlInput,
    correlationId?: string,
  ): Promise<PerformanceSubmissionType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-app-${randomUUID()}`;
    try {
      const approved = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        const existing = await this.repo.findSubmissionById(tx, input.submissionId);
        if (!existing) {
          throw new GovernanceEntityNotFoundError(`PerformanceSubmission '${input.submissionId}' not found.`);
        }
        // Application-layer maker-checker Segregation of Duties (paired with DB CHECK `perf_sub_sod_chk`)
        if (existing.submittedBy) {
          assertSegregatedActors(
            existing.submittedBy,
            principal.subject,
            'approve municipal performance submission',
          );
        }

        const updated = await this.repo.approvePerformanceResult(
          tx,
          {
            submissionId: input.submissionId,
            approvalComment: input.approvalComment,
            lockImmediately: input.lockImmediately,
          },
          principal.subject,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.submission.approved',
          objectType: 'PerformanceSubmission',
          objectId: updated.id,
          correlationId: corrId,
          diff: {
            submissionRef: updated.submissionRef,
            status: updated.status,
            approvedBy: principal.subject,
            submittedBy: existing.submittedBy,
            lockImmediately: input.lockImmediately,
          },
        });
        return updated;
      });

      recordGovernanceOperation({
        operation: 'approve_performance_result',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return mapSubmission(approved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'approve_performance_result',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async restatePerformanceResult(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: RestatePerformanceResultGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<RestatePerformanceResultType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-restate-${randomUUID()}`;
    try {
      // Application-layer maker-checker SoD before touching DB (paired with DB CHECK `perf_adj_sod_chk`)
      assertSegregatedActors(
        input.requestedBy,
        principal.subject,
        'approve authorised performance result restatement',
      );

      const { submission, adjustment } = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('restatePerformanceResult', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with a different restatePerformanceResult payload.',
            );
          }
          if (decision.kind === 'replay') {
            const saved = decision.response as { submissionId: string; adjustmentId: string };
            const [subRow, adjRow] = await Promise.all([
              this.repo.findSubmissionById(tx, saved.submissionId),
              tx.db.performanceAdjustment.findUnique({
                where: { municipalityId_id: { municipalityId: tx.tenantId, id: saved.adjustmentId } },
              }),
            ]);
            if (subRow && adjRow) {
              return { submission: subRow, adjustment: adjRow };
            }
          }
        }

        const out = await this.repo.restatePerformanceResult(
          tx,
          {
            submissionId: input.submissionId,
            revisedValue: input.revisedValue,
            revisedText: input.revisedText,
            revisedMilestoneCompleted: input.revisedMilestoneCompleted,
            revisedOutcome: input.revisedOutcome as
              | 'achieved'
              | 'not_achieved'
              | 'pending_verification'
              | 'insufficient_data'
              | 'not_applicable'
              | undefined,
            restatementReason: input.restatementReason,
            supportingEvidenceRef: input.supportingEvidenceRef,
            evidenceDocumentId: input.evidenceDocumentId ?? null,
            requestedBy: input.requestedBy,
          },
          principal.subject,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.result.restated',
          objectType: 'PerformanceAdjustment',
          objectId: out.adjustment.id,
          correlationId: corrId,
          diff: {
            adjustmentRef: out.adjustment.adjustmentRef,
            submissionId: out.submission.id,
            originalValue: out.adjustment.originalValue?.toString() ?? null,
            revisedValue: out.adjustment.revisedValue?.toString() ?? null,
            originalOutcome: out.adjustment.originalOutcome,
            revisedOutcome: out.adjustment.revisedOutcome,
            requestedBy: out.adjustment.requestedBy,
            approvedBy: out.adjustment.approvedBy,
            adjustmentSha256: out.adjustment.adjustmentSha256,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, {
            submissionId: out.submission.id,
            adjustmentId: out.adjustment.id,
          });
        }
        return out;
      });

      recordGovernanceOperation({
        operation: 'restate_performance_result',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return {
        submission: mapSubmission(submission),
        adjustment: mapAdjustment(adjustment),
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'restate_performance_result',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async evaluateScorecard(
    tenant: ResolvedTenantContext,
    args: PerformanceScorecardArgs,
  ): Promise<PerformanceScorecardReportType> {
    const start = performance.now();
    try {
      const report = await this.tenantCtx.runInTenant(tenant, (tx) =>
        this.repo.evaluateScorecardForPeriod(tx, args.scorecardId, args.reportingPeriodCode),
      );
      recordGovernanceOperation({
        operation: 'performance_scorecard',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return {
        scorecardId: report.scorecardId,
        scorecardCode: report.scorecardCode,
        scorecardName: report.scorecardName,
        scorecardType: report.scorecardType,
        performancePlanVersionId: report.performancePlanVersionId,
        reportingPeriodCode: report.reportingPeriodCode,
        allowCompositeScore: report.allowCompositeScore,
        compositeMethodologyRef: report.compositeMethodologyRef,
        totalIndicators: report.evaluation.totalIndicators,
        achievedCount: report.evaluation.achievedCount,
        notAchievedCount: report.evaluation.notAchievedCount,
        pendingVerificationCount: report.evaluation.pendingVerificationCount,
        insufficientDataCount: report.evaluation.insufficientDataCount,
        notApplicableCount: report.evaluation.notApplicableCount,
        compositeScorePct: toDec(report.evaluation.compositeScorePct),
        compositeScoreNotice: report.evaluation.compositeScoreNotice,
        rows: report.evaluation.rows.map((r) => ({
          indicatorDefinitionId: r.indicatorDefinitionId,
          indicatorCode: r.indicatorCode,
          indicatorName: r.indicatorName,
          groupName: r.groupName,
          weightPct: toDec(r.weightPct),
          targetDirection: r.targetDirection,
          unitOfMeasure: r.unitOfMeasure,
          targetValue: toDec(r.targetValue),
          thresholdMin: toDec(r.thresholdMin),
          thresholdMax: toDec(r.thresholdMax),
          actualValue: toDec(r.actualValue),
          actualText: r.actualText,
          varianceValue: toDec(r.varianceValue),
          outcome: r.outcome,
          submissionStatus: r.submissionStatus,
          isZeroDenominator: r.isZeroDenominator,
          isRestated: r.isRestated,
        })),
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'performance_scorecard',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async getBudgetPerformance(
    tenant: ResolvedTenantContext,
    args: BudgetPerformanceArgs,
  ): Promise<BudgetPerformanceReportType> {
    const start = performance.now();
    try {
      const fy = getSaMunicipalFinancialYearBounds(args.financialYearEnd);
      const rollup = await this.tenantCtx.runInTenant(tenant, (tx) =>
        this.repo.getTenantBudgetRollup(tx, args.financialYearEnd),
      );

      // Consume M360 Research periodic public National Treasury facts if available (graceful when absent)
      let treasurySummary = null;
      const candidateYears = [args.financialYearEnd, 2025, 2024, 2023];
      for (const y of candidateYears) {
        try {
          const candidate = await this.financialViews.getAnnualFinancialSummary(tenant.demarcationCode, y);
          if (
            candidate.operatingExpenditureActual !== null ||
            candidate.operatingExpenditureBudget !== null ||
            candidate.capitalAcquisitionActual !== null
          ) {
            treasurySummary = candidate;
            break;
          }
        } catch {
          // M360 Research public facts are optional; Governance remains independently licensable
          break;
        }
      }

      const opexBudget = treasurySummary?.operatingExpenditureBudget ?? null;
      const opexActual = treasurySummary?.operatingExpenditureActual ?? null;
      const capexBudget = treasurySummary?.capitalAcquisitionBudget ?? null;
      const capexActual = treasurySummary?.capitalAcquisitionActual ?? null;

      const totalBudget =
        opexBudget !== null || capexBudget !== null
          ? new Decimal(opexBudget ?? '0')
              .plus(new Decimal(capexBudget ?? '0'))
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
              .toFixed(2)
          : null;
      const totalActual =
        opexActual !== null || capexActual !== null
          ? new Decimal(opexActual ?? '0')
              .plus(new Decimal(capexActual ?? '0'))
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
              .toFixed(2)
          : null;

      const metrics = computeBudgetPerformanceMetrics({
        financialYearEnd: args.financialYearEnd,
        accountingBasis: treasurySummary ? 'accrual_actual' : 'approved_budget',
        dataProvenanceLabel: treasurySummary
          ? `public_periodic_treasury_${treasurySummary.periodLabel}`
          : tenant.isDemo
            ? 'synthetic_programme_allocations_only'
            : 'tenant_programme_allocations_only',
        originalBudgetZar: totalBudget,
        adjustedBudgetZar: totalBudget,
        actualExpenditureZar: totalActual,
        capitalBudgetZar: capexBudget,
        capitalActualZar: capexActual,
        operationalBudgetZar: opexBudget,
        operationalActualZar: opexActual,
        revenueActualZar: treasurySummary?.operatingRevenueActual ?? null,
        grantAllocationZar: treasurySummary?.grantsTransferred ?? null,
        grantExpenditureZar: treasurySummary?.grantsActualSpend ?? null,
        repairsMaintenanceZar: treasurySummary?.repairsMaintenanceActual ?? null,
        subsidyExpenditureZar: null,
        verifiedRevenueRecoveriesZar: rollup.verifiedRevenueRecoveriesZar,
        unverifiedRevenueExposureZar: rollup.unverifiedRevenueExposureZar,
      });

      recordGovernanceOperation({
        operation: 'budget_performance',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });

      return {
        financialYearEnd: args.financialYearEnd,
        financialYearLabel: fy.label,
        demarcationCode: tenant.demarcationCode,
        accountingBasis: metrics.accountingBasis,
        dataProvenanceLabel: metrics.dataProvenanceLabel,
        publicDataPeriodLabel: treasurySummary?.periodLabel ?? null,
        publicActualBasis: treasurySummary?.actualBasis ?? null,
        publicBudgetBasis: treasurySummary?.budgetBasis ?? null,
        originalBudgetZar: toDec(metrics.originalBudgetZar),
        adjustedBudgetZar: toDec(metrics.adjustedBudgetZar),
        actualExpenditureZar: toDec(metrics.actualExpenditureZar),
        budgetVarianceZar: toDec(metrics.budgetVarianceZar),
        expenditureExecutionPct: toDec(metrics.expenditureExecutionPct),
        capitalBudgetZar: toDec(metrics.capitalBudgetZar),
        capitalActualZar: toDec(metrics.capitalActualZar),
        capexExecutionPct: toDec(metrics.capexExecutionPct),
        operationalBudgetZar: toDec(metrics.operationalBudgetZar),
        operationalActualZar: toDec(metrics.operationalActualZar),
        opexExecutionPct: toDec(metrics.opexExecutionPct),
        revenueActualZar: toDec(metrics.revenueActualZar),
        grantAllocationZar: toDec(metrics.grantAllocationZar),
        grantExpenditureZar: toDec(metrics.grantExpenditureZar),
        grantUtilisationPct: toDec(metrics.grantUtilisationPct),
        repairsMaintenanceZar: toDec(metrics.repairsMaintenanceZar),
        repairsMaintenanceSharePct: toDec(metrics.repairsMaintenanceSharePct),
        programmeIndicativeBudgetTotalZar: new Decimal(rollup.programmeIndicativeBudgetTotalZar),
        sdbipTargetAllocatedBudgetTotalZar: new Decimal(rollup.sdbipTargetAllocatedBudgetTotalZar),
        verifiedRevenueRecoveriesZar: new Decimal(rollup.verifiedRevenueRecoveriesZar),
        unverifiedRevenueExposureZar: new Decimal(rollup.unverifiedRevenueExposureZar),
        programmeLines: rollup.programmeLines.map((line) => ({
          programmeId: line.programmeId,
          programmeCode: line.programmeCode,
          programmeName: line.programmeName,
          responsibleDepartment: line.responsibleDepartment,
          indicativeBudgetZar: toDec(line.indicativeBudgetZar),
          targetAllocatedZar: new Decimal(line.targetAllocatedZar),
        })),
        outcomeDisclaimer: metrics.outcomeDisclaimer,
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'budget_performance',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async triggerCalculationJob(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: TriggerGovernanceCalculationJobGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<TriggerGovernanceCalculationJobResultType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-job-${randomUUID()}`;
    try {
      const result = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('triggerGovernanceCalculationJob', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key already used with a different triggerGovernanceCalculationJob payload.',
            );
          }
          if (decision.kind === 'replay') {
            return decision.response as TriggerGovernanceCalculationJobResultType;
          }
        }

        const outboxEvent = await this.outbox.publish(tx, {
          topic: DomainEvent.GOVERNANCE_CALCULATION_REQUESTED,
          correlationId: corrId,
          payload: {
            schemaVersion: 1,
            performancePlanVersionId: input.performancePlanVersionId,
            indicatorVersionId: input.indicatorVersionId,
            ...(input.calculationMethodologyId
              ? { calculationMethodologyId: input.calculationMethodologyId }
              : {}),
            reportingPeriodCode: input.reportingPeriodCode,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            triggeredBy: principal.subject,
            isDemonstrationResult: input.isDemonstrationResult,
            isSynthetic: tenant.isDemo ? input.isSynthetic : false,
          },
        });

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.calculation.job_requested',
          objectType: 'OutboxEvent',
          objectId: outboxEvent.id,
          correlationId: corrId,
          diff: {
            performancePlanVersionId: input.performancePlanVersionId,
            indicatorVersionId: input.indicatorVersionId,
            reportingPeriodCode: input.reportingPeriodCode,
          },
        });

        const response: TriggerGovernanceCalculationJobResultType = {
          queued: true,
          outboxEventId: outboxEvent.id,
          correlationId: corrId,
          reportingPeriodCode: input.reportingPeriodCode,
        };

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, response);
        }
        return response;
      });

      recordGovernanceOperation({
        operation: 'trigger_governance_calculation_job',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'trigger_governance_calculation_job',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }

  async importSyntheticSprint3(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: ImportSyntheticGovernanceSprint3GqlInput,
    correlationId?: string,
  ): Promise<GovernanceSprint3SyntheticImportResultType> {
    const start = performance.now();
    const corrId = correlationId ?? `gov-s3-synth-${randomUUID()}`;
    if (!tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic M360 Governance Sprint 3 data may only be imported into demonstration tenants (AGENTS.md C7).',
      );
    }
    const rawCode = (input.metroCode ?? tenant.demarcationCode).toUpperCase();
    const metroCode: GovernanceMetroCode = (GOVERNANCE_METRO_CODES as readonly string[]).includes(rawCode)
      ? (rawCode as GovernanceMetroCode)
      : 'NMA';

    try {
      const dataset = generateSyntheticGovernanceSprint3Dataset(metroCode);
      const summary = await this.tenantCtx.runInTenant(tenant, async (tx) => {
        const imported = await this.repo.importSyntheticGovernanceSprint3(tx, dataset, principal.subject);
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.sprint3.synthetic_imported',
          objectType: 'CalculationMethodology',
          objectId: tenant.tenantId,
          correlationId: corrId,
          diff: { metroCode, ...imported, isSynthetic: true },
        });
        return imported;
      });

      recordGovernanceOperation({
        operation: 'import_synthetic_governance_sprint3',
        outcome: 'ok',
        durationMs: Math.max(0, performance.now() - start),
      });
      return { metroCode, ...summary };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'import_synthetic_governance_sprint3',
        outcome: 'error',
        durationMs: Math.max(0, performance.now() - start),
      });
      mapError(err);
    }
  }
}
