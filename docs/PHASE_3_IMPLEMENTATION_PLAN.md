# Phase 3 Implementation Plan & Readiness Assessment — M360 Connect

**Version:** 1.0 (Pre-Sprint 1 Assessment & Sprint 1 Plan) · **Date:** 2026-12-14 · **Product:** M360 Connect (`module_code = 'connect'`) · **Owner:** Splitz Smart Solutions  
**Related:** [PROJECT_CONTEXT](PROJECT_CONTEXT.md), [M360_CONNECT_PRD](M360_CONNECT_PRD.md), [INTEGRATION_ARCHITECTURE](INTEGRATION_ARCHITECTURE.md), [CONNECTOR_SDK](CONNECTOR_SDK.md), [SOURCE_SYSTEM_REGISTRY](SOURCE_SYSTEM_REGISTRY.md), [INTEGRATION_GATEWAY](INTEGRATION_GATEWAY.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md)

> **Governance & Safety Notice (AGENTS.md C3, C7, C10, C11, C12):** Phase 3 operates strictly in read-only mode towards municipal systems, uses simulated municipal source systems and clearly labelled synthetic data (`is_synthetic = true`) until written municipal Integration Authorisation Records are signed, never connects to live municipal environments, and provisions zero paid infrastructure.

---

## 1. Existing Functionality Assessment (Phase 1 & Phase 2 Verification)

Direct inspection and verification of the repository (`pnpm check:repo`, `pnpm check:circular`, `pnpm typecheck`, `pnpm test` — all green on 2026-12-14) confirms the following baseline status:

### 1.1 Phase 1 — Core Platform (**COMPLETE**)

| Capability | Status | Implemented Location & Reusable Assets |
|---|---|---|
| OIDC + MFA Authentication | **Complete** | `packages/auth` (`OidcTokenVerifier`, `jose` 6 JWKS rotation, configurable per-tenant `mfa_policy`), `apps/api/src/modules/identity` (`OidcAuthGuard`, `@Public()`) |
| Multi-Tenancy & Forced RLS | **Complete** | `packages/database/prisma/schema.prisma` (`control.tenant`, `tenant_placement` T1/T2/T3, `tenant_domain`), `packages/database/prisma/tenant/schema.prisma` (20/20 forced-RLS tables verified by `db:check-rls`), `withTenant`/`TenantTx`, `TenantClientRegistry`, ESLint ban on raw `TenantClient`, PgBouncer transaction-mode verified |
| Municipality & Org Management | **Complete** | `reference.municipality` (292 records incl. 8 metros), `tenant.org_unit` (6 kinds: `municipal_entity`, `department`, `directorate`, `business_unit`, `team`, `depot`), `tenant.org_unit_membership`, `tenant.geo_area` (PostGIS MultiPolygon EPSG:4326) |
| RBAC, CASL & Scopes | **Complete** | `packages/permissions` (CASL 7 + `@casl/prisma` 2, 25 tenant permissions, 10 built-in roles, custom roles, SoD, masking, `PrincipalScopes` including `sourceSystems`), global `PoliciesGuard`, blocking 582-check YAML authorisation matrix (`tests/security/authorisation-matrix.yaml`) |
| Product Licensing & Entitlements | **Complete** | `control.module` (11 products incl. `connect`), `control.module_feature` (`connect.ingestion_pipelines`, `connect.connector_health`), `control.module_dependency` (all 8 operational modules already depend on `connect`), `ModuleEntitlementGuard` (`@RequireModule`, `@RequireFeature`) |
| Configuration Management | **Complete** | `tenant.config_item`, `tenant.config_version` (non-overlapping `btree_gist`, maker-checker approval, Valkey epoch cache), `@m360/validation` (12 domains incl. `source_systems`, `calendars`, `sla_policies`, `rules`, `workflows`) |
| Audit & Security Event Logging | **Complete** | Append-only SHA-256 hash-chained `tenant.audit_event` (`db:verify-audit`, `db:anchor-audit`), append-only `tenant.security_event` |
| Notifications | **Complete** | `tenant.notification`, `tenant.notification_preference`, `NotificationModule`, worker `NotificationProcessor` (`SmtpEmailAdapter` / `NoopEmailAdapter`) |
| Document & Object Storage | **Complete** | `tenant.document`, `DocumentModule`, REST `/api/v1/documents`, `@m360/storage` (`TenantObjectStorage` enforcing `tenants/<tenantId>/<category>/...` including `'bronze'`, `'evidence'`, `'exports'`, `'documents'`) |
| Background Processing & Outbox | **Complete** | BullMQ 6 on Valkey 9 (`noeviction`), 7 queues (`platform`, `domain-events`, `notifications`, `ingest`, `transform`, `analytics`, `reports`), `tenant.outbox_event`, `tenant.inbox`, `tenant.idempotency_key`, `tenant.job_execution`, `OutboxRelayService` (`SKIP LOCKED` + leader lock), `MessagingResolver` (`deadLetterJobs`/`replayDeadLetterJob` already gated by `connect` + `connect.connector_health`) |
| Observability & DR | **Complete** | `@m360/telemetry` (OTel JS v3 + Prometheus `/metrics` + Pino trace correlation), Grafana provisioned dashboard, `pnpm db:backup` / `pnpm db:restore-verify` |

