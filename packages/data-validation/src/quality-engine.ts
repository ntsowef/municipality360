import Decimal from 'decimal.js';

import type { DataQualityDimension, ValidationClassification, ValidationRuleSpec } from './quality-types.js';

export interface DataQualityReferenceContext {
  /** Authoritative set of existing/batch service request references (for WO -> SR referential integrity). */
  serviceRequests?: ReadonlySet<string>;
  /** Authoritative set of registered asset references. */
  assets?: ReadonlySet<string>;
  /** Authoritative set of tenant OrgUnit UUIDs. */
  orgUnits?: ReadonlySet<string>;
  /** Authoritative set of tenant GeoArea UUIDs. */
  geoAreas?: ReadonlySet<string>;
  /**
   * Optional authoritative external reference set for true accuracy checks.
   * When omitted, accuracy rules are NEVER marked as proven accurate (Phase 3 §14).
   */
  accuracyReference?: ReadonlySet<string>;
  /** Reference evaluation clock (defaults to current UTC time). */
  now?: Date;
}

export interface RuleEvaluationEvidence {
  ruleId?: string;
  ruleVersionId?: string;
  ruleCode: string;
  ruleName: string;
  dimension: DataQualityDimension;
  passed: boolean;
  classification: ValidationClassification;
  message: string;
  evidence: Record<string, unknown>;
}

export interface RecordQualityEvaluation {
  recordIndex: number;
  sourceRecordRef: string;
  classification: ValidationClassification;
  shouldPersistToCanonical: boolean;
  reasonCodes: string[];
  ruleEvaluations: RuleEvaluationEvidence[];
}

export interface DimensionScoreSummary {
  dimension: DataQualityDimension;
  checksEvaluated: number;
  checksPassed: number;
  /** Percentage 0.00 - 100.00 (string), or null if no checks / unverified accuracy. */
  scorePct: string | null;
}

export interface DataQualityBatchReport {
  totalRecords: number;
  validCount: number;
  validWithWarningsCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  pendingVerificationCount: number;
  dimensionScores: Record<DataQualityDimension, DimensionScoreSummary>;
  records: RecordQualityEvaluation[];
}

const CLASSIFICATION_RANK: Record<ValidationClassification, number> = {
  valid: 0,
  valid_with_warnings: 1,
  pending_verification: 2,
  quarantined: 3,
  rejected: 4,
};

function mergeClassification(
  current: ValidationClassification,
  next: ValidationClassification,
): ValidationClassification {
  return CLASSIFICATION_RANK[next] > CLASSIFICATION_RANK[current] ? next : current;
}

function isEmpty(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string' && val.trim() === '') return true;
  if (Array.isArray(val) && val.length === 0) return true;
  return false;
}

