import { z } from 'zod';

/**
 * BullMQ queue names. One queue per workload class so workers scale independently
 * (docs/ARCHITECTURE.md §6). Queues are added when a module needs them, not before.
 */
export const QueueName = {
  Platform: 'platform',
  DomainEvents: 'domain-events',
  Notifications: 'notifications',
  Ingest: 'ingest',
  ConnectExecution: 'connect-execution',
  ConnectSilverTransform: 'connect-silver-transform',
  ConnectReconciliation: 'connect-reconciliation',
  ConnectRulesEvaluation: 'connect-rules-evaluation',
  ConnectSlaMonitoring: 'connect-sla-monitoring',
  RevenueReconciliation: 'revenue-reconciliation',
  ServiceAssurance: 'service-assurance',
  GovernanceCalculation: 'governance-calculation',
  Transform: 'transform',
  Analytics: 'analytics',
  Reports: 'reports',
} as const;
export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export const ConnectJob = {
  /** Executes a tenant-scoped M360 Connect connector sync (REST, GraphQL, Excel, SFTP, simulated CRM/FSM, replay). */
  ExecuteSync: 'connect.execute_sync',
  /** Transforms landed Bronze connector payloads into validated Silver canonical records + DQ report (Phase 3 Sprint 2). */
  TransformBronzeToSilver: 'connect.transform_bronze_to_silver',
  /** Executes a tenant-scoped cross-system reconciliation run (Phase 3 Sprint 3). */
  RunReconciliation: 'connect.run_reconciliation',
  /** Evaluates active declarative business rules and generates deduplicated exceptions (Phase 3 Sprint 4). */
  EvaluateRules: 'connect.evaluate_rules',
  /** Evaluates SLA clocks (3 categories), emits approaching/breach alerts, and runs escalations (Phase 3 Sprint 5). */
  EvaluateSlaClocks: 'connect.evaluate_sla_clocks',
} as const;
export type ConnectJob = (typeof ConnectJob)[keyof typeof ConnectJob];

export const RevenueJob = {
  /** Executes a tenant-scoped M360 Revenue transactional reconciliation for a billing period (Phase 4A Sprint 2). */
  RunReconciliation: 'revenue.run_reconciliation',
} as const;
export type RevenueJob = (typeof RevenueJob)[keyof typeof RevenueJob];

export const ServiceJob = {
  /** Executes a tenant-scoped M360 Service SLA, escalation, work-order recon & backlog snapshot pass (Phase 4B Sprint 5). */
  RunAssurancePass: 'service.run_assurance_pass',
} as const;
export type ServiceJob = (typeof ServiceJob)[keyof typeof ServiceJob];

export const GovernanceJob = {
  /** Executes a tenant-scoped M360 Governance declarative indicator calculation run (Phase 5 Sprint 3). */
  RunCalculation: 'governance.run_calculation',
} as const;
export type GovernanceJob = (typeof GovernanceJob)[keyof typeof GovernanceJob];

/**
 * Versioned Municipal360 operational assurance & integration domain events (Phase 3 §21).
 * Published atomically via `tenant.outbox_event` with tenant scope, correlationId, and UTC timestamp.
 */
export enum DomainEvent {
  INTEGRATION_SYNC_REQUESTED = 'integration.sync_requested',
  INTEGRATION_STARTED = 'integration.started',
  INTEGRATION_COMPLETED = 'integration.completed',
  INTEGRATION_FAILED = 'integration.failed',
  INTEGRATION_RECOVERED = 'integration.recovered',

  DATA_INGESTED = 'data.ingested',
  DATA_VALIDATION_FAILED = 'data.validation.failed',
  CANONICAL_RECORD_UPDATED = 'canonical.record.updated',

  RECONCILIATION_REQUESTED = 'reconciliation.requested',
  RECONCILIATION_STARTED = 'reconciliation.started',
  RECONCILIATION_COMPLETED = 'reconciliation.completed',

