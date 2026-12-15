import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';
import { z } from 'zod';

import { evaluateTargetAttainment, type IndicatorTargetDirectionCode } from './sdbip-indicators.js';

/** Bounded, closed-grammar declarative formula kinds — ZERO arbitrary JS or raw SQL (Phase 5 §11). */
export const CALCULATION_FORMULA_KINDS = [
  'percentage',
  'ratio',
  'direct_count',
  'financial_sum',
  'average_duration',
  'cumulative_sum',
  'milestone_binary',
  'qualitative_manual',
] as const;
export type CalculationFormulaKindCode = (typeof CALCULATION_FORMULA_KINDS)[number];

/** Authorised data source kinds consumable by M360 Governance indicator calculations. */
export const CALCULATION_SOURCE_KINDS = [
  'm360_service',
  'm360_revenue',
  'm360_connect',
  'm360_research',
  'authorised_import',
  'manual_submission',
] as const;
export type CalculationSourceKindCode = (typeof CALCULATION_SOURCE_KINDS)[number];

/** Bounded operational query selector keys — prevents arbitrary table/column injection. */
export const DECLARATIVE_OPERATIONAL_METRICS = [
  'service_sla_compliance_pct',
  'service_mean_restoration_hours',
  'service_closed_request_count',
  'revenue_billing_completeness_pct',
  'revenue_verified_recovery_zar',
  'connect_reconciliation_ratio',
  'connect_dq_completeness_pct',
  'research_capex_execution_pct',
  'research_opex_execution_pct',
  'custom_supplied_inputs',
] as const;
export type DeclarativeOperationalMetricCode = (typeof DECLARATIVE_OPERATIONAL_METRICS)[number];

/** Execution status for an immutable CalculationExecution ledger row. */
export const CALCULATION_EXECUTION_STATUSES = ['completed', 'failed', 'partial'] as const;
export type CalculationExecutionStatusCode = (typeof CALCULATION_EXECUTION_STATUSES)[number];

/** Origin mode of a persisted IndicatorResult. */
export const RESULT_SOURCE_MODES = [
  'automated_calculation',
  'authorised_import',
  'manual_submission',
] as const;
export type ResultSourceModeCode = (typeof RESULT_SOURCE_MODES)[number];

/** Lifecycle statuses for PerformanceSubmission (Phase 5 §12). */
export const PERFORMANCE_SUBMISSION_STATUSES = [
  'draft',
  'calculated',
  'submitted',
  'departmental_review',
  'evidence_review',
  'returned_for_correction',
  'approved',
  'locked',
  'restated',
] as const;
export type PerformanceSubmissionStatusCode = (typeof PERFORMANCE_SUBMISSION_STATUSES)[number];

/** Review stages preceding independent final approval. */
export const PERFORMANCE_REVIEW_STAGES = ['departmental_review', 'evidence_review'] as const;
export type PerformanceReviewStageCode = (typeof PERFORMANCE_REVIEW_STAGES)[number];

/** Decisions recorded on append-only PerformanceReview records. */
export const PERFORMANCE_REVIEW_DECISIONS = [
  'approved_for_next_stage',
  'returned_for_correction',
  'rejected_evidence',
] as const;
export type PerformanceReviewDecisionCode = (typeof PERFORMANCE_REVIEW_DECISIONS)[number];

/** Full set of scorecard / indicator result outcomes (Phase 5 §10 & §15). */
export const PERFORMANCE_RESULT_OUTCOMES = [
  'achieved',
  'not_achieved',
  'pending_verification',
  'insufficient_data',
  'not_applicable',
] as const;
export type PerformanceResultOutcomeCode = (typeof PERFORMANCE_RESULT_OUTCOMES)[number];

/** Explicit financial accounting basis labels (Phase 5 §16). */
export const ACCOUNTING_BASIS_KINDS = [
  'approved_budget',
  'adjusted_budget',
  'cash_actual',
  'accrual_actual',
  'commitment',
] as const;
export type AccountingBasisKindCode = (typeof ACCOUNTING_BASIS_KINDS)[number];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_RE = /^[A-Za-z0-9._-]+$/;
const SIGNED_DECIMAL_4_RE = /^-?\d+(\.\d{1,4})?$/;
const SIGNED_ZAR_RE = /^-?\d+(\.\d{1,2})?$/;

