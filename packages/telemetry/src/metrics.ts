import { metrics, type Counter, type Gauge, type Histogram } from '@opentelemetry/api';

const METER_NAME = 'municipal360';

function getMeter() {
  return metrics.getMeter(METER_NAME, '0.3.0');
}

function getGraphqlCounter(): Counter {
  return getMeter().createCounter('m360_graphql_operations_total', {
    description: 'Total GraphQL operations executed by operation name, type, and outcome.',
  });
}

function getGraphqlDuration(): Histogram {
  return getMeter().createHistogram('m360_graphql_operation_duration_ms', {
    description: 'GraphQL operation latency in milliseconds.',
    unit: 'ms',
  });
}

function getOutboxCounter(): Counter {
  return getMeter().createCounter('m360_outbox_events_relayed_total', {
    description: 'Total transactional outbox events relayed to BullMQ.',
  });
}

function getJobCounter(): Counter {
  return getMeter().createCounter('m360_worker_jobs_total', {
    description: 'Total BullMQ worker jobs processed by queue, job name, and outcome.',
  });
}

function getJobDuration(): Histogram {
  return getMeter().createHistogram('m360_worker_job_duration_ms', {
    description: 'BullMQ worker job processing duration in milliseconds.',
    unit: 'ms',
  });
}

function getQueueDepthGauge(): Gauge {
  return getMeter().createGauge('m360_queue_jobs_current', {
    description: 'Current BullMQ job count per queue and state (waiting, active, failed, delayed).',
  });
}

/** Records a completed GraphQL operation (never include PII or variables in labels). */
export function recordGraphqlOperation(input: {
  operationName: string;
  operationType: string;
  outcome: 'ok' | 'error';
  errorCode?: string;
  durationMs: number;
}): void {
  const attrs = {
    operation_name: input.operationName || 'anonymous',
    operation_type: input.operationType || 'unknown',
    outcome: input.outcome,
    error_code: input.errorCode ?? 'none',
  };
  getGraphqlCounter().add(1, attrs);
  getGraphqlDuration().record(input.durationMs, attrs);
}

/** Records outbox relay event outcomes. */
export function recordOutboxRelayed(input: { count: number; outcome: 'published' | 'failed' }): void {
  if (input.count <= 0) return;
  getOutboxCounter().add(input.count, { outcome: input.outcome });
}

/** Records a BullMQ worker job completion. */
export function recordWorkerJob(input: {
  queue: string;
  jobName: string;
  outcome: 'completed' | 'failed' | 'unrecoverable';
  durationMs: number;
}): void {
  const attrs = {
    queue: input.queue,
    job_name: input.jobName,
    outcome: input.outcome,
  };
  getJobCounter().add(1, attrs);
  getJobDuration().record(input.durationMs, attrs);
}

/** Updates a queue depth gauge snapshot for Prometheus scraping. */
export function recordQueueDepth(input: {
  queue: string;
  state: 'waiting' | 'active' | 'failed' | 'delayed';
  count: number;
}): void {
  getQueueDepthGauge().record(input.count, { queue: input.queue, state: input.state });
}

function getExternalApiCounter(): Counter {
  return getMeter().createCounter('m360_external_api_requests_total', {
    description: 'Total outbound external public data API requests by source, endpoint kind, and outcome.',
  });
}

function getExternalApiDuration(): Histogram {
  return getMeter().createHistogram('m360_external_api_request_duration_ms', {
    description: 'Outbound external public data API request latency in milliseconds.',
    unit: 'ms',
  });
}

function getRecordsImportedCounter(): Counter {
  return getMeter().createCounter('m360_ingestion_records_imported_total', {
    description: 'Total records loaded into Silver tables by data source, dataset, and import mode.',
  });
}

function getRecordsRejectedCounter(): Counter {
  return getMeter().createCounter('m360_ingestion_records_rejected_total', {
    description: 'Total malformed or rejected records quarantined by data source and dataset.',
  });
}

function getImportDurationHistogram(): Histogram {
  return getMeter().createHistogram('m360_ingestion_duration_ms', {
    description: 'End-to-end public dataset import duration in milliseconds.',
    unit: 'ms',
  });
}

