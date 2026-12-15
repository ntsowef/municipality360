import {
  approvePerformanceResultInputSchema,
  calculateIndicatorInputSchema,
  canTransitionSubmissionStatus,
  computeAdjustmentSha256,
  computeBudgetPerformanceMetrics,
  computeCalculationExecutionSha256,
  computeIndicatorResultSha256,
  computeMethodologySha256,
  declarativeCalculationConfigSchema,
  evaluateScorecardPeriod,
  executeDeclarativeCalculation,
  isSubmissionResultLocked,
  registerCalculationMethodologyInputSchema,
  restatePerformanceResultInputSchema,
  reviewPerformanceResultInputSchema,
  submitPerformanceResultInputSchema,
} from './calculation-engine.js';
import { generateSyntheticGovernanceSprint3Dataset } from './synthetic-calculation-data.js';
import { GOVERNANCE_METRO_CODES } from './synthetic-governance-data.js';

describe('@m360/governance-engine — Phase 5 Sprint 3 Calculation Engine & Fixtures', () => {
  describe('executeDeclarativeCalculation', () => {
    it('computes exact percentage with decimal.js and deterministic reproducibilitySha256', () => {
      const input = {
        indicatorVersionId: 'ind-v1',
        methodologySha256: 'a'.repeat(64),
        formulaKind: 'percentage' as const,
        sourceKind: 'm360_service' as const,
        targetDirection: 'higher_is_better' as const,
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: '337',
        denominatorValue: '400',
        targetValue: '80.0000',
      };
      const r1 = executeDeclarativeCalculation(input);
      const r2 = executeDeclarativeCalculation(input);
      expect(r1.computedValue).toBe('84.2500');
      expect(r1.outcome).toBe('achieved');
      expect(r1.varianceValue).toBe('4.2500');
      expect(r1.isZeroDenominator).toBe(false);
      expect(r1.reproducibilitySha256).toMatch(/^[a-f0-9]{64}$/);
      expect(r1.reproducibilitySha256).toBe(r2.reproducibilitySha256);
    });

    it('enforces zero-denominator guard: returns null value, isZeroDenominator=true, outcome=not_applicable', () => {
      const res = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-zero',
        methodologySha256: null,
        formulaKind: 'percentage',
        sourceKind: 'm360_revenue',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: '0',
        denominatorValue: '0',
        targetValue: '94.0000',
      });
      expect(res.computedValue).toBeNull();
      expect(res.isZeroDenominator).toBe(true);
      expect(res.outcome).toBe('not_applicable');
      expect(res.varianceValue).toBeNull();
      expect(res.dataQualityWarnings[0]).toContain('not_applicable');
    });

    it('enforces missing-data guard: never coerces missing numerator or denominator to zero', () => {
      const missDen = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-miss-den',
        methodologySha256: null,
        formulaKind: 'ratio',
        sourceKind: 'm360_connect',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'FY2026/27',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        numeratorValue: '10',
        denominatorValue: null,
        targetValue: '0.9500',
      });
      expect(missDen.computedValue).toBeNull();
      expect(missDen.outcome).toBe('insufficient_data');
      expect(missDen.isZeroDenominator).toBe(false);

      const missNum = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-miss-num',
        methodologySha256: null,
        formulaKind: 'percentage',
        sourceKind: 'm360_service',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: null,
        denominatorValue: '100',
        targetValue: '80.0000',
      });
      expect(missNum.computedValue).toBeNull();
      expect(missNum.outcome).toBe('insufficient_data');

      const missCount = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-miss-cnt',
        methodologySha256: null,
        formulaKind: 'direct_count',
        sourceKind: 'authorised_import',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: null,
        targetValue: '100',
      });
      expect(missCount.computedValue).toBeNull();
      expect(missCount.outcome).toBe('insufficient_data');
    });

    it('warns when percentage exceeds 100% and handles ratio, average_duration, financial_sum, cumulative_sum, milestone_binary, qualitative_manual', () => {
      const over100 = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-over',
        methodologySha256: null,
        formulaKind: 'percentage',
        sourceKind: 'm360_service',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: '110',
        denominatorValue: '100',
        targetValue: '90.0000',
      });
      expect(over100.computedValue).toBe('110.0000');
      expect(over100.dataQualityWarnings[0]).toContain('exceeds 100%');

      const dur = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-dur',
        methodologySha256: null,
        formulaKind: 'average_duration',
        sourceKind: 'm360_service',
        targetDirection: 'lower_is_better',
        reportingPeriodCode: 'FY2026/27',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        numeratorValue: '3900',
        denominatorValue: '200',
        targetValue: '24.0000',
      });
      expect(dur.computedValue).toBe('19.5000');
      expect(dur.outcome).toBe('achieved');
      expect(dur.varianceValue).toBe('-4.5000');

      const fin = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-fin',
        methodologySha256: null,
        formulaKind: 'financial_sum',
        sourceKind: 'm360_revenue',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'FY2026/27',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        numeratorValue: '12345678.95',
        targetValue: '12000000.00',
      });
      expect(fin.computedValue).toBe('12345678.95');
      expect(fin.outcome).toBe('achieved');

      const cumSeries = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-cum',
        methodologySha256: null,
        formulaKind: 'cumulative_sum',
        sourceKind: 'authorised_import',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'FY2026/27',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        seriesValues: ['100.10', '200.20', '300.30'],
        targetValue: '500.0000',
      });
      expect(cumSeries.computedValue).toBe('600.6000');
      expect(cumSeries.outcome).toBe('achieved');

      const cumPrior = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-cum2',
        methodologySha256: null,
        formulaKind: 'cumulative_sum',
        sourceKind: 'authorised_import',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q2',
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        priorCumulativeValue: '400.0000',
        numeratorValue: '125.5000',
        targetValue: '500.0000',
      });
      expect(cumPrior.computedValue).toBe('525.5000');

      const cumSingle = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-cum3',
        methodologySha256: null,
        formulaKind: 'cumulative_sum',
        sourceKind: 'authorised_import',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: '250',
        targetValue: '200',
      });
      expect(cumSingle.computedValue).toBe('250.0000');

      const cumMissing = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-cum-empty',
        methodologySha256: null,
        formulaKind: 'cumulative_sum',
        sourceKind: 'authorised_import',
        targetDirection: 'higher_is_better',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: null,
        targetValue: '200',
      });
      expect(cumMissing.outcome).toBe('insufficient_data');

      const msDone = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-ms',
        methodologySha256: null,
        formulaKind: 'milestone_binary',
        sourceKind: 'manual_submission',
        targetDirection: 'milestone',
        reportingPeriodCode: 'Q2',
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        milestoneCompleted: true,
        narrativeText: 'Completed',
      });
      expect(msDone.computedValue).toBe('1.0000');
      expect(msDone.outcome).toBe('achieved');

      const msNull = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-ms-null',
        methodologySha256: null,
        formulaKind: 'milestone_binary',
        sourceKind: 'manual_submission',
        targetDirection: 'milestone',
        reportingPeriodCode: 'Q2',
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        milestoneCompleted: null,
      });
      expect(msNull.outcome).toBe('insufficient_data');

      const qual = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-qual',
        methodologySha256: null,
        formulaKind: 'qualitative_manual',
        sourceKind: 'manual_submission',
        targetDirection: 'milestone',
        reportingPeriodCode: 'Q2',
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        narrativeText: 'Policy framework tabled for committee scrutiny.',
      });
      expect(qual.outcome).toBe('pending_verification');
      expect(qual.computedText).toContain('Policy framework');

      const qualEmpty = executeDeclarativeCalculation({
        indicatorVersionId: 'ind-qual-empty',
        methodologySha256: null,
        formulaKind: 'qualitative_manual',
        sourceKind: 'manual_submission',
        targetDirection: 'milestone',
        reportingPeriodCode: 'Q2',
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        narrativeText: '   ',
      });
      expect(qualEmpty.outcome).toBe('insufficient_data');
    });
  });

  describe('Strict closed-grammar Zod schemas & workflow state guards', () => {
    it('rejects arbitrary executable fields inside declarativeCalculationConfigSchema', () => {
      const bad = declarativeCalculationConfigSchema.safeParse({
        metricKey: 'service_sla_compliance_pct',
        rawSql: 'SELECT * FROM users',
      });
      expect(bad.success).toBe(false);

      const good = registerCalculationMethodologyInputSchema.safeParse({
        indicatorVersionId: '11111111-1111-4111-8111-111111111111',
        code: 'METH-TEST-01',
        name: 'Test Methodology',
        formulaKind: 'percentage',
        sourceKind: 'm360_service',
        config: { metricKey: 'service_sla_compliance_pct' },
      });
      expect(good.success).toBe(true);
    });

    it('validates calculate, submit, review, approve, and restate input schemas', () => {
      expect(
        calculateIndicatorInputSchema.safeParse({
          performancePlanVersionId: '11111111-1111-4111-8111-111111111111',
          indicatorVersionId: '22222222-2222-4222-8222-222222222222',
          reportingPeriodCode: 'Q1',
          periodStart: '2026-09-30',
          periodEnd: '2026-07-01',
        }).success,
      ).toBe(false);

      expect(
        submitPerformanceResultInputSchema.safeParse({
          narrativeSummary: 'Missing result reference',
        }).success,
      ).toBe(false);

      expect(
        reviewPerformanceResultInputSchema.safeParse({
          submissionId: '11111111-1111-4111-8111-111111111111',
          reviewStage: 'departmental_review',
          decision: 'approved_for_next_stage',
          reviewComment: 'Verified against dispatch records.',
        }).success,
      ).toBe(true);

      expect(
        approvePerformanceResultInputSchema.safeParse({
          submissionId: '11111111-1111-4111-8111-111111111111',
          approvalComment: 'Independently approved and locked.',
        }).success,
      ).toBe(true);

      expect(
        restatePerformanceResultInputSchema.safeParse({
          submissionId: '11111111-1111-4111-8111-111111111111',
          restatementReason: 'Audit adjustment without revised fields fails',
          supportingEvidenceRef: 'IA-01',
          requestedBy: 'maker-1',
        }).success,
      ).toBe(false);
    });

    it('enforces valid submission lifecycle transitions and immutability locks', () => {
      expect(canTransitionSubmissionStatus('calculated', 'submitted')).toBe(true);
      expect(canTransitionSubmissionStatus('submitted', 'departmental_review')).toBe(true);
      expect(canTransitionSubmissionStatus('departmental_review', 'evidence_review')).toBe(true);
      expect(canTransitionSubmissionStatus('evidence_review', 'locked')).toBe(true);
      expect(canTransitionSubmissionStatus('locked', 'draft')).toBe(false);
      expect(canTransitionSubmissionStatus('locked', 'restated')).toBe(true);
      expect(isSubmissionResultLocked('submitted')).toBe(false);
      expect(isSubmissionResultLocked('approved')).toBe(true);
      expect(isSubmissionResultLocked('locked')).toBe(true);
      expect(isSubmissionResultLocked('restated')).toBe(true);
    });

    it('computes canonical deterministic SHA-256 hashes', () => {
      const mSha = computeMethodologySha256({
        indicatorVersionId: 'iv-1',
        code: 'M1',
        formulaKind: 'percentage',
        sourceKind: 'm360_service',
        config: {
          metricKey: 'service_sla_compliance_pct',
          excludeGracePeriodRecords: true,
          verifiedRecordsOnly: true,
          scaleDigits: 4,
        },
      });
      const eSha = computeCalculationExecutionSha256({
        indicatorVersionId: 'iv-1',
        methodologySha256: mSha,
        formulaKind: 'percentage',
        sourceKind: 'm360_service',
        reportingPeriodCode: 'Q1',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
        numeratorValue: '80.0000',
        denominatorValue: '100.0000',
        exclusionCount: 0,
        computedValue: '80.0000',
        computedText: null,
        outcome: 'achieved',
        isZeroDenominator: false,
        sourceDatasetVersions: [],
      });
      const rSha = computeIndicatorResultSha256({
        performancePlanVersionId: 'pv-1',
        indicatorVersionId: 'iv-1',
        reportingPeriodCode: 'Q1',
        sourceMode: 'automated_calculation',
        resultValue: '80.0000',
        resultText: null,
        milestoneCompleted: null,
        outcome: 'achieved',
        isZeroDenominator: false,
        executionSha256: eSha,
      });
      const aSha = computeAdjustmentSha256({
        indicatorResultId: 'res-1',
        submissionId: 'sub-1',
        originalValue: '80.0000',
        revisedValue: '79.5000',
        originalText: null,
        revisedText: null,
        originalOutcome: 'achieved',
        revisedOutcome: 'not_achieved',
        restatementReason: 'Audit verification correction',
        supportingEvidenceRef: 'AUD-1',
        requestedBy: 'u1',
        approvedBy: 'u2',
      });
      for (const h of [mSha, eSha, rSha, aSha]) {
        expect(h).toMatch(/^[a-f0-9]{64}$/);
      }
    });
  });

  describe('evaluateScorecardPeriod & computeBudgetPerformanceMetrics', () => {
    const sampleRows = [
      {
        indicatorDefinitionId: 'i1',
        indicatorCode: 'K1',
        indicatorName: 'Water SLA',
        groupName: 'Service Delivery',
        weightPct: '60.00',
        targetDirection: 'higher_is_better' as const,
        unitOfMeasure: '%',
        targetValue: '80.0000',
        thresholdMin: null,
        thresholdMax: null,
        actualValue: '84.0000',
        actualText: null,
        varianceValue: '4.0000',
        outcome: 'achieved' as const,
        submissionStatus: 'locked' as const,
        isZeroDenominator: false,
        isRestated: false,
      },
      {
        indicatorDefinitionId: 'i2',
        indicatorCode: 'K2',
        indicatorName: 'Capex Band',
        groupName: 'Finance',
        weightPct: '40.00',
        targetDirection: 'threshold_range' as const,
        unitOfMeasure: '%',
        targetValue: '95.0000',
        thresholdMin: '90.0000',
        thresholdMax: '100.0000',
        actualValue: '85.0000',
        actualText: null,
        varianceValue: '-5.0000',
        outcome: 'not_achieved' as const,
        submissionStatus: 'submitted' as const,
        isZeroDenominator: false,
        isRestated: false,
      },
      {
        indicatorDefinitionId: 'i3',
        indicatorCode: 'K3',
        indicatorName: 'Zero Denom',
        groupName: 'Finance',
        weightPct: null,
        targetDirection: 'higher_is_better' as const,
        unitOfMeasure: '%',
        targetValue: '90.0000',
        thresholdMin: null,
        thresholdMax: null,
        actualValue: null,
        actualText: null,
        varianceValue: null,
        outcome: 'not_applicable' as const,
        submissionStatus: 'calculated' as const,
        isZeroDenominator: true,
        isRestated: false,
      },
      {
        indicatorDefinitionId: 'i4',
        indicatorCode: 'K4',
        indicatorName: 'Indigent Pending',
        groupName: 'Social',
        weightPct: null,
        targetDirection: 'higher_is_better' as const,
        unitOfMeasure: 'households',
        targetValue: '1000',
        thresholdMin: null,
        thresholdMax: null,
        actualValue: null,
        actualText: null,
        varianceValue: null,
        outcome: 'insufficient_data' as const,
        submissionStatus: 'calculated' as const,
        isZeroDenominator: false,
        isRestated: false,
      },
      {
        indicatorDefinitionId: 'i5',
        indicatorCode: 'K5',
        indicatorName: 'Qualitative',
        groupName: 'Governance',
        weightPct: null,
        targetDirection: 'milestone' as const,
        unitOfMeasure: 'milestone',
        targetValue: null,
        thresholdMin: null,
        thresholdMax: null,
        actualValue: null,
        actualText: 'Under review',
        varianceValue: null,
        outcome: 'pending_verification' as const,
        submissionStatus: 'evidence_review' as const,
        isZeroDenominator: false,
        isRestated: false,
      },
    ];

    it('never generates a composite score unless explicitly authorised with compositeMethodologyRef', () => {
      const disabled = evaluateScorecardPeriod({
        allowCompositeScore: false,
        compositeMethodologyRef: null,
        rows: sampleRows,
      });
      expect(disabled.totalIndicators).toBe(5);
      expect(disabled.achievedCount).toBe(1);
      expect(disabled.notAchievedCount).toBe(1);
      expect(disabled.notApplicableCount).toBe(1);
      expect(disabled.insufficientDataCount).toBe(1);
      expect(disabled.pendingVerificationCount).toBe(1);
      expect(disabled.compositeScorePct).toBeNull();

      const authorised = evaluateScorecardPeriod({
        allowCompositeScore: true,
        compositeMethodologyRef: 'COUNCIL-RES-2026-WGT',
        rows: sampleRows,
      });
      expect(authorised.compositeScorePct).toBe('60.00');
      expect(authorised.compositeScoreNotice).toContain('COUNCIL-RES-2026-WGT');
    });

    it('computes exact ZAR budget variance & execution ratios while handling zero denominators safely', () => {
      const metrics = computeBudgetPerformanceMetrics({
        financialYearEnd: 2027,
        accountingBasis: 'accrual_actual',
        dataProvenanceLabel: 'public_periodic_treasury',
        originalBudgetZar: '1000000000.00',
        adjustedBudgetZar: '1050000000.00',
        actualExpenditureZar: '945000000.00',
        capitalBudgetZar: '250000000.00',
        capitalActualZar: '216000000.00',
        operationalBudgetZar: '800000000.00',
        operationalActualZar: '729000000.00',
        revenueActualZar: '980000000.00',
        grantAllocationZar: '150000000.00',
        grantExpenditureZar: '135000000.00',
        repairsMaintenanceZar: '58320000.00',
        subsidyExpenditureZar: '42000000.00',
        verifiedRevenueRecoveriesZar: '27450000.00',
        unverifiedRevenueExposureZar: '65000000.00',
      });
      expect(metrics.budgetVarianceZar).toBe('-105000000.00');
      expect(metrics.expenditureExecutionPct).toBe('90.00');
      expect(metrics.capexExecutionPct).toBe('86.40');
      expect(metrics.opexExecutionPct).toBe('91.13');
      expect(metrics.grantUtilisationPct).toBe('90.00');
      expect(metrics.repairsMaintenanceSharePct).toBe('8.00');
      expect(metrics.outcomeDisclaimer).toContain('Phase 5 §16');

      const zeroBudget = computeBudgetPerformanceMetrics({
        financialYearEnd: 2027,
        accountingBasis: 'cash_actual',
        dataProvenanceLabel: 'synthetic_demo',
        originalBudgetZar: '0.00',
        adjustedBudgetZar: null,
        actualExpenditureZar: '100.00',
        capitalBudgetZar: null,
        capitalActualZar: null,
        operationalBudgetZar: null,
        operationalActualZar: null,
        revenueActualZar: null,
        grantAllocationZar: null,
        grantExpenditureZar: null,
        repairsMaintenanceZar: null,
        subsidyExpenditureZar: null,
        verifiedRevenueRecoveriesZar: null,
        unverifiedRevenueExposureZar: null,
      });
      expect(zeroBudget.expenditureExecutionPct).toBeNull();
    });
  });

  describe('generateSyntheticGovernanceSprint3Dataset', () => {
    it('generates deterministic zero-PII Sprint 3 fixtures for all 8 metros', () => {
      for (const metro of GOVERNANCE_METRO_CODES) {
        const d1 = generateSyntheticGovernanceSprint3Dataset(metro);
        const d2 = generateSyntheticGovernanceSprint3Dataset(metro);
        expect(d1).toEqual(d2);
        expect(d1.isSynthetic).toBe(true);
        expect(d1.methodologies.length).toBe(6);
        expect(d1.results.length).toBe(8);

        const restated = d1.results.find((r) => r.submissionStatus === 'restated');
        expect(restated?.adjustment).not.toBeNull();
        expect(restated?.adjustment?.requestedBy).not.toBe(restated?.adjustment?.approvedBy);

        const zeroDen = d1.results.find((r) => r.isZeroDenominator);
        expect(zeroDen?.computedValue).toBeNull();
        expect(zeroDen?.outcome).toBe('not_applicable');

        const missing = d1.results.find((r) => r.outcome === 'insufficient_data');
        expect(missing?.computedValue).toBeNull();
      }
    });
  });
});
