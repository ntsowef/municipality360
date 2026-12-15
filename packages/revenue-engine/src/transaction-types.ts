import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';
import { z } from 'zod';

import { isoDateSchema, nonNegativeDecimalStringSchema, UTILITY_SERVICE_TYPES } from './types.js';

export const BILLING_PERIOD_STATUSES = ['open', 'closed', 'locked'] as const;
export type BillingPeriodStatus = (typeof BILLING_PERIOD_STATUSES)[number];

export const METER_READING_TYPES = [
  'actual',
  'estimated',
  'customer_submitted',
  'smart_ami',
  'initial',
  'final',
] as const;
export type MeterReadingType = (typeof METER_READING_TYPES)[number];

export const CONSUMPTION_BASES = ['actual', 'estimated', 'verified_ami'] as const;
export type ConsumptionBasis = (typeof CONSUMPTION_BASES)[number];

export const BILLING_CHARGE_TYPES = [
  'consumption',
  'basic_charge',
  'rates',
  'subsidy_credit',
  'adjustment',
  'interest',
  'penalty',
] as const;
export type BillingChargeType = (typeof BILLING_CHARGE_TYPES)[number];

export const PAYMENT_CHANNELS = [
  'eft',
  'cash',
  'easypay',
  'debit_order',
  'municipal_cashier',
  'grant_offset',
  'other',
] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export const PAYMENT_ALLOCATION_STATUSES = [
  'allocated',
  'partially_allocated',
  'unallocated',
  'reversed',
] as const;
export type PaymentAllocationStatus = (typeof PAYMENT_ALLOCATION_STATUSES)[number];

const SIGNED_DECIMAL_RE = /^-?\d+(?:\.\d{1,6})?$/;

export const signedDecimalStringSchema = z
  .string()
  .trim()
  .regex(SIGNED_DECIMAL_RE, 'Expected a signed decimal string with up to 6 fractional digits.');

export const billingPeriodInputSchema = z
  .object({
    periodCode: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'Expected billing period code in YYYY-MM format.'),
    financialYearEnd: z.number().int().min(2015).max(2100),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    status: z.enum(BILLING_PERIOD_STATUSES).default('closed'),
    isSynthetic: z.boolean().default(false),
  })
  .refine((d) => d.endDate >= d.startDate, {
    error: 'endDate must be on or after startDate.',
    path: ['endDate'],
  });
export type BillingPeriodInput = z.infer<typeof billingPeriodInputSchema>;

export const meterReadingInputSchema = z.object({
  meterNumber: z.string().trim().min(3).max(64),
  periodCode: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/)
    .nullable()
    .optional(),
  readingDate: isoDateSchema,
  readingType: z.enum(METER_READING_TYPES),
  previousValue: nonNegativeDecimalStringSchema.nullable().optional(),
  currentValue: nonNegativeDecimalStringSchema,
  /** NULL means missing/uncalculated consumption — NEVER coerced to zero (Phase 4 §12). */
  consumptionUnits: nonNegativeDecimalStringSchema.nullable().optional(),
  unitOfMeasure: z.enum(['kL', 'kWh', 'kVA']),
  isEstimated: z.boolean().default(false),
  consecutiveEstimatedCount: z.number().int().min(0).max(120).default(0),
  sourceRecordRef: z.string().trim().max(160).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type MeterReadingInput = z.infer<typeof meterReadingInputSchema>;

export const consumptionRecordInputSchema = z
  .object({
    meterNumber: z.string().trim().min(3).max(64),
    accountNumber: z.string().trim().max(64).nullable().optional(),
    periodCode: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/),
    consumptionUnits: nonNegativeDecimalStringSchema,
    unitOfMeasure: z.enum(['kL', 'kWh', 'kVA']),
    basis: z.enum(CONSUMPTION_BASES),
    readingStartDate: isoDateSchema,
    readingEndDate: isoDateSchema,
    sourceRecordRef: z.string().trim().max(160).nullable().optional(),
    isSynthetic: z.boolean().default(false),
  })
  .refine((d) => d.readingEndDate >= d.readingStartDate, {
    error: 'readingEndDate must be on or after readingStartDate.',
    path: ['readingEndDate'],
  });
export type ConsumptionRecordInput = z.infer<typeof consumptionRecordInputSchema>;

