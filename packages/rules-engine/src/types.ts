import { createHash } from 'node:crypto';

import { z } from 'zod';

export const RULE_OPERATORS = [
  'EQUALS',
  'NOT_EQUALS',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'IN',
  'NOT_IN',
  'EXISTS',
  'NOT_EXISTS',
  'CONTAINS',
  'DATE_BEFORE',
  'DATE_AFTER',
  'AGE_HOURS_GT',
] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export const RULE_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type RuleSeverity = (typeof RULE_SEVERITIES)[number];

export const RULE_FACT_TYPES = [
  'reconciliation_result',
  'service_request',
  'work_order',
  'connector_health',
  'rejected_record',
] as const;
export type RuleFactType = (typeof RULE_FACT_TYPES)[number];

export const EXCEPTION_CATEGORIES = [
  'duplicate_transaction',
  'reconciliation_gap',
  'stale_transaction',
  'status_conflict',
  'data_quality',
  'referential_integrity',
  'integration_availability',
  'synchronisation_delay',
  'sla_breach_indicator',
  'evidence_gap',
  'geographic_validity',
  'acknowledgement_gap',
  'other',
] as const;
export type ExceptionCategory = (typeof EXCEPTION_CATEGORIES)[number];

export const EXCEPTION_STATUSES = [
  'detected',
  'assigned',
  'under_investigation',
  'action_required',
  'resolved',
  'verified',
  'closed',
  'reopened',
  'false_positive',
  'dismissed',
] as const;
export type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];

export const EXCEPTION_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type ExceptionPriority = (typeof EXCEPTION_PRIORITIES)[number];

export const RULE_ACTION_TYPES = ['create_exception', 'flag_indicator'] as const;
export type RuleActionType = (typeof RULE_ACTION_TYPES)[number];

/** Security & complexity limits enforced on every declarative rule AST (ADR-0020, Phase 3 §16). */
export const MAX_RULE_DEPTH = 6;
export const MAX_RULE_LEAF_CONDITIONS = 40;
export const MAX_RULE_IN_VALUES = 100;

const FORBIDDEN_FIELD_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const FIELD_PATH_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*){0,4}$/;

export function isSafeFieldPath(path: string): boolean {
  if (!FIELD_PATH_REGEX.test(path)) return false;
  const parts = path.split('.');
  return parts.every((seg) => !FORBIDDEN_FIELD_SEGMENTS.has(seg));
}

const primitiveValueSchema = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
const conditionValueSchema = z.union([
  primitiveValueSchema,
  z.array(primitiveValueSchema).max(MAX_RULE_IN_VALUES),
]);

export const leafConditionSchema = z
  .object({
    field: z
      .string()
      .min(1)
      .max(120)
      .refine(isSafeFieldPath, { error: 'Unsafe or invalid field reference path' }),
    operator: z.enum(RULE_OPERATORS),
    value: conditionValueSchema.optional(),
  })
  .strict();
export type LeafCondition = z.infer<typeof leafConditionSchema>;

export type AllConditionGroup = {
  all: ConditionNode[];
};
export type AnyConditionGroup = {
  any: ConditionNode[];
};
export type NotConditionGroup = {
  not: ConditionNode;
};
export type ConditionNode = LeafCondition | AllConditionGroup | AnyConditionGroup | NotConditionGroup;

export const conditionNodeSchema: z.ZodType<ConditionNode> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionNodeSchema).min(1).max(25) }).strict(),
    z.object({ any: z.array(conditionNodeSchema).min(1).max(25) }).strict(),
    z.object({ not: conditionNodeSchema }).strict(),
    leafConditionSchema,
  ]),
);

export function measureConditionComplexity(
  node: ConditionNode,
  depth = 1,
): { maxDepth: number; leafCount: number } {
  if ('all' in node) {
    let maxDepth = depth;
    let leafCount = 0;
    for (const child of node.all) {
      const m = measureConditionComplexity(child, depth + 1);
      if (m.maxDepth > maxDepth) maxDepth = m.maxDepth;
      leafCount += m.leafCount;
    }
    return { maxDepth, leafCount };
  }
  if ('any' in node) {
    let maxDepth = depth;
    let leafCount = 0;
    for (const child of node.any) {
      const m = measureConditionComplexity(child, depth + 1);
      if (m.maxDepth > maxDepth) maxDepth = m.maxDepth;
      leafCount += m.leafCount;
    }
    return { maxDepth, leafCount };
  }
  if ('not' in node) {
    return measureConditionComplexity(node.not, depth + 1);
  }
  return { maxDepth: depth, leafCount: 1 };
}

export const ruleActionSchema = z
  .object({
    type: z.enum(RULE_ACTION_TYPES).default('create_exception'),
    category: z.enum(EXCEPTION_CATEGORIES).default('other'),
    assignmentGroup: z.string().min(1).max(120).default('SERVICE_ASSURANCE'),
    investigationDeadlineHours: z.number().int().min(1).max(8_760).default(48),
    requireIndependentVerification: z.boolean().default(true),
    summaryTemplate: z.string().min(3).max(500).optional(),
  })
  .strict();
