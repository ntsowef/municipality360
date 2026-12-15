import { z } from 'zod';

export const INDIGENT_DEPLOYMENT_MODES = ['full_management', 'assurance_overlay'] as const;
export type IndigentDeploymentModeCode = (typeof INDIGENT_DEPLOYMENT_MODES)[number];

export const INDIGENT_POLICY_VERSION_STATUSES = [
  'draft',
  'in_review',
  'approved',
  'superseded',
  'retired',
] as const;
export type IndigentPolicyVersionStatusCode = (typeof INDIGENT_POLICY_VERSION_STATUSES)[number];

export const ELIGIBILITY_CRITERIA_CATEGORIES = [
  'income',
  'household_composition',
  'residency',
  'property',
  'vulnerability',
  'documentation',
  'other',
] as const;
export type EligibilityCriteriaCategoryCode = (typeof ELIGIBILITY_CRITERIA_CATEGORIES)[number];

export const ACCOUNT_ASSOCIATION_MODES = [
  'direct_municipal_account',
  'shared_or_communal_meter',
  'informal_no_account',
  'tenant_or_backyard',
  'landlord_account',
] as const;
export type AccountAssociationModeCode = (typeof ACCOUNT_ASSOCIATION_MODES)[number];

export const DWELLING_TYPES = [
  'formal_house',
  'formal_flat',
  'backyard_dwelling',
  'informal_settlement',
  'traditional_dwelling',
  'communal_shelter',
  'other',
] as const;
export type DwellingTypeCode = (typeof DWELLING_TYPES)[number];

export const HOUSEHOLD_STATUSES = ['active', 'suspended', 'merged', 'archived'] as const;
export type HouseholdStatusCode = (typeof HOUSEHOLD_STATUSES)[number];

export const HOUSEHOLD_MEMBER_RELATIONSHIPS = [
  'head',
  'spouse_partner',
  'child',
  'parent',
  'grandparent',
  'dependent_relative',
  'other_occupant',
] as const;
export type HouseholdMemberRelationshipCode = (typeof HOUSEHOLD_MEMBER_RELATIONSHIPS)[number];

export const IDENTITY_DOCUMENT_TYPES = [
  'sa_id',
  'passport',
  'asylum_permit',
  'birth_certificate',
  'sworn_affidavit_no_id',
  'other',
] as const;
export type IdentityDocumentTypeCode = (typeof IDENTITY_DOCUMENT_TYPES)[number];

export const MEMBER_EMPLOYMENT_STATUSES = [
  'employed_formal',
  'employed_informal',
  'unemployed',
  'pensioner',
  'student',
  'grant_recipient',
  'minor',
  'unknown',
] as const;
export type MemberEmploymentStatusCode = (typeof MEMBER_EMPLOYMENT_STATUSES)[number];

export const APPLICATION_CHANNELS = [
  'online',
  'walk_in',
  'assisted_ward_office',
  'mobile_outreach',
  'imported_register',
] as const;
export type ApplicationChannelCode = (typeof APPLICATION_CHANNELS)[number];

export const INDIGENT_APPLICATION_STATUSES = [
  'draft',
  'submitted',
  'document_verification',
  'additional_info_requested',
  'household_assessment',
  'eligibility_assessment',
  'field_verification',
  'pending_review',
  'approved',
  'declined',
  'withdrawn',
] as const;
export type IndigentApplicationStatusCode = (typeof INDIGENT_APPLICATION_STATUSES)[number];

export const ALLOWED_APPLICATION_TRANSITIONS: Record<
  IndigentApplicationStatusCode,
  readonly IndigentApplicationStatusCode[]
> = {
  draft: ['submitted', 'withdrawn'],
  submitted: ['document_verification', 'additional_info_requested', 'withdrawn'],
  document_verification: ['household_assessment', 'additional_info_requested', 'withdrawn'],
  additional_info_requested: ['submitted', 'document_verification', 'withdrawn'],
  household_assessment: ['eligibility_assessment', 'field_verification', 'additional_info_requested'],
  eligibility_assessment: ['field_verification', 'pending_review', 'additional_info_requested'],
  field_verification: ['pending_review', 'additional_info_requested'],
  pending_review: ['approved', 'declined', 'additional_info_requested'],
  approved: [],
  declined: ['pending_review'],
  withdrawn: [],
};

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const decimalZarRegex = /^\d{1,14}(\.\d{1,2})?$/;

export const eligibilityCriteriaInputSchema = z.object({
  criteriaCode: z.string().trim().min(2).max(60),
  category: z.enum(ELIGIBILITY_CRITERIA_CATEGORIES),
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1500).nullable().optional(),
  ruleDefinitionJson: z.record(z.string(), z.unknown()).default({}),
  isMandatory: z.boolean().default(true),
  allowAlternativeEvidence: z.boolean().default(true),
  displayOrder: z.number().int().min(1).max(1000).default(1),
});
export type EligibilityCriteriaInput = z.infer<typeof eligibilityCriteriaInputSchema>;