function getWorkerMemoryRssGauge(): Gauge {
  return getMeter().createGauge('m360_worker_memory_rss_bytes', {
    description: 'Worker process Resident Set Size (RSS) in bytes during ingestion/transform.',
    unit: 'By',
  });
}

/** Records an outbound external public API request (no URL query params or credentials in labels). */
export function recordExternalApiCall(input: {
  source: string;
  operation: string;
  httpStatus: number;
  outcome: 'ok' | 'error';
  durationMs: number;
}): void {
  const attrs = {
    source: input.source,
    operation: input.operation,
    http_status: String(input.httpStatus),
    outcome: input.outcome,
  };
  getExternalApiCounter().add(1, attrs);
  getExternalApiDuration().record(input.durationMs, attrs);
}

/** Records a completed ingestion batch/job with imported, rejected, duration, and worker RSS memory. */
export function recordIngestionBatch(input: {
  source: string;
  dataset: string;
  importMode: 'paginated_json' | 'bulk_csv';
  recordsImported: number;
  recordsRejected: number;
  durationMs: number;
}): void {
  const attrs = {
    source: input.source,
    dataset: input.dataset,
    import_mode: input.importMode,
  };
  if (input.recordsImported > 0) {
    getRecordsImportedCounter().add(input.recordsImported, attrs);
  }
  if (input.recordsRejected > 0) {
    getRecordsRejectedCounter().add(input.recordsRejected, attrs);
  }
  getImportDurationHistogram().record(input.durationMs, attrs);
  getWorkerMemoryRssGauge().record(process.memoryUsage().rss, {
    source: input.source,
    dataset: input.dataset,
  });
}

function getConnectSyncCounter(): Counter {
  return getMeter().createCounter('m360_connect_sync_total', {
    description: 'Total M360 Connect synchronisation executions by connector type, trigger, and outcome.',
  });
}

function getConnectSyncDuration(): Histogram {
  return getMeter().createHistogram('m360_connect_sync_duration_ms', {
    description: 'M360 Connect synchronisation duration in milliseconds.',
    unit: 'ms',
  });
}

function getConnectRecordsReceivedCounter(): Counter {
  return getMeter().createCounter('m360_connect_records_received_total', {
    description: 'Total records received into Bronze by M360 Connect connector type and trigger.',
  });
}

function getConnectRecordsRejectedCounter(): Counter {
  return getMeter().createCounter('m360_connect_records_rejected_total', {
    description: 'Total records rejected during M360 Connect ingestion by connector type and trigger.',
  });
}

function getConnectHealthCounter(): Counter {
  return getMeter().createCounter('m360_connect_health_checks_total', {
    description: 'Total M360 Connect health checks by connector type and health status.',
  });
}

function getConnectHealthLatency(): Histogram {
  return getMeter().createHistogram('m360_connect_health_latency_ms', {
    description: 'M360 Connect connector health-check latency in milliseconds.',
    unit: 'ms',
  });
}

function getConnectWebhookCounter(): Counter {
  return getMeter().createCounter('m360_connect_webhook_events_total', {
    description: 'Total inbound M360 Connect webhook events by outcome (accepted, duplicate, rejected).',
  });
}

/** Records a completed or failed M360 Connect synchronisation (low-cardinality labels only; zero PII). */
export function recordConnectSync(input: {
  connectorType: string;
  triggerType: string;
  outcome: 'completed' | 'partial' | 'failed';
  recordsReceived: number;
  recordsRejected: number;
  durationMs: number;
}): void {
  const attrs = {
    connector_type: input.connectorType,
    trigger_type: input.triggerType,
    outcome: input.outcome,
  };
  getConnectSyncCounter().add(1, attrs);
  getConnectSyncDuration().record(input.durationMs, attrs);
  if (input.recordsReceived > 0) {
    getConnectRecordsReceivedCounter().add(input.recordsReceived, {
      connector_type: input.connectorType,
      trigger_type: input.triggerType,
    });
  }
  if (input.recordsRejected > 0) {
    getConnectRecordsRejectedCounter().add(input.recordsRejected, {
      connector_type: input.connectorType,
      trigger_type: input.triggerType,
    });
  }
  getWorkerMemoryRssGauge().record(process.memoryUsage().rss, {
    source: 'm360_connect',
    dataset: input.connectorType,
  });
}

