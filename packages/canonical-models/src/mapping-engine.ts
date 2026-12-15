import Decimal from 'decimal.js';
import { DateTime } from 'luxon';

import type {
  DeclarativeMappingConfig,
  DeclarativeTransformStep,
  FieldDataType,
  FieldMappingRule,
  LookupDomain,
  ValueMappingEntry,
} from './mapping-schema.js';

export interface MappingLookupContext {
  /** Maps org unit code or lowercased name -> tenant OrgUnit UUID */
  orgUnitsByKey?: Readonly<Record<string, string>>;
  /** Maps geo area code or lowercased name -> tenant GeoArea UUID */
  geoAreasByKey?: Readonly<Record<string, string>>;
  /** Maps source external reference -> canonical entity UUID */
  externalRefsByKey?: Readonly<Record<string, string>>;
}

export interface MappingExecutionIssue {
  severity: 'error' | 'warning';
  field: string;
  code: string;
  message: string;
}

export interface MappedRecordOutcome {
  recordIndex: number;
  success: boolean;
  mapped: Record<string, unknown>;
  issues: MappingExecutionIssue[];
  appliedDefaults: string[];
  resolvedLookups: Record<string, string>;
}

export interface MappingBatchResult {
  totalRecords: number;
  succeededCount: number;
  failedCount: number;
  warningCount: number;
  results: MappedRecordOutcome[];
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export function getSafePath(record: Record<string, unknown>, dotPath: string | null | undefined): unknown {
  if (!dotPath) return undefined;
  const segments = dotPath.split('.');
  let current: unknown = record;
  for (const seg of segments) {
    if (FORBIDDEN_KEYS.has(seg)) return undefined;
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, seg)) return undefined;
    current = (current as Record<string, unknown>)[seg];
  }
  return current;
}

function isEmptyValue(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string' && val.trim() === '') return true;
  return false;
}

function asPrimitiveString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function applyTransformStep(
  current: unknown,
  step: DeclarativeTransformStep,
  sourceRecord: Record<string, unknown>,
): unknown {
  switch (step.op) {
    case 'trim':
      return typeof current === 'string' ? current.trim() : current;
    case 'upper':
      return typeof current === 'string' ? current.toUpperCase() : current;
    case 'lower':
      return typeof current === 'string' ? current.toLowerCase() : current;
    case 'prefix':
      return isEmptyValue(current) ? current : `${step.value}${asPrimitiveString(current)}`;
    case 'suffix':
      return isEmptyValue(current) ? current : `${asPrimitiveString(current)}${step.value}`;
    case 'replace_literal':
      return typeof current === 'string' ? current.split(step.search).join(step.replace) : current;
    case 'split': {
      if (Array.isArray(current)) return current;
      if (typeof current !== 'string') return [];
      return current
        .split(step.delimiter)
        .map((s) => (step.trimItems ? s.trim() : s))
        .filter((s) => s.length > 0);
    }
    case 'coalesce_fields': {
      if (!isEmptyValue(current)) return current;
      for (const fallback of step.fallbackPaths) {
        const candidate = getSafePath(sourceRecord, fallback);
        if (!isEmptyValue(candidate)) return candidate;
      }
      return current;
    }
    case 'concat_fields': {
      const parts = step.paths
        .map((p) => getSafePath(sourceRecord, p))
        .filter((v) => !isEmptyValue(v))
        .map((v) => asPrimitiveString(v).trim())
        .filter((s) => s.length > 0);
      return parts.length > 0 ? parts.join(step.separator) : null;
    }
    case 'if_equals':
      return current === step.match
        ? step.thenValue
        : step.elseValue !== undefined
          ? step.elseValue
          : current;
    case 'if_in':
      return step.values.includes(current as string | number | boolean)
        ? step.thenValue
        : step.elseValue !== undefined
          ? step.elseValue
          : current;
    case 'if_present':
      return !isEmptyValue(current)
        ? step.thenValue
        : step.elseValue !== undefined
          ? step.elseValue
          : current;
    case 'if_missing':
      return isEmptyValue(current) ? step.thenValue : current;
  }
}

function applyValueMap(
  raw: unknown,
  entries: readonly ValueMappingEntry[],
  caseInsensitive: boolean,
): { matched: boolean; value: unknown } {
  const key = asPrimitiveString(raw).trim();
  const normalizedKey = caseInsensitive ? key.toLowerCase() : key;
  let defaultEntry: ValueMappingEntry | undefined;

  for (const entry of entries) {
    if (entry.isDefault) defaultEntry = entry;
    const candidate = caseInsensitive ? entry.sourceValue.trim().toLowerCase() : entry.sourceValue.trim();
    if (candidate === normalizedKey) {
      return { matched: true, value: entry.targetValue };
    }
  }
  if (defaultEntry) {
    return { matched: true, value: defaultEntry.targetValue };
  }
  return { matched: false, value: raw };
}