  RULES_EVALUATION_REQUESTED = 'rules.evaluation_requested',
  RULE_TRIGGERED = 'rule.triggered',
  EXCEPTION_DETECTED = 'exception.detected',
  EXCEPTION_ASSIGNED = 'exception.assigned',
  EXCEPTION_RESOLVED = 'exception.resolved',
  EXCEPTION_VERIFIED = 'exception.verified',

  SLA_EVALUATION_REQUESTED = 'sla.evaluation_requested',
  SLA_APPROACHING = 'sla.approaching',
  SLA_BREACHED = 'sla.breached',
  WORKFLOW_TRANSITIONED = 'workflow.transitioned',
  ESCALATION_TRIGGERED = 'escalation.triggered',

  REVENUE_RECONCILIATION_REQUESTED = 'revenue.reconciliation_requested',
  REVENUE_RECONCILIATION_COMPLETED = 'revenue.reconciliation_completed',

  SERVICE_ASSURANCE_REQUESTED = 'service.assurance_requested',
  SERVICE_ASSURANCE_COMPLETED = 'service.assurance_completed',
  SERVICE_BACKLOG_CAPTURED = 'service.backlog_captured',

  GOVERNANCE_CALCULATION_REQUESTED = 'governance.calculation_requested',
  GOVERNANCE_CALCULATION_COMPLETED = 'governance.calculation_completed',
  GOVERNANCE_EVIDENCE_REGISTERED = 'governance.evidence_registered',
  GOVERNANCE_EVIDENCE_VERIFIED = 'governance.evidence_verified',
  GOVERNANCE_RECONCILIATION_EXCEPTION_RAISED = 'governance.reconciliation_exception_raised',
  GOVERNANCE_REPORT_SNAPSHOT_LOCKED = 'governance.report_snapshot_locked',
}

export const PlatformJob = {
  /** Proves the API → Valkey → worker path. No tenant data. */
  Heartbeat: 'platform.heartbeat',
} as const;
export type PlatformJob = (typeof PlatformJob)[keyof typeof PlatformJob];

export const DomainEventJob = {
  /** Relayed from `tenant.outbox_event` via the outbox relay (ADR-0017). */
  OutboxEvent: 'domain.outbox_event',
} as const;
export type DomainEventJob = (typeof DomainEventJob)[keyof typeof DomainEventJob];

export const NotificationJob = {
  /** Dispatches an email/in-app notification via worker notification adapters. */
  Dispatch: 'notification.dispatch',
} as const;
export type NotificationJob = (typeof NotificationJob)[keyof typeof NotificationJob];

export const IngestJob = {
  /** Polls National Treasury Municipal Finance API `/model` endpoints for updates & schema drift. */
  PublicMfaSyncModels: 'public.mfa.sync_models',
  /** Extracts one cube × financial year (× optional municipality) to immutable S3 Bronze gzip pages. */
  PublicMfaExtractCube: 'public.mfa.extract_cube',
  /** Orchestrates throttled backfill across P1 v2 cubes and 257 municipalities. */
  PublicMfaBackfill: 'public.mfa.backfill',
  /** Discovers datasets, metadata versions, and financial periods for a registered DataSource. */
  DataSourceSyncMetadata: 'research.data_source.sync_metadata',
  /** Runs a checkpointed, cancellable Research IngestionJob (paginated JSON or bulk CSV). */
  DataSourceRunImportJob: 'research.data_source.run_import_job',
  /** Runs scheduled or on-demand incremental delta detection across enabled cubes & enqueues changed slices. */
  DataSourceIncrementalSync: 'research.data_source.incremental_sync',
  /** Streams an MD5-verified bulk CSV archive filtered strictly to target municipalities & financial years. */
  DataSourceBulkArchiveImport: 'research.data_source.bulk_archive_import',
  /** Synchronises public procurement releases from the National Treasury OCDS API (Phase 2 Sprint 4). */
  ProcurementSyncOcds: 'research.procurement.sync_ocds',
  /** Extracts page-referenced text from an authorised public ResearchDocument in S3 (Phase 2 Sprint 5). */
  ResearchExtractDocument: 'research.document.extract',
} as const;
export type IngestJob = (typeof IngestJob)[keyof typeof IngestJob];

