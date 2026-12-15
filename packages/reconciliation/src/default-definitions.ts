import { matchingRuleConfigSchema, type MatchingRuleConfig } from './types.js';

/**
 * Generic, parameterised baseline CRM Service Request <-> FSM Work Order reconciliation rule.
 * Zero municipality-specific branching (AGENTS.md C1); all thresholds and status matrices are
 * stored per tenant in `tenant.matching_rule_version`.
 */
export const DEFAULT_CRM_FSM_RECONCILIATION_RULE: MatchingRuleConfig = matchingRuleConfigSchema.parse({
  cardinality: 'one_to_many',
  primaryStrategy: 'exact_id',
  sourceKeyField: 'externalReference',
  destinationKeyField: 'relatedServiceRequestRefs',
  compositeKeyFields: [],
  duplicateDiscriminatorFields: ['category'],
  syncGracePeriodMinutes: 120,
  requireDestinationCompleteness: true,
  staleThresholdHours: 168,
  checkStatusConsistency: true,
  amountTolerance: null,
  enableFuzzyCandidates: true,
  geoRadiusMeters: 250,
  timestampWindowMinutes: 1440,
  minFuzzyConfidence: 0.55,
  detectRepeatComplaints: true,
  repeatComplaintRadiusMeters: 150,
  repeatComplaintWindowMinutes: 720,
  aggregateGroupByFields: ['department'],
  aggregateTolerancePct: 0,
});
