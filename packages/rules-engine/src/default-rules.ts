import { businessRuleConfigSchema, type BusinessRuleConfig } from './types.js';

export interface SeedBusinessRuleSpec {
  code: string;
  name: string;
  description: string;
  config: BusinessRuleConfig;
}

/**
 * Initial 12-rule Phase 3 §16 operational assurance catalogue (`M360-R001` – `M360-R012`).
 * Strictly generic & parameterised — zero municipality-specific branching (AGENTS.md C1, C4).
 */
export const DEFAULT_BUSINESS_RULES: readonly SeedBusinessRuleSpec[] = [
  {
    code: 'M360-R001',
    name: 'Duplicate Source Transaction',
    description:
      'Flags potential or confirmed duplicate transactions detected across reconciled municipal systems.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 10,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          {
            field: 'classification',
            operator: 'IN',
            value: ['potential_duplicate', 'confirmed_duplicate'],
          },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'duplicate_transaction',
        assignmentGroup: 'SERVICE_ASSURANCE',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate: 'Potential duplicate operational transaction requiring review.',
      },
    }),
  },
  {
    code: 'M360-R002',
    name: 'Missing Destination Transaction',
    description:
      'Flags a source service request with no destination work order after sync completeness and grace window elapsed.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 15,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          { field: 'classification', operator: 'EQUALS', value: 'unmatched' },
          { field: 'destinationCount', operator: 'EQUALS', value: 0 },
          { field: 'destinationSyncComplete', operator: 'EQUALS', value: true },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'reconciliation_gap',
        assignmentGroup: 'SERVICE_ASSURANCE',
        investigationDeadlineHours: 24,
        requireIndependentVerification: true,
        summaryTemplate: 'Source transaction missing matching destination record after grace window.',
      },
    }),
  },
  {
    code: 'M360-R003',
    name: 'Stale Work Order',
    description:
      'Flags open work orders or transactions with no status movement past the configured threshold.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'reconciliation_result',
      severity: 'medium',
      priority: 30,
      departmentScope: null,
      suppressionWindowMinutes: 2880,
      conditions: {
        all: [{ field: 'classification', operator: 'EQUALS', value: 'stale_transaction' }],
      },
      action: {
        type: 'create_exception',
        category: 'stale_transaction',
        assignmentGroup: 'FIELD_OPERATIONS',
        investigationDeadlineHours: 72,
        requireIndependentVerification: false,
        summaryTemplate: 'Open work order shows no status movement beyond configured threshold.',
      },
    }),
  },
  {
    code: 'M360-R004',
    name: 'Conflicting Transaction Statuses',
    description:
      'Flags status conflicts between linked source and destination systems (e.g., FSM completed while CRM open).',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'reconciliation_result',
      severity: 'high',
      priority: 20,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [{ field: 'classification', operator: 'EQUALS', value: 'status_mismatch' }],
      },
      action: {
        type: 'create_exception',
        category: 'status_conflict',
        assignmentGroup: 'SERVICE_ASSURANCE',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate: 'Conflicting operational statuses detected across linked systems.',
      },
    }),
  },
  {
    code: 'M360-R005',
    name: 'Mandatory Field Missing',
    description: 'Flags quarantined source records missing required mandatory fields.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'rejected_record',
      severity: 'medium',
      priority: 40,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          { field: 'status', operator: 'EQUALS', value: 'open' },
          {
            any: [
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'MISSING_REQUIRED_FIELD' },
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'DQ-SR-001' },
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'DQ-WO-001' },
            ],
          },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'data_quality',
        assignmentGroup: 'DATA_STEWARDSHIP',
        investigationDeadlineHours: 72,
        requireIndependentVerification: false,
        summaryTemplate: 'Source payload quarantined due to missing mandatory field.',
      },
    }),
  },
  {
    code: 'M360-R006',
    name: 'Invalid External Reference',
    description: 'Flags source records referencing non-existent assets, service requests, or municipalities.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'rejected_record',
      severity: 'medium',
      priority: 45,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          { field: 'status', operator: 'EQUALS', value: 'open' },
          {
            any: [
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'DQ-WO-003' },
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'INVALID_REFERENCE' },
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'REFERENTIAL_INTEGRITY' },
            ],
          },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'referential_integrity',
        assignmentGroup: 'DATA_STEWARDSHIP',
        investigationDeadlineHours: 72,
        requireIndependentVerification: false,
        summaryTemplate: 'Record references an unrecognised external identifier.',
      },
    }),
  },
  {
    code: 'M360-R007',
    name: 'Integration Endpoint Unavailable',
    description: 'Flags connectors reporting failing health status or open circuit breaker.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'connector_health',
      severity: 'critical',
      priority: 5,
      departmentScope: null,
      suppressionWindowMinutes: 120,
      conditions: {
        any: [
          { field: 'status', operator: 'EQUALS', value: 'failing' },
          { field: 'circuitState', operator: 'EQUALS', value: 'open' },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'integration_availability',
        assignmentGroup: 'ICT_INTEGRATION',
        investigationDeadlineHours: 4,
        requireIndependentVerification: false,
        summaryTemplate: 'Municipal integration connector endpoint is unavailable or circuit-open.',
      },
    }),
  },
  {
    code: 'M360-R008',
    name: 'Delayed Data Synchronisation',
    description:
      'Flags connectors whose data freshness lag exceeds the configured expected freshness window.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'connector_health',
      severity: 'high',
      priority: 15,
      departmentScope: null,
      suppressionWindowMinutes: 240,
      conditions: {
        any: [
          { field: 'status', operator: 'EQUALS', value: 'late' },
          { field: 'freshnessExceeded', operator: 'EQUALS', value: true },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'synchronisation_delay',
        assignmentGroup: 'ICT_INTEGRATION',
        investigationDeadlineHours: 12,
        requireIndependentVerification: false,
        summaryTemplate: 'Connector synchronisation freshness lag exceeded configured threshold.',
      },
    }),
  },
  {
    code: 'M360-R009',
    name: 'SLA Deadline Breached',
    description:
      'Flags open high/critical canonical service requests exceeding provisional demonstration resolution window.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'service_request',
      severity: 'high',
      priority: 20,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          {
            field: 'normalisedStatus',
            operator: 'IN',
            value: ['open', 'acknowledged', 'assigned', 'in_progress', 'reopened'],
          },
          { field: 'priority', operator: 'IN', value: ['high', 'critical'] },
          { field: 'reportedAt', operator: 'AGE_HOURS_GT', value: 72 },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'sla_breach_indicator',
        assignmentGroup: 'SERVICE_ASSURANCE',
        investigationDeadlineHours: 24,
        requireIndependentVerification: false,
        summaryTemplate: 'Open high-priority service request exceeded provisional target threshold.',
      },
    }),
  },
  {
    code: 'M360-R010',
    name: 'Missing Completion Evidence',
    description: 'Flags completed or closed work orders lacking any completion evidence references.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'work_order',
      severity: 'medium',
      priority: 35,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          { field: 'normalisedStatus', operator: 'IN', value: ['completed', 'verified', 'closed'] },
          { field: 'completionEvidenceCount', operator: 'EQUALS', value: 0 },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'evidence_gap',
        assignmentGroup: 'FIELD_OPERATIONS',
        investigationDeadlineHours: 48,
        requireIndependentVerification: true,
        summaryTemplate: 'Completed work order has zero attached completion evidence references.',
      },
    }),
  },
  {
    code: 'M360-R011',
    name: 'Invalid Geographic Information',
    description: 'Flags quarantined records with invalid or Null-Island geographic coordinates.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'rejected_record',
      severity: 'low',
      priority: 60,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          { field: 'status', operator: 'EQUALS', value: 'open' },
          {
            any: [
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'DQ-SR-003' },
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'GEOGRAPHIC_VALIDITY' },
              { field: 'reasonCodes', operator: 'CONTAINS', value: 'INVALID_COORDINATES' },
            ],
          },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'geographic_validity',
        assignmentGroup: 'GIS_STEWARDSHIP',
        investigationDeadlineHours: 120,
        requireIndependentVerification: false,
        summaryTemplate: 'Record contains invalid or out-of-bounds geographic coordinates.',
      },
    }),
  },
  {
    code: 'M360-R012',
    name: 'Missing Integration Acknowledgement',
    description:
      'Flags service requests where downstream system dispatch acknowledgement was never received.',
    config: businessRuleConfigSchema.parse({
      targetFactType: 'service_request',
      severity: 'medium',
      priority: 35,
      departmentScope: null,
      suppressionWindowMinutes: 1440,
      conditions: {
        all: [
          { field: 'fsmAckReceived', operator: 'EQUALS', value: false },
          {
            field: 'normalisedStatus',
            operator: 'IN',
            value: ['open', 'acknowledged', 'assigned', 'in_progress'],
          },
        ],
      },
      action: {
        type: 'create_exception',
        category: 'acknowledgement_gap',
        assignmentGroup: 'ICT_INTEGRATION',
        investigationDeadlineHours: 24,
        requireIndependentVerification: false,
        summaryTemplate: 'Service request dispatch lacks downstream FSM integration acknowledgement.',
      },
    }),
  },
];