export const TransformJob = {
  /** Streams Bronze gzip pages into staging via PostgreSQL COPY and merges into Silver `reference.mfa_fact`. */
  PublicMfaLoadBatch: 'public.mfa.load_batch',
} as const;
export type TransformJob = (typeof TransformJob)[keyof typeof TransformJob];

export const AnalyticsJob = {
  /** Computes Gold versioned M360 Research indicators in set-based SQL. */
  ResearchComputeIndicators: 'research.compute_indicators',
  /** Reconciles Gold metro totals against published Municipal Money / National Treasury aggregates. */
  ResearchReconcileMetros: 'research.reconcile_metros',
  /** Refreshes Gold PostgreSQL materialized views in `reference_views` via SECURITY DEFINER RPC. */
  ResearchRefreshViews: 'research.refresh_views',
  /** Computes peer-group distribution benchmarks (raw, per-capita, per-household; Phase 2 Sprint 4). */
  ResearchComputeBenchmarks: 'research.compute_benchmarks',
} as const;
export type AnalyticsJob = (typeof AnalyticsJob)[keyof typeof AnalyticsJob];

export const ReportsJob = {
  /** Builds an async CSV/XLSX export with attribution & formula escaping into tenant S3 storage. */
  ExportBuild: 'export.build',
} as const;
export type ReportsJob = (typeof ReportsJob)[keyof typeof ReportsJob];

/**
 * Every job carries the same envelope. Workers reject jobs whose envelope does not parse.
 *
 * - `idempotencyKey` is also used as the BullMQ job id, so enqueueing the same logical job twice is a no-op,
 *   and consumers record it so redelivery (at-least-once) has no second effect.
 * - `tenantId` is null only for platform jobs that never read or write tenant data.
 * - `correlationId` links the job to the request or parent job in logs and traces.
 */
export const jobEnvelopeSchema = <T extends z.ZodType>(payload: T) =>
  z.object({
    idempotencyKey: z.string().min(8).max(200),
    correlationId: z.string().min(8).max(100),
    tenantId: z.uuid().nullable(),
    requestedAt: z.iso.datetime({ offset: true }),
    payload,
  });

export type JobEnvelope<T> = {
  idempotencyKey: string;
  correlationId: string;
  tenantId: string | null;
  requestedAt: string;
  payload: T;
};

export const heartbeatPayloadSchema = z.object({ source: z.string().max(50) });
export type HeartbeatPayload = z.infer<typeof heartbeatPayloadSchema>;
export const heartbeatEnvelopeSchema = jobEnvelopeSchema(heartbeatPayloadSchema);

export const domainEventPayloadSchema = z.object({
  eventId: z.uuid(),
  topic: z.string().min(1).max(120),
  data: z.record(z.string(), z.unknown()),
});
export type DomainEventPayload = z.infer<typeof domainEventPayloadSchema>;
export const domainEventEnvelopeSchema = jobEnvelopeSchema(domainEventPayloadSchema).extend({
  // Domain events from tenant outbox MUST always carry a non-null tenant UUID.
  tenantId: z.uuid(),
});
export type DomainEventEnvelope = z.infer<typeof domainEventEnvelopeSchema>;

export const notificationDispatchPayloadSchema = z.object({
  notificationId: z.uuid(),
  channel: z.enum(['in_app', 'email']),
  category: z.string().min(1).max(80),
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(10_000),
  /** Optional SMTP recipient address (never logged by workers or telemetry). */
  recipientEmail: z.email().optional(),
});
export type NotificationDispatchPayload = z.infer<typeof notificationDispatchPayloadSchema>;
export const notificationDispatchEnvelopeSchema = jobEnvelopeSchema(notificationDispatchPayloadSchema).extend(
  {
    tenantId: z.uuid(),
  },
);
export type NotificationDispatchEnvelope = z.infer<typeof notificationDispatchEnvelopeSchema>;

