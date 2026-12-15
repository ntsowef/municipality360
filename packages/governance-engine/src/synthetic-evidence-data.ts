import { createHash } from 'node:crypto';

import {
  computeEvidenceReferenceSha256,
  computeEvidenceVerificationSha256,
  computeReportSnapshotSha256,
  reconcilePerformanceEvidence,
  type EvidenceCategoryCode,
  type EvidenceItemStatusCode,
  type EvidenceReferenceEntityTypeCode,
  type EvidenceVerificationStatusCode,
  type GovernanceReportSnapshotTypeCode,
  type PerformanceVerificationFinding,
  type PortfolioCompletenessStatusCode,
  type VerificationTierCode,
} from './evidence-verification.js';
import { buildSaFinancialYearReportingPeriods } from './sdbip-indicators.js';
import type { GovernanceMetroCode } from './synthetic-governance-data.js';

export interface SyntheticEvidenceReferenceFixture {
  targetEntityType: EvidenceReferenceEntityTypeCode;
  targetEntityId: string;
  sourceSystemCode: string;
  sourceRecordRef: string;
  reportingPeriodCode: string;
  notes: string;
  referenceSha256: string;
  isSynthetic: true;
}

export interface SyntheticEvidenceItemFixture {
  itemRef: string;
  category: EvidenceCategoryCode;
  title: string;
  description: string;
  sourceSystemCode: string;
  sourceRecordRef: string;
  reportingPeriodCode: string;
  checksumSha256: string;
  uploadedBy: string;
  verificationStatus: EvidenceItemStatusCode;
  verificationComment: string | null;
  verifiedBy: string | null;
  references: SyntheticEvidenceReferenceFixture[];
  isSynthetic: true;
}

export interface SyntheticEvidencePortfolioFixture {
  portfolioRef: string;
  indicatorCode: string;
  reportingPeriodCode: string;
  title: string;
  description: string;
  requiredCategories: EvidenceCategoryCode[];
  minimumItemCount: number;
  items: SyntheticEvidenceItemFixture[];
  verification: {
    verificationRef: string;
    verificationTier: VerificationTierCode;
    reportedValueOverride: string | null;
    approvedExclusionRef: string | null;
    reviewerNotes: string;
    verifiedBy: string;
    submittedByRef: string;
    expectedCompletenessStatus: PortfolioCompletenessStatusCode;
    expectedVerificationStatus: EvidenceVerificationStatusCode;
    expectedFindings: PerformanceVerificationFinding[];
    verificationSha256: string;
    raiseException: boolean;
  };
  isSynthetic: true;
}

export interface SyntheticReportSnapshotFixture {
  snapshotCode: string;
  snapshotType: GovernanceReportSnapshotTypeCode;
  title: string;
  performancePlanCode: string;
  reportingPeriodCode: string;
  financialYearEnd: number;
  versionNumber: number;
  generatedBy: string;
  approvedBy: string;
  approvalNotes: string;
  notes: string;
  payloadSummary: {
    metroCode: GovernanceMetroCode;
    totalIndicatorsEvaluated: number;
    completePortfolios: number;
    missingEvidencePortfolios: number;
    inadequateEvidencePortfolios: number;
    openVerificationFindingsCount: number;
    disclaimer: string;
  };
  sourceReferences: Array<{
    sourceSystemCode: string;
    recordRef: string;
    reportingPeriodCode: string;
  }>;
  payloadSha256: string;
  isDemonstrationSnapshot: true;
  isSynthetic: true;
}

export interface SyntheticGovernanceSprint4Dataset {
  metroCode: GovernanceMetroCode;
  financialYearEnd: number;
  financialYearLabel: string;
  isSynthetic: true;
  isDemonstrationData: true;
  disclaimer: string;
  portfolios: SyntheticEvidencePortfolioFixture[];
  reportSnapshot: SyntheticReportSnapshotFixture;
}

function deterministicDigest(seed: string): string {
  return createHash('sha256').update(seed).digest('hex');
}

/**
 * Generates deterministic, zero-PII Phase 5 Sprint 4 Portfolio of Evidence,
 * Performance Verification & Reconciliation, and Historical Report Snapshot
 * fixtures for all 8 South African metropolitan municipalities (Phase 5 §13, §14, §32 #3 & #4).
 */
