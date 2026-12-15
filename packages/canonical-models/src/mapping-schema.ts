import { createHash } from 'node:crypto';

import { DateTime } from 'luxon';
import { z } from 'zod';

import { CANONICAL_KNOWN_FIELDS, CANONICAL_REQUIRED_FIELDS, PHASE3_CANONICAL_ENTITIES } from './types.js';

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

export const FIELD_DATA_TYPES = [
  'string',
  'integer',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'string_array',
  'json',
] as const;
export type FieldDataType = (typeof FIELD_DATA_TYPES)[number];

export const LOOKUP_DOMAINS = ['org_unit', 'geo_area', 'external_reference'] as const;
export type LookupDomain = (typeof LOOKUP_DOMAINS)[number];

function isSafeDotPath(path: string): boolean {
  if (!path || path.length > 160) return false;
  const parts = path.split('.');
  if (parts.length > 8) return false;
  return parts.every(
    (seg) => seg.length > 0 && /^[A-Za-z0-9_-]+$/.test(seg) && !FORBIDDEN_PATH_SEGMENTS.has(seg),
  );
}

function isValidIanaTimezone(tz: string): boolean {
  return DateTime.now().setZone(tz).isValid;
}

const safePathSchema = z
  .string()
  .min(1)
  .max(160)
  .refine(isSafeDotPath, 'Path must be safe alphanumeric dot segments without prototype keys.');

/**
 * Strictly bounded, closed declarative transform step grammar (ZERO arbitrary JS/SQL).
 */
export const declarativeTransformStepSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('trim') }).strict(),
  z.object({ op: z.literal('upper') }).strict(),
  z.object({ op: z.literal('lower') }).strict(),
  z.object({ op: z.literal('prefix'), value: z.string().max(80) }).strict(),
  z.object({ op: z.literal('suffix'), value: z.string().max(80) }).strict(),
  z
    .object({
      op: z.literal('replace_literal'),
      search: z.string().min(1).max(80),
      replace: z.string().max(80),
    })
    .strict(),
  z
    .object({
      op: z.literal('split'),
      delimiter: z.string().min(1).max(8),
      trimItems: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      op: z.literal('coalesce_fields'),
      fallbackPaths: z.array(safePathSchema).min(1).max(8),
    })
    .strict(),
  z
    .object({
      op: z.literal('concat_fields'),
      paths: z.array(safePathSchema).min(1).max(8),
      separator: z.string().max(16).default(' '),
    })
    .strict(),
  z
    .object({
      op: z.literal('if_equals'),
      match: z.union([z.string(), z.number(), z.boolean()]),
      thenValue: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      elseValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('if_in'),
      values: z
        .array(z.union([z.string(), z.number(), z.boolean()]))
        .min(1)
        .max(30),
      thenValue: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      elseValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('if_present'),
      thenValue: z.union([z.string(), z.number(), z.boolean()]),
      elseValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('if_missing'),
      thenValue: z.union([z.string(), z.number(), z.boolean()]),
    })
    .strict(),
]);
export type DeclarativeTransformStep = z.infer<typeof declarativeTransformStepSchema>;

export const fieldMappingRuleSchema = z
  .object({
    sourcePath: safePathSchema.nullable().optional(),
    targetField: z
      .string()
      .min(1)
      .max(120)
      .refine((s) => /^[A-Za-z][A-Za-z0-9_]*$/.test(s), 'Target field must be an identifier.'),
    targetType: z.enum(FIELD_DATA_TYPES).default('string'),
    required: z.boolean().default(false),
    sourceTimezone: z
      .string()
      .max(80)
      .refine(isValidIanaTimezone, 'Invalid IANA timezone.')
      .nullable()
      .optional(),
    sourceDateFormat: z.string().max(60).nullable().optional(),
    valueMapField: z.string().min(1).max(80).nullable().optional(),
    caseInsensitiveValueMap: z.boolean().default(true),
    allowDefault: z.boolean().default(false),
    defaultValue: z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]).optional(),
    lookupDomain: z.enum(LOOKUP_DOMAINS).nullable().optional(),
    transforms: z.array(declarativeTransformStepSchema).max(10).default([]),
  })
  .strict();
export type FieldMappingRule = z.infer<typeof fieldMappingRuleSchema>;

export const valueMappingEntrySchema = z
  .object({
    sourceValue: z.string().max(160),
    targetValue: z.string().min(1).max(160),
    isDefault: z.boolean().default(false),
  })
  .strict();
export type ValueMappingEntry = z.infer<typeof valueMappingEntrySchema>;