function toTimestampMs(val: unknown): number | null {
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.getTime() : null;
  if (typeof val === 'string' && val.trim().length > 0) {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function asString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function buildBatchFrequencyMaps(
  records: readonly Record<string, unknown>[],
  rules: readonly ValidationRuleSpec[],
): Map<string, Map<string, number>> {
  const maps = new Map<string, Map<string, number>>();
  for (const rule of rules) {
    if (rule.definition.kind !== 'batch_unique') continue;
    const field = rule.definition.field;
    if (maps.has(field)) continue;
    const counts = new Map<string, number>();
    for (const rec of records) {
      const val = rec[field];
      if (!isEmpty(val)) {
        const key = asString(val).trim();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    maps.set(field, counts);
  }
  return maps;
}

function evaluateSingleRule(
  rule: ValidationRuleSpec,
  record: Record<string, unknown>,
  batchCounts: Map<string, Map<string, number>>,
  context: DataQualityReferenceContext,
  nowMs: number,
): RuleEvaluationEvidence {
  const def = rule.definition;
  const base = {
    ...(rule.ruleId ? { ruleId: rule.ruleId } : {}),
    ...(rule.ruleVersionId ? { ruleVersionId: rule.ruleVersionId } : {}),
    ruleCode: rule.code,
    ruleName: rule.name,
    dimension: rule.dimension,
  };

  switch (def.kind) {
    case 'required_field': {
      const val = record[def.field];
      const ok = !isEmpty(val);
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `Mandatory field "${def.field}" is present.`
          : `Mandatory field "${def.field}" is missing or empty.`,
        evidence: { field: def.field, present: ok },
      };
    }

    case 'regex_match': {
      const val = record[def.field];
      if (isEmpty(val)) {
        const ok = def.allowNull;
        return {
          ...base,
          passed: ok,
          classification: ok ? 'valid' : rule.failureOutcome,
          message: ok ? `Optional field "${def.field}" omitted.` : `Field "${def.field}" cannot be empty.`,
          evidence: { field: def.field, pattern: def.pattern, valuePresent: false },
        };
      }
      const str = asString(val).trim();
      let regex: RegExp;
      try {
        regex = new RegExp(def.pattern);
      } catch {
        return {
          ...base,
          passed: false,
          classification: 'quarantined',
          message: `Invalid regex configured on rule "${rule.code}".`,
          evidence: { field: def.field, pattern: def.pattern },
        };
      }
      const ok = regex.test(str);
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `Field "${def.field}" matches required format.`
          : `Field "${def.field}" value "${str.slice(0, 60)}" failed format validation.`,
        evidence: { field: def.field, pattern: def.pattern, matched: ok },
      };
    }

    case 'enum_in': {
      const val = record[def.field];
      if (isEmpty(val)) {
        const ok = def.allowNull;
        return {
          ...base,
          passed: ok,
          classification: ok ? 'valid' : rule.failureOutcome,
          message: ok ? `Optional enum "${def.field}" omitted.` : `Enum field "${def.field}" is required.`,
          evidence: { field: def.field, valuePresent: false },
        };
      }
      const str = asString(val).trim();
      const ok = def.allowedValues.includes(str);
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `Field "${def.field}" value "${str}" is allowed.`
          : `Field "${def.field}" value "${str}" is not in allowed set.`,
        evidence: { field: def.field, value: str, allowedValues: def.allowedValues },
      };
    }

    case 'numeric_range': {
      const val = record[def.field];
      if (isEmpty(val)) {
        const ok = def.allowNull;
        return {
          ...base,
          passed: ok,
          classification: ok ? 'valid' : rule.failureOutcome,
          message: ok
            ? `Optional numeric field "${def.field}" omitted.`
            : `Numeric field "${def.field}" is required.`,
          evidence: { field: def.field, valuePresent: false },
        };
      }
      const n = typeof val === 'number' ? val : Number(asString(val));
      const ok =
        Number.isFinite(n) &&
        (def.min === undefined || n >= def.min) &&
        (def.max === undefined || n <= def.max);
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `Field "${def.field}" (${n}) is within range.`
          : `Field "${def.field}" (${asString(val)}) is outside allowed bounds [${def.min ?? '-inf'}, ${def.max ?? '+inf'}].`,
        evidence: { field: def.field, value: n, min: def.min ?? null, max: def.max ?? null },
      };
    }

    case 'date_order': {
      const earlierVal = record[def.earlierField];
      const laterVal = record[def.laterField];
      const earlierMs = toTimestampMs(earlierVal);
      const laterMs = toTimestampMs(laterVal);
      if (earlierMs === null || laterMs === null) {
        return {
          ...base,
          passed: true,
          classification: 'valid',
          message: `Date order check skipped (one or both fields unset: ${def.earlierField}, ${def.laterField}).`,
          evidence: { earlierField: def.earlierField, laterField: def.laterField, evaluated: false },
        };
      }
      if (laterMs >= earlierMs) {
        return {
          ...base,
          passed: true,
          classification: 'valid',
          message: `${def.laterField} is on or after ${def.earlierField}.`,
          evidence: { earlier: new Date(earlierMs).toISOString(), later: new Date(laterMs).toISOString() },
        };
      }
      if (def.allowIfPresentField && !isEmpty(record[def.allowIfPresentField])) {
        return {
          ...base,
          passed: true,
          classification: 'valid_with_warnings',
          message: `${def.laterField} precedes ${def.earlierField}, permitted via approved explanation field "${def.allowIfPresentField}".`,
          evidence: {
            earlier: new Date(earlierMs).toISOString(),
            later: new Date(laterMs).toISOString(),
            overrideField: def.allowIfPresentField,
          },
        };
      }
      return {
        ...base,
        passed: false,
        classification: rule.failureOutcome,
        message: `${def.laterField} (${new Date(laterMs).toISOString()}) precedes ${def.earlierField} (${new Date(earlierMs).toISOString()}) without approved explanation.`,
        evidence: { earlier: new Date(earlierMs).toISOString(), later: new Date(laterMs).toISOString() },
      };
    }

    case 'geo_bounds': {
      const latRaw = record[def.latField];
      const lngRaw = record[def.lngField];
      const hasLat = !isEmpty(latRaw);
      const hasLng = !isEmpty(lngRaw);

      if (!hasLat && !hasLng) {
        const ok = !def.requireCoordinates;
        return {
          ...base,
          passed: ok,
          classification: ok ? 'valid' : rule.failureOutcome,
          message: ok ? 'Optional coordinates omitted.' : 'Geographic coordinates are required.',
          evidence: { latField: def.latField, lngField: def.lngField, present: false },
        };
      }
      if (hasLat !== hasLng) {
        return {
          ...base,
          passed: false,
          classification: rule.failureOutcome,
          message: 'Incomplete coordinates: both latitude and longitude must be supplied together.',
          evidence: { hasLat, hasLng },
        };
      }
      const lat = typeof latRaw === 'number' ? latRaw : Number(asString(latRaw));
      const lng = typeof lngRaw === 'number' ? lngRaw : Number(asString(lngRaw));
      const isNullIsland = def.rejectNullIsland && lat === 0 && lng === 0;
      const inBounds =
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        !isNullIsland &&
        lat >= def.minLat &&
        lat <= def.maxLat &&
        lng >= def.minLng &&
        lng <= def.maxLng;
      return {
        ...base,
        passed: inBounds,
        classification: inBounds ? 'valid' : rule.failureOutcome,
        message: inBounds
          ? `Coordinates (${lat}, ${lng}) are within South African WGS 84 bounds.`
          : `Coordinates (${asString(latRaw)}, ${asString(lngRaw)}) are invalid or outside bounds [${def.minLat}..${def.maxLat}, ${def.minLng}..${def.maxLng}].`,
        evidence: {
          latitude: lat,
          longitude: lng,
          isNullIsland,
          bounds: { minLat: def.minLat, maxLat: def.maxLat, minLng: def.minLng, maxLng: def.maxLng },
        },
      };
    }

    case 'not_future_timestamp': {
      const tsMs = toTimestampMs(record[def.field]);
      if (tsMs === null) {
        return {
          ...base,
          passed: true,
          classification: 'valid',
          message: `Timestamp field "${def.field}" unset.`,
          evidence: { field: def.field, present: false },
        };
      }
      const maxAllowedMs = nowMs + def.maxFutureMinutes * 60_000;
      const ok = tsMs <= maxAllowedMs;
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `Timestamp "${def.field}" is timely.`
          : `Timestamp "${def.field}" (${new Date(tsMs).toISOString()}) is more than ${def.maxFutureMinutes} minute(s) in the future.`,
        evidence: {
          field: def.field,
          timestamp: new Date(tsMs).toISOString(),
          maxFutureMinutes: def.maxFutureMinutes,
        },
      };
    }

    case 'batch_unique': {
      const val = record[def.field];
      if (isEmpty(val)) {
        return {
          ...base,
          passed: true,
          classification: 'valid',
          message: `Uniqueness skipped on empty field "${def.field}".`,
          evidence: { field: def.field, present: false },
        };
      }
      const key = asString(val).trim();
      const count = batchCounts.get(def.field)?.get(key) ?? 1;
      const ok = count <= 1;
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `Identifier "${key}" is unique within the batch.`
          : `Duplicate identifier "${key}" appeared ${count} time(s) in the same batch.`,
        evidence: { field: def.field, value: key, occurrencesInBatch: count },
      };
    }

    case 'reference_exists': {
      const val = record[def.field];
      const refSet =
        def.referenceSet === 'service_requests'
          ? context.serviceRequests
          : def.referenceSet === 'assets'
            ? context.assets
            : def.referenceSet === 'org_units'
              ? context.orgUnits
              : def.referenceSet === 'geo_areas'
                ? context.geoAreas
                : context.accuracyReference;

      // Phase 3 §14: NEVER claim accuracy unless an authoritative reference set is supplied!
      if (!refSet) {
        return {
          ...base,
          passed: def.referenceSet !== 'accuracy_reference',
          classification: def.referenceSet === 'accuracy_reference' ? 'pending_verification' : 'valid',
          message:
            def.referenceSet === 'accuracy_reference'
              ? `Accuracy unverified: no authoritative reference dataset supplied for "${def.field}".`
              : `Reference set "${def.referenceSet}" not loaded in this context; skipped.`,
          evidence: { field: def.field, referenceSet: def.referenceSet, referenceSetLoaded: false },
        };
      }

      const values: string[] = Array.isArray(val)
        ? val.map((v) => asString(v).trim()).filter(Boolean)
        : !isEmpty(val)
          ? [asString(val).trim()]
          : [];

      if (values.length === 0) {
        const ok = !def.requireNonEmpty;
        return {
          ...base,
          passed: ok,
          classification: ok ? 'valid' : rule.failureOutcome,
          message: ok
            ? `Optional reference field "${def.field}" omitted.`
            : `Reference field "${def.field}" must reference at least one authorised ${def.referenceSet} record.`,
          evidence: { field: def.field, referenceSet: def.referenceSet, valuesCount: 0 },
        };
      }

      const missing = values.filter((v) => !refSet.has(v));
      const ok = missing.length === 0;
      return {
        ...base,
        passed: ok,
        classification: ok ? 'valid' : rule.failureOutcome,
        message: ok
          ? `All ${values.length} reference(s) in "${def.field}" resolved in ${def.referenceSet}.`
          : `Unresolved ${def.referenceSet} reference(s) in "${def.field}": ${missing.slice(0, 5).join(', ')}.`,
        evidence: {
          field: def.field,
          referenceSet: def.referenceSet,
          missingReferences: missing.slice(0, 10),
        },
      };
    }
  }
}