### 1.2 Phase 2 — M360 Research (**Sprints 1 & 2 Complete; Sprint 3 Migration Started; Sprints 4–6 Pending**)

| Capability | Status | Details |
|---|---|---|
| Public Data Source Registry & Datasets | **Complete** | `reference.data_source`, `reference.dataset`, `reference.dataset_version`, `reference.ingestion_job`, `reference.rejected_record`; 9 seeded SA public sources |
| Shared SSRF Allowlist Guard | **Complete** | `packages/shared-types/src/ssrf-guard.ts` (`validateApprovedDataSourceUrl`, `isBlockedIpOrHost`, `isHostAllowed`) |
| National Treasury Connector & Medallion Pipeline | **Complete** | `MunicipalFinanceApiClient` (`csv-parse@7.0.3`, MD5 bulk archive streaming, `officials` POPIA block), `PublicBronzeStorage`, `MfaCopyLoader` (streaming `COPY FROM STDIN`), list-partitioned `reference.mfa_fact`, 9 Silver views in `reference_views.*`, 152 SA financial periods, BullMQ repeatable schedulers |
| Financial Intelligence & Gold Materialized Views | **In Progress (Sprint 3)** | `20261217000000_phase2_sprint3_gold_materialized_views` added; MFMA Circular 71 verification (D-03) and extended Sprint 3–6 dashboards pending |
| Benchmarking (Stats SA), Procurement (OCDS), Research Documents | **Pending (Phase 2 Sprints 4–6)** | Not yet built; OCDS upstream endpoint experienced timeouts (R30) |

---

## 2. Missing Prerequisite Report

| Item | Phase Origin | Blocking Phase 3? | Resolution within Phase 3 Sprint 1 |
|---|---|---|---|
| Phase 2 Sprints 3–6 (Circular 71 verification, OCDS Procurement, Research Documents, k6 suite) | Phase 2 | **No** | M360 Connect operates in the tenant database (`tenant.*` with forced RLS) for operational municipal systems, independent of public Research tables (`reference.*`). Phase 2 Sprints 3–6 remain cleanly decoupled. |
| Raw HTTP request body capture for HMAC webhook signature verification | Phase 1 (`apps/api/src/bootstrap.ts`) | **Yes (Sprint 1 webhooks)** | Resolved in Sprint 1 by attaching a raw-byte `verify` buffer hook to `app.useBodyParser('json', ...)` and adding bounded raw-body support for `/api/v1/connect/hooks/...`. |
| Active tenant lookup by slug for machine-to-machine HMAC webhooks | Phase 1 (`TenantResolutionService`) | **Yes (Sprint 1 webhooks)** | Resolved in Sprint 1 by adding `TenantResolutionService.resolveActiveTenantBySlug(slug)` verifying `TenantStatus.active`, active `placement`, and active `connect` entitlement before authenticating per-connector HMAC secret. |
| DNS-rebinding defense on outbound SSRF validation | Phase 2 (`ssrf-guard.ts`) | **Yes (Sprint 1 REST connector)** | Resolved in Sprint 1 inside `@m360/integration-sdk` by resolving host DNS A/AAAA records via `dns.lookup(..., { all: true })` and verifying every resolved IP is non-private/non-loopback before opening outbound connections (unless explicit test loopback mode). |
| M360 Connect CASL subjects & permissions | Phase 1 (`@m360/permissions`) | **Yes (Sprint 1)** | Resolved in Sprint 1 by adding `SourceSystem`, `Connector`, `SyncExecution`, `IntegrationHealth` subjects, `connect:read`, `connect:manage`, `connect:sync` permissions, and Layer-3 `sourceSystemWhereForAbility` scoping using existing `ScopeType.source_system`. |
| Tenant connector execution BullMQ queue & outbox routing | Phase 1 (`shared-types`, `OutboxRelayService`) | **Yes (Sprint 1)** | Resolved in Sprint 1 by adding `QueueName.ConnectExecution` (`connect-execution`), versioned `DomainEvent` enum, and routing `integration.sync_requested` through `OutboxRelayService`. |
| `exceljs@4.4.0` supply-chain CVE constraint (ADR-0022, R31) | Phase 2 | **Note** | `exceljs@4.4.0` fails blocking `pnpm audit --prod --audit-level high` (transitive `unzipper`/`tmp`/`archiver@5`). Sprint 1 defines the `ExcelConnectorInterface` in `@m360/integration-sdk` and keeps zero-CVE native `fetch` + `csv-parse@7.0.3`; Sprint 2 evaluates a clean XLSX reader (`read-excel-file` or patched release) before shipping Excel ingestion. |