export const billingRecordInputSchema = z.object({
  billingRef: z.string().trim().min(3).max(100),
  accountNumber: z.string().trim().min(3).max(64),
  meterNumber: z.string().trim().max(64).nullable().optional(),
  tariffCode: z.string().trim().max(80).nullable().optional(),
  periodCode: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/),
  serviceType: z.enum(UTILITY_SERVICE_TYPES),
  chargeType: z.enum(BILLING_CHARGE_TYPES),
  billedUnits: nonNegativeDecimalStringSchema.nullable().optional(),
  billedAmountExclVatZar: signedDecimalStringSchema,
  vatAmountZar: signedDecimalStringSchema,
  billedAmountInclVatZar: signedDecimalStringSchema,
  billingDate: isoDateSchema,
  dueDate: isoDateSchema.nullable().optional(),
  isReversed: z.boolean().default(false),
  sourceRecordRef: z.string().trim().max(160).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type BillingRecordInput = z.infer<typeof billingRecordInputSchema>;

export const paymentInputSchema = z
  .object({
    paymentRef: z.string().trim().min(3).max(100),
    accountNumber: z.string().trim().max(64).nullable().optional(),
    periodCode: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/)
      .nullable()
      .optional(),
    paymentDate: isoDateSchema,
    amountZar: nonNegativeDecimalStringSchema,
    unallocatedAmountZar: nonNegativeDecimalStringSchema.default('0.00'),
    channel: z.enum(PAYMENT_CHANNELS),
    allocationStatus: z.enum(PAYMENT_ALLOCATION_STATUSES),
    sourceRecordRef: z.string().trim().max(160).nullable().optional(),
    isSynthetic: z.boolean().default(false),
  })
  .refine((d) => new Decimal(d.unallocatedAmountZar).lte(new Decimal(d.amountZar)), {
    error: 'unallocatedAmountZar cannot exceed payment amountZar.',
    path: ['unallocatedAmountZar'],
  });
export type PaymentInput = z.infer<typeof paymentInputSchema>;

export const paymentAllocationInputSchema = z.object({
  paymentRef: z.string().trim().min(3).max(100),
  accountNumber: z.string().trim().min(3).max(64),
  billingRef: z.string().trim().max(100).nullable().optional(),
  allocatedAmountZar: nonNegativeDecimalStringSchema.refine(
    (v) => new Decimal(v).gt(0),
    'allocatedAmountZar must be greater than zero.',
  ),
  allocatedAt: z.iso.datetime({ offset: true }),
  isSynthetic: z.boolean().default(false),
});
export type PaymentAllocationInput = z.infer<typeof paymentAllocationInputSchema>;

export const vendingTransactionInputSchema = z.object({
  tokenRef: z.string().trim().min(3).max(100),
  meterNumber: z.string().trim().min(3).max(64),
  accountNumber: z.string().trim().max(64).nullable().optional(),
  tariffCode: z.string().trim().max(80).nullable().optional(),
  periodCode: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/)
    .nullable()
    .optional(),
  vendedAt: z.iso.datetime({ offset: true }),
  unitsVended: nonNegativeDecimalStringSchema,
  unitOfMeasure: z.enum(['kL', 'kWh']),
  amountPaidZar: nonNegativeDecimalStringSchema,
  arrearsDeductionZar: nonNegativeDecimalStringSchema.default('0.00'),
  freeBasicUnits: nonNegativeDecimalStringSchema.default('0.0000'),
  channel: z.string().trim().min(2).max(60).default('third_party_vending'),
  sourceRecordRef: z.string().trim().max(160).nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type VendingTransactionInput = z.infer<typeof vendingTransactionInputSchema>;

function sha256Hex(parts: readonly (string | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map((p) => (p ?? '').trim().toUpperCase()).join('|'), 'utf8')
    .digest('hex');
}

export function computeReadingFingerprint(input: {
  meterNumber: string;
  readingDate: string;
  readingType: string;
  currentValue: string;
}): string {
  return sha256Hex([
    'reading',
    input.meterNumber,
    input.readingDate,
    input.readingType,
    new Decimal(input.currentValue).toFixed(4),
  ]);
}

export function computeBillingFingerprint(input: {
  billingRef: string;
  accountNumber: string;
  periodCode: string;
  serviceType: string;
  chargeType: string;
  billedAmountInclVatZar: string;
}): string {
  return sha256Hex([
    'billing',
    input.billingRef,
    input.accountNumber,
    input.periodCode,
    input.serviceType,
    input.chargeType,
    new Decimal(input.billedAmountInclVatZar).toFixed(2),
  ]);
}

export function computePaymentFingerprint(input: {
  paymentRef: string;
  paymentDate: string;
  amountZar: string;
  channel: string;
}): string {
  return sha256Hex([
    'payment',
    input.paymentRef,
    input.paymentDate,
    new Decimal(input.amountZar).toFixed(2),
    input.channel,
  ]);
}

export function computeVendingFingerprint(input: {
  tokenRef: string;
  meterNumber: string;
  vendedAt: string;
  unitsVended: string;
  amountPaidZar: string;
}): string {
  return sha256Hex([
    'vending',
    input.tokenRef,
    input.meterNumber,
    input.vendedAt,
    new Decimal(input.unitsVended).toFixed(4),
    new Decimal(input.amountPaidZar).toFixed(2),
  ]);
}

export function computeRevenueFindingFingerprint(input: {
  municipalityId: string;
  periodCode: string;
  category: string;
  primaryEntityType: string;
  primaryEntityRef: string;
}): string {
  return sha256Hex([
    'rev_finding',
    input.municipalityId,
    input.periodCode,
    input.category,
    input.primaryEntityType,
    input.primaryEntityRef,
  ]);
}