const isoDateStringSchema = z
  .string()
  .regex(ISO_DATE_RE, { error: 'Must be an ISO calendar date (YYYY-MM-DD).' })
  .refine(
    (value) => {
      const [yStr, mStr, dStr] = value.split('-');
      const y = Number(yStr);
      const m = Number(mStr);
      const d = Number(dStr);
      const parsed = new Date(Date.UTC(y, m - 1, d));
      return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
    },
    { error: 'Must be a valid Gregorian calendar date.' },
  );

const signedDecimal4Schema = z.string().trim().regex(SIGNED_DECIMAL_4_RE, {
  error: 'Numeric value must be a decimal string with up to 4 decimal places.',
});

const signedZarSchema = z.string().trim().regex(SIGNED_ZAR_RE, {
  error: 'ZAR monetary amount must be a decimal string with up to 2 decimal places.',
});

/** Strict declarative calculation config — rejects any unknown or executable properties. */
export const declarativeCalculationConfigSchema = z
  .object({
    metricKey: z.enum(DECLARATIVE_OPERATIONAL_METRICS).default('custom_supplied_inputs'),
    serviceCategoryFilter: z.string().trim().max(80).nullable().optional(),
    priorityFilter: z.string().trim().max(40).nullable().optional(),
    departmentFilter: z.string().trim().max(160).nullable().optional(),
    sourceTableRef: z.string().trim().max(120).nullable().optional(),
    excludeGracePeriodRecords: z.boolean().default(true),
    verifiedRecordsOnly: z.boolean().default(true),
    scaleDigits: z.number().int().min(0).max(4).default(4),
  })
  .strict();
export type DeclarativeCalculationConfig = z.infer<typeof declarativeCalculationConfigSchema>;

export const registerCalculationMethodologyInputSchema = z.object({
  indicatorVersionId: z.uuid(),
  code: z.string().trim().min(2).max(80).regex(CODE_RE),
  name: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  formulaKind: z.enum(CALCULATION_FORMULA_KINDS),
  sourceKind: z.enum(CALCULATION_SOURCE_KINDS),
  config: declarativeCalculationConfigSchema,
  isActive: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type RegisterCalculationMethodologyInput = z.infer<typeof registerCalculationMethodologyInputSchema>;

export const sourceDatasetVersionRefSchema = z.object({
  sourceKind: z.enum(CALCULATION_SOURCE_KINDS),
  datasetRef: z.string().trim().min(1).max(160),
  versionTag: z.string().trim().min(1).max(80),
  asOfTimestamp: z.string().trim().min(4).max(64),
});
export type SourceDatasetVersionRef = z.infer<typeof sourceDatasetVersionRefSchema>;

export const calculateIndicatorInputSchema = z
  .object({
    performancePlanVersionId: z.uuid(),
    indicatorVersionId: z.uuid(),
    calculationMethodologyId: z.uuid().nullable().optional(),
    reportingPeriodCode: z.string().trim().min(2).max(24),
    periodStart: isoDateStringSchema,
    periodEnd: isoDateStringSchema,
    sourceMode: z.enum(RESULT_SOURCE_MODES).default('automated_calculation'),
    // Optional explicit inputs (used for authorised_import / manual_submission or deterministic override testing)
    suppliedNumerator: signedDecimal4Schema.nullable().optional(),
    suppliedDenominator: signedDecimal4Schema.nullable().optional(),
    suppliedPriorCumulative: signedDecimal4Schema.nullable().optional(),
    suppliedSeriesValues: z.array(signedDecimal4Schema).max(60).optional(),
    suppliedMilestoneCompleted: z.boolean().nullable().optional(),
    suppliedNarrativeText: z.string().trim().max(4000).nullable().optional(),
    exclusionCount: z.number().int().min(0).max(1_000_000).default(0),
    exclusionRefs: z.array(z.string().trim().min(1).max(120)).max(200).default([]),
    sourceRecordRefs: z.array(z.string().trim().min(1).max(120)).max(500).default([]),
    sourceDatasetVersions: z.array(sourceDatasetVersionRefSchema).max(20).default([]),
    isDemonstrationResult: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.periodEnd < data.periodStart) {
      ctx.addIssue({
        code: 'custom',
        path: ['periodEnd'],
        message: 'periodEnd must be on or after periodStart.',
      });
    }
  });
export type CalculateIndicatorInput = z.infer<typeof calculateIndicatorInputSchema>;

export const submitPerformanceResultInputSchema = z
  .object({
    indicatorResultId: z.uuid().nullable().optional(),
    // Alternatively submit directly for a plan/indicator/period if manual/authorised import
    performancePlanVersionId: z.uuid().nullable().optional(),
    indicatorVersionId: z.uuid().nullable().optional(),
    reportingPeriodCode: z.string().trim().min(2).max(24).nullable().optional(),
    periodStart: isoDateStringSchema.nullable().optional(),
    periodEnd: isoDateStringSchema.nullable().optional(),
    sourceMode: z.enum(RESULT_SOURCE_MODES).default('manual_submission'),
    manualResultValue: signedDecimal4Schema.nullable().optional(),
    manualResultText: z.string().trim().max(4000).nullable().optional(),
    manualMilestoneCompleted: z.boolean().nullable().optional(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    narrativeSummary: z.string().trim().min(3).max(4000),
    correctiveActionNote: z.string().trim().max(2000).nullable().optional(),
    sourceReference: z.string().trim().max(240).nullable().optional(),
    isDemonstrationResult: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (!data.indicatorResultId) {
      if (!data.performancePlanVersionId || !data.indicatorVersionId || !data.reportingPeriodCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['indicatorResultId'],
          message:
            'Provide either indicatorResultId or (performancePlanVersionId, indicatorVersionId, reportingPeriodCode).',
        });
      }
    }
  });
