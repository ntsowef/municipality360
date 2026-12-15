import { z } from 'zod';

import { APPLICATION_CHANNELS } from './types.js';

export const BENEFICIARY_STATUSES = [
  'active',
  'suspended',
  'deregistered',
  'deceased_or_relocated',
  'archived',
] as const;
export type BeneficiaryStatusCode = (typeof BENEFICIARY_STATUSES)[number];

export const INDIGENT_REGISTRATION_STATUSES = [
  'active',
  'renewal_due',
  'expired',
  'suspended',
  'deregistered',
  'reinstated_on_appeal',
] as const;
export type IndigentRegistrationStatusCode = (typeof INDIGENT_REGISTRATION_STATUSES)[number];

export const APPLICATION_DECISION_OUTCOMES = ['approved', 'declined', 'additional_info_requested'] as const;
export type ApplicationDecisionOutcomeCode = (typeof APPLICATION_DECISION_OUTCOMES)[number];

export const DECLINE_REASON_CODES = [
  'INCOME_ABOVE_POLICY_THRESHOLD',
  'PROPERTY_VALUATION_ABOVE_THRESHOLD',
  'NON_RESIDENT_OR_OUTSIDE_MUNICIPALITY',
  'DUPLICATE_ACTIVE_REGISTRATION',
  'INCOMPLETE_AFTER_FOLLOW_UP',
  'POLICY_CRITERIA_NOT_MET',
  'WITHDRAWN_OR_SUPERSEDED',
] as const;
export type DeclineReasonCode = (typeof DECLINE_REASON_CODES)[number];

export const RENEWAL_APPLICATION_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'declined',
  'withdrawn',
] as const;
export type RenewalApplicationStatusCode = (typeof RENEWAL_APPLICATION_STATUSES)[number];

export const REASSESSMENT_TRIGGER_TYPES = [
  'scheduled_annual',
  'renewal_review',
  'income_change',
  'household_change',
  'appeal_remittal',
  'audit_review',
] as const;
export type ReassessmentTriggerTypeCode = (typeof REASSESSMENT_TRIGGER_TYPES)[number];

export const REASSESSMENT_STATUSES = [
  'open',
  'in_progress',
  'completed_retained',
  'completed_revised',
  'completed_deregistration_recommended',
] as const;
export type ReassessmentStatusCode = (typeof REASSESSMENT_STATUSES)[number];

export const APPEAL_STATUSES = [
  'lodged',
  'under_review',
  'hearing_scheduled',
  'upheld',
  'overturned',
  'remitted_for_reassessment',
  'withdrawn',
] as const;
export type AppealStatusCode = (typeof APPEAL_STATUSES)[number];

export const APPEAL_DECISION_OUTCOMES = ['upheld', 'overturned', 'remitted_for_reassessment'] as const;
export type AppealDecisionOutcomeCode = (typeof APPEAL_DECISION_OUTCOMES)[number];

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const decimalZarRegex = /^\d{1,14}(\.\d{1,2})?$/;

export const decideIndigentApplicationInputSchema = z.object({
  applicationId: z.uuid(),
  outcome: z.enum(APPLICATION_DECISION_OUTCOMES),
  declineReasonCode: z.enum(DECLINE_REASON_CODES).nullable().optional(),
  decisionNote: z.string().trim().min(5).max(2000),
  effectiveFrom: z.string().regex(isoDateRegex, 'effectiveFrom must be YYYY-MM-DD').optional(),
  eligibilityAssessmentId: z.uuid().nullable().optional(),
  expectedVersion: z.number().int().min(1).optional(),
});
export type DecideIndigentApplicationInput = z.infer<typeof decideIndigentApplicationInputSchema>;

export const updateRegistrationStatusInputSchema = z.object({
  registrationId: z.uuid(),
  targetStatus: z.enum(['active', 'suspended', 'deregistered', 'reinstated_on_appeal']),
  reason: z.string().trim().min(5).max(1500),
  expectedVersion: z.number().int().min(1).optional(),
});
export type UpdateRegistrationStatusInput = z.infer<typeof updateRegistrationStatusInputSchema>;

export const submitRenewalApplicationInputSchema = z.object({
  registrationId: z.uuid(),
  renewalRef: z.string().trim().min(2).max(100),
  policyVersionId: z.uuid().nullable().optional(),
  channel: z.enum(APPLICATION_CHANNELS),
  declaredGrossMonthlyIncomeZar: z
    .string()
    .regex(decimalZarRegex, 'declaredGrossMonthlyIncomeZar must be a non-negative decimal (max 2dp)')
    .nullable()
    .optional(),
  hasHouseholdChanges: z.boolean().default(false),
  changeSummary: z.string().trim().max(1500).nullable().optional(),
  supportingDocumentIds: z.array(z.uuid()).default([]),
  alternativeEvidenceUsed: z.boolean().default(false),
  isSynthetic: z.boolean().default(false),
});
export type SubmitRenewalApplicationInput = z.infer<typeof submitRenewalApplicationInputSchema>;

export const decideRenewalApplicationInputSchema = z.object({
  renewalApplicationId: z.uuid(),
  outcome: z.enum(['approved', 'declined']),
  decisionReason: z.string().trim().min(5).max(1500),
  effectiveFrom: z.string().regex(isoDateRegex, 'effectiveFrom must be YYYY-MM-DD').optional(),
  expectedVersion: z.number().int().min(1).optional(),
});
export type DecideRenewalApplicationInput = z.infer<typeof decideRenewalApplicationInputSchema>;

export const createReassessmentInputSchema = z.object({
  registrationId: z.uuid(),
  reassessmentRef: z.string().trim().min(2).max(100),
  policyVersionId: z.uuid().nullable().optional(),
  triggerType: z.enum(REASSESSMENT_TRIGGER_TYPES),
  triggerReason: z.string().trim().min(5).max(1500),
  reassessedMonthlyIncomeZar: z
    .string()
    .regex(decimalZarRegex, 'reassessedMonthlyIncomeZar must be a non-negative decimal (max 2dp)')
    .nullable()
    .optional(),
  isSynthetic: z.boolean().default(false),
});
export type CreateReassessmentInput = z.infer<typeof createReassessmentInputSchema>;

export const verifyReassessmentInputSchema = z.object({
  reassessmentId: z.uuid(),
  outcomeStatus: z.enum(['completed_retained', 'completed_revised', 'completed_deregistration_recommended']),
  verificationNote: z.string().trim().min(5).max(1500),
  expectedVersion: z.number().int().min(1).optional(),
});
export type VerifyReassessmentInput = z.infer<typeof verifyReassessmentInputSchema>;

export const lodgeAppealInputSchema = z.object({
  applicationId: z.uuid(),
  registrationId: z.uuid().nullable().optional(),
  appealRef: z.string().trim().min(2).max(100),
  appealGrounds: z.string().trim().min(10).max(2500),
  supportingDocumentIds: z.array(z.uuid()).default([]),
  lateSubmissionJustification: z.string().trim().max(1500).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type LodgeAppealInput = z.infer<typeof lodgeAppealInputSchema>;

export const decideAppealInputSchema = z.object({
  appealId: z.uuid(),
  decisionRef: z.string().trim().min(2).max(100),
  outcome: z.enum(APPEAL_DECISION_OUTCOMES),
  decisionRationale: z.string().trim().min(10).max(2500),
  effectiveFrom: z.string().regex(isoDateRegex, 'effectiveFrom must be YYYY-MM-DD').optional(),
  expectedVersion: z.number().int().min(1).optional(),
});
export type DecideAppealInput = z.infer<typeof decideAppealInputSchema>;
