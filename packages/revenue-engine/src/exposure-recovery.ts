import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';

import type { RevenueDiscrepancyFinding } from './reconciliation.js';

export const FINANCIAL_EXPOSURE_STAGES = [
  'potential_exposure',
  'under_investigation',
  'confirmed_billing_error',
  'authorised_correction',
  'verified_adjustment',
  'actual_recovery',
  'closed_no_action',
] as const;
export type FinancialExposureStage = (typeof FINANCIAL_EXPOSURE_STAGES)[number];

export const REVENUE_RECOVERY_STATUSES = [
  'pending_verification',
  'verified_adjustment',
  'actual_recovery_confirmed',
  'rejected',
] as const;
export type RevenueRecoveryStatus = (typeof REVENUE_RECOVERY_STATUSES)[number];

/**
 * Valid backend-enforced progression transitions for a FinancialExposure indicator (Phase 4 §6,
 * AGENTS.md C4 & C5). `verified_adjustment` and `actual_recovery` are entered exclusively via the
 * independent recovery verification workflow (never directly via stage advance).
 */
export const ALLOWED_EXPOSURE_STAGE_TRANSITIONS: Record<
  FinancialExposureStage,
  readonly FinancialExposureStage[]
> = {
  potential_exposure: ['under_investigation', 'closed_no_action'],
  under_investigation: ['confirmed_billing_error', 'closed_no_action'],
  confirmed_billing_error: ['authorised_correction', 'closed_no_action'],
  authorised_correction: ['verified_adjustment', 'closed_no_action'],
  verified_adjustment: ['actual_recovery'],
  actual_recovery: [],
  closed_no_action: ['under_investigation'],
};

export function isAllowedExposureStageTransition(
  from: FinancialExposureStage,
  to: FinancialExposureStage,
): boolean {
  return ALLOWED_EXPOSURE_STAGE_TRANSITIONS[from].includes(to);
}

const CATEGORY_DEDUP_PRIORITY: Record<string, number> = {
  incorrect_tariff_charge: 10,
  duplicate_billing: 20,
  unbilled_consumption: 30,
  unreconciled_account_balance: 40,
  unallocated_payment: 50,
  missing_vending_record: 60,
  missing_meter_reading: 70,
  prolonged_estimated_reading: 80,
};

/**
 * Computes a deterministic 64-char SHA-256 overlap grouping key so multiple anomalies impacting
 * the same municipal account + utility meter in the same billing period never double-count
 * potential financial exposure (Phase 4 §6, AGENTS.md C5).
 */
export function computeOverlapGroupKey(input: {
  municipalityId: string;
  periodCode: string;
  accountNumber: string | null;
  meterNumber: string | null;
  primaryEntityType: string;
  primaryEntityRef: string;
}): string {
  const acct = input.accountNumber?.trim().toUpperCase() ?? '';
  const mtr = input.meterNumber?.trim().toUpperCase() ?? '';
  let scopePart: string;
  if (acct && mtr) {
    scopePart = `ACCT:${acct}|MTR:${mtr}`;
  } else if (acct) {
    scopePart = `ACCT:${acct}|${input.primaryEntityType}|${input.primaryEntityRef.trim().toUpperCase()}`;
  } else {
    scopePart = `UNASSIGNED|${input.primaryEntityType}|${input.primaryEntityRef.trim().toUpperCase()}`;
  }
  const canonical = `${input.municipalityId.toLowerCase()}|${input.periodCode}|${scopePart}`;
  return createHash('sha256').update(canonical).digest('hex');
}

export interface DeduplicatedFinancialExposure {
  finding: RevenueDiscrepancyFinding;
  overlapGroupKey: string;
  grossExposureZar: string;
  deduplicatedExposureZar: string;
  isPrimaryInOverlapGroup: boolean;
  supersededByFingerprint: string | null;
  recommendedRuleCode: string;
}

export interface ExposureDeduplicationResult {
  periodCode: string;
  grossExposureZar: string;
  netDeduplicatedExposureZar: string;
  overlapSuppressedZar: string;
  totalFindings: number;
  overlapGroupCount: number;
  suppressedFindingCount: number;
  exposures: DeduplicatedFinancialExposure[];
}

const ZERO = new Decimal(0);

