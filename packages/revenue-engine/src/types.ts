import { z } from 'zod';

export const ACCOUNT_HOLDER_TYPES = [
  'residential',
  'commercial',
  'industrial',
  'government',
  'indigent_household',
  'sectional_title',
  'other',
] as const;
export type AccountHolderType = (typeof ACCOUNT_HOLDER_TYPES)[number];

export const CUSTOMER_ACCOUNT_STATUSES = ['active', 'inactive', 'suspended', 'closed', 'pending'] as const;
export type CustomerAccountStatus = (typeof CUSTOMER_ACCOUNT_STATUSES)[number];

export const PROPERTY_CATEGORIES = [
  'residential',
  'business_commercial',
  'industrial',
  'agricultural',
  'municipal',
  'public_service_infra',
  'vacant',
  'other',
] as const;
export type PropertyCategory = (typeof PROPERTY_CATEGORIES)[number];

export const ACCOUNT_PROPERTY_RELATIONSHIPS = [
  'owner',
  'tenant',
  'managing_agent',
  'body_corporate',
  'informal_occupant',
] as const;
export type AccountPropertyRelationship = (typeof ACCOUNT_PROPERTY_RELATIONSHIPS)[number];

export const UTILITY_SERVICE_TYPES = [
  'water',
  'electricity',
  'bulk_water',
  'bulk_electricity',
  'sanitation',
  'refuse',
  'property_rates',
] as const;
export type UtilityServiceType = (typeof UTILITY_SERVICE_TYPES)[number];

export const METER_SERVICE_TYPES = ['water', 'electricity', 'bulk_water', 'bulk_electricity'] as const;
export type MeterServiceType = (typeof METER_SERVICE_TYPES)[number];

export const METER_KINDS = ['conventional', 'prepaid', 'smart_ami', 'bulk_check'] as const;
export type MeterKind = (typeof METER_KINDS)[number];

export const METER_STATUSES = [
  'active',
  'faulty',
  'disconnected_by_muni',
  'tampered_suspected',
  'replaced',
  'decommissioned',
] as const;
export type MeterStatus = (typeof METER_STATUSES)[number];

export const TARIFF_VERSION_STATUSES = ['draft', 'approved', 'active', 'retired'] as const;
export type TariffVersionStatus = (typeof TARIFF_VERSION_STATUSES)[number];

export const TARIFF_COMPONENT_KINDS = [
  'fixed_basic',
  'free_basic_allowance',
  'stepped_tier',
  'flat_unit',
  'demand_charge',
] as const;
export type TariffComponentKind = (typeof TARIFF_COMPONENT_KINDS)[number];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_STRING_RE = /^-?\d+(?:\.\d{1,6})?$/;

export const isoDateSchema = z
  .string()
  .regex(ISO_DATE_RE, 'Expected ISO calendar date in YYYY-MM-DD format.');

export const nonNegativeDecimalStringSchema = z
  .string()
  .trim()
  .regex(DECIMAL_STRING_RE, 'Expected a numeric decimal string with up to 6 fractional digits.')
  .refine((v) => !v.startsWith('-'), 'Value must be non-negative.');

export const customerAccountInputSchema = z
  .object({
    accountNumber: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[A-Z0-9][A-Z0-9._-]{2,63}$/i, 'Invalid municipal account number format.'),
    accountHolderName: z.string().trim().min(2).max(160),
    accountHolderType: z.enum(ACCOUNT_HOLDER_TYPES),
    status: z.enum(CUSTOMER_ACCOUNT_STATUSES).default('active'),
    wardCode: z.string().trim().max(64).nullable().optional(),
    creditControlStatus: z.string().trim().max(64).nullable().optional(),
    isIndigentFlagged: z.boolean().default(false),
    effectiveFrom: isoDateSchema,
    effectiveTo: isoDateSchema.nullable().optional(),
    sourceRecordRef: z.string().trim().max(160).nullable().optional(),
    isSynthetic: z.boolean().default(false),
  })
  .refine((d) => !d.effectiveTo || d.effectiveTo > d.effectiveFrom, {
    error: 'effectiveTo must be strictly later than effectiveFrom.',
    path: ['effectiveTo'],
  });
export type CustomerAccountInput = z.infer<typeof customerAccountInputSchema>;

