import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';

import type {
  CriterionEvaluationResult,
  DocumentVerificationStatusCode,
  EligibilityAssessmentOutput,
  EligibilityOutcomeCode,
  FieldVerificationStatusCode,
  IncomeSourceTypeCode,
  SimulatedVerificationAdapterInput,
  SimulatedVerificationAdapterOutput,
  SocioeconomicProfileOutput,
  SocioeconomicVulnerabilityBandCode,
  VerificationOutcomeCode,
  VerificationProviderTypeCode,
} from './assessment-types.js';
import type { AccountAssociationModeCode, DwellingTypeCode } from './types.js';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}

export interface SocioeconomicEvaluationInput {
  declaredHouseholdSize: number;
  dwellingType: DwellingTypeCode;
  accountAssociationMode: AccountAssociationModeCode;
  isChildHeaded: boolean;
  isPensionerHeaded: boolean;
  isDisabledHeaded: boolean;
  members: readonly {
    isMinor: boolean;
    isPensioner: boolean;
    isDisabled: boolean;
    receivesSocialGrant: boolean;
    declaredMonthlyIncomeZar: string | null;
  }[];
  incomeDeclarations?: readonly {
    sourceType: IncomeSourceTypeCode;
    declaredMonthlyAmountZar: string | null;
  }[];
}

/**
 * Computes a transparent, non-composite socioeconomic profile using exact Decimal.js arithmetic.
 * - Preserves NULL != 0 on undeclared income.
 * - Returns `dependencyRatio = null` whenever working-age adults = 0 (never divides by zero).
 * - Avoids arbitrary opaque composite scores.
 */
export function evaluateSocioeconomicProfile(
  input: SocioeconomicEvaluationInput,
): SocioeconomicProfileOutput {
  let minorCount = 0;
  let pensionerCount = 0;
  let disabledCount = 0;
  let grantRecipientCount = 0;
  let workingAgeAdultCount = 0;
  let undeclaredMemberCount = 0;
  let hasAnyDeclaredAmount = false;
  let sum = new Decimal(0);

  for (const m of input.members) {
    if (m.isMinor) minorCount += 1;
    if (m.isPensioner) pensionerCount += 1;
    if (m.isDisabled) disabledCount += 1;
    if (m.receivesSocialGrant) grantRecipientCount += 1;
    if (!m.isMinor && !m.isPensioner && !m.isDisabled) {
      workingAgeAdultCount += 1;
    }
    if (m.declaredMonthlyIncomeZar === null) {
      if (!m.isMinor) {
        undeclaredMemberCount += 1;
      }
    } else {
      hasAnyDeclaredAmount = true;
      sum = sum.plus(new Decimal(m.declaredMonthlyIncomeZar));
    }
  }

  // If explicit Sprint 8 income declarations exist, use them as authoritative income declarations
  if (input.incomeDeclarations && input.incomeDeclarations.length > 0) {
    let declSum = new Decimal(0);
    let declHasValue = false;
    let declUndeclared = 0;
    for (const d of input.incomeDeclarations) {
      if (d.sourceType === 'undeclared' || d.declaredMonthlyAmountZar === null) {
        declUndeclared += 1;
      } else {
        declHasValue = true;
        declSum = declSum.plus(new Decimal(d.declaredMonthlyAmountZar));
      }
    }
    sum = declSum;
    hasAnyDeclaredAmount = declHasValue;
    undeclaredMemberCount = Math.max(undeclaredMemberCount, declUndeclared);
  }

  const dependents = minorCount + pensionerCount + disabledCount;
  const dependencyRatio =
    workingAgeAdultCount > 0
      ? new Decimal(dependents).div(workingAgeAdultCount).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)
      : null;

  const vulnerabilityFactors: string[] = [];
  if (input.isChildHeaded) vulnerabilityFactors.push('child_headed_household');
  if (input.isPensionerHeaded) vulnerabilityFactors.push('pensioner_headed_household');
  if (input.isDisabledHeaded) vulnerabilityFactors.push('disabled_headed_household');
  const isAccountless = input.accountAssociationMode !== 'direct_municipal_account';
  if (isAccountless) vulnerabilityFactors.push(`account_mode_${input.accountAssociationMode}`);
  if (input.dwellingType === 'informal_settlement' || input.dwellingType === 'communal_shelter') {
    vulnerabilityFactors.push(`dwelling_${input.dwellingType}`);
  }
  if (grantRecipientCount > 0) vulnerabilityFactors.push('social_grant_dependent');

  let vulnerabilityBand: SocioeconomicVulnerabilityBandCode = 'standard_assessment';
  if (undeclaredMemberCount > 0 || input.members.length === 0) {
    vulnerabilityBand = 'incomplete_profile';
  } else if (input.isChildHeaded || input.isDisabledHeaded || (input.isPensionerHeaded && sum.lte(2500))) {
    vulnerabilityBand = 'priority_vulnerable';
  } else if (vulnerabilityFactors.length >= 2) {
    vulnerabilityBand = 'elevated_vulnerability';
  }

  return {
    declaredHouseholdSize: input.declaredHouseholdSize,
    recordedMemberCount: input.members.length,
    totalDeclaredMonthlyIncomeZar: hasAnyDeclaredAmount ? sum.toFixed(2) : null,
    undeclaredMemberCount,
    minorCount,
    pensionerCount,
    disabledCount,
    grantRecipientCount,
    workingAgeAdultCount,
    dependencyRatio,
    vulnerabilityBand,
    vulnerabilityFactors,
    dwellingAssessment: {
      dwellingType: input.dwellingType,
      accountAssociationMode: input.accountAssociationMode,
      isAccountless,
      hasIncompleteData: undeclaredMemberCount > 0 || input.members.length === 0,
    },
  };
}