function absMoney(raw: string | null): Decimal {
  if (!raw) return ZERO;
  const d = new Decimal(raw);
  return d.isNegative() ? d.negated() : d;
}

/**
 * Maps a Sprint 2 discrepancy category to its corresponding configurable `M360-REV-*` rule code
 * in Phase 3's shared `tenant.business_rule` catalogue.
 */
export function ruleCodeForDiscrepancyCategory(category: string): string {
  switch (category) {
    case 'unbilled_consumption':
      return 'M360-REV-001';
    case 'duplicate_billing':
      return 'M360-REV-002';
    case 'incorrect_tariff_charge':
      return 'M360-REV-003';
    case 'prolonged_estimated_reading':
      return 'M360-REV-004';
    case 'missing_meter_reading':
      return 'M360-REV-005';
    case 'unallocated_payment':
      return 'M360-REV-007';
    case 'missing_vending_record':
      return 'M360-REV-008';
    case 'unreconciled_account_balance':
      return 'M360-REV-009';
    default:
      return 'M360-REV-001';
  }
}

/**
 * Deterministically deduplicates overlapping financial exposure indicators across the same
 * `(municipalityId, periodCode, accountNumber, meterNumber)` so executive totals never
 * double-count exposure. Strictly preserves `grossExposureZar = netDeduplicatedExposureZar + overlapSuppressedZar`
 * to the exact cent using `Decimal.js`.
 */
export function deduplicateFinancialExposures(input: {
  municipalityId: string;
  periodCode: string;
  findings: readonly RevenueDiscrepancyFinding[];
}): ExposureDeduplicationResult {
  const groups = new Map<
    string,
    Array<{ finding: RevenueDiscrepancyFinding; gross: Decimal; overlapGroupKey: string }>
  >();

  for (const finding of input.findings) {
    const overlapGroupKey = computeOverlapGroupKey({
      municipalityId: input.municipalityId,
      periodCode: input.periodCode,
      accountNumber: finding.accountNumber,
      meterNumber: finding.meterNumber,
      primaryEntityType: finding.primaryEntityType,
      primaryEntityRef: finding.primaryEntityRef,
    });
    const gross = absMoney(finding.estimatedVarianceZar);
    const list = groups.get(overlapGroupKey) ?? [];
    list.push({ finding, gross, overlapGroupKey });
    groups.set(overlapGroupKey, list);
  }

  let totalGross = ZERO;
  let totalNet = ZERO;
  let totalSuppressed = ZERO;
  let suppressedFindingCount = 0;
  const exposures: DeduplicatedFinancialExposure[] = [];

  for (const [, members] of groups) {
    members.sort((a, b) => {
      const cmpAmt = b.gross.comparedTo(a.gross);
      if (cmpAmt !== 0) return cmpAmt;
      const prioA = CATEGORY_DEDUP_PRIORITY[a.finding.category] ?? 99;
      const prioB = CATEGORY_DEDUP_PRIORITY[b.finding.category] ?? 99;
      if (prioA !== prioB) return prioA - prioB;
      return a.finding.findingFingerprint.localeCompare(b.finding.findingFingerprint);
    });

    const primary = members[0];
    if (!primary) continue;

    for (let i = 0; i < members.length; i += 1) {
      const item = members[i];
      if (!item) continue;
      const isPrimary = i === 0;
      const dedupAmt = isPrimary ? item.gross : ZERO;
      totalGross = totalGross.plus(item.gross);
      if (isPrimary) {
        totalNet = totalNet.plus(item.gross);
      } else {
        totalSuppressed = totalSuppressed.plus(item.gross);
        suppressedFindingCount += 1;
      }

      exposures.push({
        finding: item.finding,
        overlapGroupKey: item.overlapGroupKey,
        grossExposureZar: item.gross.toFixed(2),
        deduplicatedExposureZar: dedupAmt.toFixed(2),
        isPrimaryInOverlapGroup: isPrimary,
        supersededByFingerprint: isPrimary ? null : primary.finding.findingFingerprint,
        recommendedRuleCode: ruleCodeForDiscrepancyCategory(item.finding.category),
      });
    }
  }

  // Deterministic output order: primary highest-exposure first, then fingerprint
  exposures.sort((a, b) => {
    const cmp = new Decimal(b.deduplicatedExposureZar).comparedTo(new Decimal(a.deduplicatedExposureZar));
    if (cmp !== 0) return cmp;
    return a.finding.findingFingerprint.localeCompare(b.finding.findingFingerprint);
  });

  return {
    periodCode: input.periodCode,
    grossExposureZar: totalGross.toFixed(2),
    netDeduplicatedExposureZar: totalNet.toFixed(2),
    overlapSuppressedZar: totalSuppressed.toFixed(2),
    totalFindings: input.findings.length,
    overlapGroupCount: groups.size,
    suppressedFindingCount,
    exposures,
  };
}

export class RevenueSegregationOfDutiesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RevenueSegregationOfDutiesError';
  }
}

export class RevenueRecoveryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RevenueRecoveryValidationError';
  }
}

export interface RecoveryVerificationInput {
  recordedBySubject: string;
  investigatedBySubject?: string | null;
  verifierSubject: string;
  verifiedAdjustmentZar: string;
  confirmedRecoverableAmountZar: string;
  actualRecoveredAmountZar: string;
  verificationNote: string;
}

export interface ValidatedRecoveryVerification {
  verifiedAdjustmentZar: string;
  confirmedRecoverableAmountZar: string;
  actualRecoveredAmountZar: string;
  nextRecoveryStatus: 'verified_adjustment' | 'actual_recovery_confirmed';
  nextExposureStage: 'verified_adjustment' | 'actual_recovery';
}

/**
 * Validates independent verification of a municipal revenue recovery record, enforcing strict
 * Segregation of Duties (verifier !== recorder and verifier !== investigator) and exact
 * non-negative `Decimal(18,2)` accounting invariants (AGENTS.md C5).
 */
export function validateRecoveryVerification(
  input: RecoveryVerificationInput,
): ValidatedRecoveryVerification {
  const verifier = input.verifierSubject.trim();
  const recorder = input.recordedBySubject.trim();
  const investigator = input.investigatedBySubject?.trim() ?? '';

  if (!verifier) {
    throw new RevenueRecoveryValidationError('Verifier subject is required.');
  }
  if (verifier === recorder) {
    throw new RevenueSegregationOfDutiesError(
      'Segregation of Duties violation: the user who recorded a recovery claim cannot verify it.',
    );
  }
  if (investigator && verifier === investigator) {
    throw new RevenueSegregationOfDutiesError(
      'Segregation of Duties violation: the investigator of an exposure cannot independently verify its recovery.',
    );
  }
  if (input.verificationNote.trim().length < 8) {
    throw new RevenueRecoveryValidationError(
      'Verification note must contain at least 8 characters documenting ERP adjustment or receipt proof.',
    );
  }

  let verifiedAdj: Decimal;
  let confirmedRec: Decimal;
  let actualRec: Decimal;
  try {
    verifiedAdj = new Decimal(input.verifiedAdjustmentZar);
    confirmedRec = new Decimal(input.confirmedRecoverableAmountZar);
    actualRec = new Decimal(input.actualRecoveredAmountZar);
  } catch {
    throw new RevenueRecoveryValidationError('Recovery monetary amounts must be valid decimal strings.');
  }

  if (verifiedAdj.isNegative() || confirmedRec.isNegative() || actualRec.isNegative()) {
    throw new RevenueRecoveryValidationError('Recovery and adjustment amounts cannot be negative.');
  }
  if (actualRec.greaterThan(confirmedRec)) {
    throw new RevenueRecoveryValidationError(
      'Actual recovered amount cannot exceed the confirmed recoverable amount.',
    );
  }

  const hasCashRecovery = actualRec.greaterThan(ZERO);
  return {
    verifiedAdjustmentZar: verifiedAdj.toFixed(2),
    confirmedRecoverableAmountZar: confirmedRec.toFixed(2),
    actualRecoveredAmountZar: actualRec.toFixed(2),
    nextRecoveryStatus: hasCashRecovery ? 'actual_recovery_confirmed' : 'verified_adjustment',
    nextExposureStage: hasCashRecovery ? 'actual_recovery' : 'verified_adjustment',
  };
}

/**
 * Declarative rule template compatible with Phase 3 `@m360/rules-engine` `businessRuleConfigSchema`
 * (closed JSON AST, zero user scripts, ADR-0020).
 */