export type SubmitPerformanceResultInput = z.infer<typeof submitPerformanceResultInputSchema>;

export const reviewPerformanceResultInputSchema = z.object({
  submissionId: z.uuid(),
  reviewStage: z.enum(PERFORMANCE_REVIEW_STAGES),
  decision: z.enum(PERFORMANCE_REVIEW_DECISIONS),
  reviewComment: z.string().trim().min(3).max(2000),
});
export type ReviewPerformanceResultInput = z.infer<typeof reviewPerformanceResultInputSchema>;

export const approvePerformanceResultInputSchema = z.object({
  submissionId: z.uuid(),
  approvalComment: z.string().trim().min(3).max(2000),
  lockImmediately: z.boolean().default(true),
});
export type ApprovePerformanceResultInput = z.infer<typeof approvePerformanceResultInputSchema>;

export const restatePerformanceResultInputSchema = z
  .object({
    submissionId: z.uuid(),
    revisedValue: signedDecimal4Schema.nullable().optional(),
    revisedText: z.string().trim().max(4000).nullable().optional(),
    revisedMilestoneCompleted: z.boolean().nullable().optional(),
    revisedOutcome: z.enum(PERFORMANCE_RESULT_OUTCOMES).nullable().optional(),
    restatementReason: z.string().trim().min(5).max(2000),
    supportingEvidenceRef: z.string().trim().min(2).max(240),
    evidenceDocumentId: z.uuid().nullable().optional(),
    requestedBy: z.string().trim().min(2).max(160),
  })
  .superRefine((data, ctx) => {
    if (
      data.revisedValue === undefined &&
      data.revisedText === undefined &&
      data.revisedMilestoneCompleted === undefined &&
      data.revisedOutcome === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['revisedValue'],
        message: 'Restatement must specify at least one revised value, text, milestone flag, or outcome.',
      });
    }
  });
export type RestatePerformanceResultInput = z.infer<typeof restatePerformanceResultInputSchema>;

function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalise(item));
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(rec).sort()) {
      sorted[key] = canonicalise(rec[key]);
    }
    return sorted;
  }
  return value;
}

function sha256Canonical(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalise(payload)), 'utf8')
    .digest('hex');
}

export interface MethodologySnapshotPayload {
  indicatorVersionId: string;
  code: string;
  formulaKind: CalculationFormulaKindCode;
  sourceKind: CalculationSourceKindCode;
  config: DeclarativeCalculationConfig;
}

