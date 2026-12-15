import { randomUUID } from 'node:crypto';

import {
  deduplicateFinancialExposures,
  DEFAULT_REVENUE_ASSURANCE_RULES,
  isAllowedExposureStageTransition,
  validateRecoveryVerification,
  type ExposureDeduplicationResult,
  type RevenueDiscrepancyFinding,
  type RevenueReconciliationOptions,
} from '@m360/revenue-engine';
import { businessRuleConfigSchema, computeRuleConfigHash } from '@m360/rules-engine';
import Decimal from 'decimal.js';

import {
  Prisma,
  type FinancialExposure,
  type RevenueAssessment,
  type RevenueRecovery,
} from '../generated/tenant-prisma/client.js';
import {
  ExceptionCategory,
  ExceptionPriority,
  ExceptionStatus,
  FinancialExposureStage,
  RevenueAssessmentStatus,
  RevenueRecoveryStatus,
  RuleSeverity,
  RuleVersionStatus,
} from '../generated/tenant-prisma/enums.js';
import { ExceptionRepository } from './exception.repository.js';
import { RevenueTransactionRepository } from './revenue-transaction.repository.js';
import type { TenantTx } from './tenant-context.js';

export type FinancialExposureWithRelations = FinancialExposure & {
  billingPeriod: { periodCode: string };
  customerAccount: { id: string; accountNumber: string; accountHolderMasked: string } | null;
  meter: { id: string; meterNumber: string } | null;
  billingRecord: { id: string; billingRef: string } | null;
  exception: { id: string; exceptionRef: string; status: ExceptionStatus } | null;
  recoveries: RevenueRecovery[];
};

export type RevenueRecoveryWithRelations = RevenueRecovery & {
  billingPeriod: { periodCode: string };
  customerAccount: { id: string; accountNumber: string; accountHolderMasked: string } | null;
  financialExposure: {
    id: string;
    primaryEntityRef: string;
    category: string;
    stage: FinancialExposureStage;
    deduplicatedExposureZar: Prisma.Decimal;
    investigatedBy: string | null;
  };
};

export interface PersistAssessmentInput {
  periodCode: string;
  assessedBy: string;
  correlationId: string;
  raiseExceptions?: boolean;
  reconciliationOptions?: RevenueReconciliationOptions;
  /** Optional additional findings (e.g., demonstrating overlap deduplication in tests/demos). */
  additionalFindings?: readonly RevenueDiscrepancyFinding[];
  assessmentRefOverride?: string;
}

export interface PersistAssessmentResult {
  assessment: RevenueAssessment;
  deduplication: ExposureDeduplicationResult;
  exposuresPersisted: number;
  exceptionsCreated: number;
  exceptionsDeduplicated: number;
}

export interface RevenueControlTowerCategoryRow {
  category: string;
  findingCount: number;
  primaryCount: number;
  suppressedCount: number;
  grossExposureZar: string;
  netDeduplicatedExposureZar: string;
}

export interface RevenueControlTowerMethodologyEntry {
  metricCode: string;
  label: string;
  formula: string;
  caveat: string;
}

export interface RevenueControlTowerSummary {
  generatedAt: Date;
  periodCode: string | null;
  latestAssessmentRef: string | null;
  latestAssessedAt: Date | null;
  totalAccounts: number;
  totalMeters: number;
  unlinkedMeters: number;
  activeTariffVersions: number;
  configuredRevenueRulesCount: number;
  totalFindings: number;
  overlapGroupCount: number;
  suppressedFindingCount: number;
  grossExposureZar: string;
  overlapSuppressedZar: string;
  netDeduplicatedExposureZar: string;
  underInvestigationExposureZar: string;
  confirmedBillingErrorZar: string;
  authorisedCorrectionZar: string;
  verifiedAdjustmentZar: string;
  confirmedRecoverableAmountZar: string;
  actualRecoveredAmountZar: string;
  potentialCount: number;
  underInvestigationCount: number;
  confirmedErrorCount: number;
  authorisedCorrectionCount: number;
  verifiedAdjustmentCount: number;
  actualRecoveryCount: number;
  closedNoActionCount: number;
  linkedOpenExceptions: number;
  linkedResolvedExceptions: number;
  categoryBreakdown: RevenueControlTowerCategoryRow[];
  hasSyntheticData: boolean;
  isReadOnlyIndicatorOnly: true;
  methodology: RevenueControlTowerMethodologyEntry[];
}

export class ExposureConcurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExposureConcurrencyError';
  }
}

export class ExposureTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExposureTransitionError';
  }
}

const ZERO = new Decimal(0);

function mapSeverityToEnum(raw: string): RuleSeverity {
  if (raw === 'critical') return RuleSeverity.critical;
  if (raw === 'high') return RuleSeverity.high;
  if (raw === 'low') return RuleSeverity.low;
  return RuleSeverity.medium;
}

function mapSeverityToPriority(raw: string): ExceptionPriority {
  if (raw === 'critical') return ExceptionPriority.critical;
  if (raw === 'high') return ExceptionPriority.high;
  if (raw === 'low') return ExceptionPriority.low;
  return ExceptionPriority.medium;
}