---

## 3. Phase 3 Architecture Gap Analysis

| Phase 3 Module | Existing Asset to Reuse | Gap to Build in Phase 3 | Target Sprint |
|---|---|---|---|
| 1. Source System Management | `tenant.org_unit`, `ScopeType.source_system`, `@m360/validation` `source_systems` schema | Dedicated forced-RLS `tenant.source_system` registry with 13 categories, authoritative domain governance, read-only enforcement, GraphQL & UI | **Sprint 1** |
| 2. Connector Management | `control.module` (`connect`), `TenantObjectStorage` (`bronze`), `OutboxRepository` | `tenant.connector`, `connector_configuration`, `connector_credential_ref`, `sync_schedule`, `sync_checkpoint`, `sync_execution`, `integration_event` | **Sprint 1** |
| 3. Integration SDK | `@m360/shared-types/ssrf-guard`, `csv-parse@7.0.3`, `@m360/telemetry` | New `@m360/integration-sdk` package: `MunicipalConnector`, REST/Webhook/CSV/JSON/Simulated CRM & FSM connectors, extension interfaces (GraphQL, Excel, SFTP, SOAP, XML, SAP OData, ArcGIS, OGC, MQTT, Messaging), circuit breaker, retry/backoff, rate limiter | **Sprint 1** (SFTP/Excel/GraphQL impls Sprint 2) |
| 4. Integration Gateway | `apps/api` `/api/v1` REST layer, ADR-0019 consolidation rule | Gateway architecture spec (`docs/INTEGRATION_GATEWAY.md`); inbound webhook & file ingestion hosted in `apps/api` under `/api/v1/connect/*`; standalone deployable package extracted only when private-network pilot requires on-prem agent | **Sprint 1 (design + REST host)** / **Sprint 6 (deployment kit)** |
| 5. Schema Registry | `reference.dataset_version` pattern | Tenant-scoped `source_schema` & `schema_version` with field definitions, compatibility checks, drift alerts (Sprint 1 records `sourceSchemaHash` & drift flags on `SyncExecution`/`IntegrationEvent`) | **Sprint 2** |
| 6. Data Mapping Engine | `packages/validation` canonical hashing | Declarative JSON mapping engine (`mapping_definition`, `mapping_version`, `field_mapping`, `value_mapping`), preview & sample testing, zero arbitrary JS/SQL | **Sprint 2** |
| 7. Operational Data Ingestion | `TenantObjectStorage` (`bronze`), `MfaCopyLoader` COPY pattern, `OutboxRelayService` | Tenant Bronze landing + manifests (`IntegrationEvent`), Silver transform pipeline, Gold operational assurance feeds | **Sprint 1 (Bronze)** → **Sprint 2 (Silver)** |
| 8. Canonical Data Management | `tenant.org_unit`, `tenant.geo_area` (PostGIS) | `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `CanonicalServiceEvent`, `ExternalReference`, `SourceRecordVersion`, out-of-order event guard | **Sprint 2** |
| 9. Data Quality Engine | `MfaValidationService` pattern | Configurable 8-dimension tenant DQ engine (`ValidationRule`, `ValidationRuleVersion`, `ValidationResult`, `QualityReport`, `RejectedRecord`) + controlled reprocessing | **Sprint 2** |
| 10. Reconciliation Engine | Set-based SQL + staging COPY pattern | `packages/reconciliation`: 1:1, 1:N, N:1, N:M matching, grace periods, fuzzy review candidates, staging-table set-based SQL | **Sprint 3** |
| 11. Business Rules Engine | ADR-0020 closed declarative JSON grammar | `packages/rules-engine`: M360-R001..R012 catalogue, rule builder, historical simulation, suppression & deduplication | **Sprint 4** |
| 12. Exception Management | `tenant.document`, `tenant.audit_event`, SoD (`assertSegregatedActors`) | Full 7-stage lifecycle + Reopened/False Positive/Dismissed, deterministic fingerprints, assignment, investigation workspace, verification | **Sprint 4** |
| 13. Workflow Engine | `@m360/validation` `workflows` schema | `packages/workflow-engine`: state-machine definitions, version pinning, role & evidence guards, SoD | **Sprint 5** |
| 14. SLA Management | `@m360/validation` `calendars` & `sla_policies` schemas, `luxon` | 3 SLA categories (Integration, Exception, Municipal Service Delivery), SA public holiday calendar, business hours, pause conditions | **Sprint 5** |
| 15. Escalation Management | Phase 1 `NotificationModule` + `NotificationProcessor` | Escalation policies, multi-level triggers, outage flood suppression/aggregation | **Sprint 5** |
| 16. Integration Health Monitoring | `@m360/telemetry`, `MessagingResolver` DLQ | `tenant.integration_health_check`, freshness lag, circuit state, Prometheus metrics & Grafana dashboards | **Sprint 1 (foundation)** → **Sprint 6 (full dashboards)** |
| 17. Integration Control Tower | `apps/control-tower` shell, ECharts 6.1, TanStack Table 8.21 | M360 Connect workspace navigation, Sprint 1 Source Systems/Connectors/Health/Sync/Ingestion tabs; full 28-page/view operational Control Tower across Sprints 2–6 | **Sprint 1 (foundation)** → **Sprint 6 (complete)** |
| 18. Integration Reporting | `ResearchExportService` (CSV/XLSX with OWASP escaping) | Scheduled & ad-hoc operational assurance reports, provenance & synthetic disclosure headers | **Sprint 6** |

---

## 4. Updated Dependency Diagram

```mermaid
flowchart TB
  subgraph Clients["Frontend & External Systems"]
    CT["apps/control-tower<br/>(Next.js 16, React 19, M360 Connect UI)"]
    SIM["Simulated Municipal Systems<br/>(SynthCRM, SynthFSM, SynthAsset, SynthBilling)"]
    WH["Authorised External Webhooks / File Drops"]
  end

  subgraph API["apps/api (NestJS 12, GraphQL + REST)"]
    GQL["ConnectResolver (GraphQL)<br/>OIDC → Tenant → Entitlement(connect) → CASL"]
    REST["ConnectController (REST /api/v1/connect)<br/>HMAC Webhooks + File Ingestion"]
    SVC["Connect Services<br/>SourceSystem · Connector · Sync · Health"]
  end

  subgraph Worker["apps/worker (BullMQ 6)"]
    RELAY["OutboxRelayService (SKIP LOCKED)"]
    PROC["ConnectExecutionProcessor<br/>(Queue: connect-execution)"]
    SYNC["ConnectSyncService"]
  end

  subgraph Packages["Workspace Packages"]
    SDK["@m360/integration-sdk (NEW)<br/>MunicipalConnector, REST, Webhook, CSV, JSON, Simulators"]
    DB["@m360/database<br/>PlatformClient + TenantTx (29 forced-RLS tables)"]
    PERM["@m360/permissions<br/>CASL + source_system Layer-3 scope"]
    ST["@m360/shared-types<br/>Queues, DomainEvent, SSRF Guard"]
    STO["@m360/storage<br/>TenantObjectStorage (tenants/{id}/bronze/...)"]
    TEL["@m360/telemetry<br/>OTel Traces + Prometheus Metrics"]
  end

  subgraph Infra["Data & Messaging Tier"]
    PG[("PostgreSQL 17 + PostGIS<br/>m360_platform & m360_tenant_pool (RLS)")]
    VK[("Valkey 9<br/>BullMQ · Rate Limits · Replay Cache · Circuit Breaker")]
    S3[("SeaweedFS / S3<br/>Per-Tenant Immutable Bronze")]
  end

  CT -- "GraphQL + REST" --> GQL & REST
  WH -- "HTTPS + HMAC-SHA256" --> REST
  GQL & REST --> SVC
  SVC --> DB & PERM & STO & SDK & TEL
  SVC -- "atomic tx + outbox" --> PG
  RELAY -- "poll outbox" --> PG
  RELAY -- "enqueue jobId=event.id" --> VK
  VK --> PROC --> SYNC
  SYNC --> SDK & DB & STO & TEL
  SDK -- "SSRF-guarded HTTPS / Mock" --> SIM
  SYNC -- "Bronze gzip + SHA-256" --> S3
  SYNC -- "RLS tx (withTenant)" --> PG