export function computeMethodologySha256(payload: MethodologySnapshotPayload): string {
  return sha256Canonical(payload);
}

export interface CalculationExecutionSnapshotPayload {
  indicatorVersionId: string;
  methodologySha256: string | null;
  formulaKind: CalculationFormulaKindCode;
  sourceKind: CalculationSourceKindCode;
  reportingPeriodCode: string;
  periodStart: string;
  periodEnd: string;
  numeratorValue: string | null;
  denominatorValue: string | null;
  exclusionCount: number;
  computedValue: string | null;
  computedText: string | null;
  outcome: PerformanceResultOutcomeCode;
  isZeroDenominator: boolean;
  sourceDatasetVersions: readonly SourceDatasetVersionRef[];
}

export function computeCalculationExecutionSha256(payload: CalculationExecutionSnapshotPayload): string {
  return sha256Canonical(payload);
}

export interface IndicatorResultSnapshotPayload {
  performancePlanVersionId: string;
  indicatorVersionId: string;
  reportingPeriodCode: string;
  sourceMode: ResultSourceModeCode;
  resultValue: string | null;
  resultText: string | null;
  milestoneCompleted: boolean | null;
  outcome: PerformanceResultOutcomeCode;
  isZeroDenominator: boolean;
  executionSha256: string | null;
}

export function computeIndicatorResultSha256(payload: IndicatorResultSnapshotPayload): string {
  return sha256Canonical(payload);
}

export interface PerformanceAdjustmentSnapshotPayload {
  indicatorResultId: string;
  submissionId: string;
  originalValue: string | null;
  revisedValue: string | null;
  originalText: string | null;
  revisedText: string | null;
  originalOutcome: PerformanceResultOutcomeCode;
  revisedOutcome: PerformanceResultOutcomeCode;
  restatementReason: string;
  supportingEvidenceRef: string;
  requestedBy: string;
  approvedBy: string;
}

export function computeAdjustmentSha256(payload: PerformanceAdjustmentSnapshotPayload): string {
  return sha256Canonical(payload);
}

export interface DeclarativeCalculationInput {
  indicatorVersionId: string;
  methodologySha256: string | null;
  formulaKind: CalculationFormulaKindCode;
  sourceKind: CalculationSourceKindCode;
  targetDirection: IndicatorTargetDirectionCode;
  reportingPeriodCode: string;
  periodStart: string;
  periodEnd: string;
  scaleDigits?: number;
  numeratorValue?: string | null;
  denominatorValue?: string | null;
  priorCumulativeValue?: string | null;
  seriesValues?: readonly string[];
  milestoneCompleted?: boolean | null;
  narrativeText?: string | null;
  exclusionCount?: number;
  targetValue?: string | null;
  thresholdMin?: string | null;
  thresholdMax?: string | null;
  sourceDatasetVersions?: readonly SourceDatasetVersionRef[];
}

export interface DeclarativeCalculationOutput {
  computedValue: string | null;
  computedText: string | null;
  milestoneCompleted: boolean | null;
  numeratorValue: string | null;
  denominatorValue: string | null;
  isZeroDenominator: boolean;
  outcome: PerformanceResultOutcomeCode;
  varianceValue: string | null;
  explanation: string;
  dataQualityWarnings: string[];
  reproducibilitySha256: string;
}

function normalizeNullableDecimal(raw: string | null | undefined, scale: number): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return new Decimal(trimmed).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
}

/**
 * Pure, deterministic, closed-grammar indicator calculation evaluator (Phase 5 §10 & §11).
 *
 * Non-negotiable invariants:
 * - Exact `decimal.js` arithmetic (`Decimal.ROUND_HALF_UP`), zero IEEE-754 float drift.
 * - Denominator == 0 => `computedValue = null`, `isZeroDenominator = true`, `outcome = 'not_applicable'`.
 * - Missing inputs => `computedValue = null`, `outcome = 'insufficient_data'` (NEVER coerced to `0`).
 * - Deterministic SHA-256 reproducibility hash across formula, inputs, datasets, and outcome.
 */