const REVENUE_METHODOLOGY: RevenueControlTowerMethodologyEntry[] = [
  {
    metricCode: 'revenue.net_deduplicated_exposure',
    label: 'Net Deduplicated Financial Exposure',
    formula: 'SUM(deduplicated_exposure_zar) where is_primary_in_overlap_group = true',
    caveat:
      'Overlapping indicators on the same account, meter, and period suppress secondary exposure to prevent double-counting. Strictly NOT confirmed recoverable revenue (AGENTS.md C5).',
  },
  {
    metricCode: 'revenue.overlap_suppressed',
    label: 'Overlap-Suppressed Exposure',
    formula: 'gross_exposure_zar - net_deduplicated_exposure_zar',
    caveat:
      'Preserved for full auditability when multiple anomalies affect the same billed utility service in the same cycle.',
  },
  {
    metricCode: 'revenue.confirmed_recoverable',
    label: 'Confirmed Recoverable Amount',
    formula:
      'SUM(confirmed_recoverable_amount_zar) where status IN (verified_adjustment, actual_recovery_confirmed)',
    caveat:
      'Populated ONLY after independent human verification obeying Segregation of Duties (verified_by <> recorded_by).',
  },
  {
    metricCode: 'revenue.actual_recovered',
    label: 'Actual Verified Financial Recovery',
    formula: 'SUM(actual_recovered_amount_zar) where status = actual_recovery_confirmed',
    caveat:
      'Reflects independently verified cash collection or posted ERP settlement receipt; never auto-posted to municipal ERP (AGENTS.md C3, C4).',
  },
];

/**
 * Tenant-scoped repository for Phase 4A Sprint 3 M360 Revenue Assurance:
 * configurable 12-rule seeding onto Phase 3 `BusinessRule`, persisted `RevenueAssessment`,
 * overlap-deduplicated `FinancialExposure`, shared `Exception` creation, strictly separated
 * `RevenueRecovery` with dual-layer SoD, and executive `RevenueControlTower` aggregation.
 * Strictly `TenantTx`-only (forced RLS, ADR-0015 / AGENTS.md C2).
 */
export class RevenueAssuranceRepository {
  private readonly txRepo = new RevenueTransactionRepository();
  private readonly exceptionRepo = new ExceptionRepository();