/** Records an M360 Connect connector health check result & latency. */
export function recordConnectHealthCheck(input: {
  connectorType: string;
  status: string;
  latencyMs: number;
}): void {
  const attrs = { connector_type: input.connectorType, status: input.status };
  getConnectHealthCounter().add(1, attrs);
  getConnectHealthLatency().record(input.latencyMs, attrs);
}

/** Records an inbound M360 Connect webhook receipt outcome. */
export function recordConnectWebhook(input: { outcome: 'accepted' | 'duplicate' | 'rejected' }): void {
  getConnectWebhookCounter().add(1, { outcome: input.outcome });
}

function getConnectReconciliationRunCounter(): Counter {
  return getMeter().createCounter('m360_connect_reconciliation_runs_total', {
    description: 'Total M360 Connect reconciliation runs by business domain, strategy, and outcome.',
  });
}

function getConnectReconciliationDuration(): Histogram {
  return getMeter().createHistogram('m360_connect_reconciliation_duration_ms', {
    description: 'M360 Connect reconciliation run duration in milliseconds.',
    unit: 'ms',
  });
}

function getConnectReconciliationOutcomesCounter(): Counter {
  return getMeter().createCounter('m360_connect_reconciliation_outcomes_total', {
    description: 'Total M360 Connect reconciliation record outcomes by business domain and classification.',
  });
}

/** Records a completed or failed M360 Connect reconciliation run (low-cardinality labels only; zero PII). */
export function recordConnectReconciliation(input: {
  businessDomain: string;
  strategy: string;
  outcome: 'completed' | 'failed';
  durationMs: number;
  classificationCounts?: Record<string, number>;
}): void {
  const attrs = {
    business_domain: input.businessDomain,
    strategy: input.strategy,
    outcome: input.outcome,
  };
  getConnectReconciliationRunCounter().add(1, attrs);
  getConnectReconciliationDuration().record(input.durationMs, attrs);
  if (input.classificationCounts) {
    const outcomeCounter = getConnectReconciliationOutcomesCounter();
    for (const [classification, count] of Object.entries(input.classificationCounts)) {
      if (count > 0) {
        outcomeCounter.add(count, {
          business_domain: input.businessDomain,
          classification,
        });
      }
    }
  }
  getWorkerMemoryRssGauge().record(process.memoryUsage().rss, {
    source: 'm360_connect_reconciliation',
    dataset: input.businessDomain,
  });
}

function getConnectRuleEvalCounter(): Counter {
  return getMeter().createCounter('m360_connect_rule_evaluations_total', {
    description: 'Total M360 Connect business rule evaluation passes by fact type and outcome.',
  });
}

function getConnectRuleEvalDuration(): Histogram {
  return getMeter().createHistogram('m360_connect_rule_evaluation_duration_ms', {
    description: 'M360 Connect business rule evaluation duration in milliseconds.',
    unit: 'ms',
  });
}

function getConnectExceptionsCounter(): Counter {
  return getMeter().createCounter('m360_connect_exceptions_total', {
    description: 'Total M360 Connect operational exceptions by severity and lifecycle event.',
  });
}

/** Records a completed or failed M360 Connect business rule evaluation pass (zero PII, low-cardinality labels). */
export function recordConnectRuleEvaluation(input: {
  factType: string;
  outcome: 'completed' | 'failed';
  durationMs: number;
}): void {
  const attrs = { fact_type: input.factType, outcome: input.outcome };
  getConnectRuleEvalCounter().add(1, attrs);
  getConnectRuleEvalDuration().record(input.durationMs, attrs);
}