```

---

## 5. Proposed Prisma Model Changes (Full Phase 3 & Sprint 1 Concrete Schema)

All M360 Connect models reside in the **tenant schema** (`packages/database/prisma/tenant/schema.prisma`), carrying `municipality_id UUID NOT NULL`, composite `(municipality_id, ...)` foreign keys, `timestamptz(6)` UTC timestamps, and **forced PostgreSQL RLS** verified by `pnpm db:check-rls`.

### 5.1 Sprint 1 Models (Implemented in Migration `20261217100000_phase3_sprint1_connect_foundation`)

1. **`SourceSystem`** (`tenant.source_system`) — Configurable municipal source system registry (13 categories, authoritative domains, org-unit/entity/department metadata, business/technical owners, classification, operational status, enforced `read_only_mode = true`, optimistic `version`, `is_synthetic`).
2. **`Connector`** (`tenant.connector`) — Connector instance bound to a `SourceSystem` (`connectorType`, `status`, `dataFormat`, `targetEntity`, `expectedFreshnessMinutes`, `readOnly = true`, `lastSyncedAt`, `lastHealthStatus`, `consecutiveFailures`, `circuitState`, `circuitOpenedAt`, `version`, `isSynthetic`).
3. **`ConnectorConfiguration`** (`tenant.connector_configuration`) — Versioned connector configuration (`version`, `configJson`, `configSha256`, `allowedHosts`, `timeoutMs`, `maxRetries`, `backoffBaseMs`, `rateLimitPerMinute`, `circuitBreakerThreshold`, `circuitBreakerCooldownMs`, `isActive`, `createdBy`, `effectiveFrom`).
4. **`ConnectorCredentialReference`** (`tenant.connector_credential_ref`) — Secret reference only (`authType`, `secretRef` with SQL CHECK rejecting raw credentials/tokens/URIs, `headerName`, `rotationPolicyDays`, `lastRotatedAt`, `expiresAt`, `isActive`).
5. **`SyncSchedule`** (`tenant.sync_schedule`) — Cron schedule (`cronExpression`, `timezone`, `syncMode`, `enabled`, `nextRunAt`, `lastTriggeredAt`).
6. **`SyncCheckpoint`** (`tenant.sync_checkpoint`) — Durable incremental watermark (`cursor`, `watermarkAt`, `etag`, `lastPage`, `lastSchemaHash`, `lastBatchChecksum`, `metadataJson`).
7. **`SyncExecution`** (`tenant.sync_execution`) — Full sync history (`triggerType`, `status`, `idempotencyKey` unique per tenant, `correlationId`, `startedAt`, `finishedAt`, `durationMs`, `recordsReceived`, `recordsStored`, `recordsRejected`, `batchesProcessed`, `bytesReceived`, `checkpointBeforeJson`, `checkpointAfterJson`, `bronzeObjectKeys`, `schemaHash`, `schemaDriftDetected`, `errorCategory`, `errorSummary`, `attemptNumber`, `replayedFromExecutionId`, `isSynthetic`).
8. **`IntegrationEvent`** (`tenant.integration_event`) — Immutable Bronze batch / webhook delivery manifest (`connectorId`, `syncExecutionId`, `eventType`, `externalDeliveryId` unique per connector for replay protection, `sourceSchemaHash`, `payloadSha256`, `recordCount`, `byteSize`, `bronzeStorageKey`, `sourceEventAt`, `ingestedAt`, `processingStatus`, `errorSummary`, `isSynthetic`).
9. **`IntegrationHealthCheck`** (`tenant.integration_health_check`) — Health check snapshots (`connectorId`, `status`, `latencyMs`, `httpStatus`, `circuitState`, `freshnessLagSeconds`, `consecutiveFailures`, `message`, `detailsJson`, `checkedAt`).

### 5.2 Sprints 2–5 Planned Models (Deferred to Respective Sprints)

- **Sprint 2 (Schema, Mapping, Canonical & Data Quality):** `SourceSchema`, `SchemaVersion`, `MappingDefinition`, `MappingVersion`, `FieldMapping`, `ValueMapping`, `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `CanonicalServiceEvent`, `ExternalReference`, `SourceRecordVersion`, `ValidationRule`, `ValidationRuleVersion`, `ValidationResult`, `QualityReport`, `TenantRejectedRecord`.
- **Sprint 3 (Reconciliation):** `ReconciliationDefinition`, `MatchingRule`, `MatchingRuleVersion`, `ReconciliationRun`, `ReconciliationResult`, `MatchCandidate`, `ReconciliationEvidence`.
- **Sprint 4 (Rules & Exceptions):** `BusinessRule`, `RuleVersion`, `RuleExecution`, `RuleSimulation`, `RuleSimulationResult`, `Exception`, `ExceptionAssignment`, `ExceptionComment`, `ExceptionResolution`, `ExceptionEvidence`, `ExceptionStatusHistory`.
- **Sprint 5 (Workflow, SLA & Escalation):** `WorkflowDefinition`, `WorkflowVersion`, `WorkflowState`, `WorkflowTransition`, `WorkflowInstance`, `WorkflowExecutionHistory`, `SLAPolicy`, `SLAPolicyVersion`, `SLATarget`, `SLAClock`, `SLAEvent`, `EscalationPolicy`, `Escalation`.