export const publicMfaSyncModelsPayloadSchema = z.object({
  cubes: z.array(z.string().min(1).max(60)).optional(),
  syncMunicipalities: z.boolean().default(true),
});
export type PublicMfaSyncModelsPayload = z.infer<typeof publicMfaSyncModelsPayloadSchema>;
export const publicMfaSyncModelsEnvelopeSchema = jobEnvelopeSchema(publicMfaSyncModelsPayloadSchema).extend({
  tenantId: z.null(),
});
export type PublicMfaSyncModelsEnvelope = z.infer<typeof publicMfaSyncModelsEnvelopeSchema>;

export const publicMfaExtractCubePayloadSchema = z.object({
  cube: z.string().min(1).max(60),
  financialYearEnd: z.number().int().min(2009).max(2100).optional(),
  demarcationCode: z.string().min(2).max(10).optional(),
  forceRefresh: z.boolean().default(false),
});
export type PublicMfaExtractCubePayload = z.infer<typeof publicMfaExtractCubePayloadSchema>;
export const publicMfaExtractCubeEnvelopeSchema = jobEnvelopeSchema(publicMfaExtractCubePayloadSchema).extend(
  {
    tenantId: z.null(),
  },
);
export type PublicMfaExtractCubeEnvelope = z.infer<typeof publicMfaExtractCubeEnvelopeSchema>;

export const publicMfaBackfillPayloadSchema = z.object({
  cubes: z.array(z.string().min(1).max(60)).min(1),
  financialYears: z.array(z.number().int().min(2009).max(2100)).min(1),
  demarcationCodes: z.array(z.string().min(2).max(10)).optional(),
});
export type PublicMfaBackfillPayload = z.infer<typeof publicMfaBackfillPayloadSchema>;
export const publicMfaBackfillEnvelopeSchema = jobEnvelopeSchema(publicMfaBackfillPayloadSchema).extend({
  tenantId: z.null(),
});
export type PublicMfaBackfillEnvelope = z.infer<typeof publicMfaBackfillEnvelopeSchema>;

export const publicMfaLoadBatchPayloadSchema = z.object({
  batchId: z.uuid(),
});
export type PublicMfaLoadBatchPayload = z.infer<typeof publicMfaLoadBatchPayloadSchema>;
export const publicMfaLoadBatchEnvelopeSchema = jobEnvelopeSchema(publicMfaLoadBatchPayloadSchema).extend({
  tenantId: z.null(),
});
export type PublicMfaLoadBatchEnvelope = z.infer<typeof publicMfaLoadBatchEnvelopeSchema>;

