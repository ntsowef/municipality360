import { z } from 'zod';

export const INCOME_SOURCE_TYPES = [
  'salary_wage',
  'old_age_pension',
  'disability_grant',
  'child_support_grant',
  'informal_trade',
  'rental_or_other',
  'zero_declared',
  'undeclared',
] as const;
export type IncomeSourceTypeCode = (typeof INCOME_SOURCE_TYPES)[number];

export const DOCUMENT_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'alternative_accepted',
  'clarification_requested',
  'unverifiable',
] as const;
export type DocumentVerificationStatusCode = (typeof DOCUMENT_VERIFICATION_STATUSES)[number];

export const VERIFICATION_PROVIDER_TYPES = [
  'identity_simulated',
  'income_tax_simulated',
  'social_grant_simulated',
  'electricity_utility_simulated',
  'municipal_valuation_internal',
] as const;
export type VerificationProviderTypeCode = (typeof VERIFICATION_PROVIDER_TYPES)[number];

export const VERIFICATION_REQUEST_STATUSES = ['pending', 'completed', 'unavailable', 'cancelled'] as const;
export type VerificationRequestStatusCode = (typeof VERIFICATION_REQUEST_STATUSES)[number];

export const VERIFICATION_OUTCOMES = [
  'verified_match',
  'discrepancy_flagged',
  'no_record_found',
  'provider_unavailable',
  'manual_review_required',
] as const;
export type VerificationOutcomeCode = (typeof VERIFICATION_OUTCOMES)[number];

export const FIELD_VERIFICATION_STATUSES = [
  'scheduled',
  'in_progress',
  'completed_confirmed',
  'completed_discrepancy',
  'resident_unavailable',
  'cancelled',
] as const;
export type FieldVerificationStatusCode = (typeof FIELD_VERIFICATION_STATUSES)[number];

export const ELIGIBILITY_OUTCOMES = [
  'meets_criteria_for_review',
  'exceeds_threshold_review',
  'manual_review_required',
  'insufficient_information',
] as const;
export type EligibilityOutcomeCode = (typeof ELIGIBILITY_OUTCOMES)[number];

export const SOCIOECONOMIC_VULNERABILITY_BANDS = [
  'priority_vulnerable',
  'elevated_vulnerability',
  'standard_assessment',
  'incomplete_profile',
] as const;
export type SocioeconomicVulnerabilityBandCode = (typeof SOCIOECONOMIC_VULNERABILITY_BANDS)[number];

const NON_NEGATIVE_ZAR_PATTERN = /^\d{1,14}(\.\d{1,2})?$/;

export const incomeDeclarationInputSchema = z.object({
  declarationRef: z.string().trim().min(2).max(100),
  householdMemberId: z.uuid().nullable().optional(),
  sourceType: z.enum(INCOME_SOURCE_TYPES),
  declaredMonthlyAmountZar: z
    .string()
    .regex(NON_NEGATIVE_ZAR_PATTERN, 'Must be a non-negative ZAR decimal with up to 2 decimals.')
    .nullable(),
  documentId: z.uuid().nullable().optional(),
  documentVerificationStatus: z.enum(DOCUMENT_VERIFICATION_STATUSES).default('pending'),
  notes: z.string().trim().max(1500).nullable().optional(),
});

export type IncomeDeclarationInput = z.infer<typeof incomeDeclarationInputSchema>;

export const fieldVerificationCompletionSchema = z.object({
  status: z.enum(['completed_confirmed', 'completed_discrepancy', 'resident_unavailable', 'cancelled']),
  residencyConfirmed: z.boolean().nullable().optional(),
  dwellingConfirmed: z.boolean().nullable().optional(),
  householdCompositionConfirmed: z.boolean().nullable().optional(),
  latitude: z.number().min(-35.5).max(-22.0).nullable().optional(),
  longitude: z.number().min(16.0).max(33.5).nullable().optional(),
  evidenceDocumentIds: z.array(z.uuid()).max(20).default([]),
  fieldNotes: z.string().trim().max(2000).nullable().optional(),
});

export type FieldVerificationCompletionInput = z.infer<typeof fieldVerificationCompletionSchema>;

export interface CriterionEvaluationResult {
  criteriaCode: string;
  category: string;
  name: string;
  isMandatory: boolean;
  status: 'satisfied' | 'not_satisfied_for_review' | 'manual_review_required' | 'insufficient_data';
  detail: string;
}

export interface SocioeconomicProfileOutput {
  declaredHouseholdSize: number;
  recordedMemberCount: number;
  totalDeclaredMonthlyIncomeZar: string | null;
  undeclaredMemberCount: number;
  minorCount: number;
  pensionerCount: number;
  disabledCount: number;
  grantRecipientCount: number;
  workingAgeAdultCount: number;
  dependencyRatio: string | null;
  vulnerabilityBand: SocioeconomicVulnerabilityBandCode;
  vulnerabilityFactors: string[];
  dwellingAssessment: {
    dwellingType: string;
    accountAssociationMode: string;
    isAccountless: boolean;
    hasIncompleteData: boolean;
  };
}

export interface EligibilityAssessmentOutput {
  policyCode: string;
  policyVersionNumber: number;
  policySnapshotSha256: string;
  assessmentSnapshotSha256: string;
  totalAssessedMonthlyIncomeZar: string | null;
  policyIncomeThresholdZar: string;
  propertyMarketValuationZar: string | null;
  policyPropertyValueThresholdZar: string | null;
  hasMissingIncomeData: boolean;
  hasUnavailableExternalVerification: boolean;
  criteriaResults: CriterionEvaluationResult[];
  recommendedOutcome: EligibilityOutcomeCode;
  requiresAuthorisedReview: true;
  indicatorOnly: true;
  summaryReason: string;
}

export interface SimulatedVerificationAdapterInput {
  providerType: VerificationProviderTypeCode;
  subjectRefMasked: string;
  idLastFour: string | null;
  idType: string;
  declaredMonthlyIncomeZar: string | null;
  propertyMarketValuationZar: string | null;
  receivesSocialGrant: boolean;
  simulateUnavailable?: boolean;
  simulateDiscrepancy?: boolean;
}

export interface SimulatedVerificationAdapterOutput {
  providerType: VerificationProviderTypeCode;
  isSimulatedAdapter: true;
  providerAvailable: boolean;
  requestStatus: VerificationRequestStatusCode;
  outcome: VerificationOutcomeCode;
  autoRejectionProhibited: true;
  summaryMessage: string;
  evidencePayload: Record<string, unknown>;
}
