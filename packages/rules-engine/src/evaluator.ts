import Decimal from 'decimal.js';

import {
  computeExceptionFingerprint,
  isSafeFieldPath,
  type BusinessRuleConfig,
  type ConditionNode,
  type EvaluatedPredicateTrace,
  type LeafCondition,
  type OperationalFact,
  type RuleEvaluationOutcome,
  type RuleSimulationSummary,
} from './types.js';

function getFieldValue(attributes: Readonly<Record<string, unknown>>, dotPath: string): unknown {
  if (!isSafeFieldPath(dotPath)) return undefined;
  const segments = dotPath.split('.');
  let current: unknown = attributes;
  for (const seg of segments) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, seg)) return undefined;
    current = (current as Record<string, unknown>)[seg];
  }
  return current;
}

function toDecimalOrNull(val: unknown): Decimal | null {
  if (typeof val === 'number' && Number.isFinite(val)) return new Decimal(val);
  if (typeof val === 'string' && val.trim() !== '' && /^-?\d+(\.\d+)?$/.test(val.trim())) {
    try {
      return new Decimal(val.trim());
    } catch {
      return null;
    }
  }
  return null;
}

function toEpochMsOrNull(val: unknown): number | null {
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.getTime();
  if (typeof val === 'string' && val.trim() !== '') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function valuesEqual(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  const decA = toDecimalOrNull(actual);
  const decB = toDecimalOrNull(expected);
  if (decA && decB) return decA.equals(decB);
  return false;
}

function evaluateLeaf(
  leaf: LeafCondition,
  attributes: Readonly<Record<string, unknown>>,
  evaluationTime: Date,
  traces: EvaluatedPredicateTrace[],
): boolean {
  const actual = getFieldValue(attributes, leaf.field);
  const expected = leaf.value;
  let matched = false;

  switch (leaf.operator) {
    case 'EQUALS':
      matched = valuesEqual(actual, expected);
      break;
    case 'NOT_EQUALS':
      matched = !valuesEqual(actual, expected);
      break;
    case 'GT': {
      const a = toDecimalOrNull(actual);
      const b = toDecimalOrNull(expected);
      matched = a !== null && b !== null && a.gt(b);
      break;
    }
    case 'GTE': {
      const a = toDecimalOrNull(actual);
      const b = toDecimalOrNull(expected);
      matched = a !== null && b !== null && a.gte(b);
      break;
    }
    case 'LT': {
      const a = toDecimalOrNull(actual);
      const b = toDecimalOrNull(expected);
      matched = a !== null && b !== null && a.lt(b);
      break;
    }
    case 'LTE': {
      const a = toDecimalOrNull(actual);
      const b = toDecimalOrNull(expected);
      matched = a !== null && b !== null && a.lte(b);
      break;
    }
    case 'IN': {
      matched = Array.isArray(expected) && expected.some((item) => valuesEqual(actual, item));
      break;
    }
    case 'NOT_IN': {
      matched = Array.isArray(expected) && !expected.some((item) => valuesEqual(actual, item));
      break;
    }
    case 'EXISTS': {
      matched =
        actual !== undefined &&
        actual !== null &&
        !(typeof actual === 'string' && actual.trim() === '') &&
        !(Array.isArray(actual) && actual.length === 0);
      break;
    }
    case 'NOT_EXISTS': {
      matched =
        actual === undefined ||
        actual === null ||
        (typeof actual === 'string' && actual.trim() === '') ||
        (Array.isArray(actual) && actual.length === 0);
      break;
    }
    case 'CONTAINS': {
      if (typeof actual === 'string' && typeof expected === 'string') {
        matched = actual.toLowerCase().includes(expected.toLowerCase());
      } else if (Array.isArray(actual)) {
        matched = actual.some((el) => valuesEqual(el, expected));
      }
      break;
    }
    case 'DATE_BEFORE': {
      const a = toEpochMsOrNull(actual);
      const b = toEpochMsOrNull(expected);
      matched = a !== null && b !== null && a < b;
      break;
    }
    case 'DATE_AFTER': {
      const a = toEpochMsOrNull(actual);
      const b = toEpochMsOrNull(expected);
      matched = a !== null && b !== null && a > b;
      break;
    }
    case 'AGE_HOURS_GT': {
      const a = toEpochMsOrNull(actual);
      const threshold = toDecimalOrNull(expected);
      if (a !== null && threshold !== null) {
        const ageHours = new Decimal(evaluationTime.getTime() - a).div(3_600_000);
        matched = ageHours.gt(threshold);
      }
      break;
    }
  }

  traces.push({
    field: leaf.field,
    operator: leaf.operator,
    expected,
    actual: actual ?? null,
    matched,
  });

  return matched;
}

/** Evaluates a validated declarative ConditionNode against an operational fact without arbitrary code execution. */
export function evaluateConditionNode(
  node: ConditionNode,
  attributes: Readonly<Record<string, unknown>>,
  evaluationTime: Date,
  traces: EvaluatedPredicateTrace[] = [],
): boolean {
  if ('all' in node) {
    for (const child of node.all) {
      if (!evaluateConditionNode(child, attributes, evaluationTime, traces)) {
        return false;
      }
    }
    return true;
  }
  if ('any' in node) {
    for (const child of node.any) {
      if (evaluateConditionNode(child, attributes, evaluationTime, traces)) {
        return true;
      }
    }
    return false;
  }
  if ('not' in node) {
    return !evaluateConditionNode(node.not, attributes, evaluationTime, traces);
  }
  return evaluateLeaf(node, attributes, evaluationTime, traces);
}

export interface EvaluateRuleParams {
  municipalityId: string;
  ruleCode: string;
  ruleName: string;
  ruleVersionNumber: number;
  config: BusinessRuleConfig;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
  fact: OperationalFact;
  evaluationTime?: Date;
}

export function evaluateBusinessRule(params: EvaluateRuleParams): RuleEvaluationOutcome {
  const evaluationTime = params.evaluationTime ?? new Date();
  const { config, fact } = params;

  if (fact.factType !== config.targetFactType) {
    return {
      ruleCode: params.ruleCode,
      ruleName: params.ruleName,
      ruleVersionNumber: params.ruleVersionNumber,
      triggered: false,
      skippedReason: `Fact type '${fact.factType}' does not match rule target '${config.targetFactType}'`,
      severity: config.severity,
      category: config.action.category,
      fingerprintSha256: null,
      summary: 'Skipped (fact type mismatch)',
      fact,
      predicateTraces: [],
    };
  }

  if (params.effectiveFrom && evaluationTime.getTime() < params.effectiveFrom.getTime()) {
    return {
      ruleCode: params.ruleCode,
      ruleName: params.ruleName,
      ruleVersionNumber: params.ruleVersionNumber,
      triggered: false,
      skippedReason: 'Rule is not yet effective at evaluation timestamp',
      severity: config.severity,
      category: config.action.category,
      fingerprintSha256: null,
      summary: 'Skipped (before effectiveFrom)',
      fact,
      predicateTraces: [],
    };
  }

  if (params.effectiveTo && evaluationTime.getTime() >= params.effectiveTo.getTime()) {
    return {
      ruleCode: params.ruleCode,
      ruleName: params.ruleName,
      ruleVersionNumber: params.ruleVersionNumber,
      triggered: false,
      skippedReason: 'Rule has expired at evaluation timestamp',
      severity: config.severity,
      category: config.action.category,
      fingerprintSha256: null,
      summary: 'Skipped (past effectiveTo)',
      fact,
      predicateTraces: [],
    };
  }

  if (
    config.departmentScope &&
    (!fact.department || fact.department.toLowerCase() !== config.departmentScope.toLowerCase())
  ) {
    return {
      ruleCode: params.ruleCode,
      ruleName: params.ruleName,
      ruleVersionNumber: params.ruleVersionNumber,
      triggered: false,
      skippedReason: `Department '${fact.department ?? 'none'}' outside rule scope '${config.departmentScope}'`,
      severity: config.severity,
      category: config.action.category,
      fingerprintSha256: null,
      summary: 'Skipped (department scope)',
      fact,
      predicateTraces: [],
    };
  }

  const traces: EvaluatedPredicateTrace[] = [];
  const triggered = evaluateConditionNode(config.conditions, fact.attributes, evaluationTime, traces);
  const fingerprintSha256 = triggered
    ? computeExceptionFingerprint({
        municipalityId: params.municipalityId,
        ruleCode: params.ruleCode,
        factType: fact.factType,
        entityExternalRef: fact.entityExternalRef,
        category: config.action.category,
      })
    : null;

  const summary = triggered
    ? `${params.ruleCode} (${params.ruleName}): indicator raised for ${fact.entityExternalRef}`
    : `${params.ruleCode}: conditions not met for ${fact.entityExternalRef}`;

  return {
    ruleCode: params.ruleCode,
    ruleName: params.ruleName,
    ruleVersionNumber: params.ruleVersionNumber,
    triggered,
    skippedReason: null,
    severity: config.severity,
    category: config.action.category,
    fingerprintSha256,
    summary,
    fact,
    predicateTraces: traces,
  };
}

/**
 * Evaluates a candidate or published rule against historical operational facts with zero side effects.
 * Computes deduplicated exception counts using deterministic SHA-256 fingerprints.
 */
export function simulateRuleAgainstFacts(params: {
  municipalityId: string;
  ruleCode: string;
  ruleName: string;
  ruleVersionNumber: number;
  config: BusinessRuleConfig;
  facts: readonly OperationalFact[];
  evaluationTime?: Date;
}): RuleSimulationSummary {
  const startPerf = performance.now();
  const evaluationTime = params.evaluationTime ?? new Date();
  const outcomes: RuleEvaluationOutcome[] = [];
  const uniqueFingerprints = new Set<string>();
  let triggeredCount = 0;
  let skippedByScopeCount = 0;

  for (const fact of params.facts) {
    const out = evaluateBusinessRule({
      municipalityId: params.municipalityId,
      ruleCode: params.ruleCode,
      ruleName: params.ruleName,
      ruleVersionNumber: params.ruleVersionNumber,
      config: params.config,
      fact,
      evaluationTime,
    });
    outcomes.push(out);
    if (out.skippedReason) skippedByScopeCount += 1;
    if (out.triggered && out.fingerprintSha256) {
      triggeredCount += 1;
      uniqueFingerprints.add(out.fingerprintSha256);
    }
  }

  return {
    ruleCode: params.ruleCode,
    totalFactsEvaluated: params.facts.length,
    triggeredCount,
    deduplicatedExceptionCount: uniqueFingerprints.size,
    skippedByScopeCount,
    durationMs: Math.max(0, Math.round(performance.now() - startPerf)),
    outcomes,
  };
}

/**
 * Determines whether a previously closed/dismissed exception with the same fingerprint
 * falls inside the rule's suppression window and should suppress re-alerting.
 */
export function shouldSuppressRecurrence(params: {
  lastClosedAt: Date | null | undefined;
  suppressionWindowMinutes: number;
  now?: Date;
}): boolean {
  if (!params.lastClosedAt || params.suppressionWindowMinutes <= 0) return false;
  const now = params.now ?? new Date();
  const elapsedMinutes = (now.getTime() - params.lastClosedAt.getTime()) / 60_000;
  return elapsedMinutes >= 0 && elapsedMinutes < params.suppressionWindowMinutes;
}
