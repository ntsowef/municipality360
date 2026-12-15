import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';
import { z } from 'zod';

import { getSaMunicipalFinancialYearBounds, type StrategicPlanVersionStatusCode } from './types.js';

/** Scope classifications for annual municipal performance plans (SDBIPs). */
export const PERFORMANCE_PLAN_SCOPES = [
  'municipal_sdbip',
  'departmental_sdbip',
  'entity_sdbip',
  'programme_plan',
] as const;
export type PerformancePlanScopeCode = (typeof PERFORMANCE_PLAN_SCOPES)[number];

/** All 10 supported municipal performance indicator measurement types (Phase 5 §10). */
export const INDICATOR_MEASUREMENT_TYPES = [
  'count',
  'percentage',
  'financial_amount',
  'ratio',
  'duration',
  'milestone',
  'binary',
  'cumulative',
  'point_in_time',
  'qualitative',
] as const;
export type IndicatorMeasurementTypeCode = (typeof INDICATOR_MEASUREMENT_TYPES)[number];

/** Explicit target directionality — never assumes higher is always better (Phase 5 §10). */
export const INDICATOR_TARGET_DIRECTIONS = [
  'higher_is_better',
  'lower_is_better',
  'threshold_range',
  'milestone',
] as const;
export type IndicatorTargetDirectionCode = (typeof INDICATOR_TARGET_DIRECTIONS)[number];

/** Reporting frequencies for indicators and SDBIP targets. */
export const INDICATOR_REPORTING_FREQUENCIES = ['monthly', 'quarterly', 'biannual', 'annual'] as const;
export type IndicatorReportingFrequencyCode = (typeof INDICATOR_REPORTING_FREQUENCIES)[number];

/** Aggregation methodologies across sub-periods. */
export const INDICATOR_AGGREGATION_METHODS = [
  'sum',
  'average',
  'latest',
  'weighted_average',
  'milestone',
  'none',
] as const;
export type IndicatorAggregationMethodCode = (typeof INDICATOR_AGGREGATION_METHODS)[number];

/** Lifecycle statuses for an effective-dated indicator methodology version. */
export const INDICATOR_VERSION_STATUSES = ['draft', 'approved', 'superseded', 'retired'] as const;
export type IndicatorVersionStatusCode = (typeof INDICATOR_VERSION_STATUSES)[number];

/** Target reporting period granularities inside a municipal financial year. */
export const TARGET_PERIOD_TYPES = ['annual', 'quarterly', 'monthly'] as const;
export type TargetPeriodTypeCode = (typeof TARGET_PERIOD_TYPES)[number];

/** Organisational scorecard scopes (Phase 5 §15; excludes individual employee appraisals). */
export const SCORECARD_TYPES = [
  'municipal_executive',
  'departmental',
  'municipal_entity',
  'regional',
  'ward',
  'strategic_programme',
] as const;
export type ScorecardTypeCode = (typeof SCORECARD_TYPES)[number];

/** Distinct performance evaluation outcomes preserving insufficient_data and not_applicable (Phase 5 §10 & §15). */
export type TargetAttainmentOutcome = 'achieved' | 'not_achieved' | 'insufficient_data' | 'not_applicable';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_RE = /^[A-Za-z0-9._-]+$/;
const SIGNED_DECIMAL_4_RE = /^-?\d+(\.\d{1,4})?$/;
const NON_NEG_ZAR_RE = /^\d+(\.\d{1,2})?$/;
const PCT_WEIGHT_RE = /^\d+(\.\d{1,2})?$/;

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
  error: 'Numeric indicator value must be a decimal with up to 4 decimal places.',
});

const nonNegZarSchema = z.string().trim().regex(NON_NEG_ZAR_RE, {
  error: 'Monetary allocation must be a non-negative decimal with up to 2 decimal places.',
});