/** Records an M360 Connect exception lifecycle event (created, deduplicated, suppressed, resolved, verified, closed). */
export function recordConnectExceptionEvent(input: {
  severity: string;
  event:
    | 'created'
    | 'deduplicated'
    | 'suppressed'
    | 'resolved'
    | 'verified'
    | 'closed'
    | 'reopened'
    | 'false_positive';
  count?: number;
}): void {
  const delta = input.count ?? 1;
  if (delta <= 0) return;
  getConnectExceptionsCounter().add(delta, { severity: input.severity, event: input.event });
}

function getConnectWorkflowTransitionCounter(): Counter {
  return getMeter().createCounter('m360_connect_workflow_transitions_total', {
    description: 'Total M360 Connect workflow state transitions by entity type, action, and outcome.',
  });
}

function getConnectSlaEvaluationCounter(): Counter {
  return getMeter().createCounter('m360_connect_sla_evaluations_total', {
    description: 'Total M360 Connect SLA clock evaluation passes by category and outcome.',
  });
}

function getConnectSlaBreachCounter(): Counter {
  return getMeter().createCounter('m360_connect_sla_breaches_total', {
    description: 'Total M360 Connect SLA approaching and breach transitions by category and event.',
  });
}

function getConnectEscalationCounter(): Counter {
  return getMeter().createCounter('m360_connect_escalations_total', {
    description:
      'Total M360 Connect escalations by level and outcome (triggered, suppressed_outage_flood, acknowledged).',
  });
}

/** Records a backend-validated workflow transition outcome (zero PII, low-cardinality labels). */
export function recordConnectWorkflowTransition(input: {
  entityType: string;
  actionCode: string;
  outcome: 'completed' | 'denied';
}): void {
  getConnectWorkflowTransitionCounter().add(1, {
    entity_type: input.entityType,
    action_code: input.actionCode,
    outcome: input.outcome,
  });
}

/** Records an M360 Connect SLA evaluation pass and any newly approaching/breached clocks. */
export function recordConnectSlaEvaluation(input: {
  slaCategory: string;
  outcome: 'completed' | 'failed';
  approachingCount?: number;
  breachedCount?: number;
}): void {
  getConnectSlaEvaluationCounter().add(1, {
    sla_category: input.slaCategory,
    outcome: input.outcome,
  });
  if ((input.approachingCount ?? 0) > 0) {
    getConnectSlaBreachCounter().add(input.approachingCount ?? 0, {
      sla_category: input.slaCategory,
      event: 'approaching',
    });
  }
  if ((input.breachedCount ?? 0) > 0) {
    getConnectSlaBreachCounter().add(input.breachedCount ?? 0, {
      sla_category: input.slaCategory,
      event: 'breached',
    });
  }
}

/** Records an escalation dispatch, outage flood suppression, or acknowledgement. */
export function recordConnectEscalation(input: {
  level: number;
  outcome: 'triggered' | 'suppressed_outage_flood' | 'acknowledged';
  count?: number;
}): void {
  const delta = input.count ?? 1;
  if (delta <= 0) return;
  getConnectEscalationCounter().add(delta, {
    level: String(input.level),
    outcome: input.outcome,
  });
}

function getDataFreshnessLagGauge(): Gauge {
  return getMeter().createGauge('m360_data_freshness_lag_seconds', {
    description:
      'Elapsed seconds since the last successful import for a public research data source/dataset.',
    unit: 's',
  });
}

function getResearchReportCounter(): Counter {
  return getMeter().createCounter('m360_research_reports_generated_total', {
    description: 'Total M360 Research attributed reports/exports generated by dataset, format, and outcome.',
  });
}

function getResearchReportDuration(): Histogram {
  return getMeter().createHistogram('m360_research_report_duration_ms', {
    description: 'End-to-end M360 Research report/dossier generation duration in milliseconds.',
    unit: 'ms',
  });
}

/** Records public data freshness lag in seconds (low-cardinality labels only; zero PII). */
export function recordDataFreshness(input: { source: string; dataset: string; lagSeconds: number }): void {
  getDataFreshnessLagGauge().record(Math.max(0, Math.round(input.lagSeconds)), {
    source: input.source,
    dataset: input.dataset,
  });
}

