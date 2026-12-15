import {
  assertDistinctGovernanceActors,
  captureGovernanceReportSnapshotInputSchema,
  computeEvidenceReferenceSha256,
  computeEvidenceVerificationSha256,
  computeReportSnapshotSha256,
  computeVerificationExceptionFingerprint,
  createEvidencePortfolioInputSchema,
  evaluateEvidenceCompleteness,
  generateSyntheticGovernanceSprint4Dataset,
  GOVERNANCE_METRO_CODES,
  reconcilePerformanceEvidence,
  registerEvidenceItemInputSchema,
} from './index.js';

describe('@m360/governance-engine — Sprint 4 Portfolio of Evidence & Performance Verification', () => {
  it('strictly distinguishes missing_evidence, inadequate_evidence, pending_review, and complete', () => {
    const missing = evaluateEvidenceCompleteness({
      requiredCategories: ['calculation_record', 'financial_report'],
      minimumItemCount: 2,
      items: [
        {
          id: '1',
          itemRef: 'EV-01',
          category: 'calculation_record',
          verificationStatus: 'adequate',
          reportingPeriodCode: 'Q1',
        },
      ],
    });
    expect(missing.completenessStatus).toBe('missing_evidence');
    expect(missing.missingCategories).toEqual(['financial_report']);

    const inadequate = evaluateEvidenceCompleteness({
      requiredCategories: ['calculation_record', 'financial_report'],
      minimumItemCount: 2,
      items: [
        {
          id: '1',
          itemRef: 'EV-01',
          category: 'calculation_record',
          verificationStatus: 'adequate',
          reportingPeriodCode: 'Q1',
        },
        {
          id: '2',
          itemRef: 'EV-02',
          category: 'financial_report',
          verificationStatus: 'inadequate',
          reportingPeriodCode: 'Q1',
        },
        {
          id: '3',
          itemRef: 'EV-00',
          category: 'financial_report',
          verificationStatus: 'superseded',
          reportingPeriodCode: 'Q1',
        },
      ],
    });
    expect(inadequate.completenessStatus).toBe('inadequate_evidence');
    expect(inadequate.inadequateItemRefs).toEqual(['EV-02']);
    expect(inadequate.activeItemCount).toBe(2);

    const pending = evaluateEvidenceCompleteness({
      requiredCategories: ['document'],
      minimumItemCount: 1,
      items: [
        {
          id: '1',
          itemRef: 'EV-03',
          category: 'document',
          verificationStatus: 'pending_review',
          reportingPeriodCode: 'Q1',
        },
      ],
    });
    expect(pending.completenessStatus).toBe('pending_review');

    const complete = evaluateEvidenceCompleteness({
      requiredCategories: ['document'],
      minimumItemCount: 1,
      items: [
        {
          id: '1',
          itemRef: 'EV-04',
          category: 'document',
          verificationStatus: 'adequate',
          reportingPeriodCode: 'Q1',
        },
      ],
    });
    expect(complete.completenessStatus).toBe('complete');
  });

  it('reconciles all Phase 5 §14 variance classes as indicatorOnly findings (never fraud labels)', () => {
    const out = reconcilePerformanceEvidence({
      indicatorCode: 'KPI-WTR-SLA-01',
      reportingPeriodCode: 'Q1',
      targetDirection: 'higher_is_better',
      reportedValue: '92.5000',
      calculatedValue: '84.2500',
      reportedOutcome: 'achieved',
      calculatedOutcome: 'achieved',
      numericTolerance: '0.0001',
      requiredCategories: ['calculation_record', 'completion_record'],
      minimumItemCount: 2,
      items: [
        {
          id: '1',
          itemRef: 'EV-1',
          category: 'calculation_record',
          verificationStatus: 'inadequate',
          reportingPeriodCode: 'Q2',
        },
        {
          id: '2',
          itemRef: 'EV-2',
          category: 'completion_record',
          verificationStatus: 'adequate',
          reportingPeriodCode: 'Q1',
        },
      ],
      references: [
        {
          evidenceItemRef: 'EV-1',
          targetEntityType: 'canonical_work_order',
          targetEntityId: 'WO-1',
          sourceSystemCode: 'SIMULATED_FSM',
          sourceRecordRef: 'WO-100',
          reportingPeriodCode: 'Q2',
        },
        {
          evidenceItemRef: 'EV-2',
          targetEntityType: 'canonical_work_order',
          targetEntityId: 'WO-1',
          sourceSystemCode: 'SIMULATED_FSM',
          sourceRecordRef: 'WO-100',
          reportingPeriodCode: 'Q1',
        },
      ],
      expectedMethodologySha256: 'a'.repeat(64),
      executionMethodologySha256: 'b'.repeat(64),
      exclusionCount: 3,
      approvedExclusionRef: null,
      dataQualityWarnings: ['3 source records lacked geocodes'],
      verificationTier: 'internal_review',
    });

    const codes = out.findings.map((f) => f.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'inadequate_evidence',
        'reported_vs_calculated_variance',
        'unsupported_reported_result',
        'duplicate_supporting_record',
        'period_mismatch',
        'methodology_mismatch',
        'unapproved_exclusion',
        'data_quality_issue',
      ]),
    );
    expect(out.varianceValue).toBe('8.2500');
    expect(out.shouldRaiseReviewException).toBe(true);
    expect(out.highestSeverity).toBe('high');
    expect(out.findings.map((f) => f.indicatorOnly)).toEqual(out.findings.map(() => true));
    expect(out.nonEndorsementDisclaimer).toContain('AGENTS.md C4');
    expect(out.nonEndorsementDisclaimer).toContain('AGENTS.md C10');
  });

  it('returns verified with zero findings when portfolio is complete and values reconcile within tolerance', () => {
    const out = reconcilePerformanceEvidence({
      indicatorCode: 'KPI-WTR-SLA-01',
      reportingPeriodCode: 'Q1',
      targetDirection: 'threshold_range',
      reportedValue: '95.0000',
      calculatedValue: '95.0000',
      reportedOutcome: 'achieved',
      calculatedOutcome: 'achieved',
      numericTolerance: '0.0001',
      requiredCategories: ['calculation_record'],
      minimumItemCount: 1,
      items: [
        {
          id: '1',
          itemRef: 'EV-OK',
          category: 'calculation_record',
          verificationStatus: 'adequate',
          reportingPeriodCode: 'Q1',
        },
      ],
      references: [],
      expectedMethodologySha256: 'c'.repeat(64),
      executionMethodologySha256: 'c'.repeat(64),
      exclusionCount: 2,
      approvedExclusionRef: 'AUTH-EXCL-01',
      dataQualityWarnings: [],
      verificationTier: 'external_readiness',
    });

    expect(out.verificationStatus).toBe('verified');
    expect(out.findings).toHaveLength(0);
    expect(out.shouldRaiseReviewException).toBe(false);
    expect(out.highestSeverity).toBeNull();
    expect(out.varianceValue).toBe('0.0000');

    // Single missing_evidence finding classifies directly as missing_evidence
    const onlyMissing = reconcilePerformanceEvidence({
      indicatorCode: 'KPI-CAP-01',
      reportingPeriodCode: 'FY2026-27',
      targetDirection: 'threshold_range',
      reportedValue: '86.4000',
      calculatedValue: '86.4000',
      reportedOutcome: 'not_achieved',
      calculatedOutcome: 'not_achieved',
      numericTolerance: '0.0001',
      requiredCategories: ['financial_report'],
      minimumItemCount: 1,
      items: [],
      references: [],
      expectedMethodologySha256: null,
      executionMethodologySha256: null,
      exclusionCount: 0,
      approvedExclusionRef: null,
      dataQualityWarnings: [],
      verificationTier: 'management_review',
    });
    expect(onlyMissing.verificationStatus).toBe('missing_evidence');

    // Single inadequate_evidence finding classifies directly as inadequate_evidence
    const onlyInadequate = reconcilePerformanceEvidence({
      indicatorCode: 'KPI-CAP-01',
      reportingPeriodCode: 'FY2026-27',
      targetDirection: 'threshold_range',
      reportedValue: '86.4000',
      calculatedValue: '86.4000',
      reportedOutcome: 'not_achieved',
      calculatedOutcome: 'not_achieved',
      numericTolerance: '0.0001',
      requiredCategories: ['financial_report'],
      minimumItemCount: 1,
      items: [
        {
          id: '1',
          itemRef: 'EV-BAD',
          category: 'financial_report',
          verificationStatus: 'inadequate',
          reportingPeriodCode: 'FY2026-27',
        },
      ],
      references: [],
      expectedMethodologySha256: null,
      executionMethodologySha256: null,
      exclusionCount: 0,
      approvedExclusionRef: null,
      dataQualityWarnings: [],
      verificationTier: 'management_review',
    });
    expect(onlyInadequate.verificationStatus).toBe('inadequate_evidence');

    // Pending review with zero findings returns pending
    const pendingOnly = reconcilePerformanceEvidence({
      indicatorCode: 'KPI-CAP-01',
      reportingPeriodCode: 'FY2026-27',
      targetDirection: 'threshold_range',
      reportedValue: '92.0000',
      calculatedValue: '92.0000',
      reportedOutcome: 'achieved',
      calculatedOutcome: 'achieved',
      numericTolerance: '0.0001',
      requiredCategories: ['financial_report'],
      minimumItemCount: 1,
      items: [
        {
          id: '1',
          itemRef: 'EV-PEND',
          category: 'financial_report',
          verificationStatus: 'pending_review',
          reportingPeriodCode: 'FY2026-27',
        },
      ],
      references: [],
      expectedMethodologySha256: null,
      executionMethodologySha256: null,
      exclusionCount: 0,
      approvedExclusionRef: null,
      dataQualityWarnings: [],
      verificationTier: 'management_review',
    });
    expect(pendingOnly.verificationStatus).toBe('pending');
  });

  it('produces order-independent deterministic SHA-256 digests and enforces SoD & Zod input validation', () => {
    const fp1 = computeVerificationExceptionFingerprint({
      municipalityId: '019b1000-0000-7000-8000-000000000001',
      indicatorResultId: '019b1000-0000-7000-8000-000000000099',
      reportingPeriodCode: 'Q1',
      findingCodes: ['missing_evidence', 'period_mismatch'],
    });
    const fp2 = computeVerificationExceptionFingerprint({
      municipalityId: '019b1000-0000-7000-8000-000000000001',
      indicatorResultId: '019b1000-0000-7000-8000-000000000099',
      reportingPeriodCode: 'q1',
      findingCodes: ['period_mismatch', 'missing_evidence', 'missing_evidence'],
    });
    expect(fp1).toMatch(/^[a-f0-9]{64}$/);
    expect(fp1).toBe(fp2);

    const refSha = computeEvidenceReferenceSha256({
      evidenceItemId: 'item-1',
      targetEntityType: 'document',
      targetEntityId: 'doc-1',
      sourceSystemCode: 'M360_DOCS',
      sourceRecordRef: 'DOC-001',
      reportingPeriodCode: 'Q1',
    });
    expect(refSha).toMatch(/^[a-f0-9]{64}$/);

    const verSha = computeEvidenceVerificationSha256({
      portfolioId: 'p1',
      indicatorResultId: 'r1',
      verificationTier: 'internal_review',
      verificationStatus: 'verified',
      completenessStatus: 'complete',
      reportedValue: '85.0000',
      calculatedValue: '85.0000',
      varianceValue: '0.0000',
      findingCodes: [],
      verifiedBy: 'auditor-1',
    });
    expect(verSha).toMatch(/^[a-f0-9]{64}$/);

    const snapSha1 = computeReportSnapshotSha256({
      snapshotCode: 'SNAP-1',
      snapshotType: 'sdbip_quarterly',
      performancePlanVersionId: 'v1',
      reportingPeriodCode: 'Q1',
      financialYearEnd: 2027,
      versionNumber: 1,
      payload: { b: 2, a: [1, { d: 4, c: 3 }] },
      sourceReferences: [{ k: 1 }],
    });
    const snapSha2 = computeReportSnapshotSha256({
      snapshotCode: 'SNAP-1',
      snapshotType: 'sdbip_quarterly',
      performancePlanVersionId: 'v1',
      reportingPeriodCode: 'Q1',
      financialYearEnd: 2027,
      versionNumber: 1,
      payload: { a: [1, { c: 3, d: 4 }], b: 2 },
      sourceReferences: [{ k: 1 }],
    });
    expect(snapSha1).toBe(snapSha2);

    expect(() => {
      assertDistinctGovernanceActors('Officer-1', ' officer-1 ', 'verify');
    }).toThrow(/Segregation of duties/);
    expect(() => {
      assertDistinctGovernanceActors('officer-1', 'verifier-2', 'verify');
    }).not.toThrow();
    expect(() => {
      assertDistinctGovernanceActors(null, 'verifier-2', 'verify');
    }).not.toThrow();

    expect(
      createEvidencePortfolioInputSchema.safeParse({
        portfolioRef: 'POE-NMA-01',
        indicatorResultId: '019b1000-0000-7000-8000-000000000099',
        title: 'Water SLA Portfolio',
        requiredCategories: ['calculation_record'],
      }).success,
    ).toBe(true);

    expect(
      registerEvidenceItemInputSchema.safeParse({
        portfolioId: '019b1000-0000-7000-8000-000000000099',
        itemRef: 'EV-01',
        category: 'document',
        title: 'Bad checksum',
        sourceSystemCode: 'M360',
        sourceRecordRef: 'REF-1',
        reportingPeriodCode: 'Q1',
        checksumSha256: 'not-a-sha256',
      }).success,
    ).toBe(false);

    expect(
      captureGovernanceReportSnapshotInputSchema.safeParse({
        snapshotCode: 'SNAP-NMA-Q1',
        snapshotType: 'sdbip_quarterly',
        title: 'Q1 SDBIP Snapshot',
        performancePlanVersionId: '019b1000-0000-7000-8000-000000000099',
        reportingPeriodCode: 'Q1',
        financialYearEnd: 2027,
      }).success,
    ).toBe(true);
  });

  it('generates deterministic zero-PII Sprint 4 datasets for all 8 SA metros', () => {
    for (const metro of GOVERNANCE_METRO_CODES) {
      const ds = generateSyntheticGovernanceSprint4Dataset(metro);
      expect(ds.isSynthetic).toBe(true);
      expect(ds.isDemonstrationData).toBe(true);
      expect(ds.portfolios).toHaveLength(4);
      expect(ds.portfolios[0]?.verification.expectedCompletenessStatus).toBe('complete');
      expect(ds.portfolios[1]?.verification.expectedFindings.map((f) => f.code)).toEqual(
        expect.arrayContaining([
          'reported_vs_calculated_variance',
          'unsupported_reported_result',
          'duplicate_supporting_record',
        ]),
      );
      expect(ds.portfolios[2]?.verification.expectedCompletenessStatus).toBe('missing_evidence');
      expect(ds.portfolios[3]?.verification.expectedCompletenessStatus).toBe('inadequate_evidence');
      expect(ds.reportSnapshot.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});