export interface ReportingPeriodWindow {
  periodType: TargetPeriodTypeCode;
  periodCode: string;
  label: string;
  periodStart: string;
  periodEnd: string;
}

export interface SaFinancialYearReportingCalendar {
  financialYearEnd: number;
  label: string;
  annual: ReportingPeriodWindow;
  quarters: readonly ReportingPeriodWindow[];
  months: readonly ReportingPeriodWindow[];
}

function lastDayOfMonthUtc(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Generates exact South African municipal financial year reporting periods (1 July to 30 June, leap-year aware).
 * Example: `financialYearEnd = 2027` → `FY2026/27`, Q1 (Jul–Sep 2026), Q2 (Oct–Dec 2026), Q3 (Jan–Mar 2027),
 * Q4 (Apr–Jun 2027), and M01 (Jul 2026) .. M12 (Jun 2027).
 */
export function buildSaFinancialYearReportingPeriods(
  financialYearEnd: number,
): SaFinancialYearReportingCalendar {
  const fy = getSaMunicipalFinancialYearBounds(financialYearEnd);
  const startYear = financialYearEnd - 1;

  const annual: ReportingPeriodWindow = {
    periodType: 'annual',
    periodCode: fy.label,
    label: `Annual ${fy.label}`,
    periodStart: fy.startDate,
    periodEnd: fy.endDate,
  };

  const quarters: ReportingPeriodWindow[] = [
    {
      periodType: 'quarterly',
      periodCode: 'Q1',
      label: `Q1 ${fy.label} (Jul–Sep ${startYear})`,
      periodStart: `${startYear}-07-01`,
      periodEnd: `${startYear}-09-30`,
    },
    {
      periodType: 'quarterly',
      periodCode: 'Q2',
      label: `Q2 ${fy.label} (Oct–Dec ${startYear})`,
      periodStart: `${startYear}-10-01`,
      periodEnd: `${startYear}-12-31`,
    },
    {
      periodType: 'quarterly',
      periodCode: 'Q3',
      label: `Q3 ${fy.label} (Jan–Mar ${financialYearEnd})`,
      periodStart: `${financialYearEnd}-01-01`,
      periodEnd: `${financialYearEnd}-03-31`,
    },
    {
      periodType: 'quarterly',
      periodCode: 'Q4',
      label: `Q4 ${fy.label} (Apr–Jun ${financialYearEnd})`,
      periodStart: `${financialYearEnd}-04-01`,
      periodEnd: `${financialYearEnd}-06-30`,
    },
  ];

  const monthNames = [
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
  ] as const;

  const months: ReportingPeriodWindow[] = monthNames.map((mName, idx) => {
    const isFirstHalf = idx < 6;
    const calYear = isFirstHalf ? startYear : financialYearEnd;
    const calMonth = isFirstHalf ? idx + 7 : idx - 5;
    const lastDay = lastDayOfMonthUtc(calYear, calMonth);
    const periodCode = `M${pad2(idx + 1)}`;
    return {
      periodType: 'monthly',
      periodCode,
      label: `${periodCode} ${fy.label} (${mName} ${calYear})`,
      periodStart: `${calYear}-${pad2(calMonth)}-01`,
      periodEnd: `${calYear}-${pad2(calMonth)}-${pad2(lastDay)}`,
    };
  });

  return {
    financialYearEnd,
    label: fy.label,
    annual,
    quarters,
    months,
  };
}

export interface TargetAttainmentInput {
  targetDirection: IndicatorTargetDirectionCode;
  actualValue: string | null;
  targetValue: string | null;
  thresholdMin?: string | null;
  thresholdMax?: string | null;
  isZeroDenominator?: boolean;
  milestoneCompleted?: boolean | null;
}

export interface TargetAttainmentResult {
  outcome: TargetAttainmentOutcome;
  variance: string | null;
  reason: string;
}

/**
 * Evaluates target attainment strictly obeying Phase 5 §10 invariants:
 * - Zero denominator => `not_applicable` (never 0% or 100%).
 * - Missing actual => `insufficient_data` (never treated as 0).
 * - Respects `higher_is_better`, `lower_is_better`, `threshold_range`, and `milestone` directions.
 */
export function evaluateTargetAttainment(input: TargetAttainmentInput): TargetAttainmentResult {
  if (input.isZeroDenominator) {
    return {
      outcome: 'not_applicable',
      variance: null,
      reason: 'Denominator is zero; indicator marked not_applicable rather than coercing to zero.',
    };
  }

  if (input.targetDirection === 'milestone') {
    if (input.milestoneCompleted === null || input.milestoneCompleted === undefined) {
      return {
        outcome: 'insufficient_data',
        variance: null,
        reason: 'Milestone completion status not yet recorded.',
      };
    }
    return {
      outcome: input.milestoneCompleted ? 'achieved' : 'not_achieved',
      variance: null,
      reason: input.milestoneCompleted ? 'Milestone completed as planned.' : 'Milestone not yet achieved.',
    };
  }

  if (input.actualValue === null || input.actualValue.trim() === '') {
    return {
      outcome: 'insufficient_data',
      variance: null,
      reason: 'Actual measurement is unavailable; missing information is never treated as zero.',
    };
  }

  const actual = new Decimal(input.actualValue);

  if (input.targetDirection === 'threshold_range') {
    if (!input.thresholdMin || !input.thresholdMax) {
      return {
        outcome: 'insufficient_data',
        variance: null,
        reason: 'Threshold range target requires both thresholdMin and thresholdMax.',
      };
    }
    const minVal = new Decimal(input.thresholdMin);
    const maxVal = new Decimal(input.thresholdMax);
    const inBand = actual.gte(minVal) && actual.lte(maxVal);
    const variance = actual.lt(minVal)
      ? actual.minus(minVal).toFixed(4)
      : actual.gt(maxVal)
        ? actual.minus(maxVal).toFixed(4)
        : '0.0000';
    return {
      outcome: inBand ? 'achieved' : 'not_achieved',
      variance,
      reason: inBand
        ? `Actual ${actual.toFixed()} lies within approved band [${minVal.toFixed()}, ${maxVal.toFixed()}].`
        : `Actual ${actual.toFixed()} lies outside approved band [${minVal.toFixed()}, ${maxVal.toFixed()}].`,
    };
  }

  if (input.targetValue === null || input.targetValue.trim() === '') {
    return {
      outcome: 'insufficient_data',
      variance: null,
      reason: 'Target value is not configured for this reporting period.',
    };
  }

  const target = new Decimal(input.targetValue);
  const variance = actual.minus(target).toFixed(4);

  if (input.targetDirection === 'lower_is_better') {
    const achieved = actual.lte(target);
    return {
      outcome: achieved ? 'achieved' : 'not_achieved',
      variance,
      reason: achieved
        ? `Actual ${actual.toFixed()} meets or beats lower-is-better ceiling ${target.toFixed()}.`
        : `Actual ${actual.toFixed()} exceeds lower-is-better ceiling ${target.toFixed()}.`,
    };
  }

  const achieved = actual.gte(target);
  return {
    outcome: achieved ? 'achieved' : 'not_achieved',
    variance,
    reason: achieved
      ? `Actual ${actual.toFixed()} meets or exceeds target ${target.toFixed()}.`
      : `Actual ${actual.toFixed()} is below target ${target.toFixed()}.`,
  };
}

export const createPerformancePlanInputSchema = z
  .object({
    code: z.string().trim().min(2).max(80).regex(CODE_RE),
    name: z.string().trim().min(3).max(200),
    planScope: z.enum(PERFORMANCE_PLAN_SCOPES),
    financialYearEnd: z.number().int().min(2001).max(2100),
    strategicPlanVersionId: z.uuid().nullable().optional(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
    responsibleDepartment: z.string().trim().min(2).max(160),
    description: z.string().trim().max(4000).nullable().optional(),
    initialVersionTitle: z.string().trim().min(3).max(200),
    effectiveFrom: isoDateStringSchema,
    effectiveTo: isoDateStringSchema.nullable().optional(),
    mayorApprovalRef: z.string().trim().max(160).nullable().optional(),
    councilResolutionRef: z.string().trim().max(160).nullable().optional(),
    documentId: z.uuid().nullable().optional(),
    isDemonstrationPlan: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
  });
export type CreatePerformancePlanInput = z.infer<typeof createPerformancePlanInputSchema>;

export const createPerformancePlanVersionInputSchema = z
  .object({
    performancePlanId: z.uuid(),
    title: z.string().trim().min(3).max(200),
    effectiveFrom: isoDateStringSchema,
    effectiveTo: isoDateStringSchema.nullable().optional(),
    amendmentReason: z.string().trim().max(2000).nullable().optional(),
    mayorApprovalRef: z.string().trim().max(160).nullable().optional(),
    councilResolutionRef: z.string().trim().max(160).nullable().optional(),
    documentId: z.uuid().nullable().optional(),
    cloneFromVersionId: z.uuid().nullable().optional(),
    isDemonstrationPlan: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
  });
export type CreatePerformancePlanVersionInput = z.infer<typeof createPerformancePlanVersionInputSchema>;

export const approvePerformancePlanVersionInputSchema = z.object({
  planVersionId: z.uuid(),
  mayorApprovalRef: z.string().trim().min(2).max(160),
  councilResolutionRef: z.string().trim().max(160).nullable().optional(),
  approvalNotes: z.string().trim().max(2000).nullable().optional(),
  supersedePriorApproved: z.boolean().default(true),
  markAsAmended: z.boolean().default(false),
});
export type ApprovePerformancePlanVersionInput = z.infer<typeof approvePerformancePlanVersionInputSchema>;

export const indicatorDataSourceSpecSchema = z.object({
  sourceName: z.string().trim().min(2).max(160),
  sourceType: z.enum([
    'm360_operational',
    'm360_research',
    'm360_revenue',
    'm360_service',
    'authorised_import',
    'manual_submission',
  ]),
  datasetOrTable: z.string().trim().max(160).optional(),
});
export type IndicatorDataSourceSpec = z.infer<typeof indicatorDataSourceSpecSchema>;

export const indicatorEvidenceRequirementSchema = z.object({
  code: z.string().trim().min(1).max(40),
  label: z.string().trim().min(2).max(200),
  mandatory: z.boolean().default(true),
});
export type IndicatorEvidenceRequirement = z.infer<typeof indicatorEvidenceRequirementSchema>;

export const createIndicatorDefinitionInputSchema = z
  .object({
    code: z.string().trim().min(2).max(80).regex(CODE_RE),
    name: z.string().trim().min(3).max(240),
    description: z.string().trim().max(4000).nullable().optional(),
    strategicObjectiveId: z.uuid().nullable().optional(),
    keyPerformanceAreaId: z.uuid().nullable().optional(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
    responsibleDepartment: z.string().trim().min(2).max(160),
    responsibleOfficialRef: z.string().trim().max(160).nullable().optional(),
    reviewerOfficialRef: z.string().trim().max(160).nullable().optional(),
    measurementType: z.enum(INDICATOR_MEASUREMENT_TYPES),
    targetDirection: z.enum(INDICATOR_TARGET_DIRECTIONS),
    reportingFrequency: z.enum(INDICATOR_REPORTING_FREQUENCIES),
    aggregationMethod: z.enum(INDICATOR_AGGREGATION_METHODS),
    unitOfMeasure: z.string().trim().min(1).max(60),
    referenceFrameworkTag: z.string().trim().max(120).nullable().optional(),
    isDemonstrationIndicator: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
    // Initial methodology v1 fields
    calculationMethodology: z.string().trim().min(3).max(4000),
    numeratorDefinition: z.string().trim().max(2000).nullable().optional(),
    denominatorDefinition: z.string().trim().max(2000).nullable().optional(),
    applicablePopulation: z.string().trim().max(1000).nullable().optional(),
    approvedExclusions: z.string().trim().max(2000).nullable().optional(),
    dataSources: z.array(indicatorDataSourceSpecSchema).max(20).default([]),
    evidenceRequirements: z.array(indicatorEvidenceRequirementSchema).max(20).default([]),
    effectiveFrom: isoDateStringSchema,
    effectiveTo: isoDateStringSchema.nullable().optional(),
    autoApproveInitialVersion: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
  });
export type CreateIndicatorDefinitionInput = z.infer<typeof createIndicatorDefinitionInputSchema>;

export const createIndicatorVersionInputSchema = z
  .object({
    indicatorDefinitionId: z.uuid(),
    calculationMethodology: z.string().trim().min(3).max(4000),
    numeratorDefinition: z.string().trim().max(2000).nullable().optional(),
    denominatorDefinition: z.string().trim().max(2000).nullable().optional(),
    applicablePopulation: z.string().trim().max(1000).nullable().optional(),
    approvedExclusions: z.string().trim().max(2000).nullable().optional(),
    dataSources: z.array(indicatorDataSourceSpecSchema).max(20).default([]),
    evidenceRequirements: z.array(indicatorEvidenceRequirementSchema).max(20).default([]),
    effectiveFrom: isoDateStringSchema,
    effectiveTo: isoDateStringSchema.nullable().optional(),
    status: z.enum(INDICATOR_VERSION_STATUSES).default('draft'),
    supersedePriorApproved: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
  });
export type CreateIndicatorVersionInput = z.infer<typeof createIndicatorVersionInputSchema>;

export const configureIndicatorBaselineInputSchema = z
  .object({
    indicatorDefinitionId: z.uuid(),
    financialYearEnd: z.number().int().min(2001).max(2100),
    baselineValue: signedDecimal4Schema.nullable().optional(),
    baselineText: z.string().trim().max(1000).nullable().optional(),
    sourceReference: z.string().trim().min(2).max(240),
    auditStatus: z
      .enum(['unaudited', 'internally_reviewed', 'externally_audited', 'demonstration'])
      .default('demonstration'),
    isVerifiedBaseline: z.boolean().default(false),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (!data.baselineValue && !data.baselineText) {
      ctx.addIssue({
        code: 'custom',
        path: ['baselineValue'],
        message: 'Provide either a numeric baselineValue or a qualitative/milestone baselineText.',
      });
    }
  });
export type ConfigureIndicatorBaselineInput = z.infer<typeof configureIndicatorBaselineInputSchema>;

export const configureIndicatorTargetInputSchema = z
  .object({
    performancePlanVersionId: z.uuid(),
    indicatorVersionId: z.uuid(),
    periodType: z.enum(TARGET_PERIOD_TYPES),
    periodCode: z.string().trim().min(2).max(24),
    periodStart: isoDateStringSchema,
    periodEnd: isoDateStringSchema,
    targetValue: signedDecimal4Schema.nullable().optional(),
    thresholdMin: signedDecimal4Schema.nullable().optional(),
    thresholdMax: signedDecimal4Schema.nullable().optional(),
    targetText: z.string().trim().max(1000).nullable().optional(),
    budgetReference: z.string().trim().max(120).nullable().optional(),
    allocatedBudgetZar: nonNegZarSchema.nullable().optional(),
    isDemonstrationTarget: z.boolean().default(true),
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
    if (data.thresholdMin && data.thresholdMax) {
      if (new Decimal(data.thresholdMax).lt(new Decimal(data.thresholdMin))) {
        ctx.addIssue({
          code: 'custom',
          path: ['thresholdMax'],
          message: 'thresholdMax must be greater than or equal to thresholdMin.',
        });
      }
    }
    if (!data.targetValue && !data.targetText && !(data.thresholdMin && data.thresholdMax)) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetValue'],
        message:
          'Provide targetValue, a thresholdMin/thresholdMax range, or milestone/qualitative targetText.',
      });
    }
  });