function parseDateTimeToUtc(
  raw: unknown,
  sourceTimezone: string,
  sourceDateFormat: string | null | undefined,
  dateOnly: boolean,
): { ok: true; value: string } | { ok: false; message: string } {
  if (raw instanceof Date) {
    const dt = DateTime.fromJSDate(raw, { zone: 'utc' });
    if (!dt.isValid) return { ok: false, message: 'Invalid Date instance.' };
    return { ok: true, value: dateOnly ? dt.toISODate() : dt.toISO() };
  }

  if (typeof raw !== 'string') {
    return { ok: false, message: `Expected date/datetime string, received ${typeof raw}.` };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: 'Empty date/datetime string.' };

  let dt: DateTime;
  if (sourceDateFormat) {
    dt = DateTime.fromFormat(trimmed, sourceDateFormat, { zone: sourceTimezone });
  } else {
    dt = DateTime.fromISO(trimmed, { zone: sourceTimezone });
    if (!dt.isValid) {
      dt = DateTime.fromSQL(trimmed, { zone: sourceTimezone });
    }
  }
  if (!dt.isValid) {
    return {
      ok: false,
      message: `Unable to parse "${trimmed}" (${dt.invalidExplanation ?? 'invalid date'}).`,
    };
  }
  const utc = dt.toUTC();
  const iso = dateOnly ? utc.toISODate() : utc.toISO();
  if (!iso) return { ok: false, message: 'Failed to serialise UTC date.' };
  return { ok: true, value: iso };
}

function convertType(
  raw: unknown,
  targetType: FieldDataType,
  timezone: string,
  dateFormat: string | null | undefined,
): { ok: true; value: unknown } | { ok: false; message: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };

  switch (targetType) {
    case 'string':
      return {
        ok: true,
        value: typeof raw === 'string' ? raw : asPrimitiveString(raw) || JSON.stringify(raw),
      };
    case 'integer': {
      const n = typeof raw === 'number' ? raw : Number(asPrimitiveString(raw).trim());
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        return { ok: false, message: `Cannot convert "${asPrimitiveString(raw)}" to integer.` };
      }
      return { ok: true, value: n };
    }
    case 'decimal': {
      try {
        const cleaned = typeof raw === 'string' ? raw.replace(/,/g, '').trim() : raw;
        if (typeof cleaned !== 'string' && typeof cleaned !== 'number') {
          return { ok: false, message: `Cannot convert ${typeof raw} to decimal.` };
        }
        const dec = new Decimal(cleaned);
        if (!dec.isFinite()) return { ok: false, message: 'Decimal value must be finite.' };
        return { ok: true, value: dec.toNumber() };
      } catch {
        return { ok: false, message: `Cannot convert "${asPrimitiveString(raw)}" to decimal.` };
      }
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      const s = asPrimitiveString(raw).trim().toLowerCase();
      if (['true', '1', 'yes', 'y'].includes(s)) return { ok: true, value: true };
      if (['false', '0', 'no', 'n'].includes(s)) return { ok: true, value: false };
      return { ok: false, message: `Cannot convert "${s}" to boolean.` };
    }
    case 'date':
      return parseDateTimeToUtc(raw, timezone, dateFormat, true);
    case 'datetime':
      return parseDateTimeToUtc(raw, timezone, dateFormat, false);
    case 'string_array': {
      if (Array.isArray(raw)) {
        return {
          ok: true,
          value: raw.map((item) => asPrimitiveString(item).trim()).filter((s) => s.length > 0),
        };
      }
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        return { ok: true, value: trimmed ? [trimmed] : [] };
      }
      return { ok: false, message: `Cannot convert ${typeof raw} to string_array.` };
    }
    case 'json':
      return { ok: true, value: raw };
  }
}

function resolveLookup(
  domain: LookupDomain,
  value: unknown,
  context?: MappingLookupContext,
): { found: boolean; resolvedId?: string } {
  const key = asPrimitiveString(value).trim();
  if (!key || !context) return { found: false };
  const map =
    domain === 'org_unit'
      ? context.orgUnitsByKey
      : domain === 'geo_area'
        ? context.geoAreasByKey
        : context.externalRefsByKey;
  if (!map) return { found: false };

  const direct = map[key] ?? map[key.toLowerCase()];
  return direct ? { found: true, resolvedId: direct } : { found: false };
}