/** Records a completed or failed M360 Research report/export generation run. */
export function recordResearchReport(input: {
  dataset: string;
  format: 'csv' | 'xlsx';
  outcome: 'completed' | 'failed';
  durationMs: number;
}): void {
  const attrs = {
    dataset: input.dataset,
    format: input.format,
    outcome: input.outcome,
  };
  getResearchReportCounter().add(1, attrs);
  getResearchReportDuration().record(input.durationMs, attrs);
}

function getRevenueOperationCounter(): Counter {
  return getMeter().createCounter('m360_revenue_operations_total', {
    description: 'Total M360 Revenue operations by action and outcome (low-cardinality, zero PII).',
  });
}

function getRevenueOperationDuration(): Histogram {
  return getMeter().createHistogram('m360_revenue_operation_duration_ms', {
    description: 'M360 Revenue operation latency in milliseconds.',
    unit: 'ms',
  });
}

/** Records an M360 Revenue master/tariff/import operation (zero PII or account identifiers in labels). */
export function recordRevenueOperation(input: {
  operation: string;
  outcome: 'ok' | 'error';
  durationMs: number;
}): void {
  const attrs = {
    operation: input.operation,
    outcome: input.outcome,
  };
  getRevenueOperationCounter().add(1, attrs);
  getRevenueOperationDuration().record(input.durationMs, attrs);
}

function getRevenueReconciliationCounter(): Counter {
  return getMeter().createCounter('m360_revenue_reconciliation_runs_total', {
    description:
      'Total M360 Revenue transactional reconciliation runs by outcome (low-cardinality, zero PII).',
  });
}

function getRevenueReconciliationDuration(): Histogram {
  return getMeter().createHistogram('m360_revenue_reconciliation_duration_ms', {
    description: 'M360 Revenue period reconciliation duration in milliseconds.',
    unit: 'ms',
  });
}

function getRevenueDiscrepanciesCounter(): Counter {
  return getMeter().createCounter('m360_revenue_discrepancies_total', {
    description: 'Total M360 Revenue discrepancy review indicators detected by category (zero PII).',
  });
}

/** Records a completed or failed M360 Revenue transactional period reconciliation (low-cardinality labels, zero PII). */
export function recordRevenueReconciliation(input: {
  outcome: 'completed' | 'failed';
  durationMs: number;
  findingCounts?: Record<string, number>;
}): void {
  const attrs = { outcome: input.outcome };
  getRevenueReconciliationCounter().add(1, attrs);
  getRevenueReconciliationDuration().record(input.durationMs, attrs);
  if (input.findingCounts) {
    const counter = getRevenueDiscrepanciesCounter();
    for (const [category, count] of Object.entries(input.findingCounts)) {
      if (count > 0) {
        counter.add(count, { category });
      }
    }
  }
}

function getServiceOperationCounter(): Counter {
  return getMeter().createCounter('m360_service_operations_total', {
    description: 'Total M360 Service Delivery operations by action and outcome (low-cardinality, zero PII).',
  });
}

function getServiceOperationDuration(): Histogram {
  return getMeter().createHistogram('m360_service_operation_duration_ms', {
    description: 'M360 Service Delivery operation latency in milliseconds.',
    unit: 'ms',
  });
}

/** Records an M360 Service catalogue, standard, routing, or intelligence operation (zero PII in labels). */
export function recordServiceOperation(input: {
  operation: string;
  outcome: 'ok' | 'error';
  durationMs: number;
}): void {
  const attrs = {
    operation: input.operation,
    outcome: input.outcome,
  };
  getServiceOperationCounter().add(1, attrs);
  getServiceOperationDuration().record(input.durationMs, attrs);
}

function getGovernanceOperationCounter(): Counter {
  return getMeter().createCounter('m360_governance_operations_total', {
    description: 'Total M360 Governance operations by action and outcome (low-cardinality, zero PII).',
  });
}

function getGovernanceOperationDuration(): Histogram {
  return getMeter().createHistogram('m360_governance_operation_duration_ms', {
    description: 'M360 Governance operation latency in milliseconds.',
    unit: 'ms',
  });
}

