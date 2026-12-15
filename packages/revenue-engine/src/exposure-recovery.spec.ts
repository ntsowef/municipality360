import Decimal from 'decimal.js';

import {
  computeOverlapGroupKey,
  deduplicateFinancialExposures,
  DEFAULT_REVENUE_ASSURANCE_RULES,
  isAllowedExposureStageTransition,
  RevenueRecoveryValidationError,
  RevenueSegregationOfDutiesError,
  ruleCodeForDiscrepancyCategory,
  validateRecoveryVerification,
} from './exposure-recovery.js';
import type { RevenueDiscrepancyFinding } from './reconciliation.js';

function makeFinding(overrides: Partial<RevenueDiscrepancyFinding>): RevenueDiscrepancyFinding {
  return {
    findingFingerprint: 'a'.repeat(64),
    category: 'incorrect_tariff_charge',
    severity: 'high',
    primaryEntityType: 'billing_record',
    primaryEntityRef: 'BILL-NMA-2026-07-W-0007',
    accountNumber: 'SYNTH-ACC-NMA-0007',
    meterNumber: 'SYNTH-MTR-W-NMA-0007',
    billingRef: 'BILL-NMA-2026-07-W-0007',
    tariffCode: 'WAT-DOM-IBT',
    expectedAmountInclVatZar: '848.07',
    actualAmountInclVatZar: '781.66',
    estimatedVarianceZar: '66.41',
    summary: 'Tariff charge variance indicator.',
    evidenceJson: {},
    indicatorOnly: true,
    ...overrides,
  };
}

