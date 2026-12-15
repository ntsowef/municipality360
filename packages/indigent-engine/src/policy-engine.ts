import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';

import {
  ALLOWED_APPLICATION_TRANSITIONS,
  type EligibilityCriteriaInput,
  type IndigentApplicationStatusCode,
  type IndigentPolicyVersionStatusCode,
} from './types.js';

function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalise);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      out[key] = canonicalise(record[key]);
    }
    return out;
  }
  return value;
}

/**
 * Computes a deterministic SHA-256 hex fingerprint of an indigent policy version and its ordered
 * eligibility criteria so historical applications preserve cryptographic proof of the rules applied.
 */
export function computePolicySnapshotHash(snapshot: {
  policyCode: string;
  versionNumber: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  incomeThresholdZar: string;
  propertyValueThresholdZar: string | null;
  registrationValidityMonths: number;
  renewalNoticeDays: number;
  appealWindowDays: number;
  allowAccountlessHouseholds: boolean;
  allowAlternativeEvidence: boolean;
  requiredDocumentTypes: readonly string[];
  alternativeEvidenceTypes: readonly string[];
  councilResolutionRef: string | null;
  isDemonstrationPolicy: boolean;
  criteria: readonly Pick<
    EligibilityCriteriaInput,
    'criteriaCode' | 'category' | 'name' | 'ruleDefinitionJson' | 'isMandatory' | 'allowAlternativeEvidence'
  >[];
}): string {
  const payload = JSON.stringify(
    canonicalise({
      ...snapshot,
      incomeThresholdZar: new Decimal(snapshot.incomeThresholdZar).toFixed(2),
      propertyValueThresholdZar:
        snapshot.propertyValueThresholdZar !== null
          ? new Decimal(snapshot.propertyValueThresholdZar).toFixed(2)
          : null,
      requiredDocumentTypes: [...snapshot.requiredDocumentTypes].sort(),
      alternativeEvidenceTypes: [...snapshot.alternativeEvidenceTypes].sort(),
      criteria: [...snapshot.criteria].sort((a, b) => a.criteriaCode.localeCompare(b.criteriaCode)),
    }),
  );
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export interface PolicyWindowRecord {
  id: string;
  versionNumber: number;
  status: IndigentPolicyVersionStatusCode;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface PolicyWindowValidationResult {
  valid: boolean;
  reasonCode?: 'INVALID_RANGE' | 'OVERLAPPING_APPROVED_WINDOW';
  conflictingVersionId?: string;
  message: string;
}

/**
 * Validates that a policy version effective-date window `[effectiveFrom, effectiveTo)` is properly
 * ordered and does not overlap any other approved policy version for the same municipal policy
 * (mirrors PostgreSQL `btree_gist` exclusion `ind_pol_ver_active_no_overlap`).
 */
export function validatePolicyVersionWindow(
  candidate: { id?: string; effectiveFrom: string; effectiveTo: string | null },
  existingVersions: readonly PolicyWindowRecord[],
): PolicyWindowValidationResult {
  if (candidate.effectiveTo !== null && candidate.effectiveTo <= candidate.effectiveFrom) {
    return {
      valid: false,
      reasonCode: 'INVALID_RANGE',
      message: `effectiveTo (${candidate.effectiveTo}) must be strictly after effectiveFrom (${candidate.effectiveFrom}).`,
    };
  }

  for (const existing of existingVersions) {
    if (candidate.id && existing.id === candidate.id) continue;
    if (existing.status !== 'approved') continue;

    // Half-open [A_start, A_end) overlaps [B_start, B_end) iff A_start < B_end AND B_start < A_end
    const candidateBeforeExistingEnd =
      existing.effectiveTo === null || candidate.effectiveFrom < existing.effectiveTo;
    const existingBeforeCandidateEnd =
      candidate.effectiveTo === null || existing.effectiveFrom < candidate.effectiveTo;

    if (candidateBeforeExistingEnd && existingBeforeCandidateEnd) {
      return {
        valid: false,
        reasonCode: 'OVERLAPPING_APPROVED_WINDOW',
        conflictingVersionId: existing.id,
        message: `Effective window [${candidate.effectiveFrom}, ${candidate.effectiveTo ?? '∞'}) overlaps approved policy version v${existing.versionNumber} ([${existing.effectiveFrom}, ${existing.effectiveTo ?? '∞'})).`,
      };
    }
  }

  return { valid: true, message: 'Policy version effective window is valid and non-overlapping.' };
}

export interface PolicyApprovalCheckResult {
  ok: boolean;
  reasonCode?: 'INVALID_STATE' | 'SOD_VIOLATION' | 'C9_RESOLUTION_REQUIRED';
  message: string;
}

/**
 * Enforces dual-layer maker-checker Segregation of Duties (`approvedBy !== submittedBy`) and
 * AGENTS.md C9 honesty (`isDemonstrationPolicy = false` requires a cited `councilResolutionRef`).
 */
export function validatePolicyApproval(input: {
  currentStatus: IndigentPolicyVersionStatusCode;
  submittedBy: string | null;
  approverSubject: string;
  isDemonstrationPolicy: boolean;
  councilResolutionRef: string | null;
}): PolicyApprovalCheckResult {
  if (input.currentStatus !== 'in_review') {
    return {
      ok: false,
      reasonCode: 'INVALID_STATE',
      message: `Policy version must be in 'in_review' status prior to approval (current status: '${input.currentStatus}').`,
    };
  }

  if (
    input.submittedBy &&
    input.submittedBy.trim().toLowerCase() === input.approverSubject.trim().toLowerCase()
  ) {
    return {
      ok: false,
      reasonCode: 'SOD_VIOLATION',
      message:
        'Segregation of Duties violation: the officer who submitted a policy version cannot approve it.',
    };
  }

  if (
    !input.isDemonstrationPolicy &&
    (!input.councilResolutionRef || input.councilResolutionRef.trim().length < 3)
  ) {
    return {
      ok: false,
      reasonCode: 'C9_RESOLUTION_REQUIRED',
      message:
        'Non-demonstration council indigent policies require a cited councilResolutionRef (AGENTS.md C9).',
    };
  }

  return { ok: true, message: 'Policy version approval authorised.' };
}

export interface HouseholdMemberIncomeInput {
  isMinor: boolean;
  isPensioner: boolean;
  isDisabled: boolean;
  receivesSocialGrant: boolean;
  declaredMonthlyIncomeZar: string | null;
}

export interface HouseholdCompositionSummary {
  recordedMemberCount: number;
  adultCount: number;
  minorCount: number;
  pensionerCount: number;
  disabledCount: number;
  grantRecipientCount: number;
  declaredIncomeKnownCount: number;
  missingIncomeMemberCount: number;
  hasUndeclaredMemberIncome: boolean;
  /** Exact Decimal.js sum of declared member incomes (NULL if zero members have declared income). */
  declaredGrossMonthlyIncomeZar: string | null;
  /** Exact Decimal.js comparison against the active policy threshold when income is completely declared; NULL if incomplete. */
  isWithinIncomeThreshold: boolean | null;
}

/**
 * Computes exact Decimal.js household composition and declared monthly income summary while strictly
 * preserving NULL undeclared incomes (never coercing missing member incomes to R 0.00).
 */
export function summariseHouseholdComposition(
  members: readonly HouseholdMemberIncomeInput[],
  incomeThresholdZar?: string | null,
): HouseholdCompositionSummary {
  let minorCount = 0;
  let pensionerCount = 0;
  let disabledCount = 0;
  let grantRecipientCount = 0;
  let declaredIncomeKnownCount = 0;
  let missingIncomeMemberCount = 0;
  let total = new Decimal(0);

  for (const m of members) {
    if (m.isMinor) minorCount += 1;
    if (m.isPensioner) pensionerCount += 1;
    if (m.isDisabled) disabledCount += 1;
    if (m.receivesSocialGrant) grantRecipientCount += 1;

    if (m.declaredMonthlyIncomeZar !== null && m.declaredMonthlyIncomeZar.trim().length > 0) {
      declaredIncomeKnownCount += 1;
      total = total.plus(new Decimal(m.declaredMonthlyIncomeZar));
    } else if (!m.isMinor) {
      // Adult members without a declared monthly income are tracked as undeclared (never coerced to 0).
      missingIncomeMemberCount += 1;
    }
  }

  const declaredGrossMonthlyIncomeZar = declaredIncomeKnownCount > 0 ? total.toFixed(2) : null;
  const hasUndeclaredMemberIncome = missingIncomeMemberCount > 0;

  let isWithinIncomeThreshold: boolean | null = null;
  if (
    incomeThresholdZar !== undefined &&
    incomeThresholdZar !== null &&
    !hasUndeclaredMemberIncome &&
    declaredGrossMonthlyIncomeZar !== null
  ) {
    isWithinIncomeThreshold = total.lte(new Decimal(incomeThresholdZar));
  }

  return {
    recordedMemberCount: members.length,
    adultCount: members.length - minorCount,
    minorCount,
    pensionerCount,
    disabledCount,
    grantRecipientCount,
    declaredIncomeKnownCount,
    missingIncomeMemberCount,
    hasUndeclaredMemberIncome,
    declaredGrossMonthlyIncomeZar,
    isWithinIncomeThreshold,
  };
}

export interface ApplicationSubmissionCheckResult {
  ok: boolean;
  reasonCode?:
    | 'INVALID_TRANSITION'
    | 'POLICY_NOT_APPROVED'
    | 'ACCOUNTLESS_NOT_ALLOWED_BY_POLICY'
    | 'ALTERNATIVE_EVIDENCE_NOT_ALLOWED'
    | 'NO_HOUSEHOLD_MEMBERS';
  message: string;
}

/**
 * Validates that an indigent application can transition to `submitted` under its pinned policy
 * version, explicitly honouring accountless-household and alternative-evidence policy settings.
 */
export function validateApplicationSubmission(input: {
  currentStatus: IndigentApplicationStatusCode;
  policyStatus: IndigentPolicyVersionStatusCode;
  allowAccountlessHouseholds: boolean;
  allowAlternativeEvidence: boolean;
  hasMunicipalAccount: boolean;
  alternativeEvidenceUsed: boolean;
  recordedMemberCount: number;
}): ApplicationSubmissionCheckResult {
  const allowed = ALLOWED_APPLICATION_TRANSITIONS[input.currentStatus];
  if (!allowed.includes('submitted')) {
    return {
      ok: false,
      reasonCode: 'INVALID_TRANSITION',
      message: `Cannot submit indigent application from status '${input.currentStatus}'.`,
    };
  }

  if (input.policyStatus !== 'approved') {
    return {
      ok: false,
      reasonCode: 'POLICY_NOT_APPROVED',
      message: `Pinned indigent policy version must be 'approved' before application submission (current status: '${input.policyStatus}').`,
    };
  }

  if (!input.hasMunicipalAccount && !input.allowAccountlessHouseholds) {
    return {
      ok: false,
      reasonCode: 'ACCOUNTLESS_NOT_ALLOWED_BY_POLICY',
      message:
        'The pinned municipal indigent policy version does not enable applications without an individual municipal account.',
    };
  }

  if (input.alternativeEvidenceUsed && !input.allowAlternativeEvidence) {
    return {
      ok: false,
      reasonCode: 'ALTERNATIVE_EVIDENCE_NOT_ALLOWED',
      message:
        'The pinned municipal indigent policy version does not enable alternative verification evidence.',
    };
  }

  if (input.recordedMemberCount < 1) {
    return {
      ok: false,
      reasonCode: 'NO_HOUSEHOLD_MEMBERS',
      message: 'At least one household member must be registered before submitting an application.',
    };
  }

  return {
    ok: true,
    message: 'Indigent application is valid for submission under the pinned policy version.',
  };
}