/** Records an M360 Governance strategic planning, IDP, or assurance operation (zero PII in labels). */
export function recordGovernanceOperation(input: {
  operation: string;
  outcome: 'ok' | 'error';
  durationMs: number;
}): void {
  const attrs = {
    operation: input.operation,
    outcome: input.outcome,
  };
  getGovernanceOperationCounter().add(1, attrs);
  getGovernanceOperationDuration().record(input.durationMs, attrs);
}

function getGovernanceCalculationCounter(): Counter {
  return getMeter().createCounter('m360_governance_calculations_total', {
    description:
      'Total M360 Governance declarative indicator calculations by source kind and attainment outcome (low-cardinality, zero PII).',
  });
}

function getGovernanceCalculationDuration(): Histogram {
  return getMeter().createHistogram('m360_governance_calculation_duration_ms', {
    description: 'M360 Governance declarative indicator calculation duration in milliseconds.',
    unit: 'ms',
  });
}

/** Records a completed M360 Governance declarative indicator calculation (low-cardinality, zero PII). */
export function recordGovernanceCalculation(input: {
  sourceKind: string;
  outcome: string;
  durationMs: number;
}): void {
  const attrs = {
    source_kind: input.sourceKind,
    outcome: input.outcome,
  };
  getGovernanceCalculationCounter().add(1, attrs);
  getGovernanceCalculationDuration().record(input.durationMs, attrs);
}

function getGovernanceEvidenceVerificationCounter(): Counter {
  return getMeter().createCounter('m360_governance_evidence_verifications_total', {
    description:
      'Total M360 Governance portfolio of evidence verification and reconciliation evaluations by tier and outcome (low-cardinality, zero PII).',
  });
}

function getGovernanceVerificationFindingsCounter(): Counter {
  return getMeter().createCounter('m360_governance_verification_findings_total', {
    description:
      'Total M360 Governance performance verification review indicators detected by finding code (zero PII).',
  });
}

/** Records an M360 Governance evidence verification/reconciliation evaluation (low-cardinality, zero PII). */
export function recordGovernanceEvidenceVerification(input: {
  verificationTier: string;
  verificationStatus: string;
  findingCodes?: readonly string[];
}): void {
  getGovernanceEvidenceVerificationCounter().add(1, {
    verification_tier: input.verificationTier,
    verification_status: input.verificationStatus,
  });
  if (input.findingCodes && input.findingCodes.length > 0) {
    const findingsCounter = getGovernanceVerificationFindingsCounter();
    for (const findingCode of input.findingCodes) {
      findingsCounter.add(1, { finding_code: findingCode });
    }
  }
}

function getServiceAssuranceCounter(): Counter {
  return getMeter().createCounter('m360_service_assurance_runs_total', {
    description:
      'Total M360 Service Sprint 5 work-order reconciliation, SLA & backlog snapshot passes by outcome (zero PII).',
  });
}

function getServiceAssuranceDuration(): Histogram {
  return getMeter().createHistogram('m360_service_assurance_duration_ms', {
    description: 'M360 Service assurance pass duration in milliseconds.',
    unit: 'ms',
  });
}

function getServiceReconFindingsCounter(): Counter {
  return getMeter().createCounter('m360_service_reconciliation_findings_total', {
    description:
      'Total M360 Service work-order reconciliation indicators detected by finding type (zero PII).',
  });
}

/** Records a completed or failed M360 Service assurance pass (low-cardinality labels, zero PII). */
export function recordServiceAssurancePass(input: {
  outcome: 'completed' | 'failed';
  durationMs: number;
  findingCounts?: Record<string, number>;
}): void {
  const attrs = { outcome: input.outcome };
  getServiceAssuranceCounter().add(1, attrs);
  getServiceAssuranceDuration().record(input.durationMs, attrs);
  if (input.findingCounts) {
    const counter = getServiceReconFindingsCounter();
    for (const [findingType, count] of Object.entries(input.findingCounts)) {
      if (count > 0) {
        counter.add(count, { finding_type: findingType });
      }
    }
  }
}