function evaluateFieldRule(
  rule: FieldMappingRule,
  sourceRecord: Record<string, unknown>,
  config: DeclarativeMappingConfig,
  lookupContext: MappingLookupContext | undefined,
  issues: MappingExecutionIssue[],
  appliedDefaults: string[],
  resolvedLookups: Record<string, string>,
): unknown {
  let value: unknown = getSafePath(sourceRecord, rule.sourcePath);

  for (const step of rule.transforms) {
    value = applyTransformStep(value, step, sourceRecord);
  }

  if (isEmptyValue(value)) {
    if (rule.allowDefault && rule.defaultValue !== undefined) {
      value = rule.defaultValue;
      appliedDefaults.push(rule.targetField);
    } else if (rule.required) {
      issues.push({
        severity: 'error',
        field: rule.targetField,
        code: 'MISSING_REQUIRED_FIELD',
        message: `Mandatory target field "${rule.targetField}" (source "${rule.sourcePath ?? 'computed'}") is missing or empty.`,
      });
      return null;
    } else {
      return rule.targetType === 'string_array' ? [] : null;
    }
  }

  if (rule.valueMapField) {
    const entries = config.valueMaps[rule.valueMapField] ?? [];
    const mappedEnum = applyValueMap(value, entries, rule.caseInsensitiveValueMap);
    if (!mappedEnum.matched) {
      issues.push({
        severity: rule.required ? 'error' : 'warning',
        field: rule.targetField,
        code: 'UNMAPPED_ENUM_VALUE',
        message: `Value "${asPrimitiveString(value)}" has no mapping in valueMap "${rule.valueMapField}".`,
      });
      if (rule.required) return null;
    } else {
      value = mappedEnum.value;
    }
  }

  if (rule.lookupDomain) {
    const lookup = resolveLookup(rule.lookupDomain, value, lookupContext);
    if (lookup.found && lookup.resolvedId) {
      resolvedLookups[rule.targetField] = lookup.resolvedId;
      return lookup.resolvedId;
    }
    issues.push({
      severity: rule.required ? 'error' : 'warning',
      field: rule.targetField,
      code: 'LOOKUP_NOT_FOUND',
      message: `Reference "${asPrimitiveString(value)}" not found in ${rule.lookupDomain} lookup table.`,
    });
    return null;
  }

  const tz = rule.sourceTimezone ?? config.defaultTimezone;
  const converted = convertType(value, rule.targetType, tz, rule.sourceDateFormat);
  if (!converted.ok) {
    issues.push({
      severity: 'error',
      field: rule.targetField,
      code: 'TYPE_CONVERSION_FAILED',
      message: `Field "${rule.targetField}": ${converted.message}`,
    });
    return null;
  }

  return converted.value;
}

/**
 * Executes a validated declarative mapping over a batch of raw source records.
 * Used identically for live Bronze->Silver processing and dry-run preview/testing.
 */
export function executeDeclarativeMapping(
  config: DeclarativeMappingConfig,
  records: readonly Record<string, unknown>[],
  lookupContext?: MappingLookupContext,
): MappingBatchResult {
  const results: MappedRecordOutcome[] = [];
  let succeededCount = 0;
  let failedCount = 0;
  let warningCount = 0;

  for (let i = 0; i < records.length; i += 1) {
    const src = records[i];
    if (!src) continue;
    const mapped: Record<string, unknown> = {};
    const issues: MappingExecutionIssue[] = [];
    const appliedDefaults: string[] = [];
    const resolvedLookups: Record<string, string> = {};

    for (const rule of config.fields) {
      mapped[rule.targetField] = evaluateFieldRule(
        rule,
        src,
        config,
        lookupContext,
        issues,
        appliedDefaults,
        resolvedLookups,
      );
    }

    const hasErrors = issues.some((x) => x.severity === 'error');
    const warnings = issues.filter((x) => x.severity === 'warning').length;
    warningCount += warnings;
    if (hasErrors) {
      failedCount += 1;
    } else {
      succeededCount += 1;
    }

    results.push({
      recordIndex: i,
      success: !hasErrors,
      mapped,
      issues,
      appliedDefaults,
      resolvedLookups,
    });
  }

  return {
    totalRecords: records.length,
    succeededCount,
    failedCount,
    warningCount,
    results,
  };
}