  /**
   * Idempotently ensures all 12 configurable Phase 4 §6 Revenue Assurance rules (`M360-REV-001`..`012`)
   * exist as active Version 1 records in Phase 3's shared `tenant.business_rule` + `tenant.rule_version`.
   */
  async ensureRevenueBusinessRules(
    tx: TenantTx,
    options: { actorSubject: string; isSynthetic: boolean },
  ): Promise<number> {
    let createdCount = 0;
    const effectiveFrom = new Date('2025-07-01T00:00:00.000Z');

    for (const spec of DEFAULT_REVENUE_ASSURANCE_RULES) {
      const parsedConfig = businessRuleConfigSchema.parse(spec.config);
      const configHash = computeRuleConfigHash(parsedConfig);

      const existing = await tx.db.businessRule.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: spec.code } },
        select: { id: true },
      });
      if (existing) continue;

      const rule = await tx.db.businessRule.create({
        data: {
          municipalityId: tx.tenantId,
          code: spec.code,
          name: spec.name,
          description: spec.description,
          targetFactType: parsedConfig.targetFactType,
          severity: parsedConfig.severity,
          priority: parsedConfig.priority,
          departmentScope: parsedConfig.departmentScope,
          suppressionWindowMinutes: parsedConfig.suppressionWindowMinutes,
          isActive: true,
          isSystemDefault: true,
          isSynthetic: options.isSynthetic,
        },
      });

      const ver = await tx.db.ruleVersion.create({
        data: {
          municipalityId: tx.tenantId,
          businessRuleId: rule.id,
          versionNumber: 1,
          ruleConfigJson: parsedConfig,
          ruleConfigSha256: configHash,
          status: RuleVersionStatus.active,
          effectiveFrom,
          createdBy: options.actorSubject,
          publishedBy: options.actorSubject,
          publishedAt: effectiveFrom,
        },
      });

      await tx.db.businessRule.update({
        where: { id: rule.id },
        data: { activeVersionId: ver.id },
      });
      createdCount += 1;
    }

    return createdCount;
  }

  /**
   * Executes period reconciliation, deduplicates overlapping financial exposure indicators,
   * persists `RevenueAssessment` and idempotent `FinancialExposure` rows, and optionally raises
   * deduplicated operational exceptions in Phase 3's shared `ExceptionRepository`.
   */
  async persistAssessmentAndExposures(
    tx: TenantTx,
    input: PersistAssessmentInput,
  ): Promise<PersistAssessmentResult | null> {
    const m = tx.tenantId;
    const period = await tx.db.billingPeriod.findUnique({
      where: { municipalityId_periodCode: { municipalityId: m, periodCode: input.periodCode } },
    });
    if (!period) return null;

    const reconReport = await this.txRepo.evaluatePeriodReconciliation(
      tx,
      input.periodCode,
      input.reconciliationOptions,
    );
    if (!reconReport) return null;

    const combinedFindings: RevenueDiscrepancyFinding[] = [
      ...reconReport.findings,
      ...(input.additionalFindings ?? []),
    ];

    const dedup = deduplicateFinancialExposures({
      municipalityId: m,
      periodCode: input.periodCode,
      findings: combinedFindings,
    });

    // Ensure the 12 configurable revenue rules exist so shared Exceptions link cleanly to ruleVersionId
    const raiseExceptions = input.raiseExceptions ?? true;
    if (raiseExceptions) {
      await this.ensureRevenueBusinessRules(tx, {
        actorSubject: input.assessedBy,
        isSynthetic: period.isSynthetic,
      });
    }

    // Resolve lookup maps sequentially on single TenantTx connection
    const accounts = await tx.db.customerAccount.findMany({
      where: { municipalityId: m },
      select: { id: true, accountNumber: true },
    });
    const meters = await tx.db.meter.findMany({
      where: { municipalityId: m },
      select: { id: true, meterNumber: true },
    });
    const bills = await tx.db.billingRecord.findMany({
      where: { municipalityId: m, billingPeriodId: period.id },
      select: { id: true, billingRef: true },
    });
    const revRules = await tx.db.businessRule.findMany({
      where: { municipalityId: m, code: { startsWith: 'M360-REV-' }, isActive: true },
      select: {
        id: true,
        code: true,
        activeVersionId: true,
        suppressionWindowMinutes: true,
        departmentScope: true,
      },
    });

    const accIdByNo = new Map(accounts.map((a) => [a.accountNumber.toUpperCase(), a.id]));
    const mtrIdByNo = new Map(meters.map((mt) => [mt.meterNumber.toUpperCase(), mt.id]));
    const billIdByRef = new Map(bills.map((b) => [b.billingRef.toUpperCase(), b.id]));
    const ruleByCode = new Map(revRules.map((r) => [r.code, r]));
    const templateByCode = new Map(DEFAULT_REVENUE_ASSURANCE_RULES.map((t) => [t.code, t]));

    const assessmentRef =
      input.assessmentRefOverride ??
      `REV-ASMT-${input.periodCode}-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

    const assessment = await tx.db.revenueAssessment.upsert({
      where: { municipalityId_assessmentRef: { municipalityId: m, assessmentRef } },
      create: {
        municipalityId: m,
        billingPeriodId: period.id,
        assessmentRef,
        periodCode: input.periodCode,
        status: RevenueAssessmentStatus.completed,
        totalFindings: dedup.totalFindings,
        overlapGroupCount: dedup.overlapGroupCount,
        suppressedFindingCount: dedup.suppressedFindingCount,
        grossExposureZar: new Prisma.Decimal(dedup.grossExposureZar),
        netDeduplicatedExposureZar: new Prisma.Decimal(dedup.netDeduplicatedExposureZar),
        overlapSuppressedZar: new Prisma.Decimal(dedup.overlapSuppressedZar),
        exceptionsRaisedCount: 0,
        reconciliationTotalsJson: reconReport.totals as unknown as Prisma.InputJsonValue,
        assessedBy: input.assessedBy,
        correlationId: input.correlationId,
        isSynthetic: period.isSynthetic,
      },
      update: {
        totalFindings: dedup.totalFindings,
        overlapGroupCount: dedup.overlapGroupCount,
        suppressedFindingCount: dedup.suppressedFindingCount,
        grossExposureZar: new Prisma.Decimal(dedup.grossExposureZar),
        netDeduplicatedExposureZar: new Prisma.Decimal(dedup.netDeduplicatedExposureZar),
        overlapSuppressedZar: new Prisma.Decimal(dedup.overlapSuppressedZar),
        reconciliationTotalsJson: reconReport.totals as unknown as Prisma.InputJsonValue,
        assessedBy: input.assessedBy,
        assessedAt: new Date(),
        correlationId: input.correlationId,
      },
    });

    let exceptionsCreated = 0;
    let exceptionsDeduplicated = 0;
    let exposuresPersisted = 0;

    for (const item of dedup.exposures) {
      const f = item.finding;
      const customerAccountId = f.accountNumber
        ? (accIdByNo.get(f.accountNumber.toUpperCase()) ?? null)
        : null;
      const meterId = f.meterNumber ? (mtrIdByNo.get(f.meterNumber.toUpperCase()) ?? null) : null;
      const billingRecordId = f.billingRef ? (billIdByRef.get(f.billingRef.toUpperCase()) ?? null) : null;

      let exceptionId: string | null = null;
      if (raiseExceptions && item.isPrimaryInOverlapGroup) {
        const rule = ruleByCode.get(item.recommendedRuleCode) ?? revRules[0];
        const tpl = templateByCode.get(item.recommendedRuleCode);
        if (rule?.activeVersionId) {
          const deadlineHours = tpl?.config.action.investigationDeadlineHours ?? 48;
          const deadlineAt = new Date(Date.now() + deadlineHours * 3_600_000);
          const excCat = (tpl?.config.action.category ?? 'reconciliation_gap') as ExceptionCategory;
          const excOutcome = await this.exceptionRepo.upsertDeduplicatedException(tx, {
            fingerprintSha256: f.findingFingerprint,
            suppressionWindowMinutes: rule.suppressionWindowMinutes,
            department: rule.departmentScope ?? 'REVENUE_SERVICES',
            category: excCat,
            severity: mapSeverityToEnum(f.severity),
            priority: mapSeverityToPriority(f.severity),
            sourceSystems: ['synth-billing', 'synth-metering'],
            relatedRecordRefs: [
              f.primaryEntityRef,
              ...(f.accountNumber ? [f.accountNumber] : []),
              ...(f.meterNumber ? [f.meterNumber] : []),
              ...(f.billingRef ? [f.billingRef] : []),
            ],
            businessRuleId: rule.id,
            ruleVersionId: rule.activeVersionId,
            ruleCode: rule.code,
            title: `[M360 Revenue ${input.periodCode}] ${f.category.replace(/_/g, ' ')} — ${f.primaryEntityRef}`,
            summary: f.summary,
            assignmentGroup: tpl?.config.action.assignmentGroup ?? 'REVENUE_ASSURANCE',
            investigationDeadlineAt: deadlineAt,
            requireIndependentVerification: tpl?.config.action.requireIndependentVerification ?? true,
            evidenceMetadataJson: {
              ...f.evidenceJson,
              periodCode: input.periodCode,
              overlapGroupKey: item.overlapGroupKey,
              grossExposureZar: item.grossExposureZar,
              deduplicatedExposureZar: item.deduplicatedExposureZar,
              indicatorOnly: true,
            },
            detectedBy: input.assessedBy,
            isSynthetic: period.isSynthetic,
          });
          if (excOutcome.exception) {
            exceptionId = excOutcome.exception.id;
            if (excOutcome.outcome === 'created') exceptionsCreated += 1;
            else if (excOutcome.outcome === 'deduplicated') exceptionsDeduplicated += 1;
          }
        }
      }

      const existingExp = await tx.db.financialExposure.findUnique({
        where: {
          municipalityId_billingPeriodId_findingFingerprint: {
            municipalityId: m,
            billingPeriodId: period.id,
            findingFingerprint: f.findingFingerprint,
          },
        },
        select: { id: true, exceptionId: true },
      });

      if (existingExp) {
        await tx.db.financialExposure.update({
          where: { id: existingExp.id },
          data: {
            revenueAssessmentId: assessment.id,
            overlapGroupKey: item.overlapGroupKey,
            grossExposureZar: new Prisma.Decimal(item.grossExposureZar),
            deduplicatedExposureZar: new Prisma.Decimal(item.deduplicatedExposureZar),
            isPrimaryInOverlapGroup: item.isPrimaryInOverlapGroup,
            supersededByFingerprint: item.supersededByFingerprint,
            exceptionId: existingExp.exceptionId ?? exceptionId,
            summary: f.summary,
            evidenceJson: f.evidenceJson as Prisma.InputJsonValue,
          },
        });
      } else {
        await tx.db.financialExposure.create({
          data: {
            municipalityId: m,
            revenueAssessmentId: assessment.id,
            billingPeriodId: period.id,
            customerAccountId,
            meterId,
            billingRecordId,
            exceptionId,
            findingFingerprint: f.findingFingerprint,
            overlapGroupKey: item.overlapGroupKey,
            category: f.category,
            severity: f.severity,
            ruleCode: item.recommendedRuleCode,
            primaryEntityType: f.primaryEntityType,
            primaryEntityRef: f.primaryEntityRef,
            stage: FinancialExposureStage.potential_exposure,
            expectedAmountInclVatZar:
              f.expectedAmountInclVatZar != null ? new Prisma.Decimal(f.expectedAmountInclVatZar) : null,
            actualAmountInclVatZar:
              f.actualAmountInclVatZar != null ? new Prisma.Decimal(f.actualAmountInclVatZar) : null,
            grossExposureZar: new Prisma.Decimal(item.grossExposureZar),
            deduplicatedExposureZar: new Prisma.Decimal(item.deduplicatedExposureZar),
            isPrimaryInOverlapGroup: item.isPrimaryInOverlapGroup,
            supersededByFingerprint: item.supersededByFingerprint,
            summary: f.summary,
            evidenceJson: f.evidenceJson as Prisma.InputJsonValue,
            indicatorOnly: true,
            isSynthetic: period.isSynthetic,
          },
        });
      }
      exposuresPersisted += 1;
    }

    const updatedAssessment = await tx.db.revenueAssessment.update({
      where: { id: assessment.id },
      data: { exceptionsRaisedCount: exceptionsCreated + exceptionsDeduplicated },
    });

    return {
      assessment: updatedAssessment,
      deduplication: dedup,
      exposuresPersisted,
      exceptionsCreated,
      exceptionsDeduplicated,
    };
  }

  async listAssessments(
    tx: TenantTx,
    options: { first: number; afterId?: string | null; periodCode?: string | null },
  ): Promise<{ items: RevenueAssessment[]; hasNextPage: boolean }> {
    const andClauses: Prisma.RevenueAssessmentWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ periodCode: options.periodCode });
    if (options.afterId) andClauses.push({ id: { gt: options.afterId } });

    const rows = await tx.db.revenueAssessment.findMany({
      where: { AND: andClauses },
      orderBy: { id: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async listExposures(
    tx: TenantTx,
    options: {
      first: number;
      afterId?: string | null;
      periodCode?: string | null;
      stage?: FinancialExposureStage | null;
      category?: string | null;
      primaryOnly?: boolean | null;
      search?: string | null;
    },
  ): Promise<{ items: FinancialExposureWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.FinancialExposureWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.stage) andClauses.push({ stage: options.stage });
    if (options.category) andClauses.push({ category: options.category });
    if (options.primaryOnly) andClauses.push({ isPrimaryInOverlapGroup: true });
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { primaryEntityRef: { contains: q, mode: 'insensitive' } },
          { ruleCode: { contains: q, mode: 'insensitive' } },
          { customerAccount: { accountNumber: { contains: q, mode: 'insensitive' } } },
          { meter: { meterNumber: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    if (options.afterId) andClauses.push({ id: { gt: options.afterId } });

    const rows = await tx.db.financialExposure.findMany({
      where: { AND: andClauses },
      include: {
        billingPeriod: { select: { periodCode: true } },
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        meter: { select: { id: true, meterNumber: true } },
        billingRecord: { select: { id: true, billingRef: true } },
        exception: { select: { id: true, exceptionRef: true, status: true } },
        recoveries: { orderBy: { recordedAt: 'desc' } },
      },
      orderBy: { id: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findExposureById(tx: TenantTx, id: string): Promise<FinancialExposureWithRelations | null> {
    return tx.db.financialExposure.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        billingPeriod: { select: { periodCode: true } },
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        meter: { select: { id: true, meterNumber: true } },
        billingRecord: { select: { id: true, billingRef: true } },
        exception: { select: { id: true, exceptionRef: true, status: true } },
        recoveries: { orderBy: { recordedAt: 'desc' } },
      },
    });
  }

  async advanceExposureStage(
    tx: TenantTx,
    input: {
      exposureId: string;
      expectedVersion: number;
      targetStage: FinancialExposureStage;
      actorSubject: string;
      note?: string | null;
      erpCorrectionRef?: string | null;
    },
  ): Promise<FinancialExposureWithRelations> {
    if (
      input.targetStage === FinancialExposureStage.verified_adjustment ||
      input.targetStage === FinancialExposureStage.actual_recovery
    ) {
      throw new ExposureTransitionError(
        'verified_adjustment and actual_recovery can only be entered via independent verifyRevenueRecovery (AGENTS.md C5).',
      );
    }

    const current = await tx.db.financialExposure.findFirst({
      where: { municipalityId: tx.tenantId, id: input.exposureId },
    });
    if (!current) {
      throw new ExposureTransitionError(`Financial exposure "${input.exposureId}" was not found.`);
    }
    if (current.version !== input.expectedVersion) {
      throw new ExposureConcurrencyError(
        `Version conflict on financial exposure ${current.id}: expected ${input.expectedVersion}, found ${current.version}.`,
      );
    }
    if (!isAllowedExposureStageTransition(current.stage, input.targetStage)) {
      throw new ExposureTransitionError(
        `Invalid stage transition from "${current.stage}" to "${input.targetStage}".`,
      );
    }

    const now = new Date();
    const patch: Prisma.FinancialExposureUpdateInput = {
      stage: input.targetStage,
      stageNote: input.note ?? current.stageNote,
      erpCorrectionRef: input.erpCorrectionRef ?? current.erpCorrectionRef,
      version: { increment: 1 },
    };

    if (input.targetStage === FinancialExposureStage.under_investigation) {
      patch.investigatedBy = input.actorSubject;
      patch.investigatedAt = now;
    } else if (input.targetStage === FinancialExposureStage.confirmed_billing_error) {
      patch.confirmedBy = input.actorSubject;
      patch.confirmedAt = now;
      if (!current.investigatedBy) {
        patch.investigatedBy = input.actorSubject;
        patch.investigatedAt = now;
      }
    } else if (input.targetStage === FinancialExposureStage.authorised_correction) {
      patch.authorisedBy = input.actorSubject;
      patch.authorisedAt = now;
    }

    await tx.db.financialExposure.update({
      where: { id: current.id },
      data: patch,
    });

    const refreshed = await this.findExposureById(tx, current.id);
    if (!refreshed) {
      throw new ExposureTransitionError('Failed to reload updated financial exposure.');
    }
    return refreshed;
  }

  async listRecoveries(
    tx: TenantTx,
    options: {
      first: number;
      afterId?: string | null;
      periodCode?: string | null;
      status?: RevenueRecoveryStatus | null;
    },
  ): Promise<{ items: RevenueRecoveryWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.RevenueRecoveryWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.status) andClauses.push({ status: options.status });
    if (options.afterId) andClauses.push({ id: { gt: options.afterId } });

    const rows = await tx.db.revenueRecovery.findMany({
      where: { AND: andClauses },
      include: {
        billingPeriod: { select: { periodCode: true } },
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        financialExposure: {
          select: {
            id: true,
            primaryEntityRef: true,
            category: true,
            stage: true,
            deduplicatedExposureZar: true,
            investigatedBy: true,
          },
        },
      },
      orderBy: { id: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findRecoveryById(tx: TenantTx, id: string): Promise<RevenueRecoveryWithRelations | null> {
    return tx.db.revenueRecovery.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        billingPeriod: { select: { periodCode: true } },
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        financialExposure: {
          select: {
            id: true,
            primaryEntityRef: true,
            category: true,
            stage: true,
            deduplicatedExposureZar: true,
            investigatedBy: true,
          },
        },
      },
    });
  }

  /**
   * Records a pending revenue recovery claim against a confirmed/authorised financial exposure.
   * Strictly sets `verifiedBy = null`, `confirmedRecoverableAmountZar = 0.00`, `actualRecoveredAmountZar = 0.00`
   * until an independent verifier completes verification (AGENTS.md C5).
   */
  async recordRecoveryClaim(
    tx: TenantTx,
    input: {
      financialExposureId: string;
      recoveryRef?: string;
      confirmedBillingErrorZar: string;
      authorisedCorrectionZar: string;
      erpAdjustmentRef: string;
      evidenceSummary: string;
      recordedBy: string;
    },
  ): Promise<RevenueRecoveryWithRelations> {
    const exposure = await tx.db.financialExposure.findFirst({
      where: { municipalityId: tx.tenantId, id: input.financialExposureId },
    });
    if (!exposure) {
      throw new ExposureTransitionError(`Financial exposure "${input.financialExposureId}" was not found.`);
    }
    if (
      exposure.stage !== FinancialExposureStage.confirmed_billing_error &&
      exposure.stage !== FinancialExposureStage.authorised_correction
    ) {
      throw new ExposureTransitionError(
        `Recovery claims require the exposure to be at confirmed_billing_error or authorised_correction (current: ${exposure.stage}).`,
      );
    }

    const recoveryRef =
      input.recoveryRef ?? `REV-REC-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;

    const created = await tx.db.revenueRecovery.create({
      data: {
        municipalityId: tx.tenantId,
        financialExposureId: exposure.id,
        billingPeriodId: exposure.billingPeriodId,
        customerAccountId: exposure.customerAccountId,
        recoveryRef,
        status: RevenueRecoveryStatus.pending_verification,
        confirmedBillingErrorZar: new Prisma.Decimal(new Decimal(input.confirmedBillingErrorZar).toFixed(2)),
        authorisedCorrectionZar: new Prisma.Decimal(new Decimal(input.authorisedCorrectionZar).toFixed(2)),
        verifiedAdjustmentZar: new Prisma.Decimal('0.00'),
        confirmedRecoverableAmountZar: new Prisma.Decimal('0.00'),
        actualRecoveredAmountZar: new Prisma.Decimal('0.00'),
        erpAdjustmentRef: input.erpAdjustmentRef.trim(),
        evidenceSummary: input.evidenceSummary.trim(),
        recordedBy: input.recordedBy,
        isSynthetic: exposure.isSynthetic,
      },
    });

    const loaded = await this.findRecoveryById(tx, created.id);
    if (!loaded) throw new ExposureTransitionError('Failed to reload created revenue recovery.');
    return loaded;
  }

  /**
   * Independent verification of a revenue recovery claim enforcing dual-layer Segregation of Duties
   * (domain validator + PostgreSQL `rev_rec_sod_chk`) and advancing the parent exposure stage.
   */
  async verifyRecovery(
    tx: TenantTx,
    input: {
      recoveryId: string;
      expectedVersion: number;
      verifierSubject: string;
      verifiedAdjustmentZar: string;
      confirmedRecoverableAmountZar: string;
      actualRecoveredAmountZar: string;
      verificationNote: string;
      reject?: boolean;
    },
  ): Promise<RevenueRecoveryWithRelations> {
    const current = await this.findRecoveryById(tx, input.recoveryId);
    if (!current) {
      throw new ExposureTransitionError(`Revenue recovery "${input.recoveryId}" was not found.`);
    }
    if (current.version !== input.expectedVersion) {
      throw new ExposureConcurrencyError(
        `Version conflict on revenue recovery ${current.id}: expected ${input.expectedVersion}, found ${current.version}.`,
      );
    }

    // Domain validation & Segregation of Duties (throws RevenueSegregationOfDutiesError / RevenueRecoveryValidationError)
    const validated = validateRecoveryVerification({
      recordedBySubject: current.recordedBy,
      investigatedBySubject: current.financialExposure.investigatedBy,
      verifierSubject: input.verifierSubject,
      verifiedAdjustmentZar: input.reject ? '0.00' : input.verifiedAdjustmentZar,
      confirmedRecoverableAmountZar: input.reject ? '0.00' : input.confirmedRecoverableAmountZar,
      actualRecoveredAmountZar: input.reject ? '0.00' : input.actualRecoveredAmountZar,
      verificationNote: input.verificationNote,
    });

    const nextStatus = input.reject
      ? RevenueRecoveryStatus.rejected
      : validated.nextRecoveryStatus === 'actual_recovery_confirmed'
        ? RevenueRecoveryStatus.actual_recovery_confirmed
        : RevenueRecoveryStatus.verified_adjustment;

    await tx.db.revenueRecovery.update({
      where: { id: current.id },
      data: {
        status: nextStatus,
        verifiedAdjustmentZar: new Prisma.Decimal(validated.verifiedAdjustmentZar),
        confirmedRecoverableAmountZar: new Prisma.Decimal(validated.confirmedRecoverableAmountZar),
        actualRecoveredAmountZar: new Prisma.Decimal(validated.actualRecoveredAmountZar),
        verifiedBy: input.verifierSubject,
        verifiedAt: new Date(),
        verificationNote: input.verificationNote.trim(),
        version: { increment: 1 },
      },
    });

    if (!input.reject) {
      await tx.db.financialExposure.update({
        where: { id: current.financialExposureId },
        data: {
          stage:
            validated.nextExposureStage === 'actual_recovery'
              ? FinancialExposureStage.actual_recovery
              : FinancialExposureStage.verified_adjustment,
          version: { increment: 1 },
        },
      });
    }

    const reloaded = await this.findRecoveryById(tx, current.id);
    if (!reloaded) throw new ExposureTransitionError('Failed to reload verified revenue recovery.');
    return reloaded;
  }

  /**
   * Computes the executive M360 Revenue Control Tower summary strictly separating gross exposure,
   * overlap-suppressed exposure, net deduplicated exposure, confirmed billing errors, authorised
   * corrections, verified adjustments, confirmed recoverable amounts, and actual verified recovery.
   */
  async getRevenueControlTower(
    tx: TenantTx,
    options?: { periodCode?: string | null },
  ): Promise<RevenueControlTowerSummary> {
    const m = tx.tenantId;

    const totalAccounts = await tx.db.customerAccount.count({ where: { municipalityId: m } });
    const totalMeters = await tx.db.meter.count({ where: { municipalityId: m } });
    const unlinkedMeters = await tx.db.meter.count({
      where: { municipalityId: m, customerAccountId: null },
    });
    const activeTariffVersions = await tx.db.tariffVersion.count({
      where: { municipalityId: m, status: { in: ['active', 'approved'] } },
    });
    const configuredRevenueRulesCount = await tx.db.businessRule.count({
      where: { municipalityId: m, code: { startsWith: 'M360-REV-' }, isActive: true },
    });

    const latestAssessment = await tx.db.revenueAssessment.findFirst({
      where: {
        municipalityId: m,
        ...(options?.periodCode ? { periodCode: options.periodCode } : {}),
      },
      orderBy: { assessedAt: 'desc' },
    });

    const targetPeriodCode = options?.periodCode ?? latestAssessment?.periodCode ?? null;
    const exposureWhere: Prisma.FinancialExposureWhereInput = {
      municipalityId: m,
      ...(targetPeriodCode ? { billingPeriod: { periodCode: targetPeriodCode } } : {}),
    };
    const exposures = await tx.db.financialExposure.findMany({
      where: exposureWhere,
      include: { exception: { select: { status: true } } },
    });

    const recoveryWhere: Prisma.RevenueRecoveryWhereInput = {
      municipalityId: m,
      ...(targetPeriodCode ? { billingPeriod: { periodCode: targetPeriodCode } } : {}),
    };
    const recoveries = await tx.db.revenueRecovery.findMany({ where: recoveryWhere });

    let grossExposure = ZERO;
    let netDeduplicated = ZERO;
    let overlapSuppressed = ZERO;
    let underInvExposure = ZERO;

    let potentialCount = 0;
    let underInvestigationCount = 0;
    let confirmedErrorCount = 0;
    let authorisedCorrectionCount = 0;
    let verifiedAdjustmentCount = 0;
    let actualRecoveryCount = 0;
    let closedNoActionCount = 0;
    let linkedOpenExceptions = 0;
    let linkedResolvedExceptions = 0;
    let suppressedFindingCount = 0;
    const overlapGroups = new Set<string>();
    let hasSyntheticData = latestAssessment?.isSynthetic ?? false;

    const catMap = new Map<
      string,
      {
        findingCount: number;
        primaryCount: number;
        suppressedCount: number;
        gross: Decimal;
        net: Decimal;
      }
    >();

    for (const exp of exposures) {
      if (exp.isSynthetic) hasSyntheticData = true;
      overlapGroups.add(exp.overlapGroupKey);

      const g = new Decimal(exp.grossExposureZar.toFixed(2));
      const n = new Decimal(exp.deduplicatedExposureZar.toFixed(2));
      grossExposure = grossExposure.plus(g);
      netDeduplicated = netDeduplicated.plus(n);
      if (!exp.isPrimaryInOverlapGroup) {
        overlapSuppressed = overlapSuppressed.plus(g.minus(n));
        suppressedFindingCount += 1;
      }

      if (exp.stage === FinancialExposureStage.potential_exposure) potentialCount += 1;
      else if (exp.stage === FinancialExposureStage.under_investigation) {
        underInvestigationCount += 1;
        underInvExposure = underInvExposure.plus(n);
      } else if (exp.stage === FinancialExposureStage.confirmed_billing_error) confirmedErrorCount += 1;
      else if (exp.stage === FinancialExposureStage.authorised_correction) authorisedCorrectionCount += 1;
      else if (exp.stage === FinancialExposureStage.verified_adjustment) verifiedAdjustmentCount += 1;
      else if (exp.stage === FinancialExposureStage.actual_recovery) actualRecoveryCount += 1;
      else closedNoActionCount += 1;

      if (exp.exception) {
        const st = exp.exception.status;
        if (
          st === ExceptionStatus.resolved ||
          st === ExceptionStatus.verified ||
          st === ExceptionStatus.closed ||
          st === ExceptionStatus.false_positive ||
          st === ExceptionStatus.dismissed
        ) {
          linkedResolvedExceptions += 1;
        } else {
          linkedOpenExceptions += 1;
        }
      }

      const bucket = catMap.get(exp.category) ?? {
        findingCount: 0,
        primaryCount: 0,
        suppressedCount: 0,
        gross: ZERO,
        net: ZERO,
      };
      bucket.findingCount += 1;
      if (exp.isPrimaryInOverlapGroup) bucket.primaryCount += 1;
      else bucket.suppressedCount += 1;
      bucket.gross = bucket.gross.plus(g);
      bucket.net = bucket.net.plus(n);
      catMap.set(exp.category, bucket);
    }

    let confirmedBillingError = ZERO;
    let authorisedCorrection = ZERO;
    let verifiedAdjustment = ZERO;
    let confirmedRecoverable = ZERO;
    let actualRecovered = ZERO;

    for (const rec of recoveries) {
      if (rec.isSynthetic) hasSyntheticData = true;
      if (rec.status === RevenueRecoveryStatus.rejected) continue;
      confirmedBillingError = confirmedBillingError.plus(
        new Decimal(rec.confirmedBillingErrorZar.toFixed(2)),
      );
      authorisedCorrection = authorisedCorrection.plus(new Decimal(rec.authorisedCorrectionZar.toFixed(2)));
      if (
        rec.status === RevenueRecoveryStatus.verified_adjustment ||
        rec.status === RevenueRecoveryStatus.actual_recovery_confirmed
      ) {
        verifiedAdjustment = verifiedAdjustment.plus(new Decimal(rec.verifiedAdjustmentZar.toFixed(2)));
        confirmedRecoverable = confirmedRecoverable.plus(
          new Decimal(rec.confirmedRecoverableAmountZar.toFixed(2)),
        );
      }
      if (rec.status === RevenueRecoveryStatus.actual_recovery_confirmed) {
        actualRecovered = actualRecovered.plus(new Decimal(rec.actualRecoveredAmountZar.toFixed(2)));
      }
    }

    const categoryBreakdown: RevenueControlTowerCategoryRow[] = [...catMap.entries()]
      .map(([category, b]) => ({
        category,
        findingCount: b.findingCount,
        primaryCount: b.primaryCount,
        suppressedCount: b.suppressedCount,
        grossExposureZar: b.gross.toFixed(2),
        netDeduplicatedExposureZar: b.net.toFixed(2),
      }))
      .sort((a, b) =>
        new Decimal(b.netDeduplicatedExposureZar).comparedTo(new Decimal(a.netDeduplicatedExposureZar)),
      );

    return {
      generatedAt: new Date(),
      periodCode: targetPeriodCode,
      latestAssessmentRef: latestAssessment?.assessmentRef ?? null,
      latestAssessedAt: latestAssessment?.assessedAt ?? null,
      totalAccounts,
      totalMeters,
      unlinkedMeters,
      activeTariffVersions,
      configuredRevenueRulesCount,
      totalFindings: exposures.length,
      overlapGroupCount: overlapGroups.size,
      suppressedFindingCount,
      grossExposureZar: grossExposure.toFixed(2),
      overlapSuppressedZar: overlapSuppressed.toFixed(2),
      netDeduplicatedExposureZar: netDeduplicated.toFixed(2),
      underInvestigationExposureZar: underInvExposure.toFixed(2),
      confirmedBillingErrorZar: confirmedBillingError.toFixed(2),
      authorisedCorrectionZar: authorisedCorrection.toFixed(2),
      verifiedAdjustmentZar: verifiedAdjustment.toFixed(2),
      confirmedRecoverableAmountZar: confirmedRecoverable.toFixed(2),
      actualRecoveredAmountZar: actualRecovered.toFixed(2),
      potentialCount,
      underInvestigationCount,
      confirmedErrorCount,
      authorisedCorrectionCount,
      verifiedAdjustmentCount,
      actualRecoveryCount,
      closedNoActionCount,
      linkedOpenExceptions,
      linkedResolvedExceptions,
      categoryBreakdown,
      hasSyntheticData,
      isReadOnlyIndicatorOnly: true,
      methodology: REVENUE_METHODOLOGY,
    };
  }
}