export function executeDeclarativeCalculation(
  input: DeclarativeCalculationInput,
): DeclarativeCalculationOutput {
  const scale = input.formulaKind === 'financial_sum' ? 2 : (input.scaleDigits ?? 4);
  const warnings: string[] = [];
  const exclusionCount = input.exclusionCount ?? 0;
  const datasetVersions = input.sourceDatasetVersions ?? [];

  let computedValue: string | null = null;
  let computedText: string | null = null;
  let milestoneCompleted: boolean | null = null;
  let isZeroDenominator = false;
  let normNumerator = normalizeNullableDecimal(input.numeratorValue, scale);
  const normDenominator = normalizeNullableDecimal(input.denominatorValue, 4);
  let outcome: PerformanceResultOutcomeCode = 'insufficient_data';
  let varianceValue: string | null = null;
  let explanation = '';

  const buildHash = (): string =>
    computeCalculationExecutionSha256({
      indicatorVersionId: input.indicatorVersionId,
      methodologySha256: input.methodologySha256,
      formulaKind: input.formulaKind,
      sourceKind: input.sourceKind,
      reportingPeriodCode: input.reportingPeriodCode,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      numeratorValue: normNumerator,
      denominatorValue: normDenominator,
      exclusionCount,
      computedValue,
      computedText,
      outcome,
      isZeroDenominator,
      sourceDatasetVersions: datasetVersions,
    });

  const applyTargetAttainment = (val: string | null, msDone?: boolean | null): void => {
    const evalRes = evaluateTargetAttainment({
      targetDirection: input.targetDirection,
      actualValue: val,
      targetValue: input.targetValue ?? null,
      thresholdMin: input.thresholdMin ?? null,
      thresholdMax: input.thresholdMax ?? null,
      isZeroDenominator,
      milestoneCompleted: msDone ?? null,
    });
    outcome = evalRes.outcome;
    varianceValue = evalRes.variance;
    explanation = evalRes.reason;
  };

  if (
    input.formulaKind === 'percentage' ||
    input.formulaKind === 'ratio' ||
    input.formulaKind === 'average_duration'
  ) {
    if (normDenominator === null) {
      warnings.push(
        'Denominator measurement is unavailable; missing data is recorded as insufficient_data and never coerced to zero.',
      );
      outcome = 'insufficient_data';
      explanation = 'Denominator missing; indicator classified as insufficient_data.';
    } else if (new Decimal(normDenominator).isZero()) {
      isZeroDenominator = true;
      warnings.push(
        'Denominator equals zero; indicator classified as not_applicable rather than coercing to 0% or 100%.',
      );
      outcome = 'not_applicable';
      explanation = 'Zero denominator encountered; indicator marked not_applicable.';
    } else if (normNumerator === null) {
      warnings.push(
        'Numerator measurement is unavailable; missing data is recorded as insufficient_data and never coerced to zero.',
      );
      outcome = 'insufficient_data';
      explanation = 'Numerator missing; indicator classified as insufficient_data.';
    } else {
      const numDec = new Decimal(normNumerator);
      const denDec = new Decimal(normDenominator);
      const rawRatio = numDec.div(denDec);
      const finalDec = input.formulaKind === 'percentage' ? rawRatio.mul(100) : rawRatio;
      computedValue = finalDec.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
      if (input.formulaKind === 'percentage' && finalDec.gt(100)) {
        warnings.push(
          `Calculated percentage (${computedValue}%) exceeds 100%; verify numerator/denominator population alignment.`,
        );
      }
      applyTargetAttainment(computedValue);
    }
  } else if (input.formulaKind === 'direct_count' || input.formulaKind === 'financial_sum') {
    if (normNumerator === null) {
      warnings.push(
        'Primary measurement value is unavailable; missing data is recorded as insufficient_data and never coerced to zero.',
      );
      outcome = 'insufficient_data';
      explanation = 'Primary measurement missing; classified as insufficient_data.';
    } else {
      computedValue = normNumerator;
      applyTargetAttainment(computedValue);
    }
  } else if (input.formulaKind === 'cumulative_sum') {
    const series = input.seriesValues ?? [];
    if (series.length > 0) {
      let total = new Decimal(0);
      for (const item of series) {
        total = total.plus(new Decimal(item));
      }
      computedValue = total.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
      normNumerator = computedValue;
      applyTargetAttainment(computedValue);
    } else if (input.priorCumulativeValue && normNumerator !== null) {
      const total = new Decimal(input.priorCumulativeValue).plus(new Decimal(normNumerator));
      computedValue = total.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP).toFixed(scale);
      normNumerator = computedValue;
      applyTargetAttainment(computedValue);
    } else if (normNumerator !== null) {
      computedValue = normNumerator;
      applyTargetAttainment(computedValue);
    } else {
      warnings.push('No cumulative series or period delta available; classified as insufficient_data.');
      outcome = 'insufficient_data';
      explanation = 'Cumulative inputs missing; classified as insufficient_data.';
    }
  } else if (input.formulaKind === 'milestone_binary') {
    if (input.milestoneCompleted === null || input.milestoneCompleted === undefined) {
      warnings.push('Milestone completion status has not been recorded yet.');
      outcome = 'insufficient_data';
      explanation = 'Milestone status missing; classified as insufficient_data.';
    } else {
      milestoneCompleted = input.milestoneCompleted;
      computedValue = input.milestoneCompleted ? '1.0000' : '0.0000';
      computedText = input.narrativeText?.trim() ? input.narrativeText.trim() : null;
      applyTargetAttainment(computedValue, milestoneCompleted);
    }
  } else {
    // qualitative_manual
    const trimmed = input.narrativeText?.trim() ?? '';
    if (!trimmed) {
      warnings.push('Qualitative assessment narrative is empty; classified as insufficient_data.');
      outcome = 'insufficient_data';
      explanation = 'Qualitative narrative missing; classified as insufficient_data.';
    } else {
      computedText = trimmed;
      outcome = 'pending_verification';
      explanation = 'Qualitative assessment recorded; awaiting departmental and evidence verification.';
    }
  }

  return {
    computedValue,
    computedText,
    milestoneCompleted,
    numeratorValue: normNumerator,
    denominatorValue: normDenominator,
    isZeroDenominator,
    outcome,
    varianceValue,
    explanation,
    dataQualityWarnings: warnings,
    reproducibilitySha256: buildHash(),
  };
}