function getServiceVerificationCounter(): Counter {
  return getMeter().createCounter('m360_service_verifications_total', {
    description:
      'Total M360 Service resolution verification decisions and repeat-failure detections (low-cardinality, zero PII).',
  });
}

/** Records an independent M360 Service resolution verification outcome (low-cardinality labels, zero PII). */
export function recordServiceVerification(input: {
  decision: 'verified' | 'rejected_insufficient_evidence' | 'reopened_after_verification' | 'sod_blocked';
}): void {
  getServiceVerificationCounter().add(1, { decision: input.decision });
}

function getIndigentOperationCounter(): Counter {
  return getMeter().createCounter('m360_indigent_operations_total', {
    description:
      'Total M360 Indigent Management operations by action and outcome (low-cardinality, zero PII).',
  });
}

function getIndigentOperationDuration(): Histogram {
  return getMeter().createHistogram('m360_indigent_operation_duration_ms', {
    description: 'M360 Indigent Management operation latency in milliseconds.',
    unit: 'ms',
  });
}

/** Records an M360 Indigent policy, household, or application operation (zero PII or IDs in labels). */
export function recordIndigentOperation(input: {
  operation: string;
  outcome: 'ok' | 'error';
  durationMs: number;
}): void {
  const attrs = {
    operation: input.operation,
    outcome: input.outcome,
  };
  getIndigentOperationCounter().add(1, attrs);
  getIndigentOperationDuration().record(input.durationMs, attrs);
}

function getIndigentAssessmentCounter(): Counter {
  return getMeter().createCounter('m360_indigent_assessments_total', {
    description:
      'Total M360 Indigent eligibility assessments by recommended outcome (low-cardinality, zero PII).',
  });
}

function getIndigentVerificationCounter(): Counter {
  return getMeter().createCounter('m360_indigent_verifications_total', {
    description:
      'Total M360 Indigent simulated/internal verification outcomes by provider type and outcome (low-cardinality, zero PII).',
  });
}

/** Records an M360 Indigent eligibility assessment or external verification outcome (zero PII in labels). */
export function recordIndigentAssessment(input: {
  outcome: string;
  providerType?: string;
  verificationOutcome?: string;
}): void {
  getIndigentAssessmentCounter().add(1, { outcome: input.outcome });
  if (input.providerType && input.verificationOutcome) {
    getIndigentVerificationCounter().add(1, {
      provider_type: input.providerType,
      outcome: input.verificationOutcome,
    });
  }
}

function getIndigentLifecycleCounter(): Counter {
  return getMeter().createCounter('m360_indigent_lifecycle_events_total', {
    description:
      'Total M360 Indigent beneficiary decision, registration, renewal, reassessment, and appeal outcomes (low-cardinality, zero PII).',
  });
}

/** Records an M360 Indigent Sprint 9 beneficiary lifecycle event with strictly low-cardinality zero-PII labels. */
export function recordIndigentLifecycle(input: {
  event:
    | 'application_decision'
    | 'registration_status'
    | 'renewal_decision'
    | 'reassessment_verification'
    | 'appeal_decision';
  outcome: string;
}): void {
  getIndigentLifecycleCounter().add(1, {
    event: input.event,
    outcome: input.outcome,
  });
}

function getIndigentBenefitCounter(): Counter {
  return getMeter().createCounter('m360_indigent_benefit_events_total', {
    description:
      'Total M360 Indigent benefit package, allocation, and debt relief workflow outcomes (low-cardinality, zero PII).',
  });
}

/** Records an M360 Indigent Sprint 10 benefit allocation or debt relief outcome (zero PII in labels). */
export function recordIndigentBenefit(input: {
  event:
    | 'allocation_created'
    | 'allocation_authorised'
    | 'allocation_status'
    | 'debt_relief_decision'
    | 'debt_relief_verified';
  outcome: string;
}): void {
  getIndigentBenefitCounter().add(1, {
    event: input.event,
    outcome: input.outcome,
  });
}