export interface EligibilityEvaluationInput {
  applicationRef: string;
  policyCode: string;
  policyVersionNumber: number;
  policySnapshotSha256: string;
  policyIncomeThresholdZar: string;
  policyPropertyValueThresholdZar: string | null;
  allowAccountlessHouseholds: boolean;
  allowAlternativeEvidence: boolean;
  hasMunicipalAccount: boolean;
  alternativeEvidenceUsed: boolean;
  supportingDocumentCount: number;
  propertyMarketValuationZar: string | null;
  isChildHeaded: boolean;
  isPensionerHeaded: boolean;
  isDisabledHeaded: boolean;
  recordedMemberCount: number;
  memberIncomesZar: readonly (string | null)[];
  incomeDeclarations: readonly {
    sourceType: IncomeSourceTypeCode;
    declaredMonthlyAmountZar: string | null;
    documentVerificationStatus: DocumentVerificationStatusCode;
  }[];
  criteria: readonly {
    criteriaCode: string;
    category: string;
    name: string;
    isMandatory: boolean;
    allowAlternativeEvidence: boolean;
  }[];
  verificationResults: readonly {
    providerType: VerificationProviderTypeCode;
    outcome: VerificationOutcomeCode;
    providerAvailable: boolean;
  }[];
  fieldVerifications: readonly {
    status: FieldVerificationStatusCode;
    residencyConfirmed: boolean | null;
    dwellingConfirmed: boolean | null;
  }[];
}

/**
 * Deterministic policy-pinned eligibility assessment engine (Phase 4C Sprint 8).
 * Strict guarantees:
 * 1. Exact `Decimal.js` arithmetic — zero floating point.
 * 2. Preserves `NULL != 0` — missing member/declaration income yields `insufficient_information`.
 * 3. External verification unavailability (`provider_unavailable` / `no_record_found` / `manual_review_required`)
 *    NEVER triggers automatic rejection (`recommendedOutcome = 'manual_review_required'`, Scenario #16).
 * 4. Always emits `requiresAuthorisedReview = true` and `indicatorOnly = true` (AGENTS.md C4).
 */
