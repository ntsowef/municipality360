import {
  approvePerformancePlanVersionInputSchema,
  buildSaFinancialYearReportingPeriods,
  computeIndicatorVersionSha256,
  computePerformancePlanVersionSha256,
  configureIndicatorBaselineInputSchema,
  configureIndicatorTargetInputSchema,
  createIndicatorDefinitionInputSchema,
  createIndicatorVersionInputSchema,
  createPerformancePlanInputSchema,
  createPerformancePlanVersionInputSchema,
  evaluateTargetAttainment,
  generateSyntheticSdbipDataset,
  GOVERNANCE_METRO_CODES,
  isPerformancePlanVersionEditable,
  upsertScorecardInputSchema,
} from './index.js';

describe('@m360/governance-engine — Sprint 2 SDBIP, indicators, target directions & scorecards', () => {
  it('builds exact 1 July – 30 June SA municipal FY quarters and leap-year-aware monthly periods', () => {
    const fy2027 = buildSaFinancialYearReportingPeriods(2027);
    expect(fy2027.label).toBe('FY2026/27');
    expect(fy2027.annual.periodStart).toBe('2026-07-01');
    expect(fy2027.annual.periodEnd).toBe('2027-06-30');
    expect(fy2027.quarters.map((q) => [q.periodCode, q.periodStart, q.periodEnd])).toEqual([
      ['Q1', '2026-07-01', '2026-09-30'],
      ['Q2', '2026-10-01', '2026-12-31'],
      ['Q3', '2027-01-01', '2027-03-31'],
      ['Q4', '2027-04-01', '2027-06-30'],
    ]);
    expect(fy2027.months).toHaveLength(12);
    expect(fy2027.months[0]?.periodStart).toBe('2026-07-01');
    expect(fy2027.months[7]?.periodEnd).toBe('2027-02-28'); // non-leap Feb 2027
    expect(fy2027.months[11]?.periodEnd).toBe('2027-06-30');

    // Leap year check: FY2027/28 contains Feb 2028 (29 days)
    const fy2028 = buildSaFinancialYearReportingPeriods(2028);
    expect(fy2028.months[7]?.periodEnd).toBe('2028-02-29');
  });

  it('evaluates higher-is-better, lower-is-better, threshold-range, milestone, zero-denominator, and missing-data rules', () => {
    // Zero denominator -> not_applicable (NEVER 0% or 100%)
    expect(
      evaluateTargetAttainment({
        targetDirection: 'higher_is_better',
        actualValue: null,
        targetValue: '85.0000',
        isZeroDenominator: true,
      }).outcome,
    ).toBe('not_applicable');

    // Missing data -> insufficient_data (NEVER treated as 0)
    expect(
      evaluateTargetAttainment({
        targetDirection: 'lower_is_better',
        actualValue: null,
        targetValue: '24.0000',
      }).outcome,
    ).toBe('insufficient_data');

    // Higher is better
    expect(
      evaluateTargetAttainment({
        targetDirection: 'higher_is_better',
        actualValue: '87.5000',
        targetValue: '85.0000',
      }),
    ).toMatchObject({ outcome: 'achieved', variance: '2.5000' });
    expect(
      evaluateTargetAttainment({
        targetDirection: 'higher_is_better',
        actualValue: '79.0000',
        targetValue: '85.0000',
      }).outcome,
    ).toBe('not_achieved');

    // Lower is better (e.g. restoration duration hours)
    expect(
      evaluateTargetAttainment({
        targetDirection: 'lower_is_better',
        actualValue: '18.2500',
        targetValue: '24.0000',
      }),
    ).toMatchObject({ outcome: 'achieved', variance: '-5.7500' });
    expect(
      evaluateTargetAttainment({
        targetDirection: 'lower_is_better',
        actualValue: '31.0000',
        targetValue: '24.0000',
      }).outcome,
    ).toBe('not_achieved');

    // Threshold range (e.g. 90%..100% capex spend band)
    expect(
      evaluateTargetAttainment({
        targetDirection: 'threshold_range',
        actualValue: '96.2000',
        targetValue: '95.0000',
        thresholdMin: '90.0000',
        thresholdMax: '100.0000',
      }),
    ).toMatchObject({ outcome: 'achieved', variance: '0.0000' });
    expect(
      evaluateTargetAttainment({
        targetDirection: 'threshold_range',
        actualValue: '84.0000',
        targetValue: '95.0000',
        thresholdMin: '90.0000',
        thresholdMax: '100.0000',
      }),
    ).toMatchObject({ outcome: 'not_achieved', variance: '-6.0000' });
    expect(
      evaluateTargetAttainment({
        targetDirection: 'threshold_range',
        actualValue: '103.5000',
        targetValue: '95.0000',
        thresholdMin: '90.0000',
        thresholdMax: '100.0000',
      }),
    ).toMatchObject({ outcome: 'not_achieved', variance: '3.5000' });
    expect(
      evaluateTargetAttainment({
        targetDirection: 'threshold_range',
        actualValue: '95.0000',
        targetValue: '95.0000',
      }).outcome,
    ).toBe('insufficient_data');

    // Milestone
    expect(
      evaluateTargetAttainment({
        targetDirection: 'milestone',
        actualValue: null,
        targetValue: null,
        milestoneCompleted: true,
      }).outcome,
    ).toBe('achieved');
    expect(
      evaluateTargetAttainment({
        targetDirection: 'milestone',
        actualValue: null,
        targetValue: null,
        milestoneCompleted: false,
      }).outcome,
    ).toBe('not_achieved');
    expect(
      evaluateTargetAttainment({
        targetDirection: 'milestone',
        actualValue: null,
        targetValue: null,
        milestoneCompleted: null,
      }).outcome,
    ).toBe('insufficient_data');

    // Missing target value
    expect(
      evaluateTargetAttainment({
        targetDirection: 'higher_is_better',
        actualValue: '90.0000',
        targetValue: null,
      }).outcome,
    ).toBe('insufficient_data');
  });

  it('validates Sprint 2 Zod 4 schemas, rejects invalid ranges/composite scorecards, and computes deterministic SHA-256 digests', () => {
    const id1 = '019b1000-0000-7000-8000-000000000010';
    const id2 = '019b1000-0000-7000-8000-000000000020';

    expect(isPerformancePlanVersionEditable('draft')).toBe(true);
    expect(isPerformancePlanVersionEditable('approved')).toBe(false);

    expect(
      createPerformancePlanInputSchema.safeParse({
        code: 'SDBIP-2027',
        name: 'Municipal SDBIP FY2026/27',
        planScope: 'municipal_sdbip',
        financialYearEnd: 2027,
        responsibleDepartment: 'Office of MM',
        initialVersionTitle: 'Top-Layer SDBIP',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2026-07-01',
      }).success,
    ).toBe(false);

    expect(
      createPerformancePlanVersionInputSchema.safeParse({
        performancePlanId: id1,
        title: 'Adjustment SDBIP',
        effectiveFrom: '2027-01-01',
        effectiveTo: '2026-12-31',
      }).success,
    ).toBe(false);

    expect(
      approvePerformancePlanVersionInputSchema.parse({
        planVersionId: id1,
        mayorApprovalRef: 'MAYOR-2026-01',
      }).supersedePriorApproved,
    ).toBe(true);

    expect(
      createIndicatorDefinitionInputSchema.safeParse({
        code: 'KPI-01',
        name: 'Test Indicator',
        responsibleDepartment: 'Water',
        measurementType: 'percentage',
        targetDirection: 'higher_is_better',
        reportingFrequency: 'quarterly',
        aggregationMethod: 'average',
        unitOfMeasure: '%',
        calculationMethodology: 'A / B * 100',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2026-06-30',
      }).success,
    ).toBe(false);

    expect(
      createIndicatorVersionInputSchema.safeParse({
        indicatorDefinitionId: id1,
        calculationMethodology: 'Updated formula',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2026-06-30',
      }).success,
    ).toBe(false);

    // Baseline requires numeric or text
    expect(
      configureIndicatorBaselineInputSchema.safeParse({
        indicatorDefinitionId: id1,
        financialYearEnd: 2026,
        sourceReference: 'APR 2025/26',
      }).success,
    ).toBe(false);

    // Target validates period order, threshold order, and presence of value/text
    expect(
      configureIndicatorTargetInputSchema.safeParse({
        performancePlanVersionId: id1,
        indicatorVersionId: id2,
        periodType: 'quarterly',
        periodCode: 'Q1',
        periodStart: '2026-09-30',
        periodEnd: '2026-07-01',
        targetValue: '85.0000',
      }).success,
    ).toBe(false);
    expect(
      configureIndicatorTargetInputSchema.safeParse({
        performancePlanVersionId: id1,
        indicatorVersionId: id2,
        periodType: 'annual',
        periodCode: 'FY2026/27',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        thresholdMin: '95.0000',
        thresholdMax: '90.0000',
      }).success,
    ).toBe(false);
    expect(
      configureIndicatorTargetInputSchema.safeParse({
        performancePlanVersionId: id1,
        indicatorVersionId: id2,
        periodType: 'annual',
        periodCode: 'FY2026/27',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
      }).success,
    ).toBe(false);

    // Scorecard blocks arbitrary composite scores without compositeMethodologyRef and weights > 100%
    expect(
      upsertScorecardInputSchema.safeParse({
        code: 'SC-BAD-COMP',
        name: 'Bad Composite Scorecard',
        scorecardType: 'municipal_executive',
        performancePlanVersionId: id1,
        allowCompositeScore: true,
      }).success,
    ).toBe(false);
    expect(
      upsertScorecardInputSchema.safeParse({
        code: 'SC-BAD-WT',
        name: 'Overweighted Scorecard',
        scorecardType: 'departmental',
        performancePlanVersionId: id1,
        indicatorEntries: [
          { indicatorDefinitionId: id1, groupName: 'G1', weightPct: '60.00', displayOrder: 1 },
          { indicatorDefinitionId: id2, groupName: 'G2', weightPct: '50.00', displayOrder: 2 },
        ],
      }).success,
    ).toBe(false);

    const pSha1 = computePerformancePlanVersionSha256({
      planCode: 'SDBIP-NMA-FY2026-27',
      planScope: 'municipal_sdbip',
      financialYearEnd: 2027,
      versionNumber: 1,
      title: 'Top Layer',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      mayorApprovalRef: 'M-1',
      councilResolutionRef: 'C-1',
      isDemonstrationPlan: true,
    });
    expect(pSha1).toMatch(/^[0-9a-f]{64}$/);

    const iSha1 = computeIndicatorVersionSha256({
      indicatorCode: 'KPI-01',
      versionNumber: 1,
      measurementType: 'percentage',
      targetDirection: 'higher_is_better',
      calculationMethodology: 'A/B*100',
      numeratorDefinition: 'A',
      denominatorDefinition: 'B',
      applicablePopulation: 'All',
      approvedExclusions: 'None',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
    });
    expect(iSha1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('generates deterministic zero-PII FY2026/27 synthetic SDBIP datasets for all 8 SA metros', () => {
    for (const metro of GOVERNANCE_METRO_CODES) {
      const a = generateSyntheticSdbipDataset(metro);
      const b = generateSyntheticSdbipDataset(metro);
      expect(a).toEqual(b);
      expect(a.isSynthetic).toBe(true);
      expect(a.isDemonstrationData).toBe(true);
      expect(a.indicators).toHaveLength(8);
      expect(a.plans).toHaveLength(1);
      expect(a.plans[0]!.versions).toHaveLength(2);
      expect(a.plans[0]!.versions[0]!.status).toBe('approved');
      expect(a.plans[0]!.versions[0]!.submittedBy).not.toBe(a.plans[0]!.versions[0]!.approvedBy);
      expect(a.plans[0]!.versions[1]!.status).toBe('draft');
      expect(a.scorecards).toHaveLength(2);
      for (const sc of a.scorecards) {
        expect(sc.allowCompositeScore).toBe(false);
      }
    }
  });
});