const ALLOWED_SUBMISSION_TRANSITIONS: Record<
  PerformanceSubmissionStatusCode,
  readonly PerformanceSubmissionStatusCode[]
> = {
  draft: ['calculated', 'submitted'],
  calculated: ['submitted'],
  submitted: ['departmental_review', 'returned_for_correction'],
  departmental_review: ['evidence_review', 'returned_for_correction'],
  evidence_review: ['approved', 'locked', 'returned_for_correction'],
  returned_for_correction: ['calculated', 'submitted'],
  approved: ['locked', 'restated'],
  locked: ['restated'],
  restated: ['restated'],
};

/** Validates whether a PerformanceSubmission lifecycle transition is permitted (Phase 5 §12). */
export function canTransitionSubmissionStatus(
  from: PerformanceSubmissionStatusCode,
  to: PerformanceSubmissionStatusCode,
): boolean {
  return ALLOWED_SUBMISSION_TRANSITIONS[from].includes(to);
}

/** Approved, locked, and restated results are immutable and can NEVER be silently overwritten. */
export function isSubmissionResultLocked(status: PerformanceSubmissionStatusCode): boolean {
  return status === 'approved' || status === 'locked' || status === 'restated';
}

export interface ScorecardIndicatorResultRow {
  indicatorDefinitionId: string;
  indicatorCode: string;
  indicatorName: string;
  groupName: string;
  weightPct: string | null;
  targetDirection: IndicatorTargetDirectionCode;
  unitOfMeasure: string;
  targetValue: string | null;
  thresholdMin: string | null;
  thresholdMax: string | null;
  actualValue: string | null;
  actualText: string | null;
  varianceValue: string | null;
  outcome: PerformanceResultOutcomeCode;
  submissionStatus: PerformanceSubmissionStatusCode | null;
  isZeroDenominator: boolean;
  isRestated: boolean;
}

export interface ScorecardPeriodEvaluationInput {
  allowCompositeScore: boolean;
  compositeMethodologyRef: string | null;
  rows: readonly ScorecardIndicatorResultRow[];
}