export const indigentPolicyVersionInputSchema = z.object({
  title: z.string().trim().min(3).max(240),
  effectiveFrom: z.string().regex(isoDateRegex, 'effectiveFrom must be YYYY-MM-DD'),
  effectiveTo: z.string().regex(isoDateRegex, 'effectiveTo must be YYYY-MM-DD').nullable().optional(),
  incomeThresholdZar: z
    .string()
    .regex(decimalZarRegex, 'incomeThresholdZar must be a non-negative decimal (max 2dp)'),
  propertyValueThresholdZar: z
    .string()
    .regex(decimalZarRegex, 'propertyValueThresholdZar must be a non-negative decimal (max 2dp)')
    .nullable()
    .optional(),
  registrationValidityMonths: z.number().int().min(1).max(60).default(12),
  renewalNoticeDays: z.number().int().min(7).max(180).default(60),
  appealWindowDays: z.number().int().min(5).max(180).default(30),
  allowAccountlessHouseholds: z.boolean().default(true),
  allowAlternativeEvidence: z.boolean().default(true),
  requiredDocumentTypes: z.array(z.string().trim().min(2).max(80)).default([]),
  alternativeEvidenceTypes: z.array(z.string().trim().min(2).max(80)).default([]),
  councilResolutionRef: z.string().trim().max(120).nullable().optional(),
  isDemonstrationPolicy: z.boolean().default(true),
  criteria: z.array(eligibilityCriteriaInputSchema).min(1),
});
export type IndigentPolicyVersionInput = z.infer<typeof indigentPolicyVersionInputSchema>;

export const householdInputSchema = z.object({
  householdRef: z.string().trim().min(2).max(80),
  primaryAddressDisplay: z.string().trim().min(3).max(300),
  suburb: z.string().trim().max(120).nullable().optional(),
  wardCode: z.string().trim().min(1).max(64),
  geoAreaId: z.uuid().nullable().optional(),
  propertyReferenceId: z.uuid().nullable().optional(),
  customerAccountId: z.uuid().nullable().optional(),
  accountAssociationMode: z.enum(ACCOUNT_ASSOCIATION_MODES),
  dwellingType: z.enum(DWELLING_TYPES),
  isChildHeaded: z.boolean().default(false),
  isPensionerHeaded: z.boolean().default(false),
  isDisabledHeaded: z.boolean().default(false),
  declaredHouseholdSize: z.number().int().min(1).max(50),
  isSynthetic: z.boolean().default(false),
});
export type HouseholdInput = z.infer<typeof householdInputSchema>;

export const householdMemberInputSchema = z.object({
  memberRef: z.string().trim().min(2).max(80),
  relationshipToHead: z.enum(HOUSEHOLD_MEMBER_RELATIONSHIPS),
  fullNameDisplay: z.string().trim().min(2).max(200),
  idType: z.enum(IDENTITY_DOCUMENT_TYPES),
  rawIdNumber: z.string().trim().min(4).max(40).nullable().optional(),
  idLastFour: z.string().trim().max(8).nullable().optional(),
  birthYear: z.number().int().min(1900).max(2100).nullable().optional(),
  isMinor: z.boolean().default(false),
  isPensioner: z.boolean().default(false),
  isDisabled: z.boolean().default(false),
  isPrimaryApplicant: z.boolean().default(false),
  employmentStatus: z.enum(MEMBER_EMPLOYMENT_STATUSES),
  declaredMonthlyIncomeZar: z
    .string()
    .regex(decimalZarRegex, 'declaredMonthlyIncomeZar must be a non-negative decimal (max 2dp)')
    .nullable()
    .optional(),
  receivesSocialGrant: z.boolean().default(false),
  isSynthetic: z.boolean().default(false),
});
export type HouseholdMemberInput = z.infer<typeof householdMemberInputSchema>;

export const indigentApplicationInputSchema = z.object({
  applicationRef: z.string().trim().min(2).max(100),
  householdId: z.uuid(),
  policyVersionId: z.uuid().nullable().optional(),
  applicantMemberId: z.uuid().nullable().optional(),
  channel: z.enum(APPLICATION_CHANNELS),
  assistedByOfficer: z.string().trim().max(160).nullable().optional(),
  hasMunicipalAccount: z.boolean(),
  municipalAccountRef: z.string().trim().max(100).nullable().optional(),
  supportingDocumentIds: z.array(z.uuid()).default([]),
  alternativeEvidenceUsed: z.boolean().default(false),
  alternativeEvidenceNote: z.string().trim().max(1000).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type IndigentApplicationInput = z.infer<typeof indigentApplicationInputSchema>;