export type ConfigureIndicatorTargetInput = z.infer<typeof configureIndicatorTargetInputSchema>;

export const scorecardIndicatorEntrySchema = z.object({
  indicatorDefinitionId: z.uuid(),
  groupName: z.string().trim().min(1).max(120),
  weightPct: z
    .string()
    .trim()
    .regex(PCT_WEIGHT_RE)
    .refine(
      (v) => {
        const d = new Decimal(v);
        return d.gte(0) && d.lte(100);
      },
      { error: 'Indicator weightPct must be between 0.00 and 100.00.' },
    )
    .nullable()
    .optional(),
  displayOrder: z.number().int().min(0).max(500).default(0),
});
export type ScorecardIndicatorEntry = z.infer<typeof scorecardIndicatorEntrySchema>;

export const upsertScorecardInputSchema = z
  .object({
    code: z.string().trim().min(2).max(80).regex(CODE_RE),
    name: z.string().trim().min(3).max(200),
    scorecardType: z.enum(SCORECARD_TYPES),
    performancePlanVersionId: z.uuid(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
    geoAreaId: z.uuid().nullable().optional(),
    strategicProgrammeId: z.uuid().nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    indicatorEntries: z.array(scorecardIndicatorEntrySchema).max(200).default([]),
    allowCompositeScore: z.boolean().default(false),
    compositeMethodologyRef: z.string().trim().max(240).nullable().optional(),
    isDemonstrationScorecard: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.allowCompositeScore && !data.compositeMethodologyRef) {
      ctx.addIssue({
        code: 'custom',
        path: ['compositeMethodologyRef'],
        message: 'Enabling composite scoring requires an approved compositeMethodologyRef (Phase 5 §15).',
      });
    }
    let weightSum = new Decimal(0);
    for (const entry of data.indicatorEntries) {
      if (entry.weightPct) {
        weightSum = weightSum.plus(new Decimal(entry.weightPct));
      }
    }
    if (weightSum.gt(100)) {
      ctx.addIssue({
        code: 'custom',
        path: ['indicatorEntries'],
        message: `Total scorecard indicator weights (${weightSum.toFixed(2)}%) cannot exceed 100.00%.`,
      });
    }
  });
export type UpsertScorecardInput = z.infer<typeof upsertScorecardInputSchema>;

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

export interface PerformancePlanVersionSnapshotPayload {
  planCode: string;
  planScope: PerformancePlanScopeCode;
  financialYearEnd: number;
  versionNumber: number;
  title: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  mayorApprovalRef: string | null;
  councilResolutionRef: string | null;
  isDemonstrationPlan: boolean;
}

export function computePerformancePlanVersionSha256(payload: PerformancePlanVersionSnapshotPayload): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalise(payload)), 'utf8')
    .digest('hex');
}

export interface IndicatorVersionSnapshotPayload {
  indicatorCode: string;
  versionNumber: number;
  measurementType: IndicatorMeasurementTypeCode;
  targetDirection: IndicatorTargetDirectionCode;
  calculationMethodology: string;
  numeratorDefinition: string | null;
  denominatorDefinition: string | null;
  applicablePopulation: string | null;
  approvedExclusions: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export function computeIndicatorVersionSha256(payload: IndicatorVersionSnapshotPayload): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalise(payload)), 'utf8')
    .digest('hex');
}

export function isPerformancePlanVersionEditable(status: StrategicPlanVersionStatusCode): boolean {
  return status === 'draft';
}
