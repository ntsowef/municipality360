import {
  getActiveTraceLogContext,
  initTelemetry,
  recordConnectEscalation,
  recordConnectExceptionEvent,
  recordConnectHealthCheck,
  recordConnectReconciliation,
  recordConnectRuleEvaluation,
  recordConnectSlaEvaluation,
  recordConnectSync,
  recordConnectWebhook,
  recordConnectWorkflowTransition,
  recordDataFreshness,
  recordExternalApiCall,
  recordGovernanceCalculation,
  recordGovernanceEvidenceVerification,
  recordGovernanceOperation,
  recordGraphqlOperation,
  recordIndigentAssessment,
  recordIndigentBenefit,
  recordIndigentLifecycle,
  recordIndigentOperation,
  recordIngestionBatch,
  recordOutboxRelayed,
  recordQueueDepth,
  recordResearchReport,
  recordRevenueOperation,
  recordRevenueReconciliation,
  recordServiceAssurancePass,
  recordServiceOperation,
  recordServiceVerification,
  recordWorkerJob,
  renderPrometheusMetrics,
  shutdownTelemetry,
  withSpan,
} from './index';

describe('@m360/telemetry (OpenTelemetry tracing & Prometheus exposition)', () => {
  afterEach(async () => {
    await shutdownTelemetry();
  });

  it('returns a safe placeholder before initialisation and exposes Prometheus metrics after init', async () => {
    const before = await renderPrometheusMetrics();
    expect(before).toContain('not initialised');
    expect(getActiveTraceLogContext()).toEqual({});

    const handle = initTelemetry({
      serviceName: 'm360-api-test',
      serviceVersion: '0.3.0',
      environment: 'test',
      enableAutoInstrumentation: false,
    });

    // Idempotent second call returns handle cleanly
    const second = initTelemetry({ serviceName: 'm360-api-test' });
    expect(second).toBeDefined();

    recordGraphqlOperation({
      operationName: 'ConfigItems',
      operationType: 'query',
      outcome: 'ok',
      durationMs: 12.5,
    });
    recordOutboxRelayed({ count: 3, outcome: 'published' });
    recordOutboxRelayed({ count: 0, outcome: 'failed' });
    recordWorkerJob({
      queue: 'domain-events',
      jobName: 'outbox.event',
      outcome: 'completed',
      durationMs: 4.2,
    });
    recordQueueDepth({ queue: 'domain-events', state: 'failed', count: 1 });
    recordExternalApiCall({
      source: 'nt_municipal_finance_api',
      operation: 'facts_csv',
      httpStatus: 200,
      outcome: 'ok',
      durationMs: 145,
    });
    recordIngestionBatch({
      source: 'nt_municipal_finance_api',
      dataset: 'repmaint_v2',
      importMode: 'bulk_csv',
      recordsImported: 120,
      recordsRejected: 2,
      durationMs: 320,
    });
    recordIngestionBatch({
      source: 'nt_municipal_finance_api',
      dataset: 'repmaint_v2',
      importMode: 'paginated_json',
      recordsImported: 0,
      recordsRejected: 0,
      durationMs: 50,
    });
    recordConnectSync({
      connectorType: 'rest_api',
      triggerType: 'manual',
      outcome: 'completed',
      recordsReceived: 40,
      recordsRejected: 1,
      durationMs: 180,
    });
    recordConnectSync({
      connectorType: 'simulated_crm',
      triggerType: 'replay',
      outcome: 'failed',
      recordsReceived: 0,
      recordsRejected: 0,
      durationMs: 12,
    });
    recordConnectHealthCheck({ connectorType: 'rest_api', status: 'healthy', latencyMs: 25 });
    recordConnectWebhook({ outcome: 'accepted' });
    recordConnectReconciliation({
      businessDomain: 'service_delivery',
      strategy: 'exact_id',
      outcome: 'completed',
      durationMs: 92,
      classificationCounts: { matched: 30, unmatched: 2, stale_transaction: 0 },
    });
    recordConnectReconciliation({
      businessDomain: 'service_delivery',
      strategy: 'exact_id',
      outcome: 'failed',
      durationMs: 14,
    });
    recordConnectRuleEvaluation({
      factType: 'reconciliation_result',
      outcome: 'completed',
      durationMs: 18,
    });
    recordConnectExceptionEvent({ severity: 'high', event: 'created', count: 2 });
    recordConnectExceptionEvent({ severity: 'high', event: 'deduplicated', count: 0 });
    recordConnectWorkflowTransition({
      entityType: 'exception',
      actionCode: 'verify_resolution',
      outcome: 'completed',
    });
    recordConnectSlaEvaluation({
      slaCategory: 'exception_resolution',
      outcome: 'completed',
      approachingCount: 1,
      breachedCount: 2,
    });
    recordConnectSlaEvaluation({
      slaCategory: 'service_delivery',
      outcome: 'completed',
    });
    recordConnectEscalation({ level: 1, outcome: 'triggered', count: 1 });
    recordConnectEscalation({ level: 1, outcome: 'suppressed_outage_flood', count: 0 });
    recordDataFreshness({ source: 'nt_municipal_finance_api', dataset: 'incexp_v2', lagSeconds: 3600 });
    recordResearchReport({
      dataset: 'research_municipal_dossier',
      format: 'xlsx',
      outcome: 'completed',
      durationMs: 240,
    });
    recordRevenueOperation({
      operation: 'calculate_tariff_quote',
      outcome: 'ok',
      durationMs: 4.5,
    });
    recordRevenueReconciliation({
      outcome: 'completed',
      durationMs: 32.1,
      findingCounts: { incorrect_tariff_charge: 1, unbilled_consumption: 0 },
    });
    recordRevenueReconciliation({
      outcome: 'failed',
      durationMs: 5.0,
    });
    recordServiceOperation({
      operation: 'evaluate_service_request_intelligence',
      outcome: 'ok',
      durationMs: 9.2,
    });
    recordServiceAssurancePass({
      outcome: 'completed',
      durationMs: 18.4,
      findingCounts: { missing_work_order: 1, duplicate_work_order: 0 },
    });
    recordServiceAssurancePass({
      outcome: 'failed',
      durationMs: 3.1,
    });
    recordServiceVerification({ decision: 'verified' });
    recordServiceVerification({ decision: 'sod_blocked' });
    recordGovernanceOperation({
      operation: 'approve_strategic_plan_version',
      outcome: 'ok',
      durationMs: 11.4,
    });
    recordGovernanceCalculation({
      sourceKind: 'm360_service',
      outcome: 'achieved',
      durationMs: 6.3,
    });
    recordGovernanceEvidenceVerification({
      verificationTier: 'internal_review',
      verificationStatus: 'reconciliation_exception_raised',
      findingCodes: ['missing_evidence', 'reported_vs_calculated_variance'],
    });
    recordGovernanceEvidenceVerification({
      verificationTier: 'management_review',
      verificationStatus: 'verified',
    });
    recordIndigentOperation({
      operation: 'submit_indigent_application',
      outcome: 'ok',
      durationMs: 8.7,
    });
    recordIndigentAssessment({
      outcome: 'manual_review_required',
      providerType: 'identity_simulated',
      verificationOutcome: 'provider_unavailable',
    });
    recordIndigentAssessment({ outcome: 'meets_criteria_for_review' });
    recordIndigentLifecycle({ event: 'application_decision', outcome: 'approved' });
    recordIndigentLifecycle({ event: 'appeal_decision', outcome: 'overturned' });
    recordIndigentBenefit({ event: 'allocation_authorised', outcome: 'active' });
    recordIndigentBenefit({ event: 'debt_relief_verified', outcome: 'verified_applied' });

    const promText = await handle.renderPrometheusMetrics();
    expect(promText).toContain('m360_graphql_operations_total');
    expect(promText).toContain('operation_name="ConfigItems"');
    expect(promText).toContain('m360_graphql_operation_duration_ms');
    expect(promText).toContain('m360_outbox_events_relayed_total');
    expect(promText).toContain('m360_worker_jobs_total');
    expect(promText).toContain('m360_queue_jobs_current');
    expect(promText).toContain('m360_external_api_requests_total');
    expect(promText).toContain('m360_ingestion_records_imported_total');
    expect(promText).toContain('m360_ingestion_records_rejected_total');
    expect(promText).toContain('m360_worker_memory_rss_bytes');
    expect(promText).toContain('m360_connect_sync_total');
    expect(promText).toContain('m360_connect_records_received_total');
    expect(promText).toContain('m360_connect_records_rejected_total');
    expect(promText).toContain('m360_connect_health_checks_total');
    expect(promText).toContain('m360_connect_webhook_events_total');
    expect(promText).toContain('m360_connect_reconciliation_runs_total');
    expect(promText).toContain('m360_connect_reconciliation_duration_ms');
    expect(promText).toContain('m360_connect_reconciliation_outcomes_total');
    expect(promText).toContain('m360_connect_rule_evaluations_total');
    expect(promText).toContain('m360_connect_rule_evaluation_duration_ms');
    expect(promText).toContain('m360_connect_exceptions_total');
    expect(promText).toContain('m360_connect_workflow_transitions_total');
    expect(promText).toContain('m360_connect_sla_evaluations_total');
    expect(promText).toContain('m360_connect_sla_breaches_total');
    expect(promText).toContain('m360_connect_escalations_total');
    expect(promText).toContain('m360_data_freshness_lag_seconds');
    expect(promText).toContain('m360_research_reports_generated_total');
    expect(promText).toContain('m360_research_report_duration_ms');
    expect(promText).toContain('m360_revenue_operations_total');
    expect(promText).toContain('m360_revenue_operation_duration_ms');
    expect(promText).toContain('m360_revenue_reconciliation_runs_total');
    expect(promText).toContain('m360_revenue_reconciliation_duration_ms');
    expect(promText).toContain('m360_revenue_discrepancies_total');
    expect(promText).toContain('m360_service_operations_total');
    expect(promText).toContain('m360_service_operation_duration_ms');
    expect(promText).toContain('m360_service_assurance_runs_total');
    expect(promText).toContain('m360_service_assurance_duration_ms');
    expect(promText).toContain('m360_service_reconciliation_findings_total');
    expect(promText).toContain('m360_service_verifications_total');
    expect(promText).toContain('m360_governance_operations_total');
    expect(promText).toContain('m360_governance_operation_duration_ms');
    expect(promText).toContain('m360_governance_calculations_total');
    expect(promText).toContain('m360_governance_calculation_duration_ms');
    expect(promText).toContain('m360_governance_evidence_verifications_total');
    expect(promText).toContain('m360_governance_verification_findings_total');
    expect(promText).toContain('m360_indigent_operations_total');
    expect(promText).toContain('m360_indigent_operation_duration_ms');
    expect(promText).toContain('m360_indigent_assessments_total');
    expect(promText).toContain('m360_indigent_verifications_total');
    expect(promText).toContain('m360_indigent_lifecycle_events_total');
    expect(promText).toContain('m360_indigent_benefit_events_total');
  });

  it('propagates active traceId and spanId across async spans and records span exceptions', async () => {
    initTelemetry({
      serviceName: 'm360-worker-test',
      environment: 'test',
      enableAutoInstrumentation: false,
    });

    const captured = await withSpan('m360-test', 'test.operation', { 'm360.test': true }, async () => {
      await Promise.resolve();
      return getActiveTraceLogContext();
    });

    expect(captured['traceId']).toMatch(/^[0-9a-f]{32}$/);
    expect(captured['spanId']).toMatch(/^[0-9a-f]{16}$/);
    // Outside span, active context is cleared
    expect(getActiveTraceLogContext()).toEqual({});

    await expect(
      withSpan('m360-test', 'test.failure', {}, async () => {
        await Promise.resolve();
        throw new Error('simulated span failure');
      }),
    ).rejects.toThrow('simulated span failure');
  });
});
