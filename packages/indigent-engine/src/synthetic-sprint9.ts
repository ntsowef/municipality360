import type {
  AppealDecisionOutcomeCode,
  DeclineReasonCode,
  ReassessmentTriggerTypeCode,
} from './lifecycle-types.js';
import type { ApplicationChannelCode } from './types.js';

const SUPPORTED_METROS = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;

function normaliseMetroCode(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!(SUPPORTED_METROS as readonly string[]).includes(upper)) {
    throw new Error(`Unsupported SA metro code "${code}". Expected one of: ${SUPPORTED_METROS.join(', ')}.`);
  }
  return upper;
}

export interface SyntheticApplicationDecisionFixture {
  applicationRef: string;
  outcome: 'approved' | 'declined';
  declineReasonCode: DeclineReasonCode | null;
  decisionNote: string;
  effectiveFrom: string;
  decidedBy: string;
  beneficiaryRef?: string;
  registrationRef?: string;
}

export interface SyntheticExpiredRegistrationFixture {
  householdRef: string;
  applicationRef: string;
  beneficiaryRef: string;
  registrationRef: string;
  effectiveFrom: string;
  effectiveTo: string;
  renewalDueDate: string;
  submittedBy: string;
  approvedBy: string;
  approvalNote: string;
}

export interface SyntheticRenewalFixture {
  registrationRef: string;
  renewalRef: string;
  channel: ApplicationChannelCode;
  declaredGrossMonthlyIncomeZar: string | null;
  hasHouseholdChanges: boolean;
  changeSummary: string | null;
  alternativeEvidenceUsed: boolean;
  submittedBy: string;
}

export interface SyntheticReassessmentFixture {
  registrationRef: string;
  reassessmentRef: string;
  triggerType: ReassessmentTriggerTypeCode;
  triggerReason: string;
  reassessedMonthlyIncomeZar: string | null;
  initiatedBy: string;
}

export interface SyntheticAppealFixture {
  applicationRef: string;
  appealRef: string;
  appealGrounds: string;
  lodgedBy: string;
  lodgedDateIso: string;
  decisionRef: string;
  decisionOutcome: AppealDecisionOutcomeCode;
  decisionRationale: string;
  decidedBy: string;
}

export interface SyntheticIndigentSprint9Dataset {
  metroCode: string;
  isSynthetic: true;
  applicationDecisions: SyntheticApplicationDecisionFixture[];
  expiredRegistration: SyntheticExpiredRegistrationFixture;
  renewals: SyntheticRenewalFixture[];
  reassessments: SyntheticReassessmentFixture[];
  appeals: SyntheticAppealFixture[];
}

/**
 * Generates deterministic, zero-PII Phase 4C Sprint 9 synthetic lifecycle fixtures for any of the
 * 8 South African metropolitan municipalities (Scenarios #9, #10, #14, #15 & #16 continuity).
 *
 * Strictly labelled `isSynthetic = true` (AGENTS.md C7) and never enters production tenants.
 */