export const researchComputeIndicatorsPayloadSchema = z.object({
  demarcationCodes: z.array(z.string().min(2).max(10)).optional(),
  financialYears: z.array(z.number().int().min(2009).max(2100)).optional(),
});
export type ResearchComputeIndicatorsPayload = z.infer<typeof researchComputeIndicatorsPayloadSchema>;
export const researchComputeIndicatorsEnvelopeSchema = jobEnvelopeSchema(
  researchComputeIndicatorsPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type ResearchComputeIndicatorsEnvelope = z.infer<typeof researchComputeIndicatorsEnvelopeSchema>;

export const researchReconcileMetrosPayloadSchema = z.object({
  financialYearEnd: z.number().int().min(2020).max(2100),
  toleranceRand: z.number().min(0).default(1),
});
export type ResearchReconcileMetrosPayload = z.infer<typeof researchReconcileMetrosPayloadSchema>;
export const researchReconcileMetrosEnvelopeSchema = jobEnvelopeSchema(
  researchReconcileMetrosPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type ResearchReconcileMetrosEnvelope = z.infer<typeof researchReconcileMetrosEnvelopeSchema>;

export const researchRefreshViewsPayloadSchema = z.object({
  concurrently: z.boolean().default(true),
});
export type ResearchRefreshViewsPayload = z.infer<typeof researchRefreshViewsPayloadSchema>;
export const researchRefreshViewsEnvelopeSchema = jobEnvelopeSchema(researchRefreshViewsPayloadSchema).extend(
  {
    tenantId: z.null(),
  },
);
export type ResearchRefreshViewsEnvelope = z.infer<typeof researchRefreshViewsEnvelopeSchema>;

export const exportBuildPayloadSchema = z.object({
  exportJobId: z.uuid(),
});
export type ExportBuildPayload = z.infer<typeof exportBuildPayloadSchema>;
export const exportBuildEnvelopeSchema = jobEnvelopeSchema(exportBuildPayloadSchema).extend({
  tenantId: z.uuid(),
});
export type ExportBuildEnvelope = z.infer<typeof exportBuildEnvelopeSchema>;

export const dataSourceSyncMetadataPayloadSchema = z.object({
  dataSourceCode: z.string().min(2).max(80),
  datasetCodes: z.array(z.string().min(1).max(80)).optional(),
  discoverPeriods: z.boolean().default(true),
  syncMunicipalities: z.boolean().default(true),
});
export type DataSourceSyncMetadataPayload = z.infer<typeof dataSourceSyncMetadataPayloadSchema>;
export const dataSourceSyncMetadataEnvelopeSchema = jobEnvelopeSchema(
  dataSourceSyncMetadataPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type DataSourceSyncMetadataEnvelope = z.infer<typeof dataSourceSyncMetadataEnvelopeSchema>;

export const dataSourceRunImportJobPayloadSchema = z.object({
  ingestionJobId: z.uuid(),
});
export type DataSourceRunImportJobPayload = z.infer<typeof dataSourceRunImportJobPayloadSchema>;
export const dataSourceRunImportJobEnvelopeSchema = jobEnvelopeSchema(
  dataSourceRunImportJobPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type DataSourceRunImportJobEnvelope = z.infer<typeof dataSourceRunImportJobEnvelopeSchema>;

export const dataSourceIncrementalSyncPayloadSchema = z.object({
  dataSourceCode: z.string().min(2).max(80),
  demarcationCodes: z.array(z.string().min(2).max(10)).optional(),
  financialYears: z.array(z.number().int().min(2020).max(2100)).optional(),
});
export type DataSourceIncrementalSyncPayload = z.infer<typeof dataSourceIncrementalSyncPayloadSchema>;
export const dataSourceIncrementalSyncEnvelopeSchema = jobEnvelopeSchema(
  dataSourceIncrementalSyncPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type DataSourceIncrementalSyncEnvelope = z.infer<typeof dataSourceIncrementalSyncEnvelopeSchema>;

export const dataSourceBulkArchiveImportPayloadSchema = z.object({
  dataSourceCode: z.string().min(2).max(80),
  datasetCode: z.string().min(2).max(80),
  archiveUrl: z.url(),
  expectedMd5: z
    .string()
    .regex(/^[0-9a-f]{32}$/i)
    .optional(),
  demarcationCodes: z.array(z.string().min(2).max(10)).min(1).max(20),
  financialYears: z.array(z.number().int().min(2020).max(2100)).min(1).max(10),
  requestedBy: z.string().min(1).max(120).default('scheduler'),
});
export type DataSourceBulkArchiveImportPayload = z.infer<typeof dataSourceBulkArchiveImportPayloadSchema>;
export const dataSourceBulkArchiveImportEnvelopeSchema = jobEnvelopeSchema(
  dataSourceBulkArchiveImportPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type DataSourceBulkArchiveImportEnvelope = z.infer<typeof dataSourceBulkArchiveImportEnvelopeSchema>;

export const procurementSyncOcdsPayloadSchema = z.object({
  dataSourceCode: z.string().min(2).max(80).default('nt_procurement_ocds'),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pageSize: z.number().int().min(1).max(100).default(50),
  maxPages: z.number().int().min(1).max(20).default(5),
});
export type ProcurementSyncOcdsPayload = z.infer<typeof procurementSyncOcdsPayloadSchema>;
export const procurementSyncOcdsEnvelopeSchema = jobEnvelopeSchema(procurementSyncOcdsPayloadSchema).extend({
  tenantId: z.null(),
});
export type ProcurementSyncOcdsEnvelope = z.infer<typeof procurementSyncOcdsEnvelopeSchema>;

export const researchComputeBenchmarksPayloadSchema = z.object({
  financialYears: z.array(z.number().int().min(2020).max(2100)).optional(),
  peerGroupCodes: z.array(z.string().min(1).max(10)).optional(),
  demographicYear: z.number().int().min(2011).max(2100).default(2022),
});
export type ResearchComputeBenchmarksPayload = z.infer<typeof researchComputeBenchmarksPayloadSchema>;
export const researchComputeBenchmarksEnvelopeSchema = jobEnvelopeSchema(
  researchComputeBenchmarksPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type ResearchComputeBenchmarksEnvelope = z.infer<typeof researchComputeBenchmarksEnvelopeSchema>;

export const researchExtractDocumentPayloadSchema = z.object({
  documentId: z.uuid(),
});
export type ResearchExtractDocumentPayload = z.infer<typeof researchExtractDocumentPayloadSchema>;
export const researchExtractDocumentEnvelopeSchema = jobEnvelopeSchema(
  researchExtractDocumentPayloadSchema,
).extend({
  tenantId: z.null(),
});
export type ResearchExtractDocumentEnvelope = z.infer<typeof researchExtractDocumentEnvelopeSchema>;

export const connectExecuteSyncPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  connectorId: z.uuid(),
  executionId: z.uuid(),
  syncMode: z.enum(['incremental', 'full']).default('incremental'),
});
export type ConnectExecuteSyncPayload = z.infer<typeof connectExecuteSyncPayloadSchema>;
export const connectExecuteSyncEnvelopeSchema = jobEnvelopeSchema(connectExecuteSyncPayloadSchema).extend({
  // M360 Connect jobs ALWAYS run inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type ConnectExecuteSyncEnvelope = z.infer<typeof connectExecuteSyncEnvelopeSchema>;

export const connectSilverTransformPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  connectorId: z.uuid(),
  syncExecutionId: z.uuid(),
  integrationEventId: z.uuid().optional(),
  mappingVersionId: z.uuid().optional(),
  schemaVersionId: z.uuid().optional(),
  isSynthetic: z.boolean().optional(),
});
export type ConnectSilverTransformPayload = z.infer<typeof connectSilverTransformPayloadSchema>;
export const connectSilverTransformEnvelopeSchema = jobEnvelopeSchema(
  connectSilverTransformPayloadSchema,
).extend({
  // Bronze-to-Silver transforms ALWAYS run inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type ConnectSilverTransformEnvelope = z.infer<typeof connectSilverTransformEnvelopeSchema>;

export const connectRunReconciliationPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  reconciliationDefinitionId: z.uuid(),
  reconciliationRunId: z.uuid(),
  windowStartIso: z.iso.datetime({ offset: true }).optional(),
  windowEndIso: z.iso.datetime({ offset: true }).optional(),
  overrideDestinationSyncComplete: z.boolean().optional(),
});
export type ConnectRunReconciliationPayload = z.infer<typeof connectRunReconciliationPayloadSchema>;
export const connectRunReconciliationEnvelopeSchema = jobEnvelopeSchema(
  connectRunReconciliationPayloadSchema,
).extend({
  // Reconciliation runs ALWAYS execute inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type ConnectRunReconciliationEnvelope = z.infer<typeof connectRunReconciliationEnvelopeSchema>;

export const connectEvaluateRulesPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  reconciliationRunId: z.uuid().optional(),
  businessRuleId: z.uuid().optional(),
  triggeredBy: z.string().min(1).max(255).default('system:rules-worker'),
  evaluationTimeIso: z.iso.datetime({ offset: true }).optional(),
});
export type ConnectEvaluateRulesPayload = z.infer<typeof connectEvaluateRulesPayloadSchema>;
export const connectEvaluateRulesEnvelopeSchema = jobEnvelopeSchema(connectEvaluateRulesPayloadSchema).extend(
  {
    // Rules evaluation ALWAYS executes inside an explicit active municipal tenant (AGENTS.md C2).
    tenantId: z.uuid(),
  },
);
export type ConnectEvaluateRulesEnvelope = z.infer<typeof connectEvaluateRulesEnvelopeSchema>;

export const connectEvaluateSlaClocksPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  slaCategory: z.enum(['integration_processing', 'exception_resolution', 'service_delivery']).optional(),
  triggeredBy: z.string().min(1).max(255).default('system:sla-worker'),
  evaluationTimeIso: z.iso.datetime({ offset: true }).optional(),
});
export type ConnectEvaluateSlaClocksPayload = z.infer<typeof connectEvaluateSlaClocksPayloadSchema>;
export const connectEvaluateSlaClocksEnvelopeSchema = jobEnvelopeSchema(
  connectEvaluateSlaClocksPayloadSchema,
).extend({
  // SLA monitoring ALWAYS executes inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type ConnectEvaluateSlaClocksEnvelope = z.infer<typeof connectEvaluateSlaClocksEnvelopeSchema>;

export const revenueRunReconciliationPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  periodCode: z.string().regex(/^\d{4}-\d{2}$/),
  prolongedEstimateThreshold: z.number().int().min(1).max(36).optional(),
  tariffVarianceToleranceZar: z
    .string()
    .regex(/^\d+(?:\.\d{1,2})?$/)
    .optional(),
  triggeredBy: z.string().min(1).max(255).default('system:revenue-worker'),
});
export type RevenueRunReconciliationPayload = z.infer<typeof revenueRunReconciliationPayloadSchema>;
export const revenueRunReconciliationEnvelopeSchema = jobEnvelopeSchema(
  revenueRunReconciliationPayloadSchema,
).extend({
  // Revenue reconciliation ALWAYS executes inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type RevenueRunReconciliationEnvelope = z.infer<typeof revenueRunReconciliationEnvelopeSchema>;

export const serviceRunAssurancePayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  asOfIso: z.iso.datetime({ offset: true }).optional(),
  captureBacklogSnapshot: z.boolean().default(true),
  evaluateSlasAndEscalations: z.boolean().default(true),
  syncGracePeriodMinutes: z.number().int().min(0).max(1440).default(60),
  triggeredBy: z.string().min(1).max(255).default('system:service-worker'),
});
export type ServiceRunAssurancePayload = z.infer<typeof serviceRunAssurancePayloadSchema>;
export const serviceRunAssuranceEnvelopeSchema = jobEnvelopeSchema(serviceRunAssurancePayloadSchema).extend({
  // M360 Service assurance jobs ALWAYS execute inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type ServiceRunAssuranceEnvelope = z.infer<typeof serviceRunAssuranceEnvelopeSchema>;

export const governanceRunCalculationPayloadSchema = z.object({
  eventVersion: z.literal(1).default(1),
  performancePlanVersionId: z.uuid(),
  indicatorVersionId: z.uuid(),
  calculationMethodologyId: z.uuid().optional(),
  reportingPeriodCode: z.string().min(2).max(24),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  triggeredBy: z.string().min(1).max(255).default('system:governance-worker'),
  isDemonstrationResult: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type GovernanceRunCalculationPayload = z.infer<typeof governanceRunCalculationPayloadSchema>;
export const governanceRunCalculationEnvelopeSchema = jobEnvelopeSchema(
  governanceRunCalculationPayloadSchema,
).extend({
  // M360 Governance indicator calculations ALWAYS execute inside an explicit active municipal tenant (AGENTS.md C2).
  tenantId: z.uuid(),
});
export type GovernanceRunCalculationEnvelope = z.infer<typeof governanceRunCalculationEnvelopeSchema>;
