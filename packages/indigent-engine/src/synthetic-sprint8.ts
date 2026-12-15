import type {
  DocumentVerificationStatusCode,
  FieldVerificationStatusCode,
  IncomeSourceTypeCode,
  VerificationProviderTypeCode,
} from './assessment-types.js';

const SUPPORTED_METROS = new Set(['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH']);

function normaliseMetroCode(input: string): string {
  const upper = input.trim().toUpperCase();
  return SUPPORTED_METROS.has(upper) ? upper : 'NMA';
}

export interface SyntheticIncomeDeclarationSeed {
  declarationRef: string;
  applicationRef: string;
  memberRef: string | null;
  sourceType: IncomeSourceTypeCode;
  declaredMonthlyAmountZar: string | null;
  documentVerificationStatus: DocumentVerificationStatusCode;
  notes: string;
}

export interface SyntheticVerificationSeed {
  requestRef: string;
  applicationRef: string;
  memberRef: string | null;
  providerType: VerificationProviderTypeCode;
  authorisationBasis: string;
  simulateUnavailable?: boolean;
  simulateDiscrepancy?: boolean;
}

export interface SyntheticFieldVerificationSeed {
  visitRef: string;
  applicationRef: string;
  assignedOfficer: string;
  scheduledDate: string;
  visitedAt: string | null;
  wardCode: string;
  status: FieldVerificationStatusCode;
  latitude: number | null;
  longitude: number | null;
  residencyConfirmed: boolean | null;
  dwellingConfirmed: boolean | null;
  householdCompositionConfirmed: boolean | null;
  fieldNotes: string;
}

export interface SyntheticIndigentSprint8Dataset {
  metroCode: string;
  asOf: string;
  incomeDeclarations: SyntheticIncomeDeclarationSeed[];
  verificationRequests: SyntheticVerificationSeed[];
  fieldVerifications: SyntheticFieldVerificationSeed[];
}

/**
 * Deterministic zero-PII 8-metro Sprint 8 synthetic dataset building directly on Sprint 7's
 * 6 applications (`APP-<METRO>-2026-7001`..`7006`), explicitly exercising:
 * - 7001: Pensioner couple, verified income (R 3 800.00), simulated ID + grant match -> meets_criteria_for_review
 * - 7002: Accountless informal settlement + Scenario #16 (`identity_simulated` provider_unavailable)
 *         + completed field verification -> manual_review_required (NEVER auto-rejected!)
 * - 7003: Shared-meter disabled-headed household + scheduled field visit -> manual_review_required
 * - 7004: Child-headed household (R 0.00 declared) + completed field verification -> meets_criteria_for_review
 * - 7005: Formal flat exceeding threshold (R 8 500.00 > R 4 500.00) -> exceeds_threshold_review (human review only)
 * - 7006: Undeclared co-occupant income (`null`, NULL != 0) -> insufficient_information (never coerced to 0)
 */