describe('@m360/revenue-engine — Phase 4A Sprint 3 exposure deduplication, 12 rules & SoD recovery', () => {
  it('defines all 12 configurable Phase 4 §6 municipal revenue assurance rule templates cleanly', () => {
    expect(DEFAULT_REVENUE_ASSURANCE_RULES).toHaveLength(12);
    const codes = DEFAULT_REVENUE_ASSURANCE_RULES.map((r) => r.code);
    expect(new Set(codes).size).toBe(12);
    expect(codes[0]).toBe('M360-REV-001');
    expect(codes[11]).toBe('M360-REV-012');
    for (const rule of DEFAULT_REVENUE_ASSURANCE_RULES) {
      expect(rule.config.targetFactType).toBe('reconciliation_result');
      expect(rule.config.action.type).toBe('create_exception');
      expect(rule.config.conditions.all.length).toBeGreaterThanOrEqual(1);
    }
    expect(ruleCodeForDiscrepancyCategory('unbilled_consumption')).toBe('M360-REV-001');
    expect(ruleCodeForDiscrepancyCategory('duplicate_billing')).toBe('M360-REV-002');
    expect(ruleCodeForDiscrepancyCategory('incorrect_tariff_charge')).toBe('M360-REV-003');
    expect(ruleCodeForDiscrepancyCategory('prolonged_estimated_reading')).toBe('M360-REV-004');
    expect(ruleCodeForDiscrepancyCategory('missing_meter_reading')).toBe('M360-REV-005');
    expect(ruleCodeForDiscrepancyCategory('unallocated_payment')).toBe('M360-REV-007');
    expect(ruleCodeForDiscrepancyCategory('missing_vending_record')).toBe('M360-REV-008');
    expect(ruleCodeForDiscrepancyCategory('unreconciled_account_balance')).toBe('M360-REV-009');
  });

  it('prevents double-counting across overlapping anomalies on the same account + meter + period to the exact cent', () => {
    const muni = '019b1000-0000-7000-8000-000000000001';
    const fTariff = makeFinding({
      findingFingerprint: '1'.repeat(64),
      category: 'incorrect_tariff_charge',
      estimatedVarianceZar: '66.41',
    });
    const fDupSameMeter = makeFinding({
      findingFingerprint: '2'.repeat(64),
      category: 'duplicate_billing',
      primaryEntityRef: 'SYNTH-ACC-NMA-0007:SYNTH-MTR-W-NMA-0007:2026-07',
      estimatedVarianceZar: '781.66',
    });
    const fSuspenseOther = makeFinding({
      findingFingerprint: '3'.repeat(64),
      category: 'unallocated_payment',
      primaryEntityType: 'payment',
      primaryEntityRef: 'PAY-NMA-2026-07-UNALLOC-01',
      accountNumber: null,
      meterNumber: null,
      billingRef: null,
      tariffCode: null,
      estimatedVarianceZar: '1450.00',
    });

    const result = deduplicateFinancialExposures({
      municipalityId: muni,
      periodCode: '2026-07',
      findings: [fTariff, fDupSameMeter, fSuspenseOther],
    });

    // fTariff (66.41) and fDupSameMeter (781.66) share the same account+meter overlap group:
    // primary = 781.66, suppressed = 66.41. Suspense = 1450.00 in separate group.
    expect(result.overlapGroupCount).toBe(2);
    expect(result.suppressedFindingCount).toBe(1);
    expect(result.grossExposureZar).toBe('2298.07');
    expect(result.netDeduplicatedExposureZar).toBe('2231.66');
    expect(result.overlapSuppressedZar).toBe('66.41');

    // Exact conservation invariant: gross === net + suppressed
    expect(
      new Decimal(result.netDeduplicatedExposureZar)
        .plus(new Decimal(result.overlapSuppressedZar))
        .toFixed(2),
    ).toBe(result.grossExposureZar);

    const suppressedRow = result.exposures.find((e) => e.finding.findingFingerprint === '1'.repeat(64));
    expect(suppressedRow?.isPrimaryInOverlapGroup).toBe(false);
    expect(suppressedRow?.deduplicatedExposureZar).toBe('0.00');
    expect(suppressedRow?.supersededByFingerprint).toBe('2'.repeat(64));

    // Deterministic overlap group keys
    const k1 = computeOverlapGroupKey({
      municipalityId: muni,
      periodCode: '2026-07',
      accountNumber: 'SYNTH-ACC-NMA-0007',
      meterNumber: 'SYNTH-MTR-W-NMA-0007',
      primaryEntityType: 'billing_record',
      primaryEntityRef: 'A',
    });
    const k2 = computeOverlapGroupKey({
      municipalityId: muni,
      periodCode: '2026-07',
      accountNumber: 'synth-acc-nma-0007',
      meterNumber: 'synth-mtr-w-nma-0007',
      primaryEntityType: 'billing_record',
      primaryEntityRef: 'B',
    });
    expect(k1).toBe(k2);
    expect(k1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('enforces 6-stage lifecycle transitions and strict Segregation of Duties on recovery verification', () => {
    expect(isAllowedExposureStageTransition('potential_exposure', 'under_investigation')).toBe(true);
    expect(isAllowedExposureStageTransition('potential_exposure', 'actual_recovery')).toBe(false);
    expect(isAllowedExposureStageTransition('under_investigation', 'confirmed_billing_error')).toBe(true);
    expect(isAllowedExposureStageTransition('confirmed_billing_error', 'authorised_correction')).toBe(true);
    expect(isAllowedExposureStageTransition('authorised_correction', 'verified_adjustment')).toBe(true);
    expect(isAllowedExposureStageTransition('verified_adjustment', 'actual_recovery')).toBe(true);
    expect(isAllowedExposureStageTransition('actual_recovery', 'potential_exposure')).toBe(false);

    // Self-verification blocked (recorder === verifier)
    expect(() =>
      validateRecoveryVerification({
        recordedBySubject: 'finance-maker-1',
        verifierSubject: 'finance-maker-1',
        verifiedAdjustmentZar: '66.41',
        confirmedRecoverableAmountZar: '66.41',
        actualRecoveredAmountZar: '66.41',
        verificationNote: 'ERP journal JRN-2026-08-01 confirmed.',
      }),
    ).toThrow(RevenueSegregationOfDutiesError);

    // Investigator self-verification blocked
    expect(() =>
      validateRecoveryVerification({
        recordedBySubject: 'finance-maker-1',
        investigatedBySubject: 'rev-investigator-1',
        verifierSubject: 'rev-investigator-1',
        verifiedAdjustmentZar: '66.41',
        confirmedRecoverableAmountZar: '66.41',
        actualRecoveredAmountZar: '0.00',
        verificationNote: 'ERP journal confirmed.',
      }),
    ).toThrow(RevenueSegregationOfDutiesError);

    // Actual > confirmed rejected
    expect(() =>
      validateRecoveryVerification({
        recordedBySubject: 'finance-maker-1',
        verifierSubject: 'independent-verifier-2',
        verifiedAdjustmentZar: '66.41',
        confirmedRecoverableAmountZar: '66.41',
        actualRecoveredAmountZar: '100.00',
        verificationNote: 'Receipt exceeds confirmed recoverable amount.',
      }),
    ).toThrow(RevenueRecoveryValidationError);

    // Independent verification with zero cash received -> verified_adjustment
    const adjOnly = validateRecoveryVerification({
      recordedBySubject: 'finance-maker-1',
      investigatedBySubject: 'rev-investigator-1',
      verifierSubject: 'independent-verifier-2',
      verifiedAdjustmentZar: '66.41',
      confirmedRecoverableAmountZar: '66.41',
      actualRecoveredAmountZar: '0.00',
      verificationNote: 'Verified ERP billing correction journal #JRN-7741.',
    });
    expect(adjOnly.nextRecoveryStatus).toBe('verified_adjustment');
    expect(adjOnly.nextExposureStage).toBe('verified_adjustment');

    // Independent verification with cash collected -> actual_recovery_confirmed
    const cashConfirmed = validateRecoveryVerification({
      recordedBySubject: 'finance-maker-1',
      investigatedBySubject: 'rev-investigator-1',
      verifierSubject: 'independent-verifier-2',
      verifiedAdjustmentZar: '66.41',
      confirmedRecoverableAmountZar: '66.41',
      actualRecoveredAmountZar: '66.41',
      verificationNote: 'Verified EFT settlement receipt #RCP-9910 against JRN-7741.',
    });
    expect(cashConfirmed.nextRecoveryStatus).toBe('actual_recovery_confirmed');
    expect(cashConfirmed.nextExposureStage).toBe('actual_recovery');
  });
});
