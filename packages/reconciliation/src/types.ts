import { createHash } from 'node:crypto';

import { z } from 'zod';

export const RECONCILIATION_CARDINALITIES = [
  'one_to_one',
  'one_to_many',
  'many_to_one',
  'many_to_many',
] as const;
export type ReconciliationCardinality = (typeof RECONCILIATION_CARDINALITIES)[number];

export const MATCHING_STRATEGIES = [
  'exact_id',
  'composite_key',
  'timestamp_window',
  'status_comparison',
  'amount_tolerance',
  'geographic_proximity',
  'aggregate',
] as const;
export type MatchingStrategy = (typeof MATCHING_STRATEGIES)[number];

export const RECONCILIATION_CLASSIFICATIONS = [
  'matched',
  'partially_matched',
  'unmatched',
  'pending_synchronisation',
  'potential_duplicate',
  'confirmed_duplicate',
  'status_mismatch',
  'stale_transaction',
  'amount_mismatch',
  'insufficient_data',
  'manual_review_required',
] as const;
export type ReconciliationClassification = (typeof RECONCILIATION_CLASSIFICATIONS)[number];

export const MATCH_CANDIDATE_TYPES = ['fuzzy_match', 'potential_duplicate', 'repeat_complaint'] as const;
export type MatchCandidateType = (typeof MATCH_CANDIDATE_TYPES)[number];

export const MATCH_CANDIDATE_STATUSES = [
  'pending_review',
  'approved_match',
  'rejected_match',
  'confirmed_duplicate',
  'linked_repeat_incident',
] as const;
export type MatchCandidateStatus = (typeof MATCH_CANDIDATE_STATUSES)[number];

/**
 * Closed declarative Zod schema for a versioned Reconciliation Matching Rule (`MatchingRuleVersion.configJson`).
 * Zero arbitrary code or raw SQL; parameterised per tenant (`AGENTS.md` C1).
 */
export const matchingRuleConfigSchema = z
  .object({
    cardinality: z.enum(RECONCILIATION_CARDINALITIES).default('one_to_many'),
    primaryStrategy: z.enum(MATCHING_STRATEGIES).default('exact_id'),
    sourceKeyField: z.string().min(1).max(80).default('externalReference'),
    destinationKeyField: z.string().min(1).max(80).default('relatedServiceRequestRefs'),
    compositeKeyFields: z.array(z.string().min(1).max(80)).max(8).default([]),
    /**
     * In 1:N / M:N cardinality, multiple destination records matching the same source key are
     * legitimate when they differ on these fields (e.g., `['category']` for multi-trade work orders),
     * and flagged `potential_duplicate` when they share identical discriminator values.
     */
    duplicateDiscriminatorFields: z.array(z.string().min(1).max(80)).max(6).default(['category']),
    /** Synchronisation grace period before an unmatched source record is classified `unmatched`. */
    syncGracePeriodMinutes: z.number().int().min(0).max(43_200).default(120),
    /** Require destination system sync completeness before declaring missing records. */
    requireDestinationCompleteness: z.boolean().default(true),
    /** Hours without status update before an open/in-progress record is flagged `stale_transaction`. */
    staleThresholdHours: z.number().min(1).max(8_760).default(168),
    staleApplicableStatuses: z
      .array(z.string().min(1).max(60))
      .default([
        'open',
        'acknowledged',
        'assigned',
        'created',
        'scheduled',
        'dispatched',
        'in_progress',
        'reopened',
      ]),
    /** Enable status consistency comparison between matched records. */
    checkStatusConsistency: z.boolean().default(true),
    /**
     * Map of normalised source status -> list of compatible destination statuses.
     * Any linked pair outside this matrix triggers `status_mismatch`.
     */
    statusEquivalenceMap: z.record(z.string(), z.array(z.string())).default({
      open: ['created', 'scheduled', 'dispatched', 'in_progress', 'on_hold'],
      acknowledged: ['created', 'scheduled', 'dispatched', 'in_progress', 'on_hold'],
      assigned: ['created', 'scheduled', 'dispatched', 'in_progress', 'on_hold'],
      in_progress: ['created', 'scheduled', 'dispatched', 'in_progress', 'on_hold'],
      on_hold: ['scheduled', 'dispatched', 'in_progress', 'on_hold'],
      resolved: ['completed', 'verified', 'closed'],
      closed: ['completed', 'verified', 'closed'],
      reopened: ['created', 'scheduled', 'dispatched', 'in_progress', 'reopened'],
      cancelled: ['cancelled', 'closed'],
    }),
    /** Optional exact Decimal tolerance for monetary/amount reconciliation (string to preserve precision). */
    amountTolerance: z
      .string()
      .regex(/^\d+(\.\d{1,4})?$/)
      .nullable()
      .default(null),
    /** Enable geographic/temporal fuzzy candidate generation (ALWAYS review-only, NEVER auto-merged). */
    enableFuzzyCandidates: z.boolean().default(true),
    geoRadiusMeters: z.number().min(1).max(50_000).default(250),
    timestampWindowMinutes: z.number().int().min(1).max(43_200).default(1440),
    minFuzzyConfidence: z.number().min(0.1).max(0.99).default(0.55),
    /** Detect legitimate repeat citizen complaints near an existing incident (review-only candidate). */
    detectRepeatComplaints: z.boolean().default(true),
    repeatComplaintRadiusMeters: z.number().min(1).max(5_000).default(150),
    repeatComplaintWindowMinutes: z.number().int().min(1).max(43_200).default(720),
    /** Optional aggregate rollup reconciliation fields (e.g., `['department']`). */
    aggregateGroupByFields: z.array(z.string().min(1).max(80)).max(4).default(['department']),
    aggregateTolerancePct: z.number().min(0).max(100).default(0),
  })
  .strict();