---

## 6. Phase 3 Six-Sprint Implementation Backlog

| Sprint | Focus | Key Deliverables |
|---|---|---|
| **Sprint 1 (Active)** | Integration Foundation | Architecture assessment, `SourceSystem` registry, `@m360/integration-sdk`, REST/Webhook/CSV/JSON connectors, extension interfaces, connector config & secret refs, connection testing, sync execution history, health monitoring foundation, simulated CRM & FSM (8 metros), outbox-driven BullMQ `connect-execution` worker, Control Tower M360 Connect Sprint 1 UI, end-to-end demo & isolation tests |
| **Sprint 2** | Schema, Mapping, Canonical & Data Quality | Schema registry & compatibility checks, declarative JSON data mapping engine + previews, GraphQL/SFTP/safe-Excel connectors, Silver canonical models (`ServiceRequest`, `WorkOrder`, `AssetReference`, `ServiceEvent`, `ExternalReference`, `SourceRecordVersion`) with out-of-order protection, 8-dimension DQ engine & rejected-record reprocessing |
| **Sprint 3** | Reconciliation Engine | `packages/reconciliation`, configurable 1:1 / 1:N / N:1 / N:M matching, set-based PostgreSQL staging SQL, grace periods & completeness guards, duplicate/missing/stale/status/amount classifications, fuzzy review candidates & Matching Review UI |
| **Sprint 4** | Business Rules & Exception Management | `packages/rules-engine` (M360-R001..R012, declarative JSON, simulation, suppression), full Exception lifecycle (`Detected → Closed`, Reopened, False Positive, Dismissed), deterministic deduplication fingerprints, assignment, Investigation Workspace, SoD verification |
| **Sprint 5** | Workflow, SLA & Escalation | `packages/workflow-engine` (state machine, version pinning, evidence & role guards), 3 SLA categories with SA public holidays & business-hour clocks, pause states, multi-level escalations & outage flood suppression reusing Phase 1 `NotificationModule` |
| **Sprint 6** | Control Tower & Enterprise Hardening | Full Integration Control Tower metrics & drill-down dashboards, operational reports, Grafana dashboards, k6 load benchmarks (100 concurrent users, 100k reconciliation < 10 min), precision/recall ≥ 95% benchmark verification, security & failure-recovery testing, backup restore validation, full 8-metro demo deployment guide |

