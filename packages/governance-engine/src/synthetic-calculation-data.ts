import Decimal from 'decimal.js';

import {
  computeAdjustmentSha256,
  computeIndicatorResultSha256,
  computeMethodologySha256,
  executeDeclarativeCalculation,
  type CalculationFormulaKindCode,
  type CalculationSourceKindCode,
  type DeclarativeCalculationConfig,
  type PerformanceResultOutcomeCode,
  type PerformanceReviewDecisionCode,
  type PerformanceReviewStageCode,
  type PerformanceSubmissionStatusCode,
  type ResultSourceModeCode,
  type SourceDatasetVersionRef,
} from './calculation-engine.js';
import { buildSaFinancialYearReportingPeriods } from './sdbip-indicators.js';
import type { GovernanceMetroCode } from './synthetic-governance-data.js';

const SCALE_BY_METRO: Record<GovernanceMetroCode, number> = {
  BUF: 0.72,
  CPT: 1.85,
  EKU: 1.55,
  ETH: 1.68,
  JHB: 2.15,
  MAN: 0.65,
  NMA: 1.0,
  TSH: 1.48,
};

export interface SyntheticCalculationMethodologyFixture {
  indicatorCode: string;
  code: string;
  name: string;
  description: string;
  formulaKind: CalculationFormulaKindCode;
  sourceKind: CalculationSourceKindCode;
  config: DeclarativeCalculationConfig;
  methodologySha256: string;
  isActive: true;
  isSynthetic: true;
}

export interface SyntheticPerformanceReviewFixture {
  reviewStage: PerformanceReviewStageCode;
  decision: PerformanceReviewDecisionCode;
  reviewComment: string;
  reviewerSubject: string;
  reviewedAtIso: string;
  isSynthetic: true;
}

export interface SyntheticPerformanceAdjustmentFixture {
  adjustmentRef: string;
  originalValue: string | null;
  revisedValue: string | null;
  originalText: string | null;
  revisedText: string | null;
  originalOutcome: PerformanceResultOutcomeCode;
  revisedOutcome: PerformanceResultOutcomeCode;
  restatementReason: string;
  supportingEvidenceRef: string;
  requestedBy: string;
  requestedAtIso: string;
  approvedBy: string;
  approvedAtIso: string;
  adjustmentSha256: string;
  isSynthetic: true;
}

export interface SyntheticIndicatorResultSubmissionFixture {
  indicatorCode: string;
  methodologyCode: string | null;
  performancePlanCode: string;
  performancePlanVersionNumber: number;
  reportingPeriodCode: string;
  periodStart: string;
  periodEnd: string;
  executionRef: string;
  submissionRef: string;
  ownerOrgUnitCode: string;
  sourceMode: ResultSourceModeCode;
  numeratorValue: string | null;
  denominatorValue: string | null;
  exclusionCount: number;
  exclusionRefs: string[];
  sourceRecordRefs: string[];
  sourceDatasetVersions: SourceDatasetVersionRef[];
  computedValue: string | null;
  computedText: string | null;
  milestoneCompleted: boolean | null;
  isZeroDenominator: boolean;
  outcome: PerformanceResultOutcomeCode;
  varianceValue: string | null;
  dataQualityWarnings: string[];
  reproducibilitySha256: string;
  resultSha256: string;
  submissionStatus: PerformanceSubmissionStatusCode;
  isLocked: boolean;
  narrativeSummary: string;
  correctiveActionNote: string | null;
  submittedBy: string | null;
  submittedAtIso: string | null;
  reviewedBy: string | null;
  reviewedAtIso: string | null;
  approvedBy: string | null;
  approvedAtIso: string | null;
  reviews: SyntheticPerformanceReviewFixture[];
  adjustment: SyntheticPerformanceAdjustmentFixture | null;
  isDemonstrationResult: true;
  isSynthetic: true;
}

export interface SyntheticGovernanceSprint3Dataset {
  metroCode: GovernanceMetroCode;
  financialYearEnd: number;
  financialYearLabel: string;
  isSynthetic: true;
  isDemonstrationData: true;
  disclaimer: string;
  methodologies: SyntheticCalculationMethodologyFixture[];
  results: SyntheticIndicatorResultSubmissionFixture[];
}