export function generateSyntheticIndigentSprint8Dataset(
  metroCodeInput: string,
  asOf = '2026-11-15T10:00:00.000Z',
): SyntheticIndigentSprint8Dataset {
  const m = normaliseMetroCode(metroCodeInput);

  return {
    metroCode: m,
    asOf,
    incomeDeclarations: [
      {
        declarationRef: `INC-${m}-7001-A`,
        applicationRef: `APP-${m}-2026-7001`,
        memberRef: `MEM-${m}-7001-A`,
        sourceType: 'old_age_pension',
        declaredMonthlyAmountZar: '2180.00',
        documentVerificationStatus: 'verified',
        notes: 'Verified synthetic pensioner bank statement & grant slip.',
      },
      {
        declarationRef: `INC-${m}-7001-B`,
        applicationRef: `APP-${m}-2026-7001`,
        memberRef: `MEM-${m}-7001-B`,
        sourceType: 'old_age_pension',
        declaredMonthlyAmountZar: '1620.00',
        documentVerificationStatus: 'verified',
        notes: 'Verified spouse pension declaration (combined R 3 800.00 <= R 4 500.00).',
      },
      {
        declarationRef: `INC-${m}-7002-A`,
        applicationRef: `APP-${m}-2026-7002`,
        memberRef: `MEM-${m}-7002-A`,
        sourceType: 'informal_trade',
        declaredMonthlyAmountZar: '1200.00',
        documentVerificationStatus: 'alternative_accepted',
        notes: 'Sworn affidavit accepted for informal sector earnings (accountless informal settlement).',
      },
      {
        declarationRef: `INC-${m}-7003-A`,
        applicationRef: `APP-${m}-2026-7003`,
        memberRef: `MEM-${m}-7003-A`,
        sourceType: 'disability_grant',
        declaredMonthlyAmountZar: '2180.00',
        documentVerificationStatus: 'verified',
        notes: 'Verified disability grant slip; backyard shared-meter residence.',
      },
      {
        declarationRef: `INC-${m}-7004-A`,
        applicationRef: `APP-${m}-2026-7004`,
        memberRef: `MEM-${m}-7004-A`,
        sourceType: 'zero_declared',
        declaredMonthlyAmountZar: '0.00',
        documentVerificationStatus: 'alternative_accepted',
        notes: 'Child-headed household confirmed zero income via social worker affidavit.',
      },
      {
        declarationRef: `INC-${m}-7005-A`,
        applicationRef: `APP-${m}-2026-7005`,
        memberRef: `MEM-${m}-7005-A`,
        sourceType: 'salary_wage',
        declaredMonthlyAmountZar: '8500.00',
        documentVerificationStatus: 'verified',
        notes:
          'Verified synthetic salary slip exceeding R 4 500.00 threshold (requires authorised human review).',
      },
      {
        declarationRef: `INC-${m}-7006-A`,
        applicationRef: `APP-${m}-2026-7006`,
        memberRef: `MEM-${m}-7006-A`,
        sourceType: 'informal_trade',
        declaredMonthlyAmountZar: '1500.00',
        documentVerificationStatus: 'verified',
        notes: 'Primary applicant declared R 1 500.00/mo.',
      },
      {
        declarationRef: `INC-${m}-7006-B`,
        applicationRef: `APP-${m}-2026-7006`,
        memberRef: `MEM-${m}-7006-B`,
        sourceType: 'undeclared',
        declaredMonthlyAmountZar: null,
        documentVerificationStatus: 'clarification_requested',
        notes: 'Co-occupant income not yet declared (NULL != 0); awaiting sworn affidavit.',
      },
    ],
    verificationRequests: [
      {
        requestRef: `VER-${m}-7001-ID`,
        applicationRef: `APP-${m}-2026-7001`,
        memberRef: `MEM-${m}-7001-A`,
        providerType: 'identity_simulated',
        authorisationBasis: 'Applicant signed POPIA s11 consent form on walk-in intake (synthetic).',
      },
      {
        requestRef: `VER-${m}-7001-GR`,
        applicationRef: `APP-${m}-2026-7001`,
        memberRef: `MEM-${m}-7001-A`,
        providerType: 'social_grant_simulated',
        authorisationBasis: 'Applicant signed POPIA s11 grant verification consent (synthetic).',
      },
      {
        // Phase 4 §19 Scenario #16: Failed/unavailable external verification WITHOUT automatic rejection!
        requestRef: `VER-${m}-7002-ID-UNAVAIL`,
        applicationRef: `APP-${m}-2026-7002`,
        memberRef: `MEM-${m}-7002-A`,
        providerType: 'identity_simulated',
        authorisationBasis:
          'Applicant signed ward office POPIA consent; simulated provider outage test (Scenario #16).',
        simulateUnavailable: true,
      },
      {
        requestRef: `VER-${m}-7003-GR`,
        applicationRef: `APP-${m}-2026-7003`,
        memberRef: `MEM-${m}-7003-A`,
        providerType: 'social_grant_simulated',
        authorisationBasis: 'Applicant signed disability grant verification consent (synthetic).',
      },
      {
        requestRef: `VER-${m}-7005-TAX`,
        applicationRef: `APP-${m}-2026-7005`,
        memberRef: `MEM-${m}-7005-A`,
        providerType: 'income_tax_simulated',
        authorisationBasis: 'Online portal applicant POPIA consent (synthetic).',
      },
    ],
    fieldVerifications: [
      {
        visitRef: `FV-${m}-2026-7002`,
        applicationRef: `APP-${m}-2026-7002`,
        assignedOfficer: 'field-inspector-ward14',
        scheduledDate: '2026-11-08',
        visitedAt: '2026-11-09T09:30:00.000Z',
        wardCode: 'Ward 14',
        status: 'completed_confirmed',
        latitude: -33.8124,
        longitude: 25.5912,
        residencyConfirmed: true,
        dwellingConfirmed: true,
        householdCompositionConfirmed: true,
        fieldNotes:
          'Confirmed informal dwelling residence in Ward 14 with community committee witness despite external ID gateway outage.',
      },
      {
        visitRef: `FV-${m}-2026-7003`,
        applicationRef: `APP-${m}-2026-7003`,
        assignedOfficer: 'field-inspector-ward07',
        scheduledDate: '2026-11-20',
        visitedAt: null,
        wardCode: 'Ward 7',
        status: 'scheduled',
        latitude: null,
        longitude: null,
        residencyConfirmed: null,
        dwellingConfirmed: null,
        householdCompositionConfirmed: null,
        fieldNotes: 'Scheduled backyard shared-meter verification visit.',
      },
      {
        visitRef: `FV-${m}-2026-7004`,
        applicationRef: `APP-${m}-2026-7004`,
        assignedOfficer: 'social-worker-ward02',
        scheduledDate: '2026-11-06',
        visitedAt: '2026-11-06T13:15:00.000Z',
        wardCode: 'Ward 2',
        status: 'completed_confirmed',
        latitude: -33.9245,
        longitude: 25.6114,
        residencyConfirmed: true,
        dwellingConfirmed: true,
        householdCompositionConfirmed: true,
        fieldNotes: 'Child-headed household confirmed with social development support officer.',
      },
    ],
  };
}
