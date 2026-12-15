# GraphQL API Design

**Version:** 0.6 (Phase 4A Sprint 1) · **Decision:** [ADR-0014](adr/0014-graphql-first-api.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md), [ADR-0024](adr/0024-phase4-revenue-service-indigent-architecture.md) · Implementation: `apps/api` · Live contract: [`apps/api/schema.gql`](../apps/api/schema.gql)

## 1. Principles

1. **Code-first.** Types are TypeScript classes with `@nestjs/graphql` decorators. The printed schema is committed, and CI fails if it drifts from the code (`pnpm --filter @m360/api schema:print`).
2. **Explicit contracts.** Prisma models are never exposed. Each GraphQL type is mapped from a domain or persistence object in the application service.
3. **Thin resolvers.** A resolver authorises, maps arguments, calls one application service method and returns its result. No business logic and no Prisma calls in resolvers.
4. **Bounded everything.** Every list is a cursor connection with `first ≤ 100`. No unbounded lists exist in the schema.
5. **Tenant-safe by construction.** Tenant comes from the validated context, never from arguments ([MULTI_TENANCY §6](MULTI_TENANCY.md)).
6. **Honest data.** Values derived from public sources carry `SourceAttribution` (`url`, `retrievedAt`, `isRealTime: false`). Financial estimates are typed `EstimatedExposure` and are never mixed with confirmed amounts (AGENTS.md C5, C6).

## 2. Endpoint and transport

| Item | Value |
|---|---|
| Endpoint | `POST /graphql` (`GET` is disabled for operations with side effects; CSRF prevention on) |
| Auth | `Authorization: Bearer <OIDC access token>` (Sprint 1). Phase 0 exposes public reference queries only |
| Tenant selection | `x-m360-tenant: <tenant id>` header, validated against the token and control plane |
| Correlation | `x-correlation-id` (8–100 chars `[A-Za-z0-9._-]`), echoed in the response, otherwise generated |
| Subscriptions | `graphql-ws` over WebSocket at `/graphql` (from Phase 3), token and tenant in `connection_init` |
| Introspection | On outside production; off in production (clients use the committed schema) |
| Landing page / playground | Disabled |

## 3. Scalars

