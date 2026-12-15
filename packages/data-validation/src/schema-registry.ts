import { createHash } from 'node:crypto';

import { z } from 'zod';

export const SCHEMA_FIELD_DATA_TYPES = [
  'string',
  'integer',
  'number',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'enum',
  'object',
  'array',
] as const;
export type SchemaFieldDataType = (typeof SCHEMA_FIELD_DATA_TYPES)[number];

export const SCHEMA_COMPATIBILITY_MODES = ['backward', 'forward', 'full', 'none'] as const;
export type SchemaCompatibilityMode = (typeof SCHEMA_COMPATIBILITY_MODES)[number];

export const schemaFieldDefinitionSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(120)
      .refine((s) => /^[A-Za-z0-9_.-]+$/.test(s), 'Field name must be safe identifier characters.'),
    dataType: z.enum(SCHEMA_FIELD_DATA_TYPES),
    required: z.boolean().default(false),
    nullable: z.boolean().default(true),
    enumValues: z.array(z.string().max(120)).max(200).optional(),
    hasDefault: z.boolean().default(false),
    pattern: z.string().max(160).optional(),
    description: z.string().max(500).optional(),
  })
  .strict();
export type RegistrySchemaField = z.infer<typeof schemaFieldDefinitionSchema>;

export const sourceSchemaFieldsSchema = z.array(schemaFieldDefinitionSchema).min(1).max(200);

export interface SchemaCompatibilityChange {
  field: string;
  changeType:
    | 'field_removed'
    | 'field_added_required'
    | 'field_added_optional'
    | 'type_changed'
    | 'type_widened'
    | 'nullability_tightened'
    | 'required_tightened'
    | 'enum_value_removed'
    | 'enum_value_added';
  breaking: boolean;
  message: string;
}

export interface SchemaCompatibilityReport {
  compatible: boolean;
  mode: SchemaCompatibilityMode;
  breakingChanges: SchemaCompatibilityChange[];
  nonBreakingChanges: SchemaCompatibilityChange[];
  summary: string;
}

