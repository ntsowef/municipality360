export {
  evaluateReconciliationAccuracy,
  type AccuracyBenchmarkReport,
  type ReconciliationGroundTruthLabel,
} from './benchmark.js';
export { DEFAULT_CRM_FSM_RECONCILIATION_RULE } from './default-definitions.js';
export { executeReconciliation, haversineMeters } from './engine.js';
export {
  computeMatchingRuleHash,
  MATCH_CANDIDATE_STATUSES,
  MATCH_CANDIDATE_TYPES,
  MATCHING_STRATEGIES,
  matchingRuleConfigSchema,
  RECONCILIATION_CARDINALITIES,
  RECONCILIATION_CLASSIFICATIONS,
  type AggregateGroupComparison,
  type MatchCandidateStatus,
  type MatchCandidateType,
  type MatchingRuleConfig,
  type MatchingStrategy,
  type ReconciliationCardinality,
  type ReconciliationClassification,
  type ReconciliationEngineInput,
  type ReconciliationEngineOutput,
  type ReconciliationEvidenceEntry,
  type ReconciliationMatchCandidateEntry,
  type ReconciliationRecord,
  type ReconciliationResultEntry,
  type ReconciliationSummaryCounts,
} from './types.js';