export type MatchingRuleConfig = z.infer<typeof matchingRuleConfigSchema>;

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

export function computeMatchingRuleHash(config: MatchingRuleConfig): string {
  return createHash('sha256').update(stableJson(config), 'utf8').digest('hex');
}

/**
 * Normalised operational record fed into the Reconciliation Engine from Silver Canonical tables
 * (ServiceRequest, WorkOrder, AssetReference, or future Billing/Metering/Payment entities).
 */
export interface ReconciliationRecord {
  id: string;
  entityType: string;
  externalReference: string;
  /** Related external key(s) linking to the counterpart system (e.g. WorkOrder.relatedServiceRequestRefs). */
  relatedReferences?: readonly string[];
  status: string;
  category?: string | null;
  department?: string | null;
  ward?: string | null;
  assignedTeamRef?: string | null;
  assetRef?: string | null;
  occurredAt: Date;
  updatedAt?: Date | null;
  latitude?: number | null;
  longitude?: number | null;
  /** Optional monetary amount as exact decimal string (never float; AGENTS.md §4). */
  amount?: string | null;
  /** Optional additional attributes for composite keys or custom discriminator fields. */
  attributes?: Readonly<Record<string, string | number | boolean | null | undefined>>;
}

export interface ReconciliationEngineInput {
  ruleConfig: MatchingRuleConfig;
  sourceRecords: readonly ReconciliationRecord[];
  destinationRecords: readonly ReconciliationRecord[];
  /** Reference evaluation clock (defaults to current UTC time). */
  evaluationTime?: Date;
  /** Whether the destination system completed sync through the reconciliation window. */
  destinationSyncComplete: boolean;
}

export interface ReconciliationEvidenceEntry {
  evidenceType: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface ReconciliationMatchCandidateEntry {
  candidateType: MatchCandidateType;
  sourceEntityId: string;
  sourceRecordRef: string;
  targetEntityId: string;
  targetRecordRef: string;
  confidenceScore: string;
  matchReasons: Record<string, unknown>;
}

export interface ReconciliationResultEntry {
  sourceEntityType: string;
  sourceEntityId: string;
  sourceRecordRef: string;
  destinationEntityType: string | null;
  destinationEntityId: string | null;
  destinationRecordRef: string | null;
  relatedDestinationIds: string[];
  classification: ReconciliationClassification;
  confidenceScore: string | null;
  discrepancySummary: string | null;
  evidence: ReconciliationEvidenceEntry[];
  candidates: ReconciliationMatchCandidateEntry[];
}

export interface AggregateGroupComparison {
  groupKey: string;
  sourceCount: number;
  destinationCount: number;
  countVariance: number;
  sourceAmountTotal: string | null;
  destinationAmountTotal: string | null;
  amountVariance: string | null;
  withinTolerance: boolean;
}

export interface ReconciliationSummaryCounts {
  totalSourceRecords: number;
  totalDestinationRecords: number;
  matchedCount: number;
  partiallyMatchedCount: number;
  unmatchedCount: number;
  pendingSyncCount: number;
  potentialDuplicateCount: number;
  confirmedDuplicateCount: number;
  statusMismatchCount: number;
  staleCount: number;
  amountMismatchCount: number;
  insufficientDataCount: number;
  manualReviewCount: number;
  candidateCount: number;
  matchRatePct: string;
}

export interface ReconciliationEngineOutput {
  results: ReconciliationResultEntry[];
  candidates: ReconciliationMatchCandidateEntry[];
  aggregates: AggregateGroupComparison[];
  summary: ReconciliationSummaryCounts;
  durationMs: number;
}
