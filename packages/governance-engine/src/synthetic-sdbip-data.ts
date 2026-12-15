import Decimal from 'decimal.js';

import {
  buildSaFinancialYearReportingPeriods,
  computeIndicatorVersionSha256,
  computePerformancePlanVersionSha256,
  type IndicatorAggregationMethodCode,
  type IndicatorDataSourceSpec,
  type IndicatorEvidenceRequirement,
  type IndicatorMeasurementTypeCode,
  type IndicatorReportingFrequencyCode,
  type IndicatorTargetDirectionCode,
  type PerformancePlanScopeCode,
  type ScorecardTypeCode,
  type TargetPeriodTypeCode,
} from './sdbip-indicators.js';
import type { GovernanceMetroCode } from './synthetic-governance-data.js';
import type { StrategicPlanVersionStatusCode } from './types.js';

const BUDGET_SCALE_BY_METRO: Record<GovernanceMetroCode, number> = {
  BUF: 0.72,
  CPT: 1.85,
  EKU: 1.55,
  ETH: 1.68,
  JHB: 2.15,
  MAN: 0.65,
  NMA: 1.0,
  TSH: 1.48,
};

export interface SyntheticIndicatorTargetFixture {
  indicatorCode: string;
  periodType: TargetPeriodTypeCode;
  periodCode: string;
  periodStart: string;
  periodEnd: string;
  targetValue: string | null;
  thresholdMin: string | null;
  thresholdMax: string | null;
  targetText: string | null;
  budgetReference: string | null;
  allocatedBudgetZar: string | null;
  isDemonstrationTarget: true;
  isSynthetic: true;
}

export interface SyntheticIndicatorFixture {
  code: string;
  name: string;
  description: string;
  objectiveCode: string;
  kpaCode: string;
  ownerOrgUnitCode: string;
  responsibleDepartment: string;
  responsibleOfficialRef: string;
  reviewerOfficialRef: string;
  measurementType: IndicatorMeasurementTypeCode;
  targetDirection: IndicatorTargetDirectionCode;
  reportingFrequency: IndicatorReportingFrequencyCode;
  aggregationMethod: IndicatorAggregationMethodCode;
  unitOfMeasure: string;
  referenceFrameworkTag: string;
  calculationMethodology: string;
  numeratorDefinition: string | null;
  denominatorDefinition: string | null;
  applicablePopulation: string;
  approvedExclusions: string;
  dataSources: IndicatorDataSourceSpec[];
  evidenceRequirements: IndicatorEvidenceRequirement[];
  effectiveFrom: string;
  effectiveTo: string;
  versionSha256: string;
  baselineFinancialYearEnd: number;
  baselineValue: string | null;
  baselineText: string | null;
  baselineSourceRef: string;
  isDemonstrationIndicator: true;
  isSynthetic: true;
}

export interface SyntheticPerformancePlanVersionFixture {
  versionNumber: number;
  title: string;
  status: StrategicPlanVersionStatusCode;
  effectiveFrom: string;
  effectiveTo: string;
  mayorApprovalRef: string | null;
  councilResolutionRef: string | null;
  amendmentReason: string | null;
  submittedBy: string | null;
  approvedBy: string | null;
  snapshotSha256: string;
  isDemonstrationPlan: true;
  isSynthetic: true;
  targets: SyntheticIndicatorTargetFixture[];
}

export interface SyntheticPerformancePlanFixture {
  code: string;
  name: string;
  planScope: PerformancePlanScopeCode;
  financialYearEnd: number;
  strategicPlanCode: string;
  ownerOrgUnitCode: string;
  responsibleDepartment: string;
  description: string;
  isSynthetic: true;
  versions: SyntheticPerformancePlanVersionFixture[];
}

export interface SyntheticScorecardFixture {
  code: string;
  name: string;
  scorecardType: ScorecardTypeCode;
  performancePlanCode: string;
  performancePlanVersionNumber: number;
  ownerOrgUnitCode: string | null;
  description: string;
  entries: { indicatorCode: string; groupName: string; weightPct: string | null; displayOrder: number }[];
  allowCompositeScore: false;
  isDemonstrationScorecard: true;
  isSynthetic: true;
}