export interface PayloadSchemaCheckResult {
  valid: boolean;
  missingRequiredFields: string[];
  typeErrors: { field: string; expected: string; actual: string }[];
  enumErrors: { field: string; value: string; allowed: readonly string[] }[];
  unexpectedFields: string[];
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

export function computeSourceSchemaHash(fields: readonly RegistrySchemaField[]): string {
  const sorted = [...fields].sort((a, b) => a.name.localeCompare(b.name));
  return createHash('sha256').update(stableJson(sorted), 'utf8').digest('hex');
}

function isSafeWidening(prevType: SchemaFieldDataType, nextType: SchemaFieldDataType): boolean {
  if (prevType === 'integer' && (nextType === 'number' || nextType === 'decimal')) return true;
  if (prevType === 'date' && nextType === 'datetime') return true;
  if (prevType === 'enum' && nextType === 'string') return true;
  return false;
}

/**
 * Evaluates compatibility between two schema versions according to the configured compatibility mode
 * (Phase 3 §10 — Schema Registry compatibility checks prior to activation).
 */
export function evaluateSchemaCompatibility(
  previousFields: readonly RegistrySchemaField[],
  nextFields: readonly RegistrySchemaField[],
  mode: SchemaCompatibilityMode = 'backward',
): SchemaCompatibilityReport {
  const prevByName = new Map(previousFields.map((f) => [f.name, f]));
  const nextByName = new Map(nextFields.map((f) => [f.name, f]));
  const changes: SchemaCompatibilityChange[] = [];

  for (const prev of previousFields) {
    const next = nextByName.get(prev.name);
    if (!next) {
      changes.push({
        field: prev.name,
        changeType: 'field_removed',
        breaking: mode !== 'none',
        message: `Field "${prev.name}" was removed.`,
      });
      continue;
    }

    if (prev.dataType !== next.dataType) {
      if (isSafeWidening(prev.dataType, next.dataType)) {
        changes.push({
          field: prev.name,
          changeType: 'type_widened',
          breaking: mode === 'forward' || mode === 'full',
          message: `Field "${prev.name}" widened from ${prev.dataType} to ${next.dataType}.`,
        });
      } else {
        changes.push({
          field: prev.name,
          changeType: 'type_changed',
          breaking: mode !== 'none',
          message: `Field "${prev.name}" changed type incompatibly from ${prev.dataType} to ${next.dataType}.`,
        });
      }
    }

    if (prev.nullable && !next.nullable) {
      changes.push({
        field: prev.name,
        changeType: 'nullability_tightened',
        breaking: mode === 'backward' || mode === 'full',
        message: `Field "${prev.name}" changed from nullable to non-nullable.`,
      });
    }

    if (!prev.required && next.required && !next.hasDefault) {
      changes.push({
        field: prev.name,
        changeType: 'required_tightened',
        breaking: mode === 'backward' || mode === 'full',
        message: `Optional field "${prev.name}" became required without a default.`,
      });
    }

    if (prev.enumValues && next.enumValues) {
      const nextEnumSet = new Set(next.enumValues);
      const prevEnumSet = new Set(prev.enumValues);
      for (const val of prev.enumValues) {
        if (!nextEnumSet.has(val)) {
          changes.push({
            field: prev.name,
            changeType: 'enum_value_removed',
            breaking: mode === 'backward' || mode === 'full',
            message: `Enum value "${val}" was removed from field "${prev.name}".`,
          });
        }
      }
      for (const val of next.enumValues) {
        if (!prevEnumSet.has(val)) {
          changes.push({
            field: prev.name,
            changeType: 'enum_value_added',
            breaking: mode === 'forward' || mode === 'full',
            message: `Enum value "${val}" was added to field "${prev.name}".`,
          });
        }
      }
    }
  }

  for (const next of nextFields) {
    if (!prevByName.has(next.name)) {
      if (next.required && !next.hasDefault) {
        changes.push({
          field: next.name,
          changeType: 'field_added_required',
          breaking: mode === 'backward' || mode === 'full',
          message: `New required field "${next.name}" added without a default.`,
        });
      } else {
        changes.push({
          field: next.name,
          changeType: 'field_added_optional',
          breaking: false,
          message: `New optional field "${next.name}" added.`,
        });
      }
    }
  }

  const breakingChanges = changes.filter((c) => c.breaking);
  const nonBreakingChanges = changes.filter((c) => !c.breaking);
  const compatible = breakingChanges.length === 0;
  const summary = compatible
    ? nonBreakingChanges.length === 0
      ? `Compatible (${mode}): identical schema definition.`
      : `Compatible (${mode}): ${nonBreakingChanges.length} non-breaking change(s).`
    : `Incompatible (${mode}): ${breakingChanges.length} breaking change(s) detected.`;

  return {
    compatible,
    mode,
    breakingChanges,
    nonBreakingChanges,
    summary,
  };
}

function matchesFieldType(value: unknown, expected: SchemaFieldDataType): boolean {
  switch (expected) {
    case 'string':
    case 'enum':
      return typeof value === 'string';
    case 'integer':
      return (
        (typeof value === 'number' && Number.isInteger(value)) ||
        (typeof value === 'string' && /^-?\d+$/.test(value.trim()))
      );
    case 'number':
    case 'decimal':
      return (
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
      );
    case 'boolean':
      return (
        typeof value === 'boolean' ||
        (typeof value === 'string' && ['true', 'false', '0', '1'].includes(value.toLowerCase()))
      );
    case 'date':
    case 'datetime':
      return (
        (value instanceof Date && !Number.isNaN(value.getTime())) ||
        (typeof value === 'string' && !Number.isNaN(Date.parse(value)))
      );
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
  }
}

/**
 * Validates a raw incoming Bronze record against an active registered SchemaVersion.
 */
export function validatePayloadAgainstSchema(
  fields: readonly RegistrySchemaField[],
  record: Record<string, unknown>,
): PayloadSchemaCheckResult {
  const missingRequiredFields: string[] = [];
  const typeErrors: { field: string; expected: string; actual: string }[] = [];
  const enumErrors: { field: string; value: string; allowed: readonly string[] }[] = [];
  const declared = new Set(fields.map((f) => f.name));

  for (const field of fields) {
    const val = record[field.name];
    const isEmpty = val === undefined || val === null || (typeof val === 'string' && val.trim() === '');

    if (isEmpty) {
      if (field.required) missingRequiredFields.push(field.name);
      else if (val === null && !field.nullable) {
        typeErrors.push({ field: field.name, expected: `non-null ${field.dataType}`, actual: 'null' });
      }
      continue;
    }

    if (!matchesFieldType(val, field.dataType)) {
      typeErrors.push({
        field: field.name,
        expected: field.dataType,
        actual: Array.isArray(val) ? 'array' : typeof val,
      });
      continue;
    }

    if (field.enumValues && field.enumValues.length > 0 && typeof val === 'string') {
      if (!field.enumValues.includes(val)) {
        enumErrors.push({ field: field.name, value: val, allowed: field.enumValues });
      }
    }
  }

  const unexpectedFields = Object.keys(record).filter(
    (k) => !declared.has(k) && k !== 'is_synthetic' && k !== 'data_origin',
  );

  return {
    valid: missingRequiredFields.length === 0 && typeErrors.length === 0 && enumErrors.length === 0,
    missingRequiredFields,
    typeErrors,
    enumErrors,
    unexpectedFields,
  };
}