export interface ScorecardPeriodEvaluationOutput {
  totalIndicators: number;
  achievedCount: number;
  notAchievedCount: number;
  pendingVerificationCount: number;
  insufficientDataCount: number;
  notApplicableCount: number;
  compositeScorePct: string | null;
  compositeScoreNotice: string;
  rows: readonly ScorecardIndicatorResultRow[];
}

/**
 * Evaluates an organisational scorecard for a reporting period (Phase 5 §15).
 * NEVER generates an arbitrary composite score unless `allowCompositeScore === true`
 * with an approved `compositeMethodologyRef`.
 */
export function evaluateScorecardPeriod(
  input: ScorecardPeriodEvaluationInput,
): ScorecardPeriodEvaluationOutput {
  let achievedCount = 0;
  let notAchievedCount = 0;
  let pendingVerificationCount = 0;
  let insufficientDataCount = 0;
  let notApplicableCount = 0;

  for (const row of input.rows) {
    switch (row.outcome) {
      case 'achieved':
        achievedCount += 1;
        break;
      case 'not_achieved':
        notAchievedCount += 1;
        break;
      case 'pending_verification':
        pendingVerificationCount += 1;
        break;
      case 'insufficient_data':
        insufficientDataCount += 1;
        break;
      case 'not_applicable':
        notApplicableCount += 1;
        break;
    }
  }

  let compositeScorePct: string | null = null;
  let compositeScoreNotice =
    'Composite scoring is disabled by default (Phase 5 §15); indicators are reported by explicit attainment category.';

  if (input.allowCompositeScore && input.compositeMethodologyRef) {
    let evaluatedWeight = new Decimal(0);
    let achievedWeight = new Decimal(0);
    for (const row of input.rows) {
      if (row.outcome !== 'achieved' && row.outcome !== 'not_achieved') continue;
      const w = row.weightPct ? new Decimal(row.weightPct) : new Decimal(1);
      evaluatedWeight = evaluatedWeight.plus(w);
      if (row.outcome === 'achieved') {
        achievedWeight = achievedWeight.plus(w);
      }
    }
    if (evaluatedWeight.gt(0)) {
      compositeScorePct = achievedWeight
        .div(evaluatedWeight)
        .mul(100)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toFixed(2);
      compositeScoreNotice = `Weighted attainment index computed strictly under authorised methodology '${input.compositeMethodologyRef}' (excluding not_applicable, insufficient_data, and pending_verification items).`;
    } else {
      compositeScoreNotice = `Authorised composite methodology '${input.compositeMethodologyRef}' has zero evaluated achieved/not_achieved indicators for this period.`;
    }
  }

  return {
    totalIndicators: input.rows.length,
    achievedCount,
    notAchievedCount,
    pendingVerificationCount,
    insufficientDataCount,
    notApplicableCount,
    compositeScorePct,
    compositeScoreNotice,
    rows: input.rows,
  };
}

export interface BudgetPerformanceInput {
  financialYearEnd: number;
  accountingBasis: AccountingBasisKindCode;
  dataProvenanceLabel: string;
  originalBudgetZar: string | null;
  adjustedBudgetZar: string | null;
  actualExpenditureZar: string | null;
  capitalBudgetZar: string | null;
  capitalActualZar: string | null;
  operationalBudgetZar: string | null;
  operationalActualZar: string | null;
  revenueActualZar: string | null;
  grantAllocationZar: string | null;
  grantExpenditureZar: string | null;
  repairsMaintenanceZar: string | null;
  subsidyExpenditureZar: string | null;
  verifiedRevenueRecoveriesZar: string | null;
  unverifiedRevenueExposureZar: string | null;
}

