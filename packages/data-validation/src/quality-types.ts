import { createHash } from 'node:crypto';

import { PHASE3_CANONICAL_ENTITIES } from '@m360/canonical-models';
import { z } from 'zod';

/** All 8 enterprise data quality dimensions (Phase 3 §14). */
export const DATA_QUALITY_DIMENSIONS = [
  'completeness',
  'validity',
  'consistency',
  'uniqueness',
  'timeliness',
  'referential_integrity',
  'geographic_validity',
  'accuracy',
] as const;
export type DataQualityDimension = (typeof DATA_QUALITY_DIMENSIONS)[number];

/** All 5 record validation outcome classifications (Phase 3 §14). */
export const VALIDATION_CLASSIFICATIONS = [
  'valid',
  'valid_with_warnings',
  'rejected',
  'quarantined',
  'pending_verification',
] as const;
export type ValidationClassification = (typeof VALIDATION_CLASSIFICATIONS)[number];

export const VALIDATION_SEVERITIES = ['error', 'warning', 'info'] as const;
export type ValidationSeverity = (typeof VALIDATION_SEVERITIES)[number];

export const FAILURE_OUTCOMES = [
  'rejected',
  'quarantined',
  'valid_with_warnings',
  'pending_verification',
] as const;
export type FailureOutcome = (typeof FAILURE_OUTCOMES)[number];

/**
 * Closed declarative validation rule definition grammar (ZERO executable JS/SQL).
 */
export const validationRuleDefinitionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('required_field'),
      field: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      kind: z.literal('regex_match'),
      field: z.string().min(1).max(120),
      pattern: z.string().min(1).max(160),
      allowNull: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      kind: z.literal('enum_in'),
      field: z.string().min(1).max(120),
      allowedValues: z.array(z.string().max(120)).min(1).max(100),
      allowNull: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      kind: z.literal('numeric_range'),
      field: z.string().min(1).max(120),
      min: z.number().optional(),
      max: z.number().optional(),
      allowNull: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      kind: z.literal('date_order'),
      earlierField: z.string().min(1).max(120),
      laterField: z.string().min(1).max(120),
      allowIfPresentField: z.string().min(1).max(120).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('geo_bounds'),
      latField: z.string().min(1).max(120).default('latitude'),
      lngField: z.string().min(1).max(120).default('longitude'),
      minLat: z.number().min(-90).max(90).default(-35.5),
      maxLat: z.number().min(-90).max(90).default(-21.5),
      minLng: z.number().min(-180).max(180).default(16.0),
      maxLng: z.number().min(-180).max(180).default(33.5),
      rejectNullIsland: z.boolean().default(true),
      requireCoordinates: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      kind: z.literal('not_future_timestamp'),
      field: z.string().min(1).max(120),
      maxFutureMinutes: z.number().int().min(0).max(1440).default(15),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batch_unique'),
      field: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      kind: z.literal('reference_exists'),
      field: z.string().min(1).max(120),
      referenceSet: z.enum(['service_requests', 'assets', 'org_units', 'geo_areas', 'accuracy_reference']),
      requireNonEmpty: z.boolean().default(false),
    })
    .strict(),
]);
export type ValidationRuleDefinition = z.infer<typeof validationRuleDefinitionSchema>;

export const validationRuleSpecSchema = z
  .object({
    ruleId: z.string().optional(),
    ruleVersionId: z.string().optional(),
    code: z
      .string()
      .min(2)
      .max(64)
      .refine((s) => /^[A-Z0-9][A-Z0-9._-]{1,62}$/i.test(s), 'Invalid rule code.'),
    name: z.string().min(2).max(200),
    targetEntity: z.enum(PHASE3_CANONICAL_ENTITIES),
    dimension: z.enum(DATA_QUALITY_DIMENSIONS),
    severity: z.enum(VALIDATION_SEVERITIES).default('error'),
    failureOutcome: z.enum(FAILURE_OUTCOMES).default('rejected'),
    definition: validationRuleDefinitionSchema,
  })
  .strict();
export type ValidationRuleSpec = z.infer<typeof validationRuleSpecSchema>;

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

export function computeValidationRuleHash(definition: ValidationRuleDefinition): string {
  return createHash('sha256').update(stableJson(definition), 'utf8').digest('hex');
}