export function generateSyntheticIndigentSprint9Dataset(
  metroCodeInput: string,
): SyntheticIndigentSprint9Dataset {
  const metro = normaliseMetroCode(metroCodeInput);

  return {
    metroCode: metro,
    isSynthetic: true,
    applicationDecisions: [
      {
        // Scenario #9 & #10: Multi-member formal household meets threshold -> independent approval & Beneficiary registration
        applicationRef: `APP-${metro}-2026-7001`,
        outcome: 'approved',
        declineReasonCode: null,
        decisionNote:
          'Synthetic Scenario #9: Independent officer approved multi-member household following verified income (R 3 800.00 <= R 4 500.00 policy threshold).',
        effectiveFrom: '2026-07-01',
        decidedBy: 'indigent-approver-1',
        beneficiaryRef: `BEN-${metro}-7001`,
        registrationRef: `REG-${metro}-2026-7001`,
      },
      {
        // Scenario #9 + #16 Continuity: Accountless informal household approved after fallback field verification (never auto-rejected)
        applicationRef: `APP-${metro}-2026-7002`,
        outcome: 'approved',
        declineReasonCode: null,
        decisionNote:
          'Synthetic Scenario #9/#16 continuity: Approved accountless informal household after ward-office sworn affidavit and confirmed field visit despite unavailable external verification adapter.',
        effectiveFrom: '2026-07-01',
        decidedBy: 'indigent-approver-1',
        beneficiaryRef: `BEN-${metro}-7002`,
        registrationRef: `REG-${metro}-2026-7002`,
      },
      {
        // Scenario #15 precursor: Household above policy income threshold declined with structured reason code
        applicationRef: `APP-${metro}-2026-7005`,
        outcome: 'declined',
        declineReasonCode: 'INCOME_ABOVE_POLICY_THRESHOLD',
        decisionNote:
          'Synthetic Scenario #15: Verified monthly household income (R 8 500.00) exceeds demonstration policy threshold (R 4 500.00). Applicant informed of 30-day appeal rights.',
        effectiveFrom: '2026-07-15',
        decidedBy: 'indigent-approver-1',
      },
    ],
    // Scenario #14: Historical registration expired on 2026-06-30 (essential services protected — never auto-disconnected)
    expiredRegistration: {
      householdRef: `HH-${metro}-7003`,
      applicationRef: `APP-${metro}-2026-7003`,
      beneficiaryRef: `BEN-${metro}-7003`,
      registrationRef: `REG-${metro}-2025-7003-EXP`,
      effectiveFrom: '2025-07-01',
      effectiveTo: '2026-06-30',
      renewalDueDate: '2026-05-01',
      submittedBy: 'indigent-intake-officer-1',
      approvedBy: 'indigent-approver-1',
      approvalNote:
        'Synthetic Scenario #14: Prior FY2025/26 pensioner household indigent registration now expired and queued for assisted renewal without service disconnection.',
    },
    renewals: [
      {
        registrationRef: `REG-${metro}-2025-7003-EXP`,
        renewalRef: `REN-${metro}-2026-7003`,
        channel: 'walk_in',
        declaredGrossMonthlyIncomeZar: '2190.00',
        hasHouseholdChanges: false,
        changeSummary:
          'No change in pensioner-headed household composition; SASSA old-age pension remains sole income.',
        alternativeEvidenceUsed: false,
        submittedBy: 'indigent-intake-officer-1',
      },
    ],
    reassessments: [
      {
        registrationRef: `REG-${metro}-2025-7003-EXP`,
        reassessmentRef: `REASS-${metro}-2026-7003`,
        triggerType: 'renewal_review',
        triggerReason:
          'Synthetic Scenario #14: Scheduled annual renewal reassessment for expired pensioner household registration.',
        reassessedMonthlyIncomeZar: '2190.00',
        initiatedBy: 'indigent-intake-officer-1',
      },
      {
        registrationRef: `REG-${metro}-2026-7001`,
        reassessmentRef: `REASS-${metro}-2026-7001-NULL`,
        triggerType: 'income_change',
        triggerReason:
          'Synthetic NULL != 0 check: Pending seasonal informal-income verification; missing value must request additional information rather than coercing to R 0.00.',
        reassessedMonthlyIncomeZar: null,
        initiatedBy: 'indigent-intake-officer-1',
      },
    ],
    appeals: [
      {
        // Scenario #15: Applicant lodges timely appeal against 7005 decline; independent appeals officer decides with dual SoD
        applicationRef: `APP-${metro}-2026-7005`,
        appealRef: `APL-${metro}-2026-7005`,
        appealGrounds:
          'Synthetic Scenario #15: Primary breadwinner retrenched after initial income capture; updated sworn affidavit and UIF notice show household monthly income reduced below R 4 500.00.',
        lodgedBy: 'indigent-intake-officer-2',
        lodgedDateIso: '2026-07-25',
        decisionRef: `APLDEC-${metro}-2026-7005-R1`,
        decisionOutcome: 'remitted_for_reassessment',
        decisionRationale:
          'Synthetic Scenario #15: Independent appeals officer reviewed retrenchment notice and remitted application to pending_review for updated income reassessment.',
        decidedBy: 'indigent-appeals-chair-1',
      },
    ],
  };
}