export interface BudgetPerformanceMetrics {
  financialYearEnd: number;
  accountingBasis: AccountingBasisKindCode;
  dataProvenanceLabel: string;
  originalBudgetZar: string | null;
  adjustedBudgetZar: string | null;
  actualExpenditureZar: string | null;
  budgetVarianceZar: string | null;
  expenditureExecutionPct: string | null;
  capitalBudgetZar: string | null;
  capitalActualZar: string | null;
  capexExecutionPct: string | null;
  operationalBudgetZar: string | null;
  operationalActualZar: string | null;
  opexExecutionPct: string | null;
  revenueActualZar: string | null;
  grantAllocationZar: string | null;
  grantExpenditureZar: string | null;
  grantUtilisationPct: string | null;
  repairsMaintenanceZar: string | null;
  repairsMaintenanceSharePct: string | null;
  subsidyExpenditureZar: string | null;
  verifiedRevenueRecoveriesZar: string | null;
  unverifiedRevenueExposureZar: string | null;
  outcomeDisclaimer: string;
}

function safeZar(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  signedZarSchema.parse(trimmed);
  return new Decimal(trimmed).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

function safePct(numStr: string | null, denStr: string | null): string | null {
  if (numStr === null || denStr === null) return null;
  const den = new Decimal(denStr);
  if (den.isZero()) return null;
  return new Decimal(numStr).div(den).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/**
 * Exact decimal.js budget performance & variance calculator (Phase 5 §16 & AGENTS.md C5, C6, C9).
 * Separates cash/accrual/commitment/approved_budget bases, separates verified recoveries from
 * unverified exposure, and explicitly states that expenditure alone does not prove service outcomes.
 */
export function computeBudgetPerformanceMetrics(input: BudgetPerformanceInput): BudgetPerformanceMetrics {
  const originalBudgetZar = safeZar(input.originalBudgetZar);
  const adjustedBudgetZar = safeZar(input.adjustedBudgetZar);
  const actualExpenditureZar = safeZar(input.actualExpenditureZar);
  const capitalBudgetZar = safeZar(input.capitalBudgetZar);
  const capitalActualZar = safeZar(input.capitalActualZar);
  const operationalBudgetZar = safeZar(input.operationalBudgetZar);
  const operationalActualZar = safeZar(input.operationalActualZar);
  const revenueActualZar = safeZar(input.revenueActualZar);
  const grantAllocationZar = safeZar(input.grantAllocationZar);
  const grantExpenditureZar = safeZar(input.grantExpenditureZar);
  const repairsMaintenanceZar = safeZar(input.repairsMaintenanceZar);
  const subsidyExpenditureZar = safeZar(input.subsidyExpenditureZar);
  const verifiedRevenueRecoveriesZar = safeZar(input.verifiedRevenueRecoveriesZar);
  const unverifiedRevenueExposureZar = safeZar(input.unverifiedRevenueExposureZar);

  const effectiveBudgetZar = adjustedBudgetZar ?? originalBudgetZar;
  const budgetVarianceZar =
    actualExpenditureZar !== null && effectiveBudgetZar !== null
      ? new Decimal(actualExpenditureZar)
          .minus(new Decimal(effectiveBudgetZar))
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toFixed(2)
      : null;

  return {
    financialYearEnd: input.financialYearEnd,
    accountingBasis: input.accountingBasis,
    dataProvenanceLabel: input.dataProvenanceLabel,
    originalBudgetZar,
    adjustedBudgetZar,
    actualExpenditureZar,
    budgetVarianceZar,
    expenditureExecutionPct: safePct(actualExpenditureZar, effectiveBudgetZar),
    capitalBudgetZar,
    capitalActualZar,
    capexExecutionPct: safePct(capitalActualZar, capitalBudgetZar),
    operationalBudgetZar,
    operationalActualZar,
    opexExecutionPct: safePct(operationalActualZar, operationalBudgetZar),
    revenueActualZar,
    grantAllocationZar,
    grantExpenditureZar,
    grantUtilisationPct: safePct(grantExpenditureZar, grantAllocationZar),
    repairsMaintenanceZar,
    repairsMaintenanceSharePct: safePct(repairsMaintenanceZar, operationalActualZar),
    subsidyExpenditureZar,
    verifiedRevenueRecoveriesZar,
    unverifiedRevenueExposureZar,
    outcomeDisclaimer:
      'Budget expenditure and variance do not by themselves establish operational service delivery outcomes (Phase 5 §16). National Treasury figures are periodic public records (AGENTS.md C6), and verified recoveries are strictly separated from unverified revenue exposure (AGENTS.md C5).',
  };
}