export type RuleActionConfig = z.infer<typeof ruleActionSchema>;

export const businessRuleConfigSchema = z
  .object({
    targetFactType: z.enum(RULE_FACT_TYPES),
    severity: z.enum(RULE_SEVERITIES).default('medium'),
    priority: z.number().int().min(1).max(1000).default(50),
    departmentScope: z.string().min(1).max(160).nullable().default(null),
    suppressionWindowMinutes: z.number().int().min(0).max(43_200).default(1440),
    conditions: conditionNodeSchema,
    action: ruleActionSchema,
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const metrics = measureConditionComplexity(cfg.conditions);
    if (metrics.maxDepth > MAX_RULE_DEPTH) {
      ctx.addIssue({
        code: 'custom',
        message: `Rule condition tree depth ${metrics.maxDepth} exceeds maximum allowed depth of ${MAX_RULE_DEPTH}`,
        path: ['conditions'],
      });
    }
    if (metrics.leafCount > MAX_RULE_LEAF_CONDITIONS) {
      ctx.addIssue({
        code: 'custom',
        message: `Rule contains ${metrics.leafCount} leaf conditions, exceeding maximum of ${MAX_RULE_LEAF_CONDITIONS}`,
        path: ['conditions'],
      });
    }
  });
export type BusinessRuleConfig = z.infer<typeof businessRuleConfigSchema>;

function stableJson(value: unknown): string {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

/** Deterministic SHA-256 hash of a validated declarative rule configuration. */
export function computeRuleConfigHash(config: BusinessRuleConfig): string {
  return createHash('sha256').update(stableJson(config), 'utf8').digest('hex');
}

export interface ExceptionFingerprintInput {
  municipalityId: string;
  ruleCode: string;
  factType: RuleFactType;
  entityExternalRef: string;
  category: ExceptionCategory;
}

/**
 * Deterministic SHA-256 fingerprint preventing duplicate exceptions across repeated
 * evaluations and BullMQ job replays (Phase 3 §17, §31).
 */
export function computeExceptionFingerprint(input: ExceptionFingerprintInput): string {
  const canonical = [
    input.municipalityId.trim().toLowerCase(),
    input.ruleCode.trim().toUpperCase(),
    input.factType.trim().toLowerCase(),
    input.entityExternalRef.trim(),
    input.category.trim().toLowerCase(),
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Backend-enforced Exception Management lifecycle state machine (Phase 3 §17).
 * Transitions outside this map MUST be rejected by the application service.
 */
export const ALLOWED_EXCEPTION_TRANSITIONS: Readonly<Record<ExceptionStatus, readonly ExceptionStatus[]>> = {
  detected: ['assigned', 'under_investigation', 'false_positive', 'dismissed'],
  assigned: ['under_investigation', 'action_required', 'resolved', 'false_positive', 'dismissed'],
  under_investigation: ['assigned', 'action_required', 'resolved', 'false_positive', 'dismissed'],
  action_required: ['under_investigation', 'resolved', 'false_positive', 'dismissed'],
  resolved: ['verified', 'closed', 'reopened', 'false_positive'],
  verified: ['closed', 'reopened'],
  closed: ['reopened'],
  reopened: ['assigned', 'under_investigation', 'action_required', 'resolved', 'false_positive', 'dismissed'],
  false_positive: ['reopened'],
  dismissed: ['reopened'],
};

export function isAllowedExceptionTransition(from: ExceptionStatus, to: ExceptionStatus): boolean {
  return ALLOWED_EXCEPTION_TRANSITIONS[from].includes(to);
}

/** Normalised operational fact fed into the Business Rules Engine. */
export interface OperationalFact {
  factType: RuleFactType;
  entityId: string;
  entityExternalRef: string;
  sourceSystems: readonly string[];
  municipalEntity?: string | null;
  department?: string | null;
  reconciliationResultId?: string | null;
  occurredAt?: Date | null;
  attributes: Readonly<Record<string, unknown>>;
}

export interface EvaluatedPredicateTrace {
  field: string;
  operator: RuleOperator;
  expected: unknown;
  actual: unknown;
  matched: boolean;
}

export interface RuleEvaluationOutcome {
  ruleCode: string;
  ruleName: string;
  ruleVersionNumber: number;
  triggered: boolean;
  skippedReason: string | null;
  severity: RuleSeverity;
  category: ExceptionCategory;
  fingerprintSha256: string | null;
  summary: string;
  fact: OperationalFact;
  predicateTraces: EvaluatedPredicateTrace[];
}

export interface RuleSimulationSummary {
  ruleCode: string;
  totalFactsEvaluated: number;
  triggeredCount: number;
  deduplicatedExceptionCount: number;
  skippedByScopeCount: number;
  durationMs: number;
  outcomes: RuleEvaluationOutcome[];
}
