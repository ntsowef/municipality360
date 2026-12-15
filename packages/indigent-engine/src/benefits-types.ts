import { z } from 'zod';

export const BENEFIT_CATEGORIES = [
  'free_basic_water',
  'free_basic_electricity',
  'sanitation_subsidy',
  'refuse_removal_subsidy',
  'property_rates_rebate',
  'alternative_energy_voucher',
  'other',
] as const;
export type BenefitCategoryCode = (typeof BENEFIT_CATEGORIES)[number];

export const BENEFIT_UNIT_TYPES = [
  'kilolitres_per_month',
  'kwh_per_month',
  'zar_per_month',
  'percentage_rebate',
  'voucher_per_month',
] as const;
export type BenefitUnitTypeCode = (typeof BENEFIT_UNIT_TYPES)[number];

export const BENEFIT_ASSOCIATION_MODES = [
  'direct_municipal_account',
  'prepaid_electricity_meter',
  'shared_or_communal_meter',
  'informal_settlement_voucher',
  'landlord_pass_through',
] as const;
export type BenefitAssociationModeCode = (typeof BENEFIT_ASSOCIATION_MODES)[number];

export const BENEFIT_ALLOCATION_STATUSES = [
  'pending_authorisation',
  'active',
  'suspended',
  'expired',
  'revoked',
] as const;
export type BenefitAllocationStatusCode = (typeof BENEFIT_ALLOCATION_STATUSES)[number];

export const BENEFIT_DELIVERY_STATES = [
  'approved_not_yet_allocated',
  'allocated_pending_delivery',
  'billed_or_vended',
  'delivery_discrepancy_flagged',
] as const;
export type BenefitDeliveryStateCode = (typeof BENEFIT_DELIVERY_STATES)[number];

export const DEBT_RELIEF_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'approved_for_erp_instruction',
  'declined',
  'verified_applied',
] as const;
export type DebtReliefStatusCode = (typeof DEBT_RELIEF_STATUSES)[number];

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const decimalZarRegex = /^\d{1,14}(\.\d{1,2})?$/;
const decimalQtyRegex = /^\d{1,10}(\.\d{1,4})?$/;
const decimalPctRegex = /^\d{1,3}(\.\d{1,2})?$/;