export interface SyntheticSdbipDataset {
  metroCode: GovernanceMetroCode;
  financialYearEnd: number;
  financialYearLabel: string;
  isSynthetic: true;
  isDemonstrationData: true;
  disclaimer: string;
  indicators: SyntheticIndicatorFixture[];
  plans: SyntheticPerformancePlanFixture[];
  scorecards: SyntheticScorecardFixture[];
}

function scaledZar(baseMillions: number, factor: number): string {
  return new Decimal(baseMillions)
    .mul(1_000_000)
    .mul(factor)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

/**
 * Generates a deterministic, zero-PII FY2026/27 synthetic SDBIP, versioned indicators (covering
 * higher-is-better, lower-is-better, threshold-range, milestone, count, percentage, ZAR, duration,
 * ratio, binary, cumulative, and point-in-time), quarterly/annual targets, baselines, and scorecards
 * for any of South Africa's 8 metropolitan municipalities (`isSynthetic: true`, `AGENTS.md` C7 & C9).
 */
export function generateSyntheticSdbipDataset(metroCode: GovernanceMetroCode): SyntheticSdbipDataset {
  const f = BUDGET_SCALE_BY_METRO[metroCode];
  const fyEnd = 2027;
  const cal = buildSaFinancialYearReportingPeriods(fyEnd);
  const [q1, q2, q3, q4] = cal.quarters;
  if (!q1 || !q2 || !q3 || !q4) {
    throw new Error(`Expected 4 SA municipal quarters for FY${String(fyEnd - 1)}/${String(fyEnd)}`);
  }

  const rawIndicators: Omit<SyntheticIndicatorFixture, 'versionSha256'>[] = [
    {
      code: 'KPI-WTR-SLA-01',
      name: 'Potable Water Burst Repairs Verified Within Target Window (%) (Demo)',
      description:
        'Percentage of logged water burst service requests resolved with verified completion evidence within demonstration SLA.',
      objectiveCode: 'OBJ-WATER-01',
      kpaCode: 'KPA-BSD',
      ownerOrgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Services',
      responsibleOfficialRef: `ROLE-EXEC-WATER-${metroCode}`,
      reviewerOfficialRef: `ROLE-PMS-REV-${metroCode}`,
      measurementType: 'percentage',
      targetDirection: 'higher_is_better',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'weighted_average',
      unitOfMeasure: '%',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-WTR',
      calculationMethodology:
        '(Verified burst repairs completed within target window / Total closed burst requests with valid timestamps) * 100. Returns not_applicable if denominator = 0.',
      numeratorDefinition:
        'Count of verified water burst work orders closed within active municipal service standard window.',
      denominatorDefinition:
        'Total closed water burst service requests in reporting period (excluding approved force-majeure pauses).',
      applicablePopulation: 'All municipal potable water reticulation burst incidents.',
      approvedExclusions: 'Bulk third-party water board outages outside municipal reticulation control.',
      dataSources: [
        {
          sourceName: 'M360 Service Delivery Canonical Requests',
          sourceType: 'm360_service',
          datasetOrTable: 'tenant.canonical_service_request',
        },
      ],
      evidenceRequirements: [
        {
          code: 'EV-WO-CLOSE',
          label: 'Verified work order completion log & timestamped sign-off',
          mandatory: true,
        },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: '76.5000',
      baselineText: null,
      baselineSourceRef: `SYNTH-APR-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-WTR-DUR-02',
      name: 'Mean Time to Restore Priority Water Interruptions (Hours) (Demo)',
      description:
        'Lower-is-better duration indicator measuring average elapsed hours from logged water interruption to verified restoration.',
      objectiveCode: 'OBJ-WATER-01',
      kpaCode: 'KPA-BSD',
      ownerOrgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Services',
      responsibleOfficialRef: `ROLE-EXEC-WATER-${metroCode}`,
      reviewerOfficialRef: `ROLE-PMS-REV-${metroCode}`,
      measurementType: 'duration',
      targetDirection: 'lower_is_better',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'average',
      unitOfMeasure: 'hours',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-WTR',
      calculationMethodology:
        'Mean elapsed calendar hours between reportedAt and verified resolvedAt across closed priority water requests.',
      numeratorDefinition: 'Sum of verified restoration hours across closed priority water requests.',
      denominatorDefinition: 'Count of closed priority water requests with verified completion timestamps.',
      applicablePopulation: 'Critical and high priority water supply interruptions.',
      approvedExclusions: 'Scheduled planned maintenance notices communicated 48h in advance.',
      dataSources: [
        {
          sourceName: 'M360 Service Work Order Ledger',
          sourceType: 'm360_service',
          datasetOrTable: 'tenant.canonical_work_order',
        },
      ],
      evidenceRequirements: [
        { code: 'EV-RESTORE-LOG', label: 'Field dispatch restoration timestamp log', mandatory: true },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: '29.4000',
      baselineText: null,
      baselineSourceRef: `SYNTH-APR-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-CAP-BAND-03',
      name: 'Capital Infrastructure Budget Expenditure Within Approved Band (%) (Demo)',
      description:
        'Threshold-range indicator verifying capital expenditure avoids both severe underspending and unauthorized overspending.',
      objectiveCode: 'OBJ-ELEC-02',
      kpaCode: 'KPA-BSD',
      ownerOrgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Electricity & Energy Directorate',
      responsibleOfficialRef: `ROLE-EXEC-ELEC-${metroCode}`,
      reviewerOfficialRef: `ROLE-CFO-OFFICE-${metroCode}`,
      measurementType: 'percentage',
      targetDirection: 'threshold_range',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'latest',
      unitOfMeasure: '%',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-CAPEX',
      calculationMethodology:
        '(Year-to-date actual capital expenditure / Approved adjusted capital budget) * 100 evaluated against [min, max] band.',
      numeratorDefinition: 'Cumulative YTD actual capital expenditure (ZAR) per authorised financial ledger.',
      denominatorDefinition: 'Approved adjusted annual capital budget (ZAR).',
      applicablePopulation: 'Trading services capital works portfolio.',
      approvedExclusions: 'Multi-year grant rollovers formally approved by National Treasury.',
      dataSources: [
        {
          sourceName: 'M360 Research Treasury Capital Facts',
          sourceType: 'm360_research',
          datasetOrTable: 'reference_views.v_silver_capital_v2',
        },
      ],
      evidenceRequirements: [
        {
          code: 'EV-S71-CAPEX',
          label: 'Authorised monthly s.71 capital expenditure ledger extract',
          mandatory: true,
        },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: '84.2000',
      baselineText: null,
      baselineSourceRef: `SYNTH-S71-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-REV-BILL-04',
      name: 'Verified Billing Completeness & Active Meter Coverage (%) (Demo)',
      description:
        'Percentage of active metered accounts reconciled without unbilled consumption or tariff mismatch indicators.',
      objectiveCode: 'OBJ-REV-03',
      kpaCode: 'KPA-MFV',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Budget & Treasury Office',
      responsibleOfficialRef: `ROLE-CFO-OFFICE-${metroCode}`,
      reviewerOfficialRef: `ROLE-PMS-REV-${metroCode}`,
      measurementType: 'point_in_time',
      targetDirection: 'higher_is_better',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'latest',
      unitOfMeasure: '%',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-REV',
      calculationMethodology:
        '(Active accounts with reconciled billing & valid tariff / Total active metered accounts) * 100.',
      numeratorDefinition: 'Active accounts passing automated M360 Revenue billing and tariff validation.',
      denominatorDefinition: 'Total active municipal customer accounts with linked utility meters.',
      applicablePopulation: 'All active municipal electricity and water customer accounts.',
      approvedExclusions: 'Newly commissioned accounts within initial 30-day billing cycle grace period.',
      dataSources: [
        {
          sourceName: 'M360 Revenue Billing Reconciliation',
          sourceType: 'm360_revenue',
          datasetOrTable: 'tenant.billing_record',
        },
      ],
      evidenceRequirements: [
        {
          code: 'EV-REV-RECON',
          label: 'Monthly billing-to-meter control total reconciliation report',
          mandatory: true,
        },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: '88.1000',
      baselineText: null,
      baselineSourceRef: `SYNTH-REV-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-REV-REC-05',
      name: 'Cumulative Verified Revenue Recovery Adjustments (ZAR) (Demo)',
      description:
        'Cumulative independently verified ZAR billing adjustments recovered (strictly separated from unverified exposure per C5).',
      objectiveCode: 'OBJ-REV-03',
      kpaCode: 'KPA-MFV',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Budget & Treasury Office',
      responsibleOfficialRef: `ROLE-CFO-OFFICE-${metroCode}`,
      reviewerOfficialRef: `ROLE-IA-LEAD-${metroCode}`,
      measurementType: 'financial_amount',
      targetDirection: 'higher_is_better',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'sum',
      unitOfMeasure: 'ZAR',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-REV',
      calculationMethodology:
        'Sum of RevenueRecovery.actualRecoveredAmountZar where status = verified (maker != checker).',
      numeratorDefinition: 'Sum of verified ERP-posted recovery journals.',
      denominatorDefinition: null,
      applicablePopulation: 'All independently verified municipal revenue recovery records.',
      approvedExclusions: 'Unverified estimated exposure balances (strictly excluded per AGENTS.md C5).',
      dataSources: [
        {
          sourceName: 'M360 Revenue Verified Recovery Ledger',
          sourceType: 'm360_revenue',
          datasetOrTable: 'tenant.revenue_recovery',
        },
      ],
      evidenceRequirements: [
        {
          code: 'EV-ERP-JRN',
          label: 'Authorised ERP adjustment journal & independent verification sign-off',
          mandatory: true,
        },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: scaledZar(18, f),
      baselineText: null,
      baselineSourceRef: `SYNTH-REV-REC-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-IND-CNT-06',
      name: 'Indigent Households Verified for Free Basic Services (Count) (Demo)',
      description:
        'Cumulative count of qualifying indigent households verified through approved renewal workflows.',
      objectiveCode: 'OBJ-IND-05',
      kpaCode: 'KPA-SIS',
      ownerOrgUnitCode: 'REV-BU',
      responsibleDepartment: 'Customer Care & Social Support',
      responsibleOfficialRef: `ROLE-INDIGENT-LEAD-${metroCode}`,
      reviewerOfficialRef: `ROLE-PMS-REV-${metroCode}`,
      measurementType: 'cumulative',
      targetDirection: 'higher_is_better',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'sum',
      unitOfMeasure: 'households',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-IND',
      calculationMethodology:
        'Cumulative count of indigent beneficiary households with verified active Free Basic Services status (authorised import / future M360 Indigent).',
      numeratorDefinition: 'Count of verified indigent household records in authorised register.',
      denominatorDefinition: null,
      applicablePopulation: 'All indigent applicants meeting municipality-adopted indigent policy criteria.',
      approvedExclusions: 'Duplicate or incomplete applications awaiting documentation.',
      dataSources: [
        {
          sourceName: 'Authorised Indigent Register Import (Phase 4C Pending)',
          sourceType: 'authorised_import',
        },
      ],
      evidenceRequirements: [
        {
          code: 'EV-IND-REG',
          label: 'Aggregated anonymised indigent verification summary (POPIA compliant)',
          mandatory: true,
        },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: String(Math.round(12500 * f)),
      baselineText: null,
      baselineSourceRef: `SYNTH-IND-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-GOV-MIL-07',
      name: 'Council-Approved Mid-Year Performance Assessment & PoE Pack (Milestone) (Demo)',
      description:
        'Milestone indicator verifying timely compilation of evidence-backed mid-year performance assessment.',
      objectiveCode: 'OBJ-GOV-04',
      kpaCode: 'KPA-GGP',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Office of the Municipal Manager — PMS & Audit',
      responsibleOfficialRef: `ROLE-PMS-HEAD-${metroCode}`,
      reviewerOfficialRef: `ROLE-IA-LEAD-${metroCode}`,
      measurementType: 'milestone',
      targetDirection: 'milestone',
      reportingFrequency: 'biannual',
      aggregationMethod: 'milestone',
      unitOfMeasure: 'milestone',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-GOV',
      calculationMethodology:
        'Binary milestone completion verified against signed evidence portfolio and governance review record.',
      numeratorDefinition: null,
      denominatorDefinition: null,
      applicablePopulation: 'Municipal mid-year and annual performance evidence packages.',
      approvedExclusions: 'None.',
      dataSources: [{ sourceName: 'M360 Governance Portfolio of Evidence', sourceType: 'manual_submission' }],
      evidenceRequirements: [
        {
          code: 'EV-POE-PACK',
          label: 'Signed mid-year performance assessment & evidence index',
          mandatory: true,
        },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: null,
      baselineText: 'FY2025/26 mid-year assessment compiled (synthetic demonstration baseline).',
      baselineSourceRef: `SYNTH-GOV-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
    {
      code: 'KPI-INT-DQ-08',
      name: 'Cross-System Operational Feed Reconciliation Ratio (Ratio) (Demo)',
      description:
        'Ratio of reconciled operational CRM-to-FSM records to total ingested Bronze transactions.',
      objectiveCode: 'OBJ-INT-06',
      kpaCode: 'KPA-ITD',
      ownerOrgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Corporate ICT & Integration Assurance',
      responsibleOfficialRef: `ROLE-CIO-OFFICE-${metroCode}`,
      reviewerOfficialRef: `ROLE-PMS-REV-${metroCode}`,
      measurementType: 'ratio',
      targetDirection: 'higher_is_better',
      reportingFrequency: 'quarterly',
      aggregationMethod: 'average',
      unitOfMeasure: 'ratio',
      referenceFrameworkTag: 'M360-DEMO-SDBIP-ICT',
      calculationMethodology:
        'Matched operational transactions / Total eligible transactions after sync grace period (0.0000–1.0000).',
      numeratorDefinition: 'Count of matched reconciliation results.',
      denominatorDefinition: 'Count of eligible reconciliation results past grace window.',
      applicablePopulation: 'All active read-only operational source system feeds.',
      approvedExclusions: 'Transactions still inside configured sync grace window.',
      dataSources: [
        {
          sourceName: 'M360 Connect Reconciliation Engine',
          sourceType: 'm360_operational',
          datasetOrTable: 'tenant.reconciliation_result',
        },
      ],
      evidenceRequirements: [
        { code: 'EV-RECON-RUN', label: 'Automated M360 Connect reconciliation run summary', mandatory: true },
      ],
      effectiveFrom: cal.annual.periodStart,
      effectiveTo: cal.annual.periodEnd,
      baselineFinancialYearEnd: 2026,
      baselineValue: '0.9100',
      baselineText: null,
      baselineSourceRef: `SYNTH-CONN-${metroCode}-FY2025-26`,
      isDemonstrationIndicator: true,
      isSynthetic: true,
    },
  ];

  const indicators: SyntheticIndicatorFixture[] = rawIndicators.map((ind) => ({
    ...ind,
    versionSha256: computeIndicatorVersionSha256({
      indicatorCode: ind.code,
      versionNumber: 1,
      measurementType: ind.measurementType,
      targetDirection: ind.targetDirection,
      calculationMethodology: ind.calculationMethodology,
      numeratorDefinition: ind.numeratorDefinition,
      denominatorDefinition: ind.denominatorDefinition,
      applicablePopulation: ind.applicablePopulation,
      approvedExclusions: ind.approvedExclusions,
      effectiveFrom: ind.effectiveFrom,
      effectiveTo: ind.effectiveTo,
    }),
  }));

  const targets: SyntheticIndicatorTargetFixture[] = [
    // KPI-WTR-SLA-01 (higher_is_better, quarterly + annual)
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      periodType: 'quarterly',
      periodCode: q1.periodCode,
      periodStart: q1.periodStart,
      periodEnd: q1.periodEnd,
      targetValue: '80.0000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      allocatedBudgetZar: scaledZar(30, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      periodType: 'quarterly',
      periodCode: q2.periodCode,
      periodStart: q2.periodStart,
      periodEnd: q2.periodEnd,
      targetValue: '82.5000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      allocatedBudgetZar: scaledZar(30, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      periodType: 'quarterly',
      periodCode: q3.periodCode,
      periodStart: q3.periodStart,
      periodEnd: q3.periodEnd,
      targetValue: '85.0000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      allocatedBudgetZar: scaledZar(30, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      periodType: 'quarterly',
      periodCode: q4.periodCode,
      periodStart: q4.periodStart,
      periodEnd: q4.periodEnd,
      targetValue: '88.0000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      allocatedBudgetZar: scaledZar(30, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    {
      indicatorCode: 'KPI-WTR-SLA-01',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: '85.0000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      allocatedBudgetZar: scaledZar(120, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-WTR-DUR-02 (lower_is_better)
    {
      indicatorCode: 'KPI-WTR-DUR-02',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: '24.0000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      allocatedBudgetZar: scaledZar(45, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-CAP-BAND-03 (threshold_range 90%..100%)
    {
      indicatorCode: 'KPI-CAP-BAND-03',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: '95.0000',
      thresholdMin: '90.0000',
      thresholdMax: '100.0000',
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-ELC-02`,
      allocatedBudgetZar: scaledZar(180, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-REV-BILL-04
    {
      indicatorCode: 'KPI-REV-BILL-04',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: '94.0000',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-FIN-03`,
      allocatedBudgetZar: scaledZar(40, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-REV-REC-05 (financial_amount ZAR)
    {
      indicatorCode: 'KPI-REV-REC-05',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: scaledZar(25, f),
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-FIN-03`,
      allocatedBudgetZar: scaledZar(15, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-IND-CNT-06 (cumulative count)
    {
      indicatorCode: 'KPI-IND-CNT-06',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: String(Math.round(14000 * f)),
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-SOC-04`,
      allocatedBudgetZar: scaledZar(95, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-GOV-MIL-07 (milestone)
    {
      indicatorCode: 'KPI-GOV-MIL-07',
      periodType: 'quarterly',
      periodCode: q2.periodCode,
      periodStart: q2.periodStart,
      periodEnd: q2.periodEnd,
      targetValue: null,
      thresholdMin: null,
      thresholdMax: null,
      targetText: 'Mid-year performance assessment & evidence portfolio reviewed (Demonstration Target).',
      budgetReference: `SYNTH-VOTE-${metroCode}-GOV-05`,
      allocatedBudgetZar: scaledZar(10, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
    // KPI-INT-DQ-08 (ratio)
    {
      indicatorCode: 'KPI-INT-DQ-08',
      periodType: 'annual',
      periodCode: cal.annual.periodCode,
      periodStart: cal.annual.periodStart,
      periodEnd: cal.annual.periodEnd,
      targetValue: '0.9600',
      thresholdMin: null,
      thresholdMax: null,
      targetText: null,
      budgetReference: `SYNTH-VOTE-${metroCode}-GOV-05`,
      allocatedBudgetZar: scaledZar(20, f),
      isDemonstrationTarget: true,
      isSynthetic: true,
    },
  ];

  const planCode = `SDBIP-${metroCode}-FY2026-27`;
  const v1Title = `Top-Layer Municipal SDBIP ${cal.label} (Approved Demo Baseline)`;
  const v1MayorRef = `SYNTH-MAYOR-SDBIP-${metroCode}-2026-06`;
  const v1CouncilRef = `SYNTH-COUNCIL-SDBIP-${metroCode}-2026-06`;
  const v1Sha = computePerformancePlanVersionSha256({
    planCode,
    planScope: 'municipal_sdbip',
    financialYearEnd: fyEnd,
    versionNumber: 1,
    title: v1Title,
    effectiveFrom: cal.annual.periodStart,
    effectiveTo: cal.annual.periodEnd,
    mayorApprovalRef: v1MayorRef,
    councilResolutionRef: v1CouncilRef,
    isDemonstrationPlan: true,
  });

  const v2Title = `Mid-Year Adjusted SDBIP ${cal.label} (Draft Review — Demo)`;
  const v2Sha = computePerformancePlanVersionSha256({
    planCode,
    planScope: 'municipal_sdbip',
    financialYearEnd: fyEnd,
    versionNumber: 2,
    title: v2Title,
    effectiveFrom: q3.periodStart,
    effectiveTo: cal.annual.periodEnd,
    mayorApprovalRef: null,
    councilResolutionRef: null,
    isDemonstrationPlan: true,
  });

  return {
    metroCode,
    financialYearEnd: fyEnd,
    financialYearLabel: cal.label,
    isSynthetic: true,
    isDemonstrationData: true,
    disclaimer:
      'Synthetic demonstration SDBIP targets and indicators only (AGENTS.md C7, C9, C10). Not official Circular 88 or municipal statutory SDBIP commitments.',
    indicators,
    plans: [
      {
        code: planCode,
        name: `Municipal SDBIP ${cal.label} (${metroCode} Demo)`,
        planScope: 'municipal_sdbip',
        financialYearEnd: fyEnd,
        strategicPlanCode: `IDP-${metroCode}-2023-2027`,
        ownerOrgUnitCode: 'FIN-DEPT',
        responsibleDepartment: 'Office of the Municipal Manager — PMS',
        description:
          'Synthetic top-layer annual Service Delivery and Budget Implementation Plan linking Sprint 1 IDP objectives to versioned quarterly/annual indicators.',
        isSynthetic: true,
        versions: [
          {
            versionNumber: 1,
            title: v1Title,
            status: 'approved',
            effectiveFrom: cal.annual.periodStart,
            effectiveTo: cal.annual.periodEnd,
            mayorApprovalRef: v1MayorRef,
            councilResolutionRef: v1CouncilRef,
            amendmentReason: null,
            submittedBy: 'seed-sdbip-maker',
            approvedBy: 'seed-sdbip-checker',
            snapshotSha256: v1Sha,
            isDemonstrationPlan: true,
            isSynthetic: true,
            targets,
          },
          {
            versionNumber: 2,
            title: v2Title,
            status: 'draft',
            effectiveFrom: q3.periodStart,
            effectiveTo: cal.annual.periodEnd,
            mayorApprovalRef: null,
            councilResolutionRef: null,
            amendmentReason: 'Synthetic mid-year adjustment budget SDBIP revision draft.',
            submittedBy: null,
            approvedBy: null,
            snapshotSha256: v2Sha,
            isDemonstrationPlan: true,
            isSynthetic: true,
            targets: targets.slice(0, 6),
          },
        ],
      },
    ],
    scorecards: [
      {
        code: `SC-${metroCode}-EXEC-2027`,
        name: `Executive Municipal Scorecard ${cal.label} (${metroCode} Demo)`,
        scorecardType: 'municipal_executive',
        performancePlanCode: planCode,
        performancePlanVersionNumber: 1,
        ownerOrgUnitCode: 'FIN-DEPT',
        description:
          'Top-layer executive oversight scorecard across basic services, revenue assurance, indigent support, and governance (no arbitrary composite score).',
        entries: indicators.map((ind, i) => ({
          indicatorCode: ind.code,
          groupName: ind.responsibleDepartment,
          weightPct: null,
          displayOrder: i + 1,
        })),
        allowCompositeScore: false,
        isDemonstrationScorecard: true,
        isSynthetic: true,
      },
      {
        code: `SC-${metroCode}-WTR-2027`,
        name: `Water & Sanitation Departmental Scorecard ${cal.label} (${metroCode} Demo)`,
        scorecardType: 'departmental',
        performancePlanCode: planCode,
        performancePlanVersionNumber: 1,
        ownerOrgUnitCode: 'WATER-ENT',
        description:
          'Departmental operational scorecard for potable water continuity and restoration duration.',
        entries: [
          {
            indicatorCode: 'KPI-WTR-SLA-01',
            groupName: 'Service Reliability',
            weightPct: '60.00',
            displayOrder: 1,
          },
          {
            indicatorCode: 'KPI-WTR-DUR-02',
            groupName: 'Response Efficiency',
            weightPct: '40.00',
            displayOrder: 2,
          },
        ],
        allowCompositeScore: false,
        isDemonstrationScorecard: true,
        isSynthetic: true,
      },
    ],
  };
}