| Scalar | Wire format | Notes |
|---|---|---|
| `DateTime` | ISO-8601 UTC string | Display in Africa/Johannesburg on the client |
| `Decimal` | String, e.g. `"1234567.89"` | Up to 28 integer and 10 fractional digits. **Inputs must be strings**: a JSON number may already have lost precision. Implemented in `decimal.scalar.ts`, unit-tested |
| `BigInt` | String | 64-bit integers (row counts, fact ids) |
| `JSON` | JSON value | Opaque payloads only (for example a rule's declarative condition); never a substitute for typed fields |
| `GeoPointInput` / `GeoPoint` | `{ latitude, longitude }` (WGS 84) | Validated ranges; PostGIS conversion server-side |
| `GeoJSON` (Phase 3) | GeoJSON object | Map layers; geometry simplified server-side to a zoom-appropriate tolerance |

## 4. Pagination, filtering, sorting

```graphql
municipalities(first: Int! = 20, after: String, filter: MunicipalityFilter): MunicipalityConnection!

type MunicipalityConnection { edges: [MunicipalityEdge!]!  pageInfo: PageInfo! }
type PageInfo { hasNextPage: Boolean!  endCursor: String }
```

- **Keyset pagination**: cursors are opaque and encode the sort key, never an offset. They stay stable when rows are inserted and do not degrade with depth.
- `first` is validated `1..100`. `totalCount` is offered only where a cheap count exists (materialised aggregates).
- **Filtering** uses typed input objects with allow-listed fields (`MunicipalityFilter { category, provinceCode }`); no free-form filter strings.
- **Sorting** uses an enum per connection (`ExceptionCaseSort { DUE_AT_ASC, SEVERITY_DESC, ... }`), each backed by an index.

## 5. Protections

| Control | Setting | Where |
|---|---|---|
| Depth limit | 8 (counts through fragments; cycle-safe) | `depth-limit.rule.ts` (validation rule) |
| Complexity limit | 2 000; connection cost = 1 + children × `first` | `complexity.plugin.ts` (runs before execution) |
| Rate limit | 300 requests/minute per client (env `RATE_LIMIT_PER_MINUTE`), Valkey-backed once the API has more than one replica | `@nestjs/throttler` guard covering REST and GraphQL |
| Request size | JSON body ≤ 1 MB | Express body parser |
| Batching | Array batching disabled | Apollo default |
| Input validation | class-validator on every input and args class; unknown fields rejected | Global `ValidationPipe` |
| Errors | No stack traces; internal messages hidden in production | `formatGraphqlError` |
| N+1 queries | DataLoader per request for every relation field | Introduced with the first relation (Sprint 2) |

Verified by integration tests on 2026-12-12: depth 10 → `QUERY_TOO_DEEP` (HTTP 400), aliased 2 × 100-item query (cost 3 002) → `QUERY_TOO_COMPLEX` (HTTP 400, no resolver executed), `first: 101` → `BAD_USER_INPUT`, the fourth request within a limit of 3/min → `RATE_LIMITED`.

## 6. Errors

Errors follow the GraphQL spec (`errors[]` with `message`, `path`, `extensions`). `extensions.code` is one of:

| Code | Meaning | HTTP status |
|---|---|---|
| `BAD_USER_INPUT` | Invalid arguments, cursor, filter or syntax. `extensions.validation` lists field messages | 400 before execution, 200 during |
| `UNAUTHENTICATED` | Missing, invalid or expired token, or MFA not asserted | 200 (401 for transport-level failures) |
| `FORBIDDEN` | Authenticated but not allowed (tenant, module licence, CASL policy) | 200 |
| `NOT_FOUND` | Object does not exist **or is not visible** to the caller (no existence oracle) | 200 |
| `CONFLICT` | Optimistic concurrency version mismatch, illegal workflow transition, duplicate | 200 |
| `RATE_LIMITED` | Too many requests | 200 (429 at the edge) |
| `QUERY_TOO_DEEP` / `QUERY_TOO_COMPLEX` | Operation exceeds limits | 400 |
| `INTERNAL_SERVER_ERROR` | Unexpected failure; message hidden in production; correlation id in logs | 200/500 |

Clients branch on `extensions.code`, never on message text.

## 7. Schema outline (by phase)

**Implemented (Phase 0):** `platformInfo`, `municipalities`, `municipality(demarcationCode)`, `municipalityAt(location)`.

**Sprint 1–4 (core):**
```graphql
type Query {
  me: Principal!                                   # roles, scopes, tenants, licensed modules
  tenant: Tenant!                                  # current tenant (from context)
  configurationItems(domain: String!, first: Int!, after: String): ConfigItemConnection!
  configurationVersion(id: ID!): ConfigVersion
  auditEvents(filter: AuditFilter!, first: Int!, after: String): AuditEventConnection!
  geoAreas(kind: GeoAreaKind!, first: Int!, after: String): GeoAreaConnection!
}
type Mutation {
  submitConfigVersion(input: SubmitConfigVersionInput!): ConfigVersion!   # draft → in_review
  decideConfigVersion(input: DecideConfigVersionInput!): ConfigVersion!   # maker-checker; author cannot approve
}
```

**Phase 2 — M360 Research (Sprints 1–5 implemented — 57 protected operations):**
- *Profiles, Financial Intelligence & Infrastructure:* `researchMunicipalities`, `researchMunicipalityProfile`, `researchIndicatorDefinitions`, `researchIndicators`, `researchBudgetVsActual`, `researchAgedDebtors`, `researchAgedCreditors`, `researchTrends`, `researchDataQualityReport`, `researchPipelineStatus`, `researchFinancialPeriods`, `researchFinancialSummary`, `researchNationalOverview`, `researchRevenueExpenditureAnalysis`, `researchInfrastructureIntelligence`, `researchExports`, `requestResearchExport`, `refreshResearchViews`.
- *Data Source Registry, Metadata & Ingestion:* `researchDataSources`, `researchDataSource`, `registerDataSource`, `updateDataSource`, `updateDataSourceSchedule`, `researchDatasets`, `researchDatasetVersions`, `syncDataSourceMetadata`, `startResearchImport`, `cancelResearchImportJob`, `retryResearchImportJob`, `triggerPublicMfaSync`, `triggerIncrementalSync`, `researchImportJobs`, `researchRejectedRecords`, `triageRejectedRecord`, `researchIngestionMetrics`.
- *Benchmarking, MapLibre Spatial & OCDS Procurement / Suppliers (Sprint 4):* `researchBenchmarks`, `researchMunicipalityMapPoints`, `researchProcurementProcesses`, `researchProcurementProcess`, `researchSuppliers`, `researchSupplierProfile`, `triggerOcdsProcurementSync`, `triggerBenchmarkComputation`.
- *Research Documents, Page-Referenced Findings/Evidence, Technology Landscape & Internal Splitz Business Opportunities (Sprint 5):* `researchDocuments`, `registerResearchDocument`, `verifyResearchDocument`, `researchFindings`, `createResearchFinding`, `addResearchEvidence`, `verifyResearchEvidence`, `researchTechnologyLandscape`, `upsertTechnologySystem`, `upsertMunicipalTechInvestment`, and strictly `InternalOpportunity`-gated (`platform_admin` / `internal_bd` only) `businessOpportunities`, `createBusinessOpportunity`, `updateBusinessOpportunity`, `recordOpportunityAssessment`. Every public financial response includes `source: SourceAttribution!`, `periodicDataNotice`, and `disclaimer`.

**Phase 3 — M360 Connect (Sprints 1–5 implemented — 79 protected operations, gated by `@RequireTenant()`, `@RequireModule('connect')`, `@RequireFeature(...)`, and CASL `@CheckPolicies(...)`):**
```graphql
type Query {
  # Sprint 1: Source Systems, Connectors, Sync History & Health (7 queries)
  sourceSystems(category: SourceSystemCategory, operationalStatus: SourceSystemStatus, environment: SourceSystemEnvironment, search: String, first: Int! = 20, after: String): SourceSystemConnection!
  sourceSystem(id: ID!): SourceSystem
  connectors(sourceSystemId: ID, connectorType: ConnectorType, status: ConnectorStatus, first: Int! = 20, after: String): ConnectorConnection!
  connector(id: ID!): Connector
  integrationHealth(sourceSystemId: ID, department: String): IntegrationHealthOverview!
  syncExecutions(connectorId: ID, status: SyncExecutionStatus, triggerType: SyncTriggerType, first: Int! = 20, after: String): SyncExecutionConnection!
  integrationEvents(connectorId: ID, syncExecutionId: ID, processingStatus: IntegrationEventStatus, first: Int! = 20, after: String): IntegrationEventConnection!

  # Sprint 2: Schema Registry, Data Mapping, Canonical Silver & 8-Dimension Data Quality (11 queries)
  sourceSchemas(sourceSystemId: ID, status: SchemaVersionStatus, first: Int! = 20, after: String): SourceSchemaConnection!
  mappingDefinitions(sourceSystemId: ID, targetEntity: CanonicalEntityType, status: MappingVersionStatus, first: Int! = 20, after: String): MappingDefinitionConnection!
  mappingPreview(input: MappingPreviewInput!): MappingPreviewResult!
  canonicalServiceRequests(status: ServiceRequestStatus, serviceCategory: String, ward: String, first: Int! = 20, after: String): CanonicalServiceRequestConnection!
  canonicalWorkOrders(status: WorkOrderStatus, serviceRequestId: ID, first: Int! = 20, after: String): CanonicalWorkOrderConnection!
  canonicalAssetReferences(assetCategory: String, operationalStatus: AssetOperationalStatus, first: Int! = 20, after: String): CanonicalAssetReferenceConnection!
  canonicalServiceEvents(entityType: CanonicalEntityType, canonicalEntityId: ID, first: Int! = 20, after: String): CanonicalServiceEventConnection!
  validationRules(targetEntity: CanonicalEntityType, dimension: DataQualityDimension, isActive: Boolean, first: Int! = 20, after: String): ValidationRuleConnection!
  dataQualitySummary(targetEntity: CanonicalEntityType, connectorId: ID): DataQualitySummary!
  validationResults(syncExecutionId: ID, targetEntity: CanonicalEntityType, dimension: DataQualityDimension, classification: ValidationClassification, passed: Boolean, first: Int! = 20, after: String): ValidationResultConnection!
  rejectedRecords(status: TenantRejectedRecordStatus, classification: ValidationClassification, targetEntity: CanonicalEntityType, connectorId: ID, first: Int! = 20, after: String): RejectedRecordConnection!

  # Sprint 3: Reconciliation Engine (4 queries)
  reconciliationDefinitions(businessDomain: String, isActive: Boolean, first: Int! = 20, after: String): ReconciliationDefinitionConnection!
  reconciliationRuns(reconciliationDefinitionId: ID, status: ReconciliationRunStatus, first: Int! = 20, after: String): ReconciliationRunConnection!
  reconciliationResults(reconciliationRunId: ID, classification: ReconciliationClassification, sourceExternalRef: String, first: Int! = 20, after: String): ReconciliationResultConnection!
  matchingCandidates(reconciliationRunId: ID, status: MatchCandidateStatus, candidateType: MatchCandidateType, first: Int! = 20, after: String): MatchCandidateConnection!

  # Sprint 4: Business Rules Engine & Exception Management (7 queries)
  businessRules(category: ExceptionCategory, targetFactType: RuleFactType, isActive: Boolean, search: String, first: Int! = 20, after: String): BusinessRuleConnection!
  ruleVersions(businessRuleId: ID!): [RuleVersion!]!
  ruleSimulationResults(businessRuleId: ID, limit: Int! = 20): [RuleSimulation!]!
  exceptions(status: ExceptionStatus, severity: RuleSeverity, category: ExceptionCategory, assignedTo: String, department: String, search: String, first: Int! = 20, after: String): ExceptionConnection!
  exception(id: ID!): OperationalException
  exceptionHistory(exceptionId: ID!): [ExceptionStatusHistoryEntry!]!
  exceptionSummary(department: String): ExceptionSummary!

  # Sprint 5: Workflow Engine, 3-Category SLA Management & Escalations (6 queries)
  workflowDefinitions(entityType: WorkflowEntityType, isActive: Boolean, first: Int! = 20, after: String): WorkflowDefinitionConnection!
  workflowInstances(entityType: WorkflowEntityType, entityId: ID, status: WorkflowInstanceStatus, assignedTo: String, first: Int! = 20, after: String): WorkflowInstanceConnection!
  slaPolicies(category: SlaCategory, isActive: Boolean, first: Int! = 20, after: String): SLAPolicyConnection!
  slaClocks(slaCategory: SlaCategory, status: SlaClockStatus, first: Int! = 20, after: String): SLAClockConnection!
  slaBreaches(slaCategory: SlaCategory, first: Int! = 20, after: String): SLAClockConnection!
  escalationHistory(status: EscalationStatus, outageGroupKey: String, slaClockId: ID, first: Int! = 20, after: String): EscalationRecordConnection!

  # Sprint 6: Unified §25 Integration Control Tower & Connect Operational Reports (2 queries)
  integrationControlTower(filter: IntegrationControlTowerFilterInput): IntegrationControlTowerDashboard!
  connectReports(status: ExportJobStatus, first: Int! = 20, after: String): ConnectReportConnection!
}
type Mutation {
  # Sprint 1: Source Systems, Connectors & Synchronisation (9 mutations)
  registerSourceSystem(input: RegisterSourceSystemInput!): SourceSystem!
  updateSourceSystem(input: UpdateSourceSystemInput!): SourceSystem!
  registerConnector(input: RegisterConnectorInput!): Connector!
  updateConnectorConfiguration(input: UpdateConnectorConfigurationInput!): Connector!
  testConnector(connectorId: ID!): ConnectorTestResult!
  startSynchronization(input: StartSynchronizationInput!): SyncExecution!
  pauseSynchronization(connectorId: ID!): Connector!
  resumeSynchronization(connectorId: ID!): Connector!
  retrySynchronization(executionId: ID!): SyncExecution!

  # Sprint 2: Schema Evolution, Declarative Mapping, DQ Rules & Reprocessing (11 mutations)
  createSourceSchema(input: CreateSourceSchemaInput!): SourceSchema!
  createSchemaVersion(input: CreateSchemaVersionInput!): SchemaVersion!
  activateSchemaVersion(input: ActivateSchemaVersionInput!): SchemaVersion!
  createMappingDefinition(input: CreateMappingDefinitionInput!): MappingDefinition!
  createMappingVersion(input: CreateMappingVersionInput!): MappingVersion!
  testMapping(input: MappingPreviewInput!): MappingPreviewResult!
  activateMappingVersion(input: ActivateMappingVersionInput!): MappingVersion!
  createValidationRule(input: CreateValidationRuleInput!): ValidationRule!
  reprocessRejectedRecord(input: ReprocessRejectedRecordInput!): ReprocessRejectedRecordResult!
  dismissRejectedRecord(input: DismissRejectedRecordInput!): TenantRejectedRecord!
  runBronzeToSilverTransform(input: RunBronzeToSilverTransformInput!): BronzeToSilverRunResult!

  # Sprint 3: Reconciliation Definitions, Outbox Runs & Candidate Review (3 mutations)
  createReconciliationDefinition(input: CreateReconciliationDefinitionInput!): ReconciliationDefinition!
  runReconciliation(input: RunReconciliationInput!): ReconciliationRun!
  reviewMatchCandidate(input: ReviewMatchCandidateInput!): MatchCandidate!

  # Sprint 4: Declarative Business Rules & Exception Investigation Lifecycle (12 mutations)
  createBusinessRule(input: CreateBusinessRuleInput!): BusinessRule!
  simulateBusinessRule(input: SimulateBusinessRuleInput!): RuleSimulation!
  publishBusinessRule(input: PublishBusinessRuleInput!): RuleVersion!
  deactivateBusinessRule(input: DeactivateBusinessRuleInput!): BusinessRule!
  runBusinessRulesEvaluation(input: RunBusinessRulesEvaluationInput!): TriggerRulesEvaluationResult!
  assignException(input: AssignExceptionInput!): OperationalException!
  reassignException(input: AssignExceptionInput!): OperationalException!
  addInvestigationNote(input: AddInvestigationNoteInput!): OperationalException!
  resolveException(input: ResolveExceptionInput!): OperationalException!
  verifyException(input: VerifyExceptionInput!): OperationalException!
  reopenException(input: ReopenExceptionInput!): OperationalException!
  classifyFalsePositive(input: ClassifyFalsePositiveInput!): OperationalException!

  # Sprint 5: Version-Pinned Workflows, SLA Policies/Clocks & Escalations (9 mutations)
  createWorkflowDefinition(input: CreateWorkflowDefinitionInput!): WorkflowDefinition!
  startWorkflowInstance(input: StartWorkflowInstanceInput!): WorkflowInstance!
  executeWorkflowTransition(input: ExecuteWorkflowTransitionInput!): WorkflowInstance!
  configureSLAPolicy(input: ConfigureSlaPolicyInput!): SLAPolicy!
  pauseSlaClock(input: PauseSlaClockInput!): SLAClock!
  resumeSlaClock(input: ResumeSlaClockInput!): SLAClock!
  configureEscalationPolicy(input: ConfigureEscalationPolicyInput!): EscalationPolicy!
  runSlaMonitoringPass(input: RunSlaMonitoringInput): SlaMonitoringTriggerResult!
  acknowledgeEscalation(input: AcknowledgeEscalationInput!): EscalationRecord!

  # Sprint 6: Asynchronous OWASP-Safe Connect Operational Assurance Reports (1 mutation)
  requestConnectReport(input: RequestConnectReportInput!): ConnectReportJob!
}
```
*Phase 3 M360 Connect Complete (82 GraphQL operations across Sprints 1–6).* Real-time operational event streaming is delivered via the authenticated, tenant-scoped Server-Sent Events endpoint `GET /api/v1/connect/events/stream` ([REST_API](REST_API.md)), avoiding unauthenticated WebSocket upgrade surface area while honouring OIDC + MFA + `@RequireModule('connect')` + CASL policies on every connection.

### Phase 4A — M360 Revenue Assurance (Complete — Sprints 1–3, `@RequireModule('revenue')`)

All 31 operations enforce `@RequireTenant()`, `@RequireModule('revenue')`, granular `@RequireFeature` (`revenue.billing_reconciliation`, `revenue.meter_gap_detection`, `revenue.tariff_assurance`, `revenue.exposure_recovery`), and CASL `@CheckPolicies`:

```graphql
extend type Query {
  # Sprint 1: Master Data & Historical Tariffs (7 queries)
  revenueOverview: RevenueOverview!
  revenueCustomerAccounts(first: Int! = 20, after: String, search: String, status: CustomerAccountStatus, holderType: AccountHolderType, wardCode: String, includeUnmasked: Boolean = false): RevenueCustomerAccountConnection!
  revenueCustomerAccount(id: ID!, includeUnmasked: Boolean = false): RevenueCustomerAccount
  revenueProperties(first: Int! = 20, after: String, search: String, category: PropertyCategory, wardCode: String): RevenuePropertyReferenceConnection!
  revenueMeters(first: Int! = 20, after: String, search: String, serviceType: UtilityServiceType, meterKind: MeterKind, status: MeterStatus, unlinkedOnly: Boolean): RevenueMeterConnection!
  revenueTariffs(serviceType: UtilityServiceType, activeOnly: Boolean = true): [RevenueTariff!]!
  calculateRevenueTariffQuote(input: CalculateRevenueTariffQuoteInput!): RevenueTariffQuote!

  # Sprint 2: Transactional Billing, Metering, Consumption, Payments, Vending & Reconciliation (7 queries)
  revenueBillingPeriods: [RevenueBillingPeriodSummary!]!
  revenueMeterReadings(first: Int! = 20, after: String, periodCode: String, meterNumber: String, estimatedOnly: Boolean = false): RevenueMeterReadingConnection!
  revenueConsumptionRecords(first: Int! = 20, after: String, periodCode: String, basis: ConsumptionBasis): RevenueConsumptionRecordConnection!
  revenueBillingRecords(first: Int! = 20, after: String, periodCode: String, serviceType: UtilityServiceType, chargeType: BillingChargeType, search: String): RevenueBillingRecordConnection!
  revenuePayments(first: Int! = 20, after: String, periodCode: String, allocationStatus: PaymentAllocationStatus, channel: PaymentChannel, unallocatedOnly: Boolean = false): RevenuePaymentConnection!
  revenueVendingTransactions(first: Int! = 20, after: String, periodCode: String, meterNumber: String): RevenueVendingTransactionConnection!
  revenueReconciliationSummary(periodCode: String!, prolongedEstimateThreshold: Int, tariffVarianceToleranceZar: String): RevenueReconciliationReport!

  # Sprint 3: Revenue Control Tower, Deduplicated Exposures, SoD Verified Recoveries & Reports (5 queries)
  revenueControlTower(periodCode: String): RevenueControlTower!
  revenueAssessments(first: Int! = 20, after: String, periodCode: String): RevenueAssessmentConnection!
  revenueExposures(first: Int! = 20, after: String, periodCode: String, stage: FinancialExposureStage, category: String, primaryOnly: Boolean = false, search: String): RevenueFinancialExposureConnection!
  revenueRecoveries(first: Int! = 20, after: String, periodCode: String, status: RevenueRecoveryStatus): RevenueRecoveryConnection!
  revenueReports(first: Int! = 20, after: String, status: ExportJobStatus): RevenueReportJobConnection!
}

extend type Mutation {
  # Sprint 1: Master Data & Tariffs (5 mutations)
  upsertRevenueCustomerAccount(input: UpsertRevenueCustomerAccountInput!): RevenueCustomerAccount!
  upsertRevenueProperty(input: UpsertRevenuePropertyInput!): RevenuePropertyReference!
  upsertRevenueMeter(input: UpsertRevenueMeterInput!): RevenueMeter!
  createRevenueTariff(input: CreateRevenueTariffInput!): RevenueTariff!
  importSyntheticRevenueBaseline(input: ImportSyntheticRevenueBaselineInput): RevenueSyntheticImportResult!

  # Sprint 2: Synthetic Transactional Import & Reconciliation Trigger (2 mutations)
  importSyntheticRevenueTransactions(input: ImportSyntheticRevenueTransactionsInput): RevenueSyntheticTransactionsImportResult!
  triggerRevenueReconciliation(input: TriggerRevenueReconciliationInput!): RevenueReconciliationTriggerResult!

  # Sprint 3: Assurance Assessments, Exposure Progression, Recovery Verification (SoD) & Reports (5 mutations)
  runRevenueAssuranceAssessment(input: RunRevenueAssuranceAssessmentInput!): RevenueAssuranceRunResult!
  advanceRevenueExposureStage(input: AdvanceRevenueExposureStageInput!): RevenueFinancialExposure!
  recordRevenueRecovery(input: RecordRevenueRecoveryInput!): RevenueRecovery!
  verifyRevenueRecovery(input: VerifyRevenueRecoveryInput!): RevenueRecovery!
  requestRevenueReport(input: RequestRevenueReportInput!): RevenueReportJob!
}
```
*POPIA, SoD & Assurance Controls:* `accountHolderDisplay` resolves masked (`SYN***0001`) by default; setting `includeUnmasked: true` requires `revenue:unmask` and appends both an immutable `AuditEvent` and a `SecurityEvent`. Every `FinancialExposure` carries `indicatorOnly: true` (C4) and overlap-group deduplication preventing double-counting. `verifyRevenueRecovery` requires `revenue:verify` and enforces dual-layer Segregation of Duties (`verifiedBy !== recordedBy` and `!== investigatedBy`, backed by PostgreSQL `rev_rec_sod_chk`; `AGENTS.md` C5). Completed report artifacts are downloaded via non-coercive `GET /api/v1/revenue/reports/:id/download` ([REST_API](REST_API.md)).

### 7.4 M360 Service Delivery Assurance (`@RequireTenant()` + `@RequireModule('service')`, Phase 4B Complete — Sprints 4–6, 35 Operations)

Composes directly over Phase 3 `CanonicalServiceRequest`, `CanonicalWorkOrder`, `SLAClock`/`Escalation`, `OrgUnit`, and `GeoArea` without duplicating operational CRM/FSM or SLA tables ([M360_SERVICE_PRD](M360_SERVICE_PRD.md), [SERVICE_DELIVERY_MODEL](SERVICE_DELIVERY_MODEL.md), [SERVICE_DELIVERY_INDICATORS](SERVICE_DELIVERY_INDICATORS.md)). Gated by granular features (`service.catalogue_routing`, `service.sla_assurance`, `service.duplicate_detection`) and `service:read`/`service:manage`/`service:verify` CASL permissions:

```graphql
extend type Query {
  # Sprint 4: Service Catalogue, Standards, Departmental Routing & Request Intelligence (6 queries)
  serviceOverview(asOf: String): ServiceOverview!
  serviceCategories(domain: ServiceDomain, parentId: ID, activeOnly: Boolean = false, search: String): [ServiceCategory!]!
  serviceStandards(serviceCategoryId: ID, priority: CanonicalPriority, activeOnly: Boolean = false): [ServiceStandard!]!
  serviceRoutingConfigs(serviceCategoryId: ID, geoAreaId: ID, activeOnly: Boolean = false): [ServiceRoutingConfig!]!
  serviceRequests(first: Int = 25, after: String, search: String, serviceCategory: String, priority: CanonicalPriority, normalisedStatus: ServiceRequestStatus, department: String, ward: String, openOnly: Boolean = false): ServiceRequestRecordConnection!
  serviceRequestIntelligence(asOf: String, serviceCategory: String, ward: String, department: String, limit: Int = 500): ServiceRequestIntelligenceReport!

  # Sprint 5: Work Order Reconciliation, Backlog Snapshots, SLA Monitoring & Escalations (5 queries)
  serviceWorkOrders(first: Int = 25, after: String, search: String, status: WorkOrderStatus, priority: CanonicalPriority, department: String, openOnly: Boolean = false): ServiceWorkOrderRecordConnection!
  serviceWorkOrderReconciliation(asOf: String, syncGracePeriodMinutes: Int = 60, serviceCategory: String, limit: Int = 500): ServiceWorkOrderReconciliationReport!
  serviceBacklogSnapshots(scopeType: String, snapshotDateFrom: String, snapshotDateTo: String, serviceCategoryId: ID, limit: Int = 100): [ServiceBacklogSnapshot!]!
  serviceSlaClocks(status: SlaClockStatus, breachedOnly: Boolean = false, limit: Int = 100): [ServiceSlaClockSummary!]!
  serviceEscalations(status: EscalationStatus, limit: Int = 100): [ServiceEscalationSummary!]!

  # Sprint 6: Service Delivery Control Tower, Resolution Verification, Repeat Failures, GIS & Reports (6 queries)
  serviceControlTower(periodCode: String, applySmallCountSuppression: Boolean = true): ServiceControlTower!
  serviceResolutions(verificationStatus: ResolutionVerificationStatus, contractorRef: String, search: String, limit: Int = 100): [ServiceResolutionRecord!]!
  serviceRepeatFailures(status: RepeatFailureStatus, ward: String, serviceDomain: ServiceDomain, limit: Int = 100): [ServiceRepeatFailure!]!
  servicePerformanceRollups(periodCode: String, scopeType: String, limit: Int = 100): [ServicePerformanceRow!]!
  serviceCitizenFeedback(ward: String, channel: CitizenFeedbackChannel, limit: Int = 100): [ServiceCitizenFeedback!]!
  serviceReports(status: ExportJobStatus, first: Int = 20, after: String): ServiceReportJobConnection!
}

extend type Mutation {
  # Sprint 4: Catalogue, Standards, Routing & Synthetic Baseline (4 mutations)
  upsertServiceCategory(input: UpsertServiceCategoryInput!): ServiceCategory!
  upsertServiceStandard(input: UpsertServiceStandardInput!): ServiceStandard!
  upsertServiceRoutingConfig(input: UpsertServiceRoutingConfigInput!): ServiceRoutingConfig!
  importSyntheticServiceBaseline(input: ImportSyntheticServiceBaselineInput!): ServiceSyntheticImportResult!

  # Sprint 5: Backlog Snapshots, SLA & Escalations, Background Assurance & Synthetic Work Orders (5 mutations)
  captureServiceBacklogSnapshot(input: CaptureServiceBacklogSnapshotInput!): [ServiceBacklogSnapshot!]!
  runServiceSlaAndEscalationPass(input: RunServiceSlaAndEscalationPassInput!): ServiceSlaAndEscalationPassResult!
  triggerServiceAssuranceJob(input: TriggerServiceAssuranceJobInput!): ServiceAssuranceTriggerResult!
  importSyntheticServiceWorkOrders(input: ImportSyntheticServiceWorkOrdersInput!): ServiceSyntheticWorkOrdersImportResult!
  acknowledgeServiceEscalation(input: AcknowledgeServiceEscalationInput!): ServiceEscalationSummary!

  # Sprint 6: Independent Resolution Verification (SoD), Evidence, Repeat Failures, Rollups, Feedback & Reports (9 mutations)
  recordServiceResolution(input: RecordServiceResolutionInput!): ServiceResolutionRecord!
  attachServiceCompletionEvidence(input: AttachServiceCompletionEvidenceInput!): CompletionEvidenceRecord!
  reviewServiceCompletionEvidence(input: ReviewServiceCompletionEvidenceInput!): CompletionEvidenceRecord!
  verifyServiceResolution(input: VerifyServiceResolutionInput!): ServiceResolutionRecord!
  detectServiceRepeatFailures: [ServiceRepeatFailure!]!
  updateServiceRepeatFailureStatus(input: UpdateServiceRepeatFailureStatusInput!): ServiceRepeatFailure!
  computeServicePerformanceRollups(input: ComputeServicePerformanceRollupsInput!): [ServicePerformanceRow!]!
  recordServiceCitizenFeedback(input: RecordServiceCitizenFeedbackInput!): ServiceCitizenFeedback!
  requestServiceReport(input: RequestServiceReportInput!): ServiceReportJob!
}
```
*Assurance, SoD, POPIA & C9 Controls:* All `ServiceRequestIndicator`, `ServiceWorkOrderFinding`, and `ServiceRepeatFailure` items carry `indicatorOnly: true` (read-only review — never auto-closes, auto-merges, or mutates municipal CRM/FSM tickets). `verifyServiceResolution` requires `service:verify`, accepted `CompletionEvidence`, and dual-layer Segregation of Duties (`verifiedBy !== reportedBy`, backed by PostgreSQL `svc_res_sod_chk`, recording a `SecurityEvent` on violation). `serviceControlTower` locks POPIA small-count (`n < 5`) GIS suppression ON for non-operational callers, preserving NULL rates whenever denominators are zero. `recordServiceCitizenFeedback` stores strictly zero complainant PII (`AGENTS.md` C8). Completed report packs are downloaded via non-coercive `GET /api/v1/service/reports/:id/download` ([REST_API](REST_API.md)).

### 7.5 M360 Governance — Strategic Planning & IDP Management (`@RequireTenant()` + `@RequireModule('governance')` + `@RequireFeature('governance.strategic_planning')`, Phase 5 Sprint 1 — 16 Operations)

Independently licensable (zero commercial cross-product dependencies) with 3-layer CASL (`governance:read`, `governance:manage`, `governance:approve`, `governance:verify` + Layer-3 `org_unit` scoping), dual-layer maker-checker Segregation of Duties (`assertSegregatedActors` + DB `strat_plan_ver_sod_chk`), approved-version immutability, PostgreSQL `btree_gist` active-period non-overlap protection, `Idempotency-Key`, hash-chained audit logging, and transactional outbox publication ([M360_GOVERNANCE_PRD](M360_GOVERNANCE_PRD.md), [IDP_MANAGEMENT](IDP_MANAGEMENT.md)):

```graphql
extend type Query {
  governanceOverview: GovernanceOverview!
  strategicPlans(first: Int = 20, after: String, planType: StrategicPlanType, ownerOrgUnitId: ID, search: String): StrategicPlanConnection!
  strategicPlan(id: ID!): StrategicPlan
  keyPerformanceAreas(planVersionId: ID, search: String): [KeyPerformanceArea!]!
  strategicObjectives(planVersionId: ID, keyPerformanceAreaId: ID, ownerOrgUnitId: ID, search: String): [StrategicObjective!]!
  strategicProgrammes(planVersionId: ID, status: ProgrammeStatus, ownerOrgUnitId: ID, search: String): [StrategicProgramme!]!
}

extend type Mutation {
  createStrategicPlan(input: CreateStrategicPlanGqlInput!): StrategicPlan!
  createStrategicPlanVersion(input: CreateStrategicPlanVersionGqlInput!): StrategicPlanVersion!
  submitStrategicPlanVersion(planVersionId: ID!): StrategicPlanVersion!
  approveStrategicPlanVersion(input: ApproveStrategicPlanVersionGqlInput!): StrategicPlanVersion!
  upsertKeyPerformanceArea(input: UpsertKeyPerformanceAreaGqlInput!): KeyPerformanceArea!
  upsertStrategicObjective(input: UpsertStrategicObjectiveGqlInput!): StrategicObjective!
  upsertStrategicProgramme(input: UpsertStrategicProgrammeGqlInput!): StrategicProgramme!
  upsertStrategicInitiative(input: UpsertStrategicInitiativeGqlInput!): StrategicInitiative!
  linkObjectiveToProgramme(input: LinkObjectiveToProgrammeGqlInput!): ObjectiveProgrammeLink!
  importSyntheticGovernanceBaseline(input: ImportSyntheticGovernanceBaselineGqlInput!): GovernanceSyntheticImportResult!
}
```
*Governance Guardrails:* Analysts may draft plans, clone amendment versions, manage KPAs/objectives/programmes/initiatives/links on `draft` versions, and submit versions (`in_review`), while approval requires `governance:approve` AND an independent actor distinct from `submittedBy` (`FORBIDDEN` on self-approval). Approved/amended/superseded versions reject edits (`BAD_USER_INPUT`) and preserve historical records when superseded by subsequent amendments. All monetary fields (`indicativeBudgetZar`, `indicativeAllocationZar`, `totalIndicativeAllocationZar`) use the exact `Decimal` scalar.

### 7.6 M360 Governance — SDBIP, Versioned Performance Indicators, Baselines, Targets & Scorecards (`@RequireTenant()` + `@RequireModule('governance')` + `@RequireFeature('governance.indicator_tracking')`, Phase 5 Sprint 2 — 16 Operations → 32 Total Governance Operations)

Gated independently by `governance.indicator_tracking` with 3-layer CASL, dual-layer maker-checker Segregation of Duties (`assertSegregatedActors` + DB `perf_plan_ver_sod_chk`), approved SDBIP version immutability, dual PostgreSQL `btree_gist` non-overlap exclusions (`perf_plan_ver_active_no_overlap` & `ind_ver_active_no_overlap`), exact `Decimal` numeric/monetary precision, non-composite scorecard guard (`sc_composite_ref_chk`), `Idempotency-Key`, hash-chained audit logging, and transactional outbox publication ([SDBIP_MANAGEMENT](SDBIP_MANAGEMENT.md), [PERFORMANCE_INDICATORS](PERFORMANCE_INDICATORS.md)):

```graphql
extend type Query {
  governanceSdbipOverview: GovernanceSdbipOverview!
  performancePlans(first: Int = 20, after: String, financialYearEnd: Int, planScope: PerformancePlanScope, ownerOrgUnitId: ID, search: String): PerformancePlanConnection!
  indicatorDefinitions(first: Int = 20, after: String, strategicObjectiveId: ID, keyPerformanceAreaId: ID, measurementType: IndicatorMeasurementType, targetDirection: IndicatorTargetDirection, ownerOrgUnitId: ID, activeOnly: Boolean, search: String): IndicatorDefinitionConnection!
  indicatorBaselines(indicatorDefinitionId: ID, financialYearEnd: Int, search: String): [IndicatorBaseline!]!
  indicatorTargets(performancePlanVersionId: ID, indicatorDefinitionId: ID, indicatorVersionId: ID, periodType: TargetPeriodType, periodCode: String, search: String): [IndicatorTarget!]!
  performanceScorecards(performancePlanVersionId: ID, scorecardType: ScorecardType, ownerOrgUnitId: ID, search: String): [Scorecard!]!
}

extend type Mutation {
  createPerformancePlan(input: CreatePerformancePlanGqlInput!): PerformancePlan!
  createPerformancePlanVersion(input: CreatePerformancePlanVersionGqlInput!): PerformancePlanVersion!
  submitPerformancePlanVersion(planVersionId: ID!): PerformancePlanVersion!
  approvePerformancePlanVersion(input: ApprovePerformancePlanVersionGqlInput!): PerformancePlanVersion!
  createIndicatorDefinition(input: CreateIndicatorDefinitionGqlInput!): IndicatorDefinition!
  createIndicatorVersion(input: CreateIndicatorVersionGqlInput!): IndicatorVersion!
  configureIndicatorBaseline(input: ConfigureIndicatorBaselineGqlInput!): IndicatorBaseline!
  configureIndicatorTarget(input: ConfigureIndicatorTargetGqlInput!): IndicatorTarget!
  upsertScorecard(input: UpsertScorecardGqlInput!): Scorecard!
  importSyntheticSdbipBaseline(input: ImportSyntheticSdbipBaselineGqlInput!): GovernanceSdbipSyntheticImportResult!
}
```

### 7.7 M360 Indigent Management & Free Basic Services Assurance (`@RequireTenant()` + `@RequireModule('indigent')`, Phase 4C Sprint 7 — 15 Operations)

Independently licensable across both Mode 1 (Full Indigent Management) and Mode 2 (Assurance Overlay) with zero commercial cross-product dependencies ([M360_INDIGENT_PRD](M360_INDIGENT_PRD.md), [INDIGENT_DATA_MODEL](INDIGENT_DATA_MODEL.md), [INDIGENT_POLICY_ENGINE](INDIGENT_POLICY_ENGINE.md)). Gated by granular features (`indigent.policy_engine`, `indigent.application_workflow`), CASL (`indigent:read`, `indigent:manage`, `indigent:approve`, `indigent:unmask`), PostgreSQL `btree_gist` policy non-overlap, DB-enforced Segregation of Duties (`ind_pol_ver_sod_chk`), C9 council resolution guard (`ind_pol_ver_c9_chk`), POPIA default masking, `Idempotency-Key`, SHA-256 audit logging, and transactional outbox publication:

```graphql
extend type Query {
  # Sprint 7: Versioned Policies, POPIA-Protected Households & Multi-Channel Applications (6 queries)
  indigentOverview: IndigentOverview!
  indigentPolicies(deploymentMode: IndigentDeploymentMode, activeOnly: Boolean = false): [IndigentPolicyRecord!]!
  indigentPolicyVersion(id: ID!): IndigentPolicyVersionRecord
  indigentHouseholds(first: Int = 20, after: String, wardCode: String, accountAssociationMode: AccountAssociationMode, dwellingType: DwellingType, search: String, includeUnmasked: Boolean = false): IndigentHouseholdConnection!
  indigentHousehold(id: ID!, includeUnmasked: Boolean = false): IndigentHousehold
  indigentApplications(first: Int = 20, after: String, status: IndigentApplicationStatus, channel: ApplicationChannel, hasMunicipalAccount: Boolean, householdId: ID, search: String, includeUnmasked: Boolean = false): IndigentApplicationConnection!
}

extend type Mutation {
  # Sprint 7: Policy Governance (SoD/C9), Accountless Household Intake & Policy-Pinned Applications (9 mutations)
  createIndigentPolicy(input: CreateIndigentPolicyInput!): IndigentPolicyRecord!
  createIndigentPolicyVersion(input: CreateIndigentPolicyVersionInput!): IndigentPolicyVersionRecord!
  submitIndigentPolicyVersion(policyVersionId: ID!): IndigentPolicyVersionRecord!
  approveIndigentPolicyVersion(input: ApproveIndigentPolicyVersionInput!): IndigentPolicyVersionRecord!
  upsertIndigentHousehold(input: UpsertIndigentHouseholdInput!): IndigentHousehold!
  upsertHouseholdMember(input: UpsertHouseholdMemberInput!): IndigentHouseholdMember!
  createIndigentApplication(input: CreateIndigentApplicationInput!): IndigentApplicationRecord!
  submitIndigentApplication(input: SubmitIndigentApplicationInput!): IndigentApplicationRecord!
  importSyntheticIndigentBaseline(input: ImportSyntheticIndigentBaselineInput!): IndigentSyntheticImportResult!
}
```
*POPIA, SoD, C9 & Inclusivity Controls:* Household addresses, resident names, and identity numbers are masked by default (`[Restricted Address — Ward ...]`, `S**** D****`, `SA_ID ****0812`); plaintext ID numbers are never stored (only tenant-salted SHA-256 hashes + last 4 characters). Requesting `includeUnmasked: true` requires `indigent:unmask`, writing both an `AuditEvent` (`indigent.pii_unmask`) and `SecurityEvent` (or `FORBIDDEN` + `indigent.pii_unmask_denied` when unauthorised). Residents without individual municipal accounts (`informal_no_account`, `shared_or_communal_meter`, `tenant_or_backyard`) and sworn-affidavit alternative evidence are first-class citizens. Undeclared member income remains `null` (`NULL ≠ 0`), never auto-rejecting applications or initiating disconnections (`AGENTS.md` C4).

### 7.8 M360 Governance Performance Calculations, Submissions, Restatements, Scorecards & Budget Performance (`@RequireTenant()` + `@RequireModule('governance')` + `@RequireFeature('governance.indicator_tracking')`, Phase 5 Sprint 3 — 14 Operations → 46 Governance Ops)

Extends M360 Governance ([INDICATOR_CALCULATION_ENGINE](INDICATOR_CALCULATION_ENGINE.md), [GOVERNANCE_DATA_MODEL](GOVERNANCE_DATA_MODEL.md)) with deterministic, closed-grammar declarative indicator calculations (`decimal.js`, zero arbitrary JS or raw SQL), read-only operational extraction from M360 Service / M360 Revenue / M360 Connect, multi-stage performance submission and maker-checker approval, immutable approved results with audited restatements, non-composite scorecard evaluation, and budget performance alignment (strictly separating verified recovery from unverified exposure per `AGENTS.md` C5 and attributing National Treasury public data as periodic per C6):

```graphql
extend type Query {
  # Sprint 3: Methodologies, Calculation Runs, Results, Submissions, Scorecards & Budget Alignment (6 queries)
  calculationMethodologies(indicatorDefinitionId: ID, activeOnly: Boolean = false): [CalculationMethodologyRecord!]!
  calculationExecutions(indicatorDefinitionId: ID, reportingPeriodCode: String, first: Int = 20): [CalculationExecutionRecord!]!
  performanceResults(first: Int = 20, after: String, performancePlanVersionId: ID, indicatorDefinitionId: ID, reportingPeriodCode: String, sourceMode: ResultSourceMode, search: String): IndicatorResultConnection!
  performanceSubmissions(first: Int = 20, after: String, status: PerformanceSubmissionStatus, performancePlanVersionId: ID, reportingPeriodCode: String): PerformanceSubmissionConnection!
  performanceScorecard(scorecardId: ID!, reportingPeriodCode: String!): ScorecardEvaluationResult!
  budgetPerformance(financialYearEnd: Int!, programmeId: ID): BudgetPerformanceSummary!
}

extend type Mutation {
  # Sprint 3: Declarative Calculation, Submissions, SoD Approvals, Restatements & Async Worker Dispatch (8 mutations)
  registerCalculationMethodology(input: RegisterCalculationMethodologyGqlInput!): CalculationMethodologyRecord!
  calculateIndicator(input: CalculateIndicatorGqlInput!): CalculationExecutionRecord!
  submitPerformanceResult(input: SubmitPerformanceResultGqlInput!): PerformanceSubmissionRecord!
  reviewPerformanceResult(input: ReviewPerformanceResultGqlInput!): PerformanceSubmissionRecord!
  approvePerformanceResult(input: ApprovePerformanceResultGqlInput!): PerformanceSubmissionRecord!
  restatePerformanceResult(input: RestatePerformanceResultGqlInput!): PerformanceAdjustmentRecord!
  triggerGovernanceCalculationJob(input: TriggerGovernanceCalculationJobGqlInput!): GovernanceCalculationJobDispatchResult!
  importSyntheticGovernanceSprint3(input: ImportSyntheticGovernanceSprint3GqlInput!): GovernanceSprint3SyntheticImportResult!
}
```
*Immutability, SoD, NULL-Safety & Calculation Lineage Controls:* Zero denominators evaluate deterministically to `resultValue: null` with `attainmentOutcome: not_applicable` and missing inputs to `resultValue: null` with `attainmentOutcome: insufficient_data` (never coerced to `0`). `approvePerformanceResult` enforces dual-layer maker-checker SoD (`approvedBy !== submittedBy`, backed by PostgreSQL `CHECK` `perf_sub_sod_chk`), and `restatePerformanceResult` enforces independent restatement authorisation (`approvedBy !== requestedBy`, backed by PostgreSQL `CHECK` `perf_adj_sod_chk`). Approved `IndicatorResult.resultValue` is immutable at the database and repository layers — restatements preserve `resultValue` verbatim and append an audited `PerformanceAdjustment` whose `revisedValue` surfaces as `effectiveValue` on read. All 14 operations are verified across the **333 protected ops × 6 roles = 1 998 live blocking YAML authorisation matrix**.

### 7.9 M360 Indigent Management — Eligibility Assessment, Document Verification, Simulated External & Field Verification (`@RequireTenant()` + `@RequireModule('indigent')` + `@RequireFeature('indigent.application_workflow')`, Phase 4C Sprint 8 — 15 Operations → 30 Total Indigent Operations)

Extends M360 Indigent ([INDIGENT_DATA_MODEL](INDIGENT_DATA_MODEL.md), [INDIGENT_POLICY_ENGINE](INDIGENT_POLICY_ENGINE.md)) with monthly income declarations preserving `NULL ≠ 0`, officer document verification reusing Phase 1 `tenant.document`, transparent non-composite socioeconomic profiling (`Decimal.js`, adult-only `undeclaredMemberCount`, zero-denominator `NULL` dependency ratio), policy-pinned eligibility assessments (`requiresAuthorisedReview = true`, `indicatorOnly = true`, canonical SHA-256 `assessmentSnapshotSha256`, DB SoD `elig_assess_sod_chk`), strictly simulated external verification adapters (`AGENTS.md` C12; `ver_res_no_autoreject_chk` ensuring Scenario #16 `provider_unavailable` never auto-rejects), and on-site/ward-office household field verification visits:

```graphql
extend type Query {
  # Sprint 8: Assessment Summary, Income Declarations, Socioeconomic Profiles, Eligibility, Verifications & Field Visits (6 queries)
  indigentAssessmentSummary: IndigentAssessmentSummary!
  indigentIncomeDeclarations(applicationId: ID, householdId: ID): [IndigentIncomeDeclaration!]!
  indigentSocioeconomicAssessments(applicationId: ID, householdId: ID): [IndigentSocioeconomicAssessment!]!
  indigentEligibilityAssessments(applicationId: ID, householdId: ID, outcome: EligibilityOutcome): [IndigentEligibilityAssessment!]!
  indigentVerificationRequests(applicationId: ID, householdId: ID, providerType: VerificationProviderType, status: VerificationRequestStatus): [IndigentVerificationRequest!]!
  indigentFieldVerifications(applicationId: ID, householdId: ID, status: FieldVerificationStatus): [IndigentFieldVerification!]!
}

extend type Mutation {
  # Sprint 8: Income Recording, Document Verification, Profiling, Eligibility & SoD Review, Simulated Adapters & Field Visits (9 mutations)
  recordIncomeDeclaration(input: RecordIncomeDeclarationInput!): IndigentIncomeDeclaration!
  verifyApplicationDocument(input: VerifyApplicationDocumentInput!): IndigentIncomeDeclaration!
  runSocioeconomicAssessment(input: RunIndigentAssessmentInput!): IndigentSocioeconomicAssessment!
  runEligibilityAssessment(input: RunIndigentAssessmentInput!): IndigentEligibilityAssessment!
  reviewEligibilityAssessment(input: ReviewEligibilityAssessmentInput!): IndigentEligibilityAssessment!
  requestExternalVerification(input: RequestExternalVerificationInput!): IndigentVerificationRequest!
  scheduleFieldVerification(input: ScheduleFieldVerificationInput!): IndigentFieldVerification!
  completeFieldVerification(input: CompleteFieldVerificationInput!): IndigentFieldVerification!
  importSyntheticIndigentSprint8(input: ImportSyntheticIndigentSprint8Input!): IndigentSprint8SyntheticImportResult!
}
```
*Non-Auto-Reject, SoD, NULL-Safety & Simulated-Adapter Controls:* `runEligibilityAssessment` evaluates strictly against the application's pinned `policyVersionId`, preserves `NULL ≠ 0` for undeclared adult income (`insufficient_information`), routes unavailable external verifications (`Scenario #16`: `provider_unavailable`) to `manual_review_required` rather than declining, and enforces `requiresAuthorisedReview = true` and `indicatorOnly = true` in both domain code and PostgreSQL `CHECK` constraints (`elig_assess_human_review_chk`, `elig_assess_ind_only_chk`, `ver_res_no_autoreject_chk`). `reviewEligibilityAssessment` enforces dual-layer Segregation of Duties (`reviewedBy !== assessedBy`, backed by DB `elig_assess_sod_chk` and `SecurityEvent` logging). `requestExternalVerification` executes strictly simulated adapters (`isSimulatedAdapter = true`, zero live external network calls to Home Affairs, SARS, SASSA, or Eskom). All 15 operations are verified across the **348 protected ops × 6 roles = 2 088 live blocking YAML authorisation matrix**.

### 7.10 M360 Indigent Management — Beneficiary Register, Authorised Decisions (SoD), Renewals, Reassessments & Independent Appeals (`@RequireTenant()` + `@RequireModule('indigent')` + `@RequireFeature('indigent.application_workflow')`, Phase 4C Sprint 9 — 15 Operations → 45 Total Indigent Operations)

Extends M360 Indigent ([INDIGENT_DATA_MODEL](INDIGENT_DATA_MODEL.md), [INDIGENT_POLICY_ENGINE](INDIGENT_POLICY_ENGINE.md)) with POPIA-protected Beneficiary Registration (supporting accountless & informal households), authorised application approval/decline workflows with DB Segregation of Duties (`ind_app_decision_sod_chk`, `ind_reg_sod_chk`) and mandatory structured decline reasons (`ind_app_decline_reason_chk`), C4 non-disconnection registration status governance (`ind_reg_services_prot_chk`), Scenario #14 expired registration renewals & `NULL ≠ 0` reassessments (`ren_app_sod_chk`, `reass_sod_chk`), and Scenario #15 independent appeals with dual DB SoD (`app_dec_sod_orig_chk` & `app_dec_sod_lodge_chk`):

```graphql
extend type Query {
  # Sprint 9: Lifecycle Summary, POPIA-Protected Beneficiary Register, Registrations, Renewals, Reassessments & Appeals (6 queries)
  indigentLifecycleSummary: IndigentLifecycleSummary!
  indigentBeneficiaries(first: Int = 20, after: String, status: BeneficiaryStatus, wardCode: String, hasMunicipalAccount: Boolean, search: String, includeUnmasked: Boolean = false): IndigentBeneficiaryConnection!
  indigentRegistrations(first: Int = 20, after: String, status: IndigentRegistrationStatus, householdId: ID, beneficiaryId: ID, search: String): IndigentRegistrationRecordConnection!
  indigentRenewalApplications(registrationId: ID, status: RenewalApplicationStatus): [IndigentRenewalApplication!]!
  indigentReassessments(registrationId: ID, status: ReassessmentStatus, triggerType: ReassessmentTriggerType): [IndigentReassessment!]!
  indigentAppeals(applicationId: ID, status: AppealStatus): [IndigentAppealRecord!]!
}

extend type Mutation {
  # Sprint 9: Authorised Decisions, Registration Status, Renewals, Reassessments & Dual-SoD Appeals (9 mutations)
  decideIndigentApplication(input: DecideIndigentApplicationInput!): IndigentApplicationDecisionResult!
  updateIndigentRegistrationStatus(input: UpdateIndigentRegistrationStatusInput!): IndigentRegistrationRecord!
  submitIndigentRenewal(input: SubmitIndigentRenewalInput!): IndigentRenewalApplication!
  decideIndigentRenewal(input: DecideIndigentRenewalInput!): IndigentRenewalApplication!
  createIndigentReassessment(input: CreateIndigentReassessmentInput!): IndigentReassessment!
  verifyIndigentReassessment(input: VerifyIndigentReassessmentInput!): IndigentReassessment!
  lodgeIndigentAppeal(input: LodgeIndigentAppealInput!): IndigentAppealRecord!
  decideIndigentAppeal(input: DecideIndigentAppealInput!): IndigentAppealRecord!
  importSyntheticIndigentSprint9(input: ImportSyntheticIndigentSprint9Input!): IndigentSprint9SyntheticImportResult!
}
```
*POPIA, Dual-SoD & Non-Disconnection Controls:* `indigentBeneficiaries` masks personal names and IDs by default; `includeUnmasked: true` requires `indigent:unmask` and appends both an `AuditEvent` and `SecurityEvent`. `decideIndigentApplication` enforces maker ≠ checker SoD (`decidedBy !== createdBy`) and atomically registers `Beneficiary` + `IndigentRegistration` on approval using the pinned policy's `registrationValidityMonths` and `renewalNoticeDays`. `decideIndigentAppeal` enforces dual DB SoD (`decidedBy !== originalDecisionBy` AND `decidedBy !== lodgedBy`) and atomically registers/reinstates the beneficiary (`reinstated_on_appeal`) on overturn. Every registration carries `essentialServicesProtected = true` (`AGENTS.md` C4). All operations are verified across the **376 protected ops × 6 roles = 2 256 live blocking YAML authorisation matrix**.

### 7.11 M360 Governance — Portfolio of Evidence, Performance Verification & Immutable Report Snapshots (`@RequireTenant()` + `@RequireModule('governance')` + `@RequireFeature('governance.audit_evidence_pack')`, Phase 5 Sprint 4 — 13 Operations → 59 Total Governance Ops)

Extends M360 Governance ([PORTFOLIO_OF_EVIDENCE](PORTFOLIO_OF_EVIDENCE.md), [PERFORMANCE_VERIFICATION](PERFORMANCE_VERIFICATION.md), [GOVERNANCE_DATA_MODEL](GOVERNANCE_DATA_MODEL.md)) with Portfolios of Evidence composing directly over Phase 1 `tenant.document` S3 storage (inheriting authoritative SHA-256 digests), completeness rules explicitly separating `missing_evidence` from reviewed `inadequate_evidence`, structured operational/financial/calculation lineage (`EvidenceReference`), 9-check deterministic performance reconciliation raising deduplicated non-punitive review exceptions in Phase 3 `tenant.exception` (`indicatorOnly = true`, zero fraud/misconduct labels per `AGENTS.md` C4, clear tier separation per C10), and immutable versioned `GovernanceReportSnapshot` records:

```graphql
extend type Query {
  # Sprint 4: Portfolios of Evidence, Verification Reconciliation Results & Historical Report Snapshots (5 queries)
  evidencePortfolios(first: Int = 20, after: String, completenessStatus: GovernancePortfolioCompletenessStatus, indicatorResultId: ID, reportingPeriodCode: String, search: String): GovernanceEvidencePortfolioConnection!
  evidencePortfolio(id: ID!): GovernanceEvidencePortfolio
  evidenceVerificationResults(first: Int = 20, after: String, portfolioId: ID, indicatorResultId: ID, verificationStatus: GovernanceEvidenceVerificationStatus, verificationTier: GovernanceVerificationTier): GovernanceEvidenceVerificationConnection!
  governanceReportSnapshots(first: Int = 20, after: String, performancePlanVersionId: ID, snapshotType: GovernanceReportSnapshotType, reportingPeriodCode: String, approvalStatus: GovernanceReportSnapshotApprovalStatus): GovernanceReportSnapshotConnection!
  governanceReportSnapshot(id: ID!): GovernanceReportSnapshot
}

extend type Mutation {
  # Sprint 4: PoE Registration, SoD Item Review, Performance Reconciliation & Snapshot Locking (8 mutations)
  createEvidencePortfolio(input: CreateEvidencePortfolioGqlInput!): GovernanceEvidencePortfolio!
  registerEvidence(input: RegisterEvidenceGqlInput!): GovernanceEvidenceItem!
  addEvidenceReference(input: AddEvidenceReferenceGqlInput!): GovernanceEvidenceReference!
  verifyEvidence(input: VerifyEvidenceGqlInput!): GovernanceEvidenceItem!
  reconcilePerformanceEvidence(input: ReconcilePerformanceEvidenceGqlInput!): GovernanceReconcileEvidenceResult!
  captureGovernanceReportSnapshot(input: CaptureGovernanceReportSnapshotGqlInput!): GovernanceReportSnapshot!
  approveGovernanceReportSnapshot(input: ApproveGovernanceReportSnapshotGqlInput!): GovernanceReportSnapshot!
  importSyntheticGovernanceSprint4(input: ImportSyntheticGovernanceSprint4GqlInput!): GovernanceSprint4SyntheticImportResult!
}
```
*SoD, Reuse, Immutability & Non-Endorsement Controls:* `verifyEvidence` enforces `verifiedBy !== uploadedBy` (DB `ev_item_sod_chk`), `reconcilePerformanceEvidence` enforces `verifiedBy !== submittedByRef` (DB `ev_ver_sod_chk`) and deduplicates review exceptions via Phase 3 `ExceptionRepository` (zero duplicates on replay), and `approveGovernanceReportSnapshot` enforces `approvedBy !== generatedBy` (DB `gov_rep_snap_sod_chk`), preserving prior approved snapshots as `superseded`. Violations record `SecurityEvent` entries. All 13 operations are independently gated on `governance.audit_evidence_pack` and verified across the **376 protected ops × 6 roles = 2 256 live blocking YAML authorisation matrix**.

**Mutations** take a single `input` object, return the changed object, require `expectedVersion` for updates (optimistic concurrency), and accept an `Idempotency-Key` header for create operations ([REST_API §5](REST_API.md) applies to both).

## 8. Authorisation in the schema

- Every resolver has a `@CheckPolicies(...)` decorator. A resolver without one fails the authorisation-matrix test (ADR-0021).
- Field-level restrictions: sensitive fields (`accountRef`, `meterSerial`) resolve masked unless the principal may `unmask`; unmasking is audited.
- Module licence is checked by a guard per resolver class (`@RequiresModule('revenue')`).

## 9. Change management

- Additive changes are free. Breaking changes (removing or renaming fields, tightening nullability) follow deprecate → announce → remove after at least two releases, using `@deprecated(reason: ...)`.
- CI (Sprint 2, E1-12) compares the new `schema.gql` with `main` using GraphQL Inspector and fails on unannounced breaking changes.
- Frontend types are generated from `schema.gql` by GraphQL Code Generator into `packages/graphql` (Sprint 1).