export const benefitTypeInputSchema = z.object({
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(200),
  category: z.enum(BENEFIT_CATEGORIES),
  unitType: z.enum(BENEFIT_UNIT_TYPES),
  monthlyQuantityAllowance: z
    .string()
    .regex(decimalQtyRegex, 'monthlyQuantityAllowance must be a non-negative decimal (max 4dp)')
    .nullable()
    .optional(),
  monthlySubsidyCapZar: z
    .string()
    .regex(decimalZarRegex, 'monthlySubsidyCapZar must be a non-negative decimal (max 2dp)')
    .nullable()
    .optional(),
  ratesRebatePercentage: z
    .string()
    .regex(decimalPctRegex, 'ratesRebatePercentage must be a decimal percentage (0-100)')
    .nullable()
    .optional(),
  supportsAccountlessHouseholds: z.boolean().default(true),
  description: z.string().trim().max(1500).nullable().optional(),
  councilResolutionRef: z.string().trim().max(120).nullable().optional(),
  isDemonstrationSchedule: z.boolean().default(true),
  isActive: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type BenefitTypeInput = z.infer<typeof benefitTypeInputSchema>;

export const benefitPackageItemSchema = z.object({
  benefitTypeCode: z.string().trim().min(2).max(60),
  monthlyQuantityOverride: z.string().regex(decimalQtyRegex).nullable().optional(),
  monthlyValueCapZarOverride: z.string().regex(decimalZarRegex).nullable().optional(),
  ratesRebatePctOverride: z.string().regex(decimalPctRegex).nullable().optional(),
  defaultAssociationMode: z.enum(BENEFIT_ASSOCIATION_MODES),
});
export type BenefitPackageItem = z.infer<typeof benefitPackageItemSchema>;

export const benefitPackageInputSchema = z.object({
  policyVersionId: z.uuid(),
  packageCode: z.string().trim().min(2).max(80),
  name: z.string().trim().min(3).max(200),
  eligibilityTier: z.string().trim().min(2).max(80),
  description: z.string().trim().max(1500).nullable().optional(),
  supportsAccountlessHouseholds: z.boolean().default(true),
  entitlements: z.array(benefitPackageItemSchema).min(1),
  councilResolutionRef: z.string().trim().max(120).nullable().optional(),
  isDemonstrationPackage: z.boolean().default(true),
  isActive: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type BenefitPackageInput = z.infer<typeof benefitPackageInputSchema>;

export const createBenefitAllocationInputSchema = z.object({
  registrationId: z.uuid(),
  benefitPackageId: z.uuid(),
  benefitTypeId: z.uuid(),
  allocationRef: z.string().trim().min(2).max(100),
  associationMode: z.enum(BENEFIT_ASSOCIATION_MODES),
  customerAccountId: z.uuid().nullable().optional(),
  meterId: z.uuid().nullable().optional(),
  municipalAccountRef: z.string().trim().max(100).nullable().optional(),
  meterNumberRef: z.string().trim().max(100).nullable().optional(),
  communalPointRef: z.string().trim().max(120).nullable().optional(),
  allocatedMonthlyQuantity: z.string().regex(decimalQtyRegex).nullable().optional(),
  allocatedMonthlyValueZar: z.string().regex(decimalZarRegex).nullable().optional(),
  effectiveFrom: z.string().regex(isoDateRegex, 'effectiveFrom must be YYYY-MM-DD'),
  effectiveTo: z.string().regex(isoDateRegex, 'effectiveTo must be YYYY-MM-DD'),
  deliveryState: z.enum(BENEFIT_DELIVERY_STATES).default('approved_not_yet_allocated'),
  notes: z.string().trim().max(1500).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type CreateBenefitAllocationInput = z.infer<typeof createBenefitAllocationInputSchema>;

export const createDebtReliefApplicationInputSchema = z.object({
  registrationId: z.uuid(),
  debtReliefRef: z.string().trim().min(2).max(100),
  customerAccountId: z.uuid().nullable().optional(),
  municipalAccountRef: z.string().trim().max(100).nullable().optional(),
  arrearsBalanceAsOfZar: z.string().regex(decimalZarRegex),
  requestedWriteOffZar: z.string().regex(decimalZarRegex),
  writeOffConditionSummary: z.string().trim().min(5).max(1500),
  supportingDocumentIds: z.array(z.uuid()).default([]),
  isSynthetic: z.boolean().default(false),
});
export type CreateDebtReliefApplicationInput = z.infer<typeof createDebtReliefApplicationInputSchema>;

export const decideDebtReliefApplicationInputSchema = z.object({
  debtReliefApplicationId: z.uuid(),
  outcome: z.enum(['approved_for_erp_instruction', 'declined']),
  approvedWriteOffZar: z.string().regex(decimalZarRegex).nullable().optional(),
  decisionNote: z.string().trim().min(10).max(2000),
  expectedVersion: z.number().int().min(1).optional(),
});
export type DecideDebtReliefApplicationInput = z.infer<typeof decideDebtReliefApplicationInputSchema>;

export const confirmDebtReliefAppliedInputSchema = z.object({
  debtReliefApplicationId: z.uuid(),
  verifiedAppliedZar: z.string().regex(decimalZarRegex),
  erpJournalRef: z.string().trim().min(3).max(120),
  verificationNote: z.string().trim().min(5).max(1500),
  expectedVersion: z.number().int().min(1).optional(),
});
export type ConfirmDebtReliefAppliedInput = z.infer<typeof confirmDebtReliefAppliedInputSchema>;