export const propertyReferenceInputSchema = z
  .object({
    propertyKey: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[A-Z0-9][A-Z0-9._/-]{2,79}$/i, 'Invalid property reference key.'),
    erfNumber: z.string().trim().min(1).max(64),
    portionNumber: z.string().trim().max(32).nullable().optional(),
    suburb: z.string().trim().max(120).nullable().optional(),
    wardCode: z.string().trim().max(64).nullable().optional(),
    propertyCategory: z.enum(PROPERTY_CATEGORIES),
    marketValuationZar: nonNegativeDecimalStringSchema.nullable().optional(),
    valuationEffectiveDate: isoDateSchema.nullable().optional(),
    extentSqm: nonNegativeDecimalStringSchema.nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    effectiveFrom: isoDateSchema,
    effectiveTo: isoDateSchema.nullable().optional(),
    sourceRecordRef: z.string().trim().max(160).nullable().optional(),
    isSynthetic: z.boolean().default(false),
  })
  .refine((d) => !d.effectiveTo || d.effectiveTo > d.effectiveFrom, {
    error: 'effectiveTo must be strictly later than effectiveFrom.',
    path: ['effectiveTo'],
  });
export type PropertyReferenceInput = z.infer<typeof propertyReferenceInputSchema>;

export const meterInputSchema = z.object({
  meterNumber: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[A-Z0-9][A-Z0-9._-]{2,63}$/i, 'Invalid meter serial number.'),
  serviceType: z.enum(METER_SERVICE_TYPES),
  meterKind: z.enum(METER_KINDS),
  status: z.enum(METER_STATUSES).default('active'),
  accountNumber: z.string().trim().max(64).nullable().optional(),
  propertyKey: z.string().trim().max(80).nullable().optional(),
  tariffCode: z.string().trim().max(80).nullable().optional(),
  unitOfMeasure: z.enum(['kL', 'kWh', 'kVA']),
  multiplier: nonNegativeDecimalStringSchema
    .default('1.0000')
    .refine((v) => Number(v) > 0, 'Meter multiplier must be greater than zero.'),
  installedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  decommissionedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  sourceRecordRef: z.string().trim().max(160).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type MeterInput = z.infer<typeof meterInputSchema>;

export const tariffComponentInputSchema = z.object({
  sortOrder: z.number().int().min(1).max(100),
  componentKind: z.enum(TARIFF_COMPONENT_KINDS),
  label: z.string().trim().min(2).max(160),
  tierMinUnits: nonNegativeDecimalStringSchema.nullable().optional(),
  tierMaxUnits: nonNegativeDecimalStringSchema.nullable().optional(),
  rateZar: nonNegativeDecimalStringSchema,
  unitOfMeasure: z.string().trim().min(1).max(24),
  isVatExempt: z.boolean().default(false),
  seasonCode: z.string().trim().max(40).nullable().optional(),
});
export type TariffComponentInput = z.infer<typeof tariffComponentInputSchema>;

export const tariffScheduleInputSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[A-Z0-9][A-Z0-9._-]{1,79}$/, 'Tariff code must be uppercase alphanumeric with . _ -'),
  name: z.string().trim().min(3).max(200),
  serviceType: z.enum(UTILITY_SERVICE_TYPES),
  customerCategory: z.enum(ACCOUNT_HOLDER_TYPES),
  unitOfMeasure: z.string().trim().min(1).max(24),
  description: z.string().trim().max(1000).nullable().optional(),
  versionNumber: z.number().int().min(1).default(1),
  status: z.enum(TARIFF_VERSION_STATUSES).default('active'),
  effectiveFrom: isoDateSchema,
  effectiveTo: isoDateSchema.nullable().optional(),
  vatRatePct: nonNegativeDecimalStringSchema.default('15.00'),
  councilResolutionRef: z.string().trim().max(160).nullable().optional(),
  components: z.array(tariffComponentInputSchema).min(1).max(50),
  isSynthetic: z.boolean().default(false),
});
export type TariffScheduleInput = z.infer<typeof tariffScheduleInputSchema>;

/**
 * Deterministic POPIA masking for customer account holder display strings (AGENTS.md C8, Phase 4 §17).
 * Preserves only short leading/trailing hints so operational analysts can correlate records without exposing PII.
 */
export function maskAccountHolderName(rawName: string): string {
  const cleaned = rawName.trim();
  if (cleaned.length <= 4) {
    return '****';
  }
  const prefix = cleaned.slice(0, 3);
  const suffix = cleaned.slice(-4);
  return `${prefix}***${suffix}`;
}