export function assessHouseholdEligibility(input: EligibilityEvaluationInput): EligibilityAssessmentOutput {
  const threshold = new Decimal(input.policyIncomeThresholdZar);

  // Determine authoritative household income preserving NULL != 0
  let hasMissingIncomeData = input.recordedMemberCount === 0;
  let incomeSum = new Decimal(0);
  let hasAnyIncomeValue = false;

  if (input.incomeDeclarations.length > 0) {
    for (const d of input.incomeDeclarations) {
      if (d.sourceType === 'undeclared' || d.declaredMonthlyAmountZar === null) {
        hasMissingIncomeData = true;
      } else {
        hasAnyIncomeValue = true;
        incomeSum = incomeSum.plus(new Decimal(d.declaredMonthlyAmountZar));
      }
    }
    // Also detect any member with null income when fewer declarations than members exist
    const nullMembers = input.memberIncomesZar.filter((v) => v === null).length;
    if (nullMembers > 0 && input.incomeDeclarations.length < input.memberIncomesZar.length) {
      hasMissingIncomeData = true;
    }
  } else {
    for (const val of input.memberIncomesZar) {
      if (val === null) {
        hasMissingIncomeData = true;
      } else {
        hasAnyIncomeValue = true;
        incomeSum = incomeSum.plus(new Decimal(val));
      }
    }
  }

  const totalIncomeZar = hasAnyIncomeValue ? incomeSum.toFixed(2) : null;

  const hasUnavailableExternalVerification = input.verificationResults.some(
    (v) =>
      !v.providerAvailable || v.outcome === 'provider_unavailable' || v.outcome === 'manual_review_required',
  );
  const hasExternalDiscrepancy = input.verificationResults.some((v) => v.outcome === 'discrepancy_flagged');
  const hasExternalNoRecord = input.verificationResults.some((v) => v.outcome === 'no_record_found');

  const fieldConfirmed = input.fieldVerifications.some(
    (f) => f.status === 'completed_confirmed' && f.residencyConfirmed !== false,
  );
  const fieldDiscrepancy = input.fieldVerifications.some((f) => f.status === 'completed_discrepancy');
  const fieldPending = input.fieldVerifications.some(
    (f) => f.status === 'scheduled' || f.status === 'in_progress' || f.status === 'resident_unavailable',
  );

  const hasVerifiedIncomeDoc = input.incomeDeclarations.some(
    (d) =>
      d.documentVerificationStatus === 'verified' || d.documentVerificationStatus === 'alternative_accepted',
  );
  const hasClarificationRequestedDoc = input.incomeDeclarations.some(
    (d) => d.documentVerificationStatus === 'clarification_requested',
  );

  const criteriaResults: CriterionEvaluationResult[] = [];
  let anyThresholdExceeded = false;
  let anyManualReview =
    hasUnavailableExternalVerification ||
    hasExternalDiscrepancy ||
    hasExternalNoRecord ||
    fieldDiscrepancy ||
    fieldPending;
  let anyInsufficient = hasMissingIncomeData || hasClarificationRequestedDoc;

  for (const c of input.criteria) {
    if (c.category === 'income') {
      if (hasMissingIncomeData || totalIncomeZar === null) {
        anyInsufficient = true;
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: 'insufficient_data',
          detail:
            'One or more household members have undeclared income (NULL != 0); clarification required prior to authorised determination.',
        });
      } else if (incomeSum.lte(threshold)) {
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: 'satisfied',
          detail: `Assessed monthly household income R ${incomeSum.toFixed(2)} is within pinned policy threshold R ${threshold.toFixed(2)}.`,
        });
      } else {
        anyThresholdExceeded = true;
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: 'not_satisfied_for_review',
          detail: `Assessed monthly household income R ${incomeSum.toFixed(2)} exceeds pinned policy threshold R ${threshold.toFixed(2)} (requires authorised human review; no automated decline).`,
        });
      }
      continue;
    }

    if (c.category === 'property') {
      if (!input.hasMunicipalAccount && input.allowAccountlessHouseholds) {
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: 'satisfied',
          detail:
            'Household has no individual municipal account/valuation; accommodated under pinned accountless policy pathway.',
        });
      } else if (
        input.policyPropertyValueThresholdZar !== null &&
        input.propertyMarketValuationZar !== null
      ) {
        const val = new Decimal(input.propertyMarketValuationZar);
        const cap = new Decimal(input.policyPropertyValueThresholdZar);
        if (val.lte(cap)) {
          criteriaResults.push({
            criteriaCode: c.criteriaCode,
            category: c.category,
            name: c.name,
            isMandatory: c.isMandatory,
            status: 'satisfied',
            detail: `Property valuation R ${val.toFixed(2)} is within pinned cap R ${cap.toFixed(2)}.`,
          });
        } else {
          anyThresholdExceeded = true;
          criteriaResults.push({
            criteriaCode: c.criteriaCode,
            category: c.category,
            name: c.name,
            isMandatory: c.isMandatory,
            status: 'not_satisfied_for_review',
            detail: `Property valuation R ${val.toFixed(2)} exceeds pinned cap R ${cap.toFixed(2)} (requires authorised review).`,
          });
        }
      } else {
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: c.isMandatory ? 'manual_review_required' : 'satisfied',
          detail:
            'Property valuation record unavailable; routed for manual check rather than automatic exclusion.',
        });
        if (c.isMandatory) anyManualReview = true;
      }
      continue;
    }

    if (c.category === 'residency') {
      if (
        fieldConfirmed ||
        input.hasMunicipalAccount ||
        (input.alternativeEvidenceUsed && input.allowAlternativeEvidence)
      ) {
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: fieldDiscrepancy ? 'manual_review_required' : 'satisfied',
          detail: fieldConfirmed
            ? 'Residency confirmed via completed field verification.'
            : input.alternativeEvidenceUsed
              ? 'Residency supported via approved alternative evidence pathway.'
              : 'Residency associated with municipal account/property record.',
        });
      } else {
        anyManualReview = true;
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: 'manual_review_required',
          detail: 'Residency confirmation pending field visit or alternative evidence review.',
        });
      }
      continue;
    }

    if (c.category === 'documentation') {
      if (
        hasVerifiedIncomeDoc ||
        input.supportingDocumentCount > 0 ||
        (input.alternativeEvidenceUsed && c.allowAlternativeEvidence)
      ) {
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: hasClarificationRequestedDoc ? 'insufficient_data' : 'satisfied',
          detail: hasClarificationRequestedDoc
            ? 'Supporting documentation requires clarification (never auto-rejected).'
            : 'Supporting or approved alternative evidence recorded for officer review.',
        });
      } else {
        anyInsufficient = true;
        criteriaResults.push({
          criteriaCode: c.criteriaCode,
          category: c.category,
          name: c.name,
          isMandatory: c.isMandatory,
          status: 'insufficient_data',
          detail: 'Supporting or alternative evidence documents pending upload/verification.',
        });
      }
      continue;
    }

    if (c.category === 'vulnerability') {
      const flagged = input.isChildHeaded || input.isPensionerHeaded || input.isDisabledHeaded;
      criteriaResults.push({
        criteriaCode: c.criteriaCode,
        category: c.category,
        name: c.name,
        isMandatory: c.isMandatory,
        status: 'satisfied',
        detail: flagged
          ? 'Priority vulnerability category recorded (child-headed / pensioner / disabled).'
          : 'Standard household vulnerability assessment recorded.',
      });
      continue;
    }

    // household_composition / other
    criteriaResults.push({
      criteriaCode: c.criteriaCode,
      category: c.category,
      name: c.name,
      isMandatory: c.isMandatory,
      status: input.recordedMemberCount > 0 ? 'satisfied' : 'insufficient_data',
      detail:
        input.recordedMemberCount > 0
          ? `${input.recordedMemberCount} household member(s) recorded.`
          : 'No household members recorded.',
    });
    if (input.recordedMemberCount === 0) anyInsufficient = true;
  }

  // Determine non-adverse recommended outcome (priority: missing data -> unavailable/manual review -> exceeds threshold -> meets criteria)
  let recommendedOutcome: EligibilityOutcomeCode;
  let summaryReason: string;

  if (anyInsufficient) {
    recommendedOutcome = 'insufficient_information';
    summaryReason =
      'Incomplete income declaration (NULL != 0) or pending documentation; request additional information rather than declining.';
  } else if (anyManualReview) {
    recommendedOutcome = 'manual_review_required';
    summaryReason = hasUnavailableExternalVerification
      ? 'External verification provider unavailable or inconclusive (Scenario #16); automatic rejection prohibited — routed to authorised manual/field review.'
      : 'Discrepancy or pending field/external check requires authorised officer review.';
  } else if (anyThresholdExceeded) {
    recommendedOutcome = 'exceeds_threshold_review';
    summaryReason =
      'Declared income or property value exceeds pinned policy threshold; indicator only — requires authorised human review and appeal-notice governance.';
  } else {
    recommendedOutcome = 'meets_criteria_for_review';
    summaryReason =
      'Household satisfies all pinned policy criteria; ready for authorised officer review and approval (Sprint 9).';
  }

  const snapshotPayload = {
    applicationRef: input.applicationRef,
    policyCode: input.policyCode,
    policyVersionNumber: input.policyVersionNumber,
    policySnapshotSha256: input.policySnapshotSha256,
    totalAssessedMonthlyIncomeZar: totalIncomeZar,
    policyIncomeThresholdZar: threshold.toFixed(2),
    hasMissingIncomeData,
    hasUnavailableExternalVerification,
    criteriaResults,
    recommendedOutcome,
  };
  const assessmentSnapshotSha256 = createHash('sha256').update(canonicalJson(snapshotPayload)).digest('hex');

  return {
    policyCode: input.policyCode,
    policyVersionNumber: input.policyVersionNumber,
    policySnapshotSha256: input.policySnapshotSha256,
    assessmentSnapshotSha256,
    totalAssessedMonthlyIncomeZar: totalIncomeZar,
    policyIncomeThresholdZar: threshold.toFixed(2),
    propertyMarketValuationZar: input.propertyMarketValuationZar,
    policyPropertyValueThresholdZar: input.policyPropertyValueThresholdZar,
    hasMissingIncomeData,
    hasUnavailableExternalVerification,
    criteriaResults,
    recommendedOutcome,
    requiresAuthorisedReview: true,
    indicatorOnly: true,
    summaryReason,
  };
}