---

## 7. Sprint 1 Task Breakdown

1. **Architecture & Governance Docs:** `M360_CONNECT_PRD.md`, `PHASE_3_IMPLEMENTATION_PLAN.md`, `INTEGRATION_ARCHITECTURE.md`, `CONNECTOR_SDK.md`, `SOURCE_SYSTEM_REGISTRY.md`, `INTEGRATION_GATEWAY.md`, `OBSERVABILITY.md`, `ADR-0023`.
2. **Integration SDK (`packages/integration-sdk`):** `MunicipalConnector` contract, extension interfaces, `SecretResolver`, DNS-rebinding-safe `SsrfSafeHttpClient` (timeout, retry, exponential backoff + jitter, rate limiter, circuit breaker), `WebhookSignatureVerifier`, `RestApiConnector`, `WebhookReceiverConnector`, `CsvFileConnector`, `JsonFileConnector`, `SimulatedCrmConnector`, `SimulatedFsmConnector`, deterministic 8-metro synthetic dataset + ground-truth generator, local simulated HTTP server helper, comprehensive unit tests.
3. **Database & Forced RLS (`packages/database`):** 9 Sprint 1 tenant models + enums in `prisma/tenant/schema.prisma`, hand-extended SQL migration `20261217100000_phase3_sprint1_connect_foundation` with composite FKs, `read_only = true` & secret-ref-only CHECK constraints, forced RLS on all 9 tables (29/29 verified by `db:check-rls`), `SourceSystemRepository`, `ConnectorRepository`, `SyncExecutionRepository`, `IntegrationHealthRepository`, demo tenant Connect seeder (`seedDemoTenantConnect`).
4. **Shared Types, Permissions & Telemetry:** `QueueName.ConnectExecution`, `ConnectJob`, `DomainEvent` enum (Section 21), Connect job envelope schemas in `@m360/shared-types`; `SourceSystem`, `Connector`, `SyncExecution`, `IntegrationHealth` CASL subjects + `connect:read`/`connect:manage`/`connect:sync` permissions + `sourceSystemWhereForAbility` in `@m360/permissions`; Connect Prometheus metrics in `@m360/telemetry`.
5. **API Module (`apps/api/src/modules/connect`):** `ConnectModule`, `SourceSystemService`, `ConnectorService`, `ConnectIngestionService`, `ConnectResolver` (16 GraphQL ops gated by `@RequireModule('connect')`, `@RequireFeature(...)`, `@CheckPolicies(...)`), `ConnectController` (HMAC-verified webhook receiver `/api/v1/connect/hooks/:tenantSlug/:connectorCode` + authenticated CSV/JSON ingestion `/api/v1/connect/ingest/file`), raw body capture in `bootstrap.ts`, `TenantResolutionService.resolveActiveTenantBySlug`, updated ESLint presentation boundaries, updated `tests/security/authorisation-matrix.yaml`, regenerated `apps/api/schema.gql`.
6. **Worker Processing & Demo (`apps/worker`):** Route `integration.sync_requested` in `OutboxRelayService`, implement `ConnectSyncService` & `ConnectExecutionProcessor` (streaming Bronze S3 landing, SHA-256 checksums, schema-drift detection, idempotent `IntegrationEvent` recording, circuit breaker & controlled failure/recovery domain events), plus executable Sprint 1 Demo script (`apps/worker/src/cli/phase3-sprint1-demo.ts`).
7. **Frontend (`packages/graphql`, `apps/control-tower`):** Add Connect GraphQL operations, run `pnpm graphql:codegen`, add entitlement/permission-gated M360 Connect tab in `ControlTowerShell`, implement `ConnectWorkspacePanel` (Health & Overview, Source Systems, Connectors & Configuration, Sync History & File Ingestion) + Jest/RTL tests.
8. **Verification & Closeout:** Typecheck, lint, format check, `check:repo`, `check:circular`, unit tests, Testcontainers integration tests (RLS isolation, Connect entitlement enforcement, authorisation matrix expansion, webhook HMAC/replay security, SSRF rejection, CSV/JSON ingestion, REST sync, controlled failure & idempotent replay), `db:migrate` + zero Prisma drift + `db:check-rls` (29/29), frontend build, live Sprint 1 demo run, and `PROJECT_CONTEXT.md` + `CHANGELOG.md` updates.