export function generateSyntheticGovernanceSprint4Dataset(
  metroCode: GovernanceMetroCode,
): SyntheticGovernanceSprint4Dataset {
  const fyEnd = 2027;
  const cal = buildSaFinancialYearReportingPeriods(fyEnd);
  const annualCode = cal.annual.periodCode;
  const planCode = `SDBIP-${metroCode}-FY2026-27`;

  // Scenario A: KPI-WTR-SLA-01 (Q1) — Complete, Verified Portfolio of Evidence
  const wtrItem1Ref = `EV-${metroCode}-WTR-SLA-Q1-01`;
  const wtrItem2Ref = `EV-${metroCode}-WTR-SLA-Q1-02`;
  const wtrRef1: SyntheticEvidenceReferenceFixture = {
    targetEntityType: 'calculation_execution',
    targetEntityId: `EXEC-${metroCode}-WTR-SLA-Q1`,
    sourceSystemCode: 'M360_SERVICE',
    sourceRecordRef: `SYNTH-SVC-${metroCode}-Q1-BATCH`,
    reportingPeriodCode: 'Q1',
    notes: 'Deterministic calculation execution lineage for Q1 water burst SLA.',
    referenceSha256: computeEvidenceReferenceSha256({
      evidenceItemId: wtrItem1Ref,
      targetEntityType: 'calculation_execution',
      targetEntityId: `EXEC-${metroCode}-WTR-SLA-Q1`,
      sourceSystemCode: 'M360_SERVICE',
      sourceRecordRef: `SYNTH-SVC-${metroCode}-Q1-BATCH`,
      reportingPeriodCode: 'Q1',
    }),
    isSynthetic: true,
  };
  const wtrRef2: SyntheticEvidenceReferenceFixture = {
    targetEntityType: 'service_resolution',
    targetEntityId: `RES-${metroCode}-Q1-SUMMARY`,
    sourceSystemCode: 'SIMULATED_FSM',
    sourceRecordRef: `WO-CERT-${metroCode}-Q1-001`,
    reportingPeriodCode: 'Q1',
    notes: 'Signed departmental potable water restoration completion register (zero PII).',
    referenceSha256: computeEvidenceReferenceSha256({
      evidenceItemId: wtrItem2Ref,
      targetEntityType: 'service_resolution',
      targetEntityId: `RES-${metroCode}-Q1-SUMMARY`,
      sourceSystemCode: 'SIMULATED_FSM',
      sourceRecordRef: `WO-CERT-${metroCode}-Q1-001`,
      reportingPeriodCode: 'Q1',
    }),
    isSynthetic: true,
  };
  const wtrRefs1: SyntheticEvidenceReferenceFixture[] = [wtrRef1];
  const wtrRefs2: SyntheticEvidenceReferenceFixture[] = [wtrRef2];

  const wtrRecon = reconcilePerformanceEvidence({
    indicatorCode: 'KPI-WTR-SLA-01',
    reportingPeriodCode: 'Q1',
    targetDirection: 'higher_is_better',
    reportedValue: '84.2500',
    calculatedValue: '84.2500',
    reportedOutcome: 'achieved',
    calculatedOutcome: 'achieved',
    numericTolerance: '0.0001',
    requiredCategories: ['calculation_record', 'completion_record'],
    minimumItemCount: 2,
    items: [
      {
        id: wtrItem1Ref,
        itemRef: wtrItem1Ref,
        category: 'calculation_record',
        verificationStatus: 'adequate',
        reportingPeriodCode: 'Q1',
      },
      {
        id: wtrItem2Ref,
        itemRef: wtrItem2Ref,
        category: 'completion_record',
        verificationStatus: 'adequate',
        reportingPeriodCode: 'Q1',
      },
    ],
    references: [
      { ...wtrRef1, evidenceItemRef: wtrItem1Ref },
      { ...wtrRef2, evidenceItemRef: wtrItem2Ref },
    ],
    expectedMethodologySha256: null,
    executionMethodologySha256: null,
    exclusionCount: 4,
    approvedExclusionRef: `EXCL-AUTH-${metroCode}-WTR-2026-Q1`,
    dataQualityWarnings: [],
    verificationTier: 'internal_review',
  });

  // Scenario B (Phase 5 §32 #3): KPI-WTR-DUR-02 (FY2026-27) — Reported performance exceeding evidence-supported performance + duplicate citation
  const durItem1Ref = `EV-${metroCode}-WTR-DUR-FY27-01`;
  const durItem2Ref = `EV-${metroCode}-WTR-DUR-FY27-02`;
  const durDupRef: SyntheticEvidenceReferenceFixture = {
    targetEntityType: 'canonical_work_order',
    targetEntityId: `WO-${metroCode}-FY27-DUP-9001`,
    sourceSystemCode: 'SIMULATED_FSM',
    sourceRecordRef: `WO-${metroCode}-FY27-9001`,
    reportingPeriodCode: annualCode,
    notes:
      'Synthetic work-order duration register cited twice to test duplicate supporting record detection.',
    referenceSha256: computeEvidenceReferenceSha256({
      evidenceItemId: durItem1Ref,
      targetEntityType: 'canonical_work_order',
      targetEntityId: `WO-${metroCode}-FY27-DUP-9001`,
      sourceSystemCode: 'SIMULATED_FSM',
      sourceRecordRef: `WO-${metroCode}-FY27-9001`,
      reportingPeriodCode: annualCode,
    }),
    isSynthetic: true,
  };
  const durDupRef2: SyntheticEvidenceReferenceFixture = {
    ...durDupRef,
    referenceSha256: computeEvidenceReferenceSha256({
      evidenceItemId: durItem2Ref,
      targetEntityType: 'canonical_work_order',
      targetEntityId: `WO-${metroCode}-FY27-DUP-9001`,
      sourceSystemCode: 'SIMULATED_FSM',
      sourceRecordRef: `WO-${metroCode}-FY27-9001`,
      reportingPeriodCode: annualCode,
    }),
  };

  const durRecon = reconcilePerformanceEvidence({
    indicatorCode: 'KPI-WTR-DUR-02',
    reportingPeriodCode: annualCode,
    targetDirection: 'lower_is_better',
    reportedValue: '15.0000',
    calculatedValue: '19.5000',
    reportedOutcome: 'achieved',
    calculatedOutcome: 'achieved',
    numericTolerance: '0.0001',
    requiredCategories: ['calculation_record', 'source_transaction'],
    minimumItemCount: 2,
    items: [
      {
        id: durItem1Ref,
        itemRef: durItem1Ref,
        category: 'calculation_record',
        verificationStatus: 'adequate',
        reportingPeriodCode: annualCode,
      },
      {
        id: durItem2Ref,
        itemRef: durItem2Ref,
        category: 'source_transaction',
        verificationStatus: 'adequate',
        reportingPeriodCode: annualCode,
      },
    ],
    references: [
      { ...durDupRef, evidenceItemRef: durItem1Ref },
      { ...durDupRef2, evidenceItemRef: durItem2Ref },
    ],
    expectedMethodologySha256: null,
    executionMethodologySha256: null,
    exclusionCount: 0,
    approvedExclusionRef: null,
    dataQualityWarnings: [],
    verificationTier: 'internal_review',
  });

  // Scenario C (Phase 5 §32 #4): KPI-CAP-BAND-03 (FY2026/27) — Missing supporting evidence
  const capRecon = reconcilePerformanceEvidence({
    indicatorCode: 'KPI-CAP-BAND-03',
    reportingPeriodCode: annualCode,
    targetDirection: 'threshold_range',
    reportedValue: '86.4000',
    calculatedValue: '86.4000',
    reportedOutcome: 'not_achieved',
    calculatedOutcome: 'not_achieved',
    numericTolerance: '0.0001',
    requiredCategories: ['financial_report', 'document'],
    minimumItemCount: 2,
    items: [],
    references: [],
    expectedMethodologySha256: null,
    executionMethodologySha256: null,
    exclusionCount: 0,
    approvedExclusionRef: null,
    dataQualityWarnings: [],
    verificationTier: 'internal_review',
  });

  // Scenario D: KPI-REV-REC-05 (FY2026-27) — Evidence submitted but reviewed & found INADEQUATE + period mismatch (distinct from missing evidence)
  const revItem1Ref = `EV-${metroCode}-REV-REC-FY27-01`;
  const revRef1: SyntheticEvidenceReferenceFixture = {
    targetEntityType: 'revenue_recovery',
    targetEntityId: `REC-${metroCode}-FY26-Q4-PRIOR`,
    sourceSystemCode: 'M360_REVENUE',
    sourceRecordRef: `REV-RECOV-${metroCode}-FY2025-26-Q4`,
    reportingPeriodCode: 'Q4',
    notes:
      'Prior-period revenue recovery extract attached in error (demonstrating inadequate vs missing evidence).',
    referenceSha256: computeEvidenceReferenceSha256({
      evidenceItemId: revItem1Ref,
      targetEntityType: 'revenue_recovery',
      targetEntityId: `REC-${metroCode}-FY26-Q4-PRIOR`,
      sourceSystemCode: 'M360_REVENUE',
      sourceRecordRef: `REV-RECOV-${metroCode}-FY2025-26-Q4`,
      reportingPeriodCode: 'Q4',
    }),
    isSynthetic: true,
  };

  const revRecon = reconcilePerformanceEvidence({
    indicatorCode: 'KPI-REV-REC-05',
    reportingPeriodCode: annualCode,
    targetDirection: 'higher_is_better',
    reportedValue: '27450000.00',
    calculatedValue: '27450000.00',
    reportedOutcome: 'achieved',
    calculatedOutcome: 'achieved',
    numericTolerance: '0.01',
    requiredCategories: ['financial_report'],
    minimumItemCount: 1,
    items: [
      {
        id: revItem1Ref,
        itemRef: revItem1Ref,
        category: 'financial_report',
        verificationStatus: 'inadequate',
        reportingPeriodCode: 'Q4',
      },
    ],
    references: [{ ...revRef1, evidenceItemRef: revItem1Ref }],
    expectedMethodologySha256: null,
    executionMethodologySha256: null,
    exclusionCount: 0,
    approvedExclusionRef: null,
    dataQualityWarnings: [],
    verificationTier: 'internal_review',
  });

  const portfolios: SyntheticEvidencePortfolioFixture[] = [
    {
      portfolioRef: `POE-${metroCode}-WTR-SLA-Q1`,
      indicatorCode: 'KPI-WTR-SLA-01',
      reportingPeriodCode: 'Q1',
      title: `${metroCode} FY2026/27 Q1 Potable Water SLA Portfolio of Evidence (Synthetic)`,
      description:
        'Complete synthetic Portfolio of Evidence backed by deterministic calculation lineage and signed departmental completion register.',
      requiredCategories: ['calculation_record', 'completion_record'],
      minimumItemCount: 2,
      items: [
        {
          itemRef: wtrItem1Ref,
          category: 'calculation_record',
          title: 'Q1 Water Burst SLA Calculation Execution Record',
          description: 'Immutable Sprint 3 calculation ledger record linking 400 verified service requests.',
          sourceSystemCode: 'M360_SERVICE',
          sourceRecordRef: `EXEC-${metroCode}-WTR-SLA-Q1`,
          reportingPeriodCode: 'Q1',
          checksumSha256: deterministicDigest(`${metroCode}:${wtrItem1Ref}:v1`),
          uploadedBy: 'seed-pms-officer',
          verificationStatus: 'adequate',
          verificationComment: 'Calculation lineage reconciles 100% to verified Q1 operational dataset.',
          verifiedBy: 'seed-internal-verifier',
          references: wtrRefs1,
          isSynthetic: true,
        },
        {
          itemRef: wtrItem2Ref,
          category: 'completion_record',
          title: 'Q1 Signed Water Restoration Completion Register',
          description: 'Zero-PII departmental completion register confirming verified burst close-outs.',
          sourceSystemCode: 'SIMULATED_FSM',
          sourceRecordRef: `WO-CERT-${metroCode}-Q1-001`,
          reportingPeriodCode: 'Q1',
          checksumSha256: deterministicDigest(`${metroCode}:${wtrItem2Ref}:v1`),
          uploadedBy: 'seed-pms-officer',
          verificationStatus: 'adequate',
          verificationComment: 'Departmental director sign-off and dates verified within Q1.',
          verifiedBy: 'seed-internal-verifier',
          references: wtrRefs2,
          isSynthetic: true,
        },
      ],
      verification: {
        verificationRef: `VER-${metroCode}-WTR-SLA-Q1`,
        verificationTier: 'internal_review',
        reportedValueOverride: null,
        approvedExclusionRef: `EXCL-AUTH-${metroCode}-WTR-2026-Q1`,
        reviewerNotes:
          'Internal review confirmed complete adequate evidence and approved exclusion authorisation for Q1 potable water SLA.',
        verifiedBy: 'seed-internal-verifier',
        submittedByRef: 'seed-pms-officer',
        expectedCompletenessStatus: wtrRecon.completeness.completenessStatus,
        expectedVerificationStatus: wtrRecon.verificationStatus,
        expectedFindings: wtrRecon.findings,
        verificationSha256: computeEvidenceVerificationSha256({
          portfolioId: `POE-${metroCode}-WTR-SLA-Q1`,
          indicatorResultId: `${metroCode}:KPI-WTR-SLA-01:Q1`,
          verificationTier: 'internal_review',
          verificationStatus: wtrRecon.verificationStatus,
          completenessStatus: wtrRecon.completeness.completenessStatus,
          reportedValue: wtrRecon.reportedValue,
          calculatedValue: wtrRecon.calculatedValue,
          varianceValue: wtrRecon.varianceValue,
          findingCodes: wtrRecon.findings.map((f) => f.code),
          verifiedBy: 'seed-internal-verifier',
        }),
        raiseException: false,
      },
      isSynthetic: true,
    },
    {
      portfolioRef: `POE-${metroCode}-WTR-DUR-FY27`,
      indicatorCode: 'KPI-WTR-DUR-02',
      reportingPeriodCode: annualCode,
      title: `${metroCode} FY2026/27 Water Restoration Duration Portfolio (Reported > Supported Demo)`,
      description:
        'Synthetic Phase 5 §32 #3 demonstration where reported performance (15.0h) outperforms calculated evidence (19.5h) and contains duplicate supporting citations.',
      requiredCategories: ['calculation_record', 'source_transaction'],
      minimumItemCount: 2,
      items: [
        {
          itemRef: durItem1Ref,
          category: 'calculation_record',
          title: 'FY2026/27 Mean Time to Restore Calculation Record',
          description: 'Automated calculation ledger showing 19.5000h average across 200 work orders.',
          sourceSystemCode: 'M360_SERVICE',
          sourceRecordRef: `EXEC-${metroCode}-WTR-DUR-FY27`,
          reportingPeriodCode: annualCode,
          checksumSha256: deterministicDigest(`${metroCode}:${durItem1Ref}:v1`),
          uploadedBy: 'seed-pms-officer',
          verificationStatus: 'adequate',
          verificationComment:
            'Calculation record verified; flagged discrepancy against reported narrative figure.',
          verifiedBy: 'seed-internal-verifier',
          references: [durDupRef],
          isSynthetic: true,
        },
        {
          itemRef: durItem2Ref,
          category: 'source_transaction',
          title: 'FY2026/27 Field Service Work Order Restoration Extract',
          description: 'Synthetic FSM extract duplicating reference WO-FY27-9001 across two entries.',
          sourceSystemCode: 'SIMULATED_FSM',
          sourceRecordRef: `WO-${metroCode}-FY27-9001`,
          reportingPeriodCode: annualCode,
          checksumSha256: deterministicDigest(`${metroCode}:${durItem2Ref}:v1`),
          uploadedBy: 'seed-pms-officer',
          verificationStatus: 'adequate',
          verificationComment: 'Duplicate supporting reference detected during reconciliation.',
          verifiedBy: 'seed-internal-verifier',
          references: [durDupRef2],
          isSynthetic: true,
        },
      ],
      verification: {
        verificationRef: `VER-${metroCode}-WTR-DUR-FY27`,
        verificationTier: 'internal_review',
        reportedValueOverride: '15.0000',
        approvedExclusionRef: null,
        reviewerNotes:
          'Reported restoration duration (15.0h) is faster than calculated operational evidence (19.5h) with duplicate citation; raised non-punitive review exception.',
        verifiedBy: 'seed-internal-verifier',
        submittedByRef: 'seed-pms-officer',
        expectedCompletenessStatus: durRecon.completeness.completenessStatus,
        expectedVerificationStatus: 'reconciliation_exception_raised',
        expectedFindings: durRecon.findings,
        verificationSha256: computeEvidenceVerificationSha256({
          portfolioId: `POE-${metroCode}-WTR-DUR-FY27`,
          indicatorResultId: `${metroCode}:KPI-WTR-DUR-02:${annualCode}`,
          verificationTier: 'internal_review',
          verificationStatus: 'reconciliation_exception_raised',
          completenessStatus: durRecon.completeness.completenessStatus,
          reportedValue: durRecon.reportedValue,
          calculatedValue: durRecon.calculatedValue,
          varianceValue: durRecon.varianceValue,
          findingCodes: durRecon.findings.map((f) => f.code),
          verifiedBy: 'seed-internal-verifier',
        }),
        raiseException: true,
      },
      isSynthetic: true,
    },
    {
      portfolioRef: `POE-${metroCode}-CAP-BAND-FY27`,
      indicatorCode: 'KPI-CAP-BAND-03',
      reportingPeriodCode: annualCode,
      title: `${metroCode} FY2026/27 Capital Execution Portfolio (Missing Evidence Demo)`,
      description:
        'Synthetic Phase 5 §32 #4 demonstration showing missing mandatory financial_report and document artifacts.',
      requiredCategories: ['financial_report', 'document'],
      minimumItemCount: 2,
      items: [],
      verification: {
        verificationRef: `VER-${metroCode}-CAP-BAND-FY27`,
        verificationTier: 'internal_review',
        reportedValueOverride: null,
        approvedExclusionRef: null,
        reviewerNotes:
          'Mandatory financial report and signed variance memo have not been uploaded; classified as missing_evidence and routed for review.',
        verifiedBy: 'seed-internal-verifier',
        submittedByRef: 'seed-pms-officer',
        expectedCompletenessStatus: capRecon.completeness.completenessStatus,
        expectedVerificationStatus: 'reconciliation_exception_raised',
        expectedFindings: capRecon.findings,
        verificationSha256: computeEvidenceVerificationSha256({
          portfolioId: `POE-${metroCode}-CAP-BAND-FY27`,
          indicatorResultId: `${metroCode}:KPI-CAP-BAND-03:${annualCode}`,
          verificationTier: 'internal_review',
          verificationStatus: 'reconciliation_exception_raised',
          completenessStatus: capRecon.completeness.completenessStatus,
          reportedValue: capRecon.reportedValue,
          calculatedValue: capRecon.calculatedValue,
          varianceValue: capRecon.varianceValue,
          findingCodes: capRecon.findings.map((f) => f.code),
          verifiedBy: 'seed-internal-verifier',
        }),
        raiseException: true,
      },
      isSynthetic: true,
    },
    {
      portfolioRef: `POE-${metroCode}-REV-REC-FY27`,
      indicatorCode: 'KPI-REV-REC-05',
      reportingPeriodCode: annualCode,
      title: `${metroCode} FY2026/27 Verified Revenue Recovery Portfolio (Inadequate Evidence Demo)`,
      description:
        'Synthetic demonstration explicitly distinguishing reviewed & inadequate evidence (wrong period) from missing evidence.',
      requiredCategories: ['financial_report'],
      minimumItemCount: 1,
      items: [
        {
          itemRef: revItem1Ref,
          category: 'financial_report',
          title: 'Revenue Recovery Financial Summary (Prior Quarter Extract)',
          description: `Uploaded financial report covers Q4 rather than ${annualCode}; reviewed and marked inadequate.`,
          sourceSystemCode: 'M360_REVENUE',
          sourceRecordRef: `REV-RECOV-${metroCode}-FY2025-26-Q4`,
          reportingPeriodCode: 'Q4',
          checksumSha256: deterministicDigest(`${metroCode}:${revItem1Ref}:v1`),
          uploadedBy: 'seed-pms-officer',
          verificationStatus: 'inadequate',
          verificationComment: `Evidence was submitted but found inadequate: attached financial extract reflects prior period Q4 instead of ${annualCode}.`,
          verifiedBy: 'seed-internal-verifier',
          references: [revRef1],
          isSynthetic: true,
        },
      ],
      verification: {
        verificationRef: `VER-${metroCode}-REV-REC-FY27`,
        verificationTier: 'internal_review',
        reportedValueOverride: null,
        approvedExclusionRef: null,
        reviewerNotes:
          'Supporting financial report reviewed and classified as inadequate due to period mismatch; indicator flagged for review.',
        verifiedBy: 'seed-internal-verifier',
        submittedByRef: 'seed-pms-officer',
        expectedCompletenessStatus: revRecon.completeness.completenessStatus,
        expectedVerificationStatus: 'reconciliation_exception_raised',
        expectedFindings: revRecon.findings,
        verificationSha256: computeEvidenceVerificationSha256({
          portfolioId: `POE-${metroCode}-REV-REC-FY27`,
          indicatorResultId: `${metroCode}:KPI-REV-REC-05:${annualCode}`,
          verificationTier: 'internal_review',
          verificationStatus: 'reconciliation_exception_raised',
          completenessStatus: revRecon.completeness.completenessStatus,
          reportedValue: revRecon.reportedValue,
          calculatedValue: revRecon.calculatedValue,
          varianceValue: revRecon.varianceValue,
          findingCodes: revRecon.findings.map((f) => f.code),
          verifiedBy: 'seed-internal-verifier',
        }),
        raiseException: true,
      },
      isSynthetic: true,
    },
  ];

  const snapshotPayload = {
    metroCode,
    totalIndicatorsEvaluated: 4,
    completePortfolios: 1,
    missingEvidencePortfolios: 1,
    inadequateEvidencePortfolios: 1,
    openVerificationFindingsCount:
      durRecon.findings.length + capRecon.findings.length + revRecon.findings.length,
    disclaimer:
      'Synthetic Phase 5 Sprint 4 demonstration report snapshot — does not constitute an official statutory or AGSA verified submission (AGENTS.md C7, C10).',
  };
  const snapshotRefs = [
    {
      sourceSystemCode: 'M360_SERVICE',
      recordRef: `EXEC-${metroCode}-WTR-SLA-Q1`,
      reportingPeriodCode: 'Q1',
    },
    {
      sourceSystemCode: 'SIMULATED_FSM',
      recordRef: `WO-CERT-${metroCode}-Q1-001`,
      reportingPeriodCode: 'Q1',
    },
  ];

  return {
    metroCode,
    financialYearEnd: fyEnd,
    financialYearLabel: `FY${String(fyEnd - 1)}/${String(fyEnd).slice(-2)}`,
    isSynthetic: true,
    isDemonstrationData: true,
    disclaimer:
      'Synthetic Phase 5 Sprint 4 demonstration dataset (zero PII, AGENTS.md C7 & C10). Findings are indicators for review only.',
    portfolios,
    reportSnapshot: {
      snapshotCode: `SNAP-${metroCode}-EV-FY2027-Q1`,
      snapshotType: 'evidence_verification_pack',
      title: `${metroCode} FY2026/27 Q1 Portfolio of Evidence & Verification Snapshot (Synthetic)`,
      performancePlanCode: planCode,
      reportingPeriodCode: 'Q1',
      financialYearEnd: fyEnd,
      versionNumber: 1,
      generatedBy: 'seed-pms-officer',
      approvedBy: 'seed-governance-approver',
      approvalNotes: 'Independently approved synthetic Q1 evidence readiness snapshot.',
      notes: 'Immutable SHA-256 snapshot of Sprint 4 Q1 indicator evidence verification state.',
      payloadSummary: snapshotPayload,
      sourceReferences: snapshotRefs,
      payloadSha256: computeReportSnapshotSha256({
        snapshotCode: `SNAP-${metroCode}-EV-FY2027-Q1`,
        snapshotType: 'evidence_verification_pack',
        performancePlanVersionId: `${metroCode}:${planCode}:v1`,
        reportingPeriodCode: 'Q1',
        financialYearEnd: fyEnd,
        versionNumber: 1,
        payload: snapshotPayload,
        sourceReferences: snapshotRefs,
      }),
      isDemonstrationSnapshot: true,
      isSynthetic: true,
    },
  };
}