export const declarativeMappingConfigSchema = z
  .object({
    sourceSystemCode: z.string().min(1).max(80).optional(),
    targetEntity: z.enum(PHASE3_CANONICAL_ENTITIES),
    version: z.number().int().min(1).default(1),
    defaultTimezone: z
      .string()
      .max(80)
      .refine(isValidIanaTimezone, 'Invalid IANA timezone.')
      .default('Africa/Johannesburg'),
    fields: z.array(fieldMappingRuleSchema).min(1).max(100),
    valueMaps: z.record(z.string(), z.array(valueMappingEntrySchema).max(100)).default({}),
  })
  .strict();
export type DeclarativeMappingConfig = z.infer<typeof declarativeMappingConfigSchema>;

export interface MappingValidationIssue {
  severity: 'error' | 'warning';
  path: string;
  code: string;
  message: string;
}

export interface MappingValidationResult {
  valid: boolean;
  config?: DeclarativeMappingConfig;
  issues: MappingValidationIssue[];
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

export function computeMappingConfigHash(config: DeclarativeMappingConfig): string {
  return createHash('sha256').update(stableJson(config), 'utf8').digest('hex');
}

/**
 * Validates a declarative mapping configuration for grammar safety, canonical field coverage,
 * value-map references, explicit default discipline, and optional source schema compatibility.
 */
export function validateMappingDefinition(
  rawConfig: unknown,
  sourceSchemaFieldNames?: readonly string[],
): MappingValidationResult {
  const issues: MappingValidationIssue[] = [];
  const parsed = declarativeMappingConfigSchema.safeParse(rawConfig);

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        severity: 'error',
        path: issue.path.join('.') || 'root',
        code: 'INVALID_MAPPING_SCHEMA',
        message: issue.message,
      });
    }
    return { valid: false, issues };
  }

  const config = parsed.data;
  const knownTargets = new Set(CANONICAL_KNOWN_FIELDS[config.targetEntity]);
  const mappedTargets = new Set<string>();

  for (let i = 0; i < config.fields.length; i += 1) {
    const rule = config.fields[i];
    if (!rule) continue;
    if (mappedTargets.has(rule.targetField)) {
      issues.push({
        severity: 'error',
        path: `fields[${i}].targetField`,
        code: 'DUPLICATE_TARGET_FIELD',
        message: `Target field "${rule.targetField}" is mapped more than once.`,
      });
    }
    mappedTargets.add(rule.targetField);

    if (!knownTargets.has(rule.targetField)) {
      issues.push({
        severity: 'warning',
        path: `fields[${i}].targetField`,
        code: 'UNKNOWN_CANONICAL_FIELD',
        message: `Target field "${rule.targetField}" is not a standard ${config.targetEntity} canonical field.`,
      });
    }

    if (rule.defaultValue !== undefined && !rule.allowDefault) {
      issues.push({
        severity: 'error',
        path: `fields[${i}].defaultValue`,
        code: 'DEFAULT_NOT_EXPLICITLY_PERMITTED',
        message: `Default value on "${rule.targetField}" requires allowDefault: true (Phase 3 §11).`,
      });
    }

    if (
      !rule.sourcePath &&
      !rule.allowDefault &&
      !rule.transforms.some((t) => t.op === 'concat_fields' || t.op === 'coalesce_fields')
    ) {
      issues.push({
        severity: 'error',
        path: `fields[${i}].sourcePath`,
        code: 'MISSING_SOURCE_PATH',
        message: `Field "${rule.targetField}" must declare a sourcePath, coalesce/concat transform, or explicit allowDefault.`,
      });
    }

    if (rule.valueMapField && !config.valueMaps[rule.valueMapField]) {
      issues.push({
        severity: 'error',
        path: `fields[${i}].valueMapField`,
        code: 'MISSING_VALUE_MAP',
        message: `Referenced valueMap "${rule.valueMapField}" does not exist in valueMaps.`,
      });
    }

    if (sourceSchemaFieldNames && sourceSchemaFieldNames.length > 0 && rule.sourcePath) {
      const rootField = rule.sourcePath.split('.')[0] ?? rule.sourcePath;
      if (!sourceSchemaFieldNames.includes(rootField)) {
        issues.push({
          severity: 'warning',
          path: `fields[${i}].sourcePath`,
          code: 'SOURCE_FIELD_NOT_IN_SCHEMA',
          message: `Source field "${rootField}" is not present in the linked source schema version.`,
        });
      }
    }
  }

  for (const reqField of CANONICAL_REQUIRED_FIELDS[config.targetEntity]) {
    if (!mappedTargets.has(reqField)) {
      issues.push({
        severity: 'error',
        path: 'fields',
        code: 'REQUIRED_CANONICAL_FIELD_UNMAPPED',
        message: `Required canonical field "${reqField}" for ${config.targetEntity} is not mapped.`,
      });
    }
  }

  return {
    valid: !issues.some((x) => x.severity === 'error'),
    config,
    issues,
  };
}