---

## 8. Sprint 1 Acceptance Criteria

| ID | Criterion | Verification Method |
|---|---|---|
| S1-AC1 | `M360 Connect` module & feature entitlements enforced on every Connect GraphQL query/mutation and REST endpoint | Integration test revoking `connect` module returns `FORBIDDEN` + records `SecurityEvent` |
| S1-AC2 | Source systems can be registered & updated with all 13 categories, authoritative domains, and enforced read-only mode | GraphQL integration test + DB CHECK constraint test |
| S1-AC3 | Reusable `@m360/integration-sdk` implements `MunicipalConnector` for REST, Webhook, CSV, JSON, Simulated CRM, Simulated FSM + extension interfaces | Unit tests covering validation, connection test, pagination, backoff, circuit breaker, rate limit, schema discovery |
| S1-AC4 | Versioned connector configurations & secret-reference-only credentials (no raw secrets accepted or returned) | DB CHECK constraint test + API validation test + UI inspection |
| S1-AC5 | Outbound REST connector blocks SSRF (private IPs, metadata IPs, non-allowlisted hosts, DNS rebinding) | Unit & integration security tests |
| S1-AC6 | Inbound webhook receiver verifies HMAC-SHA256 over raw bytes, enforces timestamp tolerance, blocks replay attacks, and writes Bronze before acknowledging | REST integration tests (valid, bad signature 401, stale timestamp 401, duplicate delivery ID idempotent 200) |
| S1-AC7 | CSV & JSON ingestion streams records into per-tenant S3 Bronze storage with SHA-256 manifests and idempotent deduplication | REST integration test + demo run (duplicate file checksum produces 0 duplicate manifests) |
| S1-AC8 | Outbox → BullMQ `connect-execution` worker executes syncs, records `SyncExecution` & `IntegrationHealthCheck`, detects schema drift, handles transient outages (circuit breaker), and recovers cleanly | Worker integration test + live Sprint 1 demo |
| S1-AC9 | Cross-tenant isolation holds across all 9 new tenant tables (29/29 forced RLS) and all new GraphQL operations | `pnpm db:check-rls` + expanded blocking YAML authorisation matrix + cross-tenant integration tests |
| S1-AC10 | Control Tower M360 Connect UI builds cleanly and renders Health, Source Systems, Connectors, Sync History & File Ingestion | `next build` + `ConnectWorkspacePanel.spec.tsx` |