function scaledZar(baseMillions: number, factor: number): string {
  return new Decimal(baseMillions)
    .mul(1_000_000)
    .mul(factor)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

/**
 * Generates deterministic, zero-PII Phase 5 Sprint 3 synthetic calculation methodologies,
 * executions, indicator results, performance submissions, review logs, and an authorised
 * restatement for all 8 South African metros (`AGENTS.md` C5, C7, C9).
 */
export function generateSyntheticGovernanceSprint3Dataset(
  metroCode: GovernanceMetroCode,
): SyntheticGovernanceSprint3Dataset {
  const f = SCALE_BY_METRO[metroCode];
  const fyEnd = 2027;
  const cal = buildSaFinancialYearReportingPeriods(fyEnd);
  const [q1, q2] = cal.quarters;
  if (!q1 || !q2) {
    throw new Error(`Expected SA municipal quarters for FY${String(fyEnd - 1)}/${String(fyEnd)}`);
  }
  const planCode = `SDBIP-${metroCode}-FY2026-27`;

  const rawMethodologies: Omit<SyntheticCalculationMethodologyFixture, 'methodologySha256'>[] = [
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      code: 'METH-WTR-SLA-01-V1',
      name: 'Declarative Water Burst SLA Percentage (M360 Service)',
      description:
        'Closed-grammar percentage of verified potable water burst work orders closed within target window.',
      formulaKind: 'percentage',
      sourceKind: 'm360_service',
      config: {
        metricKey: 'service_sla_compliance_pct',
        serviceCategoryFilter: 'water_burst',
        priorityFilter: null,
        departmentFilter: 'Water & Sanitation Services',
        sourceTableRef: 'tenant.canonical_service_request',
        excludeGracePeriodRecords: true,
        verifiedRecordsOnly: true,
        scaleDigits: 4,
      },
      isActive: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-WTR-DUR-02',
      code: 'METH-WTR-DUR-02-V1',
      name: 'Declarative Mean Time to Restore Water Interruptions (M360 Service)',
      description: 'Average elapsed calendar hours between reportedAt and verified resolvedAt.',
      formulaKind: 'average_duration',
      sourceKind: 'm360_service',
      config: {
        metricKey: 'service_mean_restoration_hours',
        serviceCategoryFilter: 'water_interruption',
        priorityFilter: 'high',
        departmentFilter: 'Water & Sanitation Services',
        sourceTableRef: 'tenant.canonical_work_order',
        excludeGracePeriodRecords: true,
        verifiedRecordsOnly: true,
        scaleDigits: 4,
      },
      isActive: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-CAP-BAND-03',
      code: 'METH-CAP-BAND-03-V1',
      name: 'Declarative Capital Budget Execution Band (M360 Research)',
      description:
        'Ratio of periodic actual capital expenditure to approved adjusted capital budget multiplied by 100.',
      formulaKind: 'percentage',
      sourceKind: 'm360_research',
      config: {
        metricKey: 'research_capex_execution_pct',
        serviceCategoryFilter: null,
        priorityFilter: null,
        departmentFilter: 'Electricity & Energy Directorate',
        sourceTableRef: 'reference_views.v_silver_capital_v2',
        excludeGracePeriodRecords: false,
        verifiedRecordsOnly: true,
        scaleDigits: 4,
      },
      isActive: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-REV-BILL-04',
      code: 'METH-REV-BILL-04-V1',
      name: 'Declarative Billing Completeness & Active Meter Coverage (M360 Revenue)',
      description: 'Percentage of active metered accounts passing automated billing & tariff validation.',
      formulaKind: 'percentage',
      sourceKind: 'm360_revenue',
      config: {
        metricKey: 'revenue_billing_completeness_pct',
        serviceCategoryFilter: null,
        priorityFilter: null,
        departmentFilter: 'Budget & Treasury Office',
        sourceTableRef: 'tenant.billing_record',
        excludeGracePeriodRecords: true,
        verifiedRecordsOnly: true,
        scaleDigits: 4,
      },
      isActive: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-REV-REC-05',
      code: 'METH-REV-REC-05-V1',
      name: 'Declarative Verified Revenue Recoveries ZAR (M360 Revenue)',
      description:
        'Exact ZAR sum of RevenueRecovery.actualRecoveredAmountZar where status = actual_recovery_confirmed (excludes exposure per C5).',
      formulaKind: 'financial_sum',
      sourceKind: 'm360_revenue',
      config: {
        metricKey: 'revenue_verified_recovery_zar',
        serviceCategoryFilter: null,
        priorityFilter: null,
        departmentFilter: 'Budget & Treasury Office',
        sourceTableRef: 'tenant.revenue_recovery',
        excludeGracePeriodRecords: false,
        verifiedRecordsOnly: true,
        scaleDigits: 2,
      },
      isActive: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-INT-DQ-08',
      code: 'METH-INT-DQ-08-V1',
      name: 'Declarative Cross-System Operational Reconciliation Ratio (M360 Connect)',
      description: 'Matched operational transactions divided by eligible transactions past grace window.',
      formulaKind: 'ratio',
      sourceKind: 'm360_connect',
      config: {
        metricKey: 'connect_reconciliation_ratio',
        serviceCategoryFilter: null,
        priorityFilter: null,
        departmentFilter: 'Corporate ICT & Integration Assurance',
        sourceTableRef: 'tenant.reconciliation_result',
        excludeGracePeriodRecords: true,
        verifiedRecordsOnly: true,
        scaleDigits: 4,
      },
      isActive: true,
      isSynthetic: true,
    },
  ];

  const methodologies: SyntheticCalculationMethodologyFixture[] = rawMethodologies.map((m) => ({
    ...m,
    methodologySha256: computeMethodologySha256({
      indicatorVersionId: `${metroCode}:${m.indicatorCode}:v1`,
      code: m.code,
      formulaKind: m.formulaKind,
      sourceKind: m.sourceKind,
      config: m.config,
    }),
  }));

  const methMap = new Map(methodologies.map((m) => [m.code, m]));
  const getMethSha = (code: string | null): string | null =>
    code ? (methMap.get(code)?.methodologySha256 ?? null) : null;

  // 1. KPI-WTR-SLA-01 Q1: Achieved, approved, locked, AND restated (preserving original 84.2500%)
  const wtrSlaDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'm360_service',
      datasetRef: 'tenant.canonical_service_request',
      versionTag: `SYNTH-SVC-${metroCode}-FY2027-Q1`,
      asOfTimestamp: '2026-10-05T08:00:00.000Z',
    },
  ];
  const wtrSlaCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-WTR-SLA-01:v1`,
    methodologySha256: getMethSha('METH-WTR-SLA-01-V1'),
    formulaKind: 'percentage',
    sourceKind: 'm360_service',
    targetDirection: 'higher_is_better',
    reportingPeriodCode: q1.periodCode,
    periodStart: q1.periodStart,
    periodEnd: q1.periodEnd,
    numeratorValue: '337',
    denominatorValue: '400',
    exclusionCount: 4,
    targetValue: '80.0000',
    sourceDatasetVersions: wtrSlaDatasets,
  });
  const wtrSlaAdjSha = computeAdjustmentSha256({
    indicatorResultId: `${metroCode}:KPI-WTR-SLA-01:Q1`,
    submissionId: `SUB-${metroCode}-WTR-SLA-Q1`,
    originalValue: wtrSlaCalc.computedValue,
    revisedValue: '83.5000',
    originalText: null,
    revisedText: null,
    originalOutcome: wtrSlaCalc.outcome,
    revisedOutcome: 'achieved',
    restatementReason:
      'Internal audit sample identified 3 duplicate burst close-out timestamps excluded after Q1 sign-off (synthetic demonstration restatement).',
    supportingEvidenceRef: `SYNTH-IA-MEMO-${metroCode}-2026-Q1`,
    requestedBy: 'seed-pms-officer',
    approvedBy: 'seed-governance-approver',
  });

  // 2. KPI-WTR-DUR-02 Annual: lower_is_better achieved (19.5000h <= 24.0000h), locked
  const wtrDurDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'm360_service',
      datasetRef: 'tenant.canonical_work_order',
      versionTag: `SYNTH-WO-${metroCode}-FY2027`,
      asOfTimestamp: '2026-12-10T09:00:00.000Z',
    },
  ];
  const wtrDurCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-WTR-DUR-02:v1`,
    methodologySha256: getMethSha('METH-WTR-DUR-02-V1'),
    formulaKind: 'average_duration',
    sourceKind: 'm360_service',
    targetDirection: 'lower_is_better',
    reportingPeriodCode: cal.annual.periodCode,
    periodStart: cal.annual.periodStart,
    periodEnd: cal.annual.periodEnd,
    numeratorValue: '3900.0000',
    denominatorValue: '200',
    targetValue: '24.0000',
    sourceDatasetVersions: wtrDurDatasets,
  });

  // 3. KPI-CAP-BAND-03 Annual: threshold_range [90, 100] -> 86.4000% not_achieved, submitted
  const capDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'm360_research',
      datasetRef: 'reference_views.v_silver_capital_v2',
      versionTag: `SYNTH-TREASURY-${metroCode}-FY2027`,
      asOfTimestamp: '2026-12-10T09:00:00.000Z',
    },
  ];
  const capCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-CAP-BAND-03:v1`,
    methodologySha256: getMethSha('METH-CAP-BAND-03-V1'),
    formulaKind: 'percentage',
    sourceKind: 'm360_research',
    targetDirection: 'threshold_range',
    reportingPeriodCode: cal.annual.periodCode,
    periodStart: cal.annual.periodStart,
    periodEnd: cal.annual.periodEnd,
    numeratorValue: scaledZar(155.52, f),
    denominatorValue: scaledZar(180, f),
    targetValue: '95.0000',
    thresholdMin: '90.0000',
    thresholdMax: '100.0000',
    sourceDatasetVersions: capDatasets,
  });

  // 4. KPI-REV-BILL-04 Annual: ZERO-DENOMINATOR GUARD (0 -> not_applicable, null value!)
  const zeroDenDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'm360_revenue',
      datasetRef: 'tenant.billing_record',
      versionTag: `SYNTH-REV-ZERO-${metroCode}-FY2027`,
      asOfTimestamp: '2026-12-10T09:00:00.000Z',
    },
  ];
  const zeroDenCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-REV-BILL-04:v1`,
    methodologySha256: getMethSha('METH-REV-BILL-04-V1'),
    formulaKind: 'percentage',
    sourceKind: 'm360_revenue',
    targetDirection: 'higher_is_better',
    reportingPeriodCode: cal.annual.periodCode,
    periodStart: cal.annual.periodStart,
    periodEnd: cal.annual.periodEnd,
    numeratorValue: '0',
    denominatorValue: '0',
    targetValue: '94.0000',
    sourceDatasetVersions: zeroDenDatasets,
  });

  // 5. KPI-REV-REC-05 Annual: financial_sum exact ZAR verified recovery (excludes unverified exposure per C5)
  const revRecTarget = scaledZar(25, f);
  const revRecActual = scaledZar(27.45, f);
  const revRecDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'm360_revenue',
      datasetRef: 'tenant.revenue_recovery',
      versionTag: `SYNTH-REV-REC-${metroCode}-FY2027`,
      asOfTimestamp: '2026-12-10T09:00:00.000Z',
    },
  ];
  const revRecCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-REV-REC-05:v1`,
    methodologySha256: getMethSha('METH-REV-REC-05-V1'),
    formulaKind: 'financial_sum',
    sourceKind: 'm360_revenue',
    targetDirection: 'higher_is_better',
    reportingPeriodCode: cal.annual.periodCode,
    periodStart: cal.annual.periodStart,
    periodEnd: cal.annual.periodEnd,
    numeratorValue: revRecActual,
    targetValue: revRecTarget,
    sourceDatasetVersions: revRecDatasets,
  });

  // 6. KPI-IND-CNT-06 Annual: MISSING-DATA GUARD (null -> insufficient_data, NEVER coerced to 0!)
  const indMissingDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'authorised_import',
      datasetRef: 'authorised_indigent_register_import',
      versionTag: `SYNTH-IND-PENDING-${metroCode}-FY2027`,
      asOfTimestamp: '2026-12-10T09:00:00.000Z',
    },
  ];
  const indMissingCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-IND-CNT-06:v1`,
    methodologySha256: null,
    formulaKind: 'cumulative_sum',
    sourceKind: 'authorised_import',
    targetDirection: 'higher_is_better',
    reportingPeriodCode: cal.annual.periodCode,
    periodStart: cal.annual.periodStart,
    periodEnd: cal.annual.periodEnd,
    numeratorValue: null,
    targetValue: String(Math.round(14000 * f)),
    sourceDatasetVersions: indMissingDatasets,
  });

  // 7. KPI-GOV-MIL-07 Q2: milestone_binary achieved, evidence_review
  const milDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'manual_submission',
      datasetRef: 'm360_governance_poe_submission',
      versionTag: `SYNTH-POE-${metroCode}-FY2027-Q2`,
      asOfTimestamp: '2026-12-12T10:00:00.000Z',
    },
  ];
  const milCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-GOV-MIL-07:v1`,
    methodologySha256: null,
    formulaKind: 'milestone_binary',
    sourceKind: 'manual_submission',
    targetDirection: 'milestone',
    reportingPeriodCode: q2.periodCode,
    periodStart: q2.periodStart,
    periodEnd: q2.periodEnd,
    milestoneCompleted: true,
    narrativeText: 'Mid-year performance assessment & evidence index compiled for oversight review (Demo).',
    sourceDatasetVersions: milDatasets,
  });

  // 8. KPI-INT-DQ-08 Annual: ratio achieved (0.9680 >= 0.9600), returned_for_correction to demo review trail
  const reconDatasets: SourceDatasetVersionRef[] = [
    {
      sourceKind: 'm360_connect',
      datasetRef: 'tenant.reconciliation_result',
      versionTag: `SYNTH-CONN-${metroCode}-FY2027`,
      asOfTimestamp: '2026-12-12T10:00:00.000Z',
    },
  ];
  const reconCalc = executeDeclarativeCalculation({
    indicatorVersionId: `${metroCode}:KPI-INT-DQ-08:v1`,
    methodologySha256: getMethSha('METH-INT-DQ-08-V1'),
    formulaKind: 'ratio',
    sourceKind: 'm360_connect',
    targetDirection: 'higher_is_better',
    reportingPeriodCode: cal.annual.periodCode,
    periodStart: cal.annual.periodStart,
    periodEnd: cal.annual.periodEnd,
    numeratorValue: '968',
    denominatorValue: '1000',
    targetValue: '0.9600',
    sourceDatasetVersions: reconDatasets,
  });

  const makeResultSha = (
    indCode: string,
    periodCode: string,
    sourceMode: ResultSourceModeCode,
    val: string | null,
    text: string | null,
    msDone: boolean | null,
    outcome: PerformanceResultOutcomeCode,
    isZeroDen: boolean,
    execSha: string,
  ): string =>
    computeIndicatorResultSha256({
      performancePlanVersionId: `${planCode}:v1`,
      indicatorVersionId: `${metroCode}:${indCode}:v1`,
      reportingPeriodCode: periodCode,
      sourceMode,
      resultValue: val,
      resultText: text,
      milestoneCompleted: msDone,
      outcome,
      isZeroDenominator: isZeroDen,
      executionSha256: execSha,
    });

  const results: SyntheticIndicatorResultSubmissionFixture[] = [
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      methodologyCode: 'METH-WTR-SLA-01-V1',
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: q1.periodCode,
      periodStart: q1.periodStart,
      periodEnd: q1.periodEnd,
      executionRef: `CALC-${metroCode}-WTR-SLA-Q1`,
      submissionRef: `SUB-${metroCode}-WTR-SLA-Q1`,
      ownerOrgUnitCode: 'WATER-ENT',
      sourceMode: 'automated_calculation',
      numeratorValue: wtrSlaCalc.numeratorValue,
      denominatorValue: wtrSlaCalc.denominatorValue,
      exclusionCount: 4,
      exclusionRefs: [`SYNTH-EXCL-${metroCode}-001`, `SYNTH-EXCL-${metroCode}-002`],
      sourceRecordRefs: [`SYNTH-SR-${metroCode}-1001`, `SYNTH-SR-${metroCode}-1002`],
      sourceDatasetVersions: wtrSlaDatasets,
      computedValue: wtrSlaCalc.computedValue,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: wtrSlaCalc.isZeroDenominator,
      outcome: wtrSlaCalc.outcome,
      varianceValue: wtrSlaCalc.varianceValue,
      dataQualityWarnings: wtrSlaCalc.dataQualityWarnings,
      reproducibilitySha256: wtrSlaCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-WTR-SLA-01',
        q1.periodCode,
        'automated_calculation',
        wtrSlaCalc.computedValue,
        null,
        null,
        wtrSlaCalc.outcome,
        false,
        wtrSlaCalc.reproducibilitySha256,
      ),
      submissionStatus: 'restated',
      isLocked: true,
      narrativeSummary:
        'Q1 water burst SLA calculated from M360 Service operational records, independently approved, and subsequently restated with audit memo.',
      correctiveActionNote: null,
      submittedBy: 'seed-pms-officer',
      submittedAtIso: '2026-10-06T09:00:00.000Z',
      reviewedBy: 'seed-pms-reviewer',
      reviewedAtIso: '2026-10-08T11:30:00.000Z',
      approvedBy: 'seed-governance-approver',
      approvedAtIso: '2026-10-10T14:00:00.000Z',
      reviews: [
        {
          reviewStage: 'departmental_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Departmental water directorate confirmed Q1 burst dispatch counts.',
          reviewerSubject: 'seed-dept-reviewer',
          reviewedAtIso: '2026-10-07T10:00:00.000Z',
          isSynthetic: true,
        },
        {
          reviewStage: 'evidence_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Work order closure logs sampled and verified against SLA rules.',
          reviewerSubject: 'seed-pms-reviewer',
          reviewedAtIso: '2026-10-08T11:30:00.000Z',
          isSynthetic: true,
        },
      ],
      adjustment: {
        adjustmentRef: `ADJ-${metroCode}-WTR-SLA-Q1-01`,
        originalValue: wtrSlaCalc.computedValue,
        revisedValue: '83.5000',
        originalText: null,
        revisedText: null,
        originalOutcome: wtrSlaCalc.outcome,
        revisedOutcome: 'achieved',
        restatementReason:
          'Internal audit sample identified 3 duplicate burst close-out timestamps excluded after Q1 sign-off (synthetic demonstration restatement).',
        supportingEvidenceRef: `SYNTH-IA-MEMO-${metroCode}-2026-Q1`,
        requestedBy: 'seed-pms-officer',
        requestedAtIso: '2026-10-18T09:00:00.000Z',
        approvedBy: 'seed-governance-approver',
        approvedAtIso: '2026-10-19T15:00:00.000Z',
        adjustmentSha256: wtrSlaAdjSha,
        isSynthetic: true,
      },
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-WTR-DUR-02',
      methodologyCode: 'METH-WTR-DUR-02-V1',
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      executionRef: `CALC-${metroCode}-WTR-DUR-ANN`,
      submissionRef: `SUB-${metroCode}-WTR-DUR-ANN`,
      ownerOrgUnitCode: 'WATER-ENT',
      sourceMode: 'automated_calculation',
      numeratorValue: wtrDurCalc.numeratorValue,
      denominatorValue: wtrDurCalc.denominatorValue,
      exclusionCount: 0,
      exclusionRefs: [],
      sourceRecordRefs: [`SYNTH-WO-${metroCode}-2001`],
      sourceDatasetVersions: wtrDurDatasets,
      computedValue: wtrDurCalc.computedValue,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: false,
      outcome: wtrDurCalc.outcome,
      varianceValue: wtrDurCalc.varianceValue,
      dataQualityWarnings: wtrDurCalc.dataQualityWarnings,
      reproducibilitySha256: wtrDurCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-WTR-DUR-02',
        cal.annual.periodCode,
        'automated_calculation',
        wtrDurCalc.computedValue,
        null,
        null,
        wtrDurCalc.outcome,
        false,
        wtrDurCalc.reproducibilitySha256,
      ),
      submissionStatus: 'locked',
      isLocked: true,
      narrativeSummary:
        'Mean restoration duration (19.5000h) meets lower-is-better ceiling (24.0000h) and is locked.',
      correctiveActionNote: null,
      submittedBy: 'seed-pms-officer',
      submittedAtIso: '2026-12-10T10:00:00.000Z',
      reviewedBy: 'seed-pms-reviewer',
      reviewedAtIso: '2026-12-11T10:00:00.000Z',
      approvedBy: 'seed-governance-approver',
      approvedAtIso: '2026-12-12T10:00:00.000Z',
      reviews: [
        {
          reviewStage: 'departmental_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Dispatch restoration timestamps reconciled with field completion logs.',
          reviewerSubject: 'seed-pms-reviewer',
          reviewedAtIso: '2026-12-11T10:00:00.000Z',
          isSynthetic: true,
        },
      ],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-CAP-BAND-03',
      methodologyCode: 'METH-CAP-BAND-03-V1',
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      executionRef: `CALC-${metroCode}-CAP-BAND-ANN`,
      submissionRef: `SUB-${metroCode}-CAP-BAND-ANN`,
      ownerOrgUnitCode: 'INFRA-DIR',
      sourceMode: 'automated_calculation',
      numeratorValue: capCalc.numeratorValue,
      denominatorValue: capCalc.denominatorValue,
      exclusionCount: 0,
      exclusionRefs: [],
      sourceRecordRefs: [`SYNTH-S71-${metroCode}-CAPEX`],
      sourceDatasetVersions: capDatasets,
      computedValue: capCalc.computedValue,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: false,
      outcome: capCalc.outcome,
      varianceValue: capCalc.varianceValue,
      dataQualityWarnings: capCalc.dataQualityWarnings,
      reproducibilitySha256: capCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-CAP-BAND-03',
        cal.annual.periodCode,
        'automated_calculation',
        capCalc.computedValue,
        null,
        null,
        capCalc.outcome,
        false,
        capCalc.reproducibilitySha256,
      ),
      submissionStatus: 'submitted',
      isLocked: false,
      narrativeSummary:
        'Capital execution (86.4000%) sits below approved [90%, 100%] band due to substation switchgear lead times.',
      correctiveActionNote:
        'Accelerated contractor milestone schedule tabled for mid-year adjustment review (synthetic demo note).',
      submittedBy: 'seed-pms-officer',
      submittedAtIso: '2026-12-11T09:00:00.000Z',
      reviewedBy: null,
      reviewedAtIso: null,
      approvedBy: null,
      approvedAtIso: null,
      reviews: [],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-REV-BILL-04',
      methodologyCode: 'METH-REV-BILL-04-V1',
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      executionRef: `CALC-${metroCode}-REV-BILL-ANN`,
      submissionRef: `SUB-${metroCode}-REV-BILL-ANN`,
      ownerOrgUnitCode: 'FIN-DEPT',
      sourceMode: 'automated_calculation',
      numeratorValue: zeroDenCalc.numeratorValue,
      denominatorValue: zeroDenCalc.denominatorValue,
      exclusionCount: 0,
      exclusionRefs: [],
      sourceRecordRefs: [],
      sourceDatasetVersions: zeroDenDatasets,
      computedValue: null,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: true,
      outcome: 'not_applicable',
      varianceValue: null,
      dataQualityWarnings: zeroDenCalc.dataQualityWarnings,
      reproducibilitySha256: zeroDenCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-REV-BILL-04',
        cal.annual.periodCode,
        'automated_calculation',
        null,
        null,
        null,
        'not_applicable',
        true,
        zeroDenCalc.reproducibilitySha256,
      ),
      submissionStatus: 'calculated',
      isLocked: false,
      narrativeSummary:
        'Zero-denominator guard demonstration: zero active metered accounts in selected test cut yields not_applicable (never 0% or 100%).',
      correctiveActionNote: null,
      submittedBy: null,
      submittedAtIso: null,
      reviewedBy: null,
      reviewedAtIso: null,
      approvedBy: null,
      approvedAtIso: null,
      reviews: [],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-REV-REC-05',
      methodologyCode: 'METH-REV-REC-05-V1',
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      executionRef: `CALC-${metroCode}-REV-REC-ANN`,
      submissionRef: `SUB-${metroCode}-REV-REC-ANN`,
      ownerOrgUnitCode: 'FIN-DEPT',
      sourceMode: 'automated_calculation',
      numeratorValue: revRecCalc.numeratorValue,
      denominatorValue: null,
      exclusionCount: 0,
      exclusionRefs: [],
      sourceRecordRefs: [`SYNTH-REV-REC-${metroCode}-01`],
      sourceDatasetVersions: revRecDatasets,
      computedValue: revRecCalc.computedValue,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: false,
      outcome: revRecCalc.outcome,
      varianceValue: revRecCalc.varianceValue,
      dataQualityWarnings: revRecCalc.dataQualityWarnings,
      reproducibilitySha256: revRecCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-REV-REC-05',
        cal.annual.periodCode,
        'automated_calculation',
        revRecCalc.computedValue,
        null,
        null,
        revRecCalc.outcome,
        false,
        revRecCalc.reproducibilitySha256,
      ),
      submissionStatus: 'departmental_review',
      isLocked: false,
      narrativeSummary:
        'Verified ZAR revenue recoveries exceed annual target (unverified exposure strictly excluded per AGENTS.md C5).',
      correctiveActionNote: null,
      submittedBy: 'seed-pms-officer',
      submittedAtIso: '2026-12-11T11:00:00.000Z',
      reviewedBy: 'seed-dept-reviewer',
      reviewedAtIso: '2026-12-12T08:00:00.000Z',
      approvedBy: null,
      approvedAtIso: null,
      reviews: [
        {
          reviewStage: 'departmental_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Confirmed ERP journal totals match verified recovery ledger.',
          reviewerSubject: 'seed-dept-reviewer',
          reviewedAtIso: '2026-12-12T08:00:00.000Z',
          isSynthetic: true,
        },
      ],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-IND-CNT-06',
      methodologyCode: null,
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      executionRef: `CALC-${metroCode}-IND-CNT-ANN`,
      submissionRef: `SUB-${metroCode}-IND-CNT-ANN`,
      ownerOrgUnitCode: 'REV-BU',
      sourceMode: 'authorised_import',
      numeratorValue: null,
      denominatorValue: null,
      exclusionCount: 0,
      exclusionRefs: [],
      sourceRecordRefs: [],
      sourceDatasetVersions: indMissingDatasets,
      computedValue: null,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: false,
      outcome: 'insufficient_data',
      varianceValue: null,
      dataQualityWarnings: indMissingCalc.dataQualityWarnings,
      reproducibilitySha256: indMissingCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-IND-CNT-06',
        cal.annual.periodCode,
        'authorised_import',
        null,
        null,
        null,
        'insufficient_data',
        false,
        indMissingCalc.reproducibilitySha256,
      ),
      submissionStatus: 'calculated',
      isLocked: false,
      narrativeSummary:
        'Missing-data guard demonstration: awaiting authorised aggregated indigent register import — recorded as insufficient_data, never zero.',
      correctiveActionNote: 'Awaiting anonymised aggregated indigent register batch import.',
      submittedBy: null,
      submittedAtIso: null,
      reviewedBy: null,
      reviewedAtIso: null,
      approvedBy: null,
      approvedAtIso: null,
      reviews: [],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-GOV-MIL-07',
      methodologyCode: null,
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: q2.periodCode,
      periodStart: q2.periodStart,
      periodEnd: q2.periodEnd,
      executionRef: `CALC-${metroCode}-GOV-MIL-Q2`,
      submissionRef: `SUB-${metroCode}-GOV-MIL-Q2`,
      ownerOrgUnitCode: 'FIN-DEPT',
      sourceMode: 'manual_submission',
      numeratorValue: null,
      denominatorValue: null,
      exclusionCount: 0,
      exclusionRefs: [],
      sourceRecordRefs: [`SYNTH-POE-${metroCode}-Q2`],
      sourceDatasetVersions: milDatasets,
      computedValue: milCalc.computedValue,
      computedText: milCalc.computedText,
      milestoneCompleted: true,
      isZeroDenominator: false,
      outcome: milCalc.outcome,
      varianceValue: null,
      dataQualityWarnings: [],
      reproducibilitySha256: milCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-GOV-MIL-07',
        q2.periodCode,
        'manual_submission',
        milCalc.computedValue,
        milCalc.computedText,
        true,
        milCalc.outcome,
        false,
        milCalc.reproducibilitySha256,
      ),
      submissionStatus: 'evidence_review',
      isLocked: false,
      narrativeSummary:
        'Mid-year performance assessment milestone completed and forwarded to independent evidence review.',
      correctiveActionNote: null,
      submittedBy: 'seed-pms-officer',
      submittedAtIso: '2026-12-12T10:30:00.000Z',
      reviewedBy: 'seed-pms-reviewer',
      reviewedAtIso: '2026-12-13T09:00:00.000Z',
      approvedBy: null,
      approvedAtIso: null,
      reviews: [
        {
          reviewStage: 'departmental_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Draft mid-year narrative signed off by Office of the Municipal Manager.',
          reviewerSubject: 'seed-dept-reviewer',
          reviewedAtIso: '2026-12-12T14:00:00.000Z',
          isSynthetic: true,
        },
        {
          reviewStage: 'evidence_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Evidence index verified; ready for independent approval.',
          reviewerSubject: 'seed-pms-reviewer',
          reviewedAtIso: '2026-12-13T09:00:00.000Z',
          isSynthetic: true,
        },
      ],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-INT-DQ-08',
      methodologyCode: 'METH-INT-DQ-08-V1',
      performancePlanCode: planCode,
      performancePlanVersionNumber: 1,
      reportingPeriodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      executionRef: `CALC-${metroCode}-INT-DQ-ANN`,
      submissionRef: `SUB-${metroCode}-INT-DQ-ANN`,
      ownerOrgUnitCode: 'INFRA-DIR',
      sourceMode: 'automated_calculation',
      numeratorValue: reconCalc.numeratorValue,
      denominatorValue: reconCalc.denominatorValue,
      exclusionCount: 12,
      exclusionRefs: [`SYNTH-GRACE-${metroCode}-01`],
      sourceRecordRefs: [`SYNTH-RECON-RUN-${metroCode}-01`],
      sourceDatasetVersions: reconDatasets,
      computedValue: reconCalc.computedValue,
      computedText: null,
      milestoneCompleted: null,
      isZeroDenominator: false,
      outcome: reconCalc.outcome,
      varianceValue: reconCalc.varianceValue,
      dataQualityWarnings: reconCalc.dataQualityWarnings,
      reproducibilitySha256: reconCalc.reproducibilitySha256,
      resultSha256: makeResultSha(
        'KPI-INT-DQ-08',
        cal.annual.periodCode,
        'automated_calculation',
        reconCalc.computedValue,
        null,
        null,
        reconCalc.outcome,
        false,
        reconCalc.reproducibilitySha256,
      ),
      submissionStatus: 'returned_for_correction',
      isLocked: false,
      narrativeSummary:
        'Cross-system reconciliation ratio (0.9680) calculated from M360 Connect; returned by reviewer to attach sync-grace exclusion schedule.',
      correctiveActionNote: 'Attach formal reconciliation run summary showing 12 grace-window exclusions.',
      submittedBy: 'seed-pms-officer',
      submittedAtIso: '2026-12-12T11:00:00.000Z',
      reviewedBy: 'seed-pms-reviewer',
      reviewedAtIso: '2026-12-13T11:00:00.000Z',
      approvedBy: null,
      approvedAtIso: null,
      reviews: [
        {
          reviewStage: 'departmental_review',
          decision: 'returned_for_correction',
          reviewComment: 'Please attach the formal 12-record grace-window exclusion listing before approval.',
          reviewerSubject: 'seed-pms-reviewer',
          reviewedAtIso: '2026-12-13T11:00:00.000Z',
          isSynthetic: true,
        },
      ],
      adjustment: null,
      isDemonstrationResult: true,
      isSynthetic: true,
    },
  ];

  return {
    metroCode,
    financialYearEnd: fyEnd,
    financialYearLabel: cal.label,
    isSynthetic: true,
    isDemonstrationData: true,
    disclaimer:
      'Synthetic Phase 5 Sprint 3 demonstration calculation methodologies, results, approvals, and restatements only (AGENTS.md C5, C7, C9, C10).',
    methodologies,
    results,
  };
}