export interface RevenueRuleSeedTemplate {
  code: string;
  name: string;
  description: string;
  discrepancyClass: string;
  config: {
    targetFactType: 'reconciliation_result';
    severity: 'low' | 'medium' | 'high' | 'critical';
    priority: number;
    departmentScope: string | null;
    suppressionWindowMinutes: number;
    conditions: {
      all: Array<{
        field: string;
        operator: 'EQUALS' | 'IN' | 'GT' | 'GTE';
        value: string | number | boolean | string[];
      }>;
    };
    action: {
      type: 'create_exception';
      category:
        | 'duplicate_transaction'
        | 'reconciliation_gap'
        | 'data_quality'
        | 'referential_integrity'
        | 'evidence_gap';
      assignmentGroup: string;
      investigationDeadlineHours: number;
      requireIndependentVerification: boolean;
      summaryTemplate: string;
    };
  };
}

/**
 * All 12 configurable Phase 4 §6 municipal revenue assurance rule classes (`M360-REV-001` – `M360-REV-012`),
 * strictly generic & parameterised — zero municipality-specific branching (AGENTS.md C1, C4).
 */
export const DEFAULT_REVENUE_ASSURANCE_RULES: readonly RevenueRuleSeedTemplate[] = [
  {
    code: 'M360-REV-001',
    name: 'Missing Billing Record / Unbilled Consumption',
    description:
      'Flags active utility meters with recorded positive consumption and zero non-reversed consumption billing records in the period.',
    discrepancyClass: 'unbilled_consumption',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 10,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'unbilled_consumption' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'REVENUE_ASSURANCE',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate:
          'Recorded utility consumption lacks a matching period billing record (review indicator).',
      },
    },
  },
  {
    code: 'M360-REV-002',
    name: 'Duplicate Billing Charge',
    description:
      'Flags duplicate non-reversed consumption billing charges raised for the same account, meter, and period.',
    discrepancyClass: 'duplicate_billing',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 12,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'duplicate_billing' }],
      },
      action: {
        type: 'create_exception',
        category: 'duplicate_transaction',
        assignmentGroup: 'REVENUE_ASSURANCE',
        investigationDeadlineHours: 24,
        requireIndependentVerification: true,
        summaryTemplate: 'Duplicate non-reversed consumption billing lines detected for review.',
      },
    },
  },
  {
    code: 'M360-REV-003',
    name: 'Incorrect Tariff Charge',
    description:
      'Flags billing charges whose billed ZAR total diverges from the effective-dated historical tariff schedule beyond configured tolerance.',
    discrepancyClass: 'incorrect_tariff_charge',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 15,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'incorrect_tariff_charge' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'REVENUE_TARIFF_REVIEW',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate:
          'Billed charge differs from effective municipal tariff calculation (indicator only).',
      },
    },
  },
  {
    code: 'M360-REV-004',
    name: 'Prolonged Estimated Meter Readings',
    description:
      'Flags conventional meters billed on consecutive estimated readings meeting or exceeding the configured monthly threshold.',
    discrepancyClass: 'prolonged_estimated_reading',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'medium',
      priority: 25,
      departmentScope: 'UTILITY_METERING',
      suppressionWindowMinutes: 2880,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'prolonged_estimated_reading' }],
      },
      action: {
        type: 'create_exception',
        category: 'data_quality',
        assignmentGroup: 'METERING_OPERATIONS',
        investigationDeadlineHours: 96,
        requireIndependentVerification: false,
        summaryTemplate:
          'Meter exceeds consecutive estimated reading threshold; physical verification recommended.',
      },
    },
  },
  {
    code: 'M360-REV-005',
    name: 'Missing Reading / Abnormal Consumption',
    description:
      'Flags active meters missing a period reading or displaying abnormal consumption deviations requiring meter inspection.',
    discrepancyClass: 'missing_meter_reading',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'medium',
      priority: 28,
      departmentScope: 'UTILITY_METERING',
      suppressionWindowMinutes: 2880,
      conditions: {
        all: [
          {
            field: 'category',
            operator: 'IN',
            value: ['missing_meter_reading', 'abnormal_consumption'],
          },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'data_quality',
        assignmentGroup: 'METERING_OPERATIONS',
        investigationDeadlineHours: 72,
        requireIndependentVerification: false,
        summaryTemplate: 'Active meter missing reading or showing abnormal period consumption indicator.',
      },
    },
  },
  {
    code: 'M360-REV-006',
    name: 'Incorrect Meter-to-Account Relationship',
    description:
      'Flags active meters lacking a valid customer account link or mapped to an inactive/closed account or mismatched customer category.',
    discrepancyClass: 'incorrect_meter_account_link',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 18,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 2880,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'incorrect_meter_account_link' }],
      },
      action: {
        type: 'create_exception',
        category: 'referential_integrity',
        assignmentGroup: 'REVENUE_MASTER_DATA',
        investigationDeadlineHours: 72,
        requireIndependentVerification: true,
        summaryTemplate: 'Meter-to-account linkage or category mismatch requires master-data review.',
      },
    },
  },
  {
    code: 'M360-REV-007',
    name: 'Unallocated Customer Payment',
    description:
      'Flags customer payments held in suspense with positive unallocated balances awaiting manual cashier reconciliation.',
    discrepancyClass: 'unallocated_payment',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'medium',
      priority: 30,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'unallocated_payment' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'CASHBOOK_RECONCILIATION',
        investigationDeadlineHours: 48,
        requireIndependentVerification: false,
        summaryTemplate: 'Unallocated customer payment receipt awaits manual account allocation.',
      },
    },
  },
  {
    code: 'M360-REV-008',
    name: 'Missing Prepaid Vending Record',
    description:
      'Flags active linked prepaid meters with zero vending tokens in the period (review indicator for meter fault, vacancy, or bypass — never assumed misconduct).',
    discrepancyClass: 'missing_vending_record',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'medium',
      priority: 32,
      departmentScope: 'UTILITY_METERING',
      suppressionWindowMinutes: 2880,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'missing_vending_record' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'PREPAID_ASSURANCE',
        investigationDeadlineHours: 96,
        requireIndependentVerification: false,
        summaryTemplate:
          'Active prepaid meter recorded zero vending tokens in the billing period (review indicator).',
      },
    },
  },
  {
    code: 'M360-REV-009',
    name: 'Unreconciled Account / Payment Allocation Balance',
    description:
      'Flags payments marked allocated whose underlying allocation lines diverge from payment net amount beyond R 0.01.',
    discrepancyClass: 'unreconciled_account_balance',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 16,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'unreconciled_account_balance' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'CASHBOOK_RECONCILIATION',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate: 'Allocated payment total does not reconcile to billing allocation lines.',
      },
    },
  },
  {
    code: 'M360-REV-010',
    name: 'Incorrect Property or Utility Rebate',
    description:
      'Flags property rates or service rebates inconsistent with municipal valuation category or configured rebate policy.',
    discrepancyClass: 'incorrect_rebate',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'medium',
      priority: 35,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 2880,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'incorrect_rebate' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'RATES_AND_REBATES',
        investigationDeadlineHours: 72,
        requireIndependentVerification: true,
        summaryTemplate:
          'Applied property or utility rebate requires verification against approved rebate policy.',
      },
    },
  },
  {
    code: 'M360-REV-011',
    name: 'Missing Indigent Free Basic Services Subsidy',
    description:
      'Flags indigent-flagged customer accounts missing expected Free Basic Services (FBS) credits in period billing or vending.',
    discrepancyClass: 'missing_indigent_subsidy',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 14,
      departmentScope: 'INDIGENT_AND_REVENUE',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'missing_indigent_subsidy' }],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'INDIGENT_SUBSIDY_REVIEW',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate: 'Indigent-flagged account missing expected Free Basic Services subsidy credit.',
      },
    },
  },
  {
    code: 'M360-REV-012',
    name: 'Unsupported Manual Account Adjustment',
    description:
      'Flags manual ERP billing adjustments exceeding municipal materiality threshold without a valid supporting approval reference.',
    discrepancyClass: 'unsupported_account_adjustment',
    config: {
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 11,
      departmentScope: 'REVENUE_SERVICES',
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'category', operator: 'EQUALS', value: 'unsupported_account_adjustment' }],
      },
      action: {
        type: 'create_exception',
        category: 'evidence_gap',
        assignmentGroup: 'INTERNAL_REVENUE_AUDIT',
        investigationDeadlineHours: 24,
        requireIndependentVerification: true,
        summaryTemplate: 'Manual billing adjustment lacks verifiable authorisation evidence.',
      },
    },
  },
];