/**
 * Dual-layer Segregation of Duties check for eligibility assessment review:
 * the independent reviewer must not be the same actor who ran the assessment.
 */
export function validateEligibilityReviewSod(
  assessedBy: string,
  reviewedBy: string,
): { ok: true } | { ok: false; message: string } {
  if (assessedBy.trim().toLowerCase() === reviewedBy.trim().toLowerCase()) {
    return {
      ok: false,
      message:
        'Segregation of Duties violation: an eligibility assessment cannot be reviewed by the same user who prepared it.',
    };
  }
  return { ok: true };
}

/**
 * Strictly simulated, read-only external/internal verification adapter (AGENTS.md C12).
 * NEVER connects to Home Affairs, SARS, SASSA, or Eskom.
 * Guarantees `autoRejectionProhibited = true` on every outcome, explicitly supporting Scenario #16
 * (`simulateUnavailable = true` -> `provider_unavailable` without auto-rejecting the application).
 */
export function runSimulatedExternalVerification(
  input: SimulatedVerificationAdapterInput,
): SimulatedVerificationAdapterOutput {
  if (input.simulateUnavailable) {
    return {
      providerType: input.providerType,
      isSimulatedAdapter: true,
      providerAvailable: false,
      requestStatus: 'unavailable',
      outcome: 'provider_unavailable',
      autoRejectionProhibited: true,
      summaryMessage: `Simulated provider '${input.providerType}' temporarily unavailable (timeout/maintenance). Per M360 policy, application MUST NOT be auto-rejected; proceed with alternative evidence or manual/field review.`,
      evidencePayload: {
        adapterMode: 'simulated_local_only',
        providerType: input.providerType,
        subjectRefMasked: input.subjectRefMasked,
        httpStatusSimulated: 503,
        retryable: true,
        autoRejectionProhibited: true,
      },
    };
  }

  if (input.simulateDiscrepancy) {
    return {
      providerType: input.providerType,
      isSimulatedAdapter: true,
      providerAvailable: true,
      requestStatus: 'completed',
      outcome: 'discrepancy_flagged',
      autoRejectionProhibited: true,
      summaryMessage: `Simulated provider '${input.providerType}' flagged a potential discrepancy for masked subject ${input.subjectRefMasked}; routed for authorised officer review (no automated decline).`,
      evidencePayload: {
        adapterMode: 'simulated_local_only',
        providerType: input.providerType,
        subjectRefMasked: input.subjectRefMasked,
        indicatorOnly: true,
        autoRejectionProhibited: true,
      },
    };
  }

  if (input.providerType === 'identity_simulated' && input.idType === 'sworn_affidavit_no_id') {
    return {
      providerType: input.providerType,
      isSimulatedAdapter: true,
      providerAvailable: true,
      requestStatus: 'completed',
      outcome: 'manual_review_required',
      autoRejectionProhibited: true,
      summaryMessage:
        'Applicant registered via sworn affidavit (no SA ID); electronic identity match not applicable — verify via alternative evidence and ward field verification.',
      evidencePayload: {
        adapterMode: 'simulated_local_only',
        idType: input.idType,
        alternativeEvidencePathway: true,
        autoRejectionProhibited: true,
      },
    };
  }

  if (input.providerType === 'social_grant_simulated' && !input.receivesSocialGrant) {
    return {
      providerType: input.providerType,
      isSimulatedAdapter: true,
      providerAvailable: true,
      requestStatus: 'completed',
      outcome: 'no_record_found',
      autoRejectionProhibited: true,
      summaryMessage:
        'Simulated social grant lookup returned no active grant record; absence of external grant record does not establish ineligibility.',
      evidencePayload: {
        adapterMode: 'simulated_local_only',
        grantMatch: false,
        autoRejectionProhibited: true,
      },
    };
  }

  return {
    providerType: input.providerType,
    isSimulatedAdapter: true,
    providerAvailable: true,
    requestStatus: 'completed',
    outcome: 'verified_match',
    autoRejectionProhibited: true,
    summaryMessage: `Simulated verification '${input.providerType}' matched synthetic reference for ${input.subjectRefMasked} (last4=${input.idLastFour ?? 'N/A'}).`,
    evidencePayload: {
      adapterMode: 'simulated_local_only',
      providerType: input.providerType,
      subjectRefMasked: input.subjectRefMasked,
      matched: true,
      declaredMonthlyIncomeZar: input.declaredMonthlyIncomeZar,
      propertyMarketValuationZar: input.propertyMarketValuationZar,
      autoRejectionProhibited: true,
    },
  };
}