---

## 9. Technical Risks & Mitigation Measures

| Risk ID | Risk | Severity | Mitigation |
|---|---|---|---|
| **R32** | SSRF or DNS rebinding via user-configured REST connector URLs accessing internal VPC/cloud metadata endpoints | **High** | Enforce HTTPS-only + explicit `allowedHosts` allowlist + DNS A/AAAA resolution validation blocking RFC1918/loopback/link-local/IMDS/ULA IPs before socket connect (`SsrfSafeHttpClient`), plus no redirects to non-allowlisted hosts |
| **R33** | Raw credentials leaked via connector config JSON, logs, GraphQL responses, or telemetry spans | **High** | Separate `ConnectorCredentialReference` with SQL CHECK rejecting raw URIs/Bearer/PEM strings; Pino redaction; GraphQL types expose `secretRef` name only; zero credential attributes in OTel spans/metrics |
| **R34** | Webhook spoofing or replay attacks injecting forged or duplicate operational events | **High** | Mandatory HMAC-SHA256 verification over raw request bytes (`timingSafeEqual`), `±300s` timestamp window, unique `(municipality_id, connector_id, external_delivery_id)` constraint, security event logging on auth failures |
| **R35** | Large CSV/JSON/REST ingestion batches causing worker OOM or blocking public Research pipelines | **Medium** | Dedicated `connect-execution` queue isolated from public `ingest`; streaming `csv-parse` & NDJSON chunking (`AsyncIterable<SourceRecordBatch>`); bounded REST upload limit; worker RSS telemetry |
| **R36** | Synthetic operational data mistaken for real municipal system performance | **High** | Mandatory `is_synthetic = true` on all simulated records/connectors/source systems, persistent Control Tower synthetic banner, refusal to seed demo connectors in production (`AGENTS.md C7`) |
| **R37** | Repeated retries or replays causing duplicate operational events or alert storms during municipal outages | **Medium** | Deterministic `idempotencyKey` on `SyncExecution` & BullMQ `jobId`, unique `(connector_id, external_delivery_id)` on `IntegrationEvent`, per-connector circuit breaker pausing calls while upstream is down |