/**
 * Evaluates a batch of canonical candidate records against active declarative validation rules
 * across all 8 data quality dimensions (Phase 3 §14).
 */
export function evaluateDataQualityBatch(
  records: readonly { sourceRecordRef: string; payload: Record<string, unknown> }[],
  rules: readonly ValidationRuleSpec[],
  context: DataQualityReferenceContext = {},
): DataQualityBatchReport {
  const nowMs = (context.now ?? new Date()).getTime();
  const batchCounts = buildBatchFrequencyMaps(
    records.map((r) => r.payload),
    rules,
  );

  const dimTallies = new Map<DataQualityDimension, { evaluated: number; passed: number }>([
    ['completeness', { evaluated: 0, passed: 0 }],
    ['validity', { evaluated: 0, passed: 0 }],
    ['consistency', { evaluated: 0, passed: 0 }],
    ['uniqueness', { evaluated: 0, passed: 0 }],
    ['timeliness', { evaluated: 0, passed: 0 }],
    ['referential_integrity', { evaluated: 0, passed: 0 }],
    ['geographic_validity', { evaluated: 0, passed: 0 }],
    ['accuracy', { evaluated: 0, passed: 0 }],
  ]);

  let validCount = 0;
  let validWithWarningsCount = 0;
  let rejectedCount = 0;
  let quarantinedCount = 0;
  let pendingVerificationCount = 0;
  const evaluatedRecords: RecordQualityEvaluation[] = [];

  for (let i = 0; i < records.length; i += 1) {
    const entry = records[i];
    if (!entry) continue;
    let classification: ValidationClassification = 'valid';
    const reasonCodes: string[] = [];
    const ruleEvaluations: RuleEvaluationEvidence[] = [];

    for (const rule of rules) {
      const ev = evaluateSingleRule(rule, entry.payload, batchCounts, context, nowMs);
      ruleEvaluations.push(ev);

      // Do not tally accuracy as evaluated/passed when no authoritative reference exists (Phase 3 §14)
      const isUnverifiedAccuracy =
        rule.dimension === 'accuracy' && ev.evidence['referenceSetLoaded'] === false;
      if (!isUnverifiedAccuracy) {
        const tally = dimTallies.get(rule.dimension);
        if (tally) {
          tally.evaluated += 1;
          if (ev.passed) tally.passed += 1;
        }
      }

      if (ev.classification !== 'valid') {
        classification = mergeClassification(classification, ev.classification);
        reasonCodes.push(rule.code);
      }
    }

    switch (classification) {
      case 'valid':
        validCount += 1;
        break;
      case 'valid_with_warnings':
        validWithWarningsCount += 1;
        break;
      case 'rejected':
        rejectedCount += 1;
        break;
      case 'quarantined':
        quarantinedCount += 1;
        break;
      case 'pending_verification':
        pendingVerificationCount += 1;
        break;
    }

    evaluatedRecords.push({
      recordIndex: i,
      sourceRecordRef: entry.sourceRecordRef,
      classification,
      shouldPersistToCanonical: classification === 'valid' || classification === 'valid_with_warnings',
      reasonCodes,
      ruleEvaluations,
    });
  }

  const dimensionScores = {} as Record<DataQualityDimension, DimensionScoreSummary>;
  for (const [dimension, tally] of dimTallies.entries()) {
    const scorePct =
      tally.evaluated > 0
        ? new Decimal(tally.passed).div(tally.evaluated).mul(100).toDecimalPlaces(2).toFixed(2)
        : null;
    dimensionScores[dimension] = {
      dimension,
      checksEvaluated: tally.evaluated,
      checksPassed: tally.passed,
      scorePct,
    };
  }

  return {
    totalRecords: records.length,
    validCount,
    validWithWarningsCount,
    rejectedCount,
    quarantinedCount,
    pendingVerificationCount,
    dimensionScores,
    records: evaluatedRecords,
  };
}
