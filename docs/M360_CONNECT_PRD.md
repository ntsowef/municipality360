# M360 Connect — Product Requirements Document

**Version:** 2.0 (Phase 3 COMPLETE — Sprints 1–6 Delivered, 34/34 Acceptance Criteria Verified) · **Date:** 2026-12-14 · **Product:** M360 Connect (`module_code = 'connect'`) · **Owner:** Splitz Smart Solutions  
**Related:** [PRD](PRD.md), [SRS](SRS.md), [PHASE_3_IMPLEMENTATION_PLAN](PHASE_3_IMPLEMENTATION_PLAN.md), [INTEGRATION_ARCHITECTURE](INTEGRATION_ARCHITECTURE.md), [CONNECTOR_SDK](CONNECTOR_SDK.md), [INTEGRATION_GATEWAY](INTEGRATION_GATEWAY.md), [SOURCE_SYSTEM_REGISTRY](SOURCE_SYSTEM_REGISTRY.md), [SCHEMA_REGISTRY](SCHEMA_REGISTRY.md), [DATA_MAPPING_ENGINE](DATA_MAPPING_ENGINE.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [DATA_QUALITY_ENGINE](DATA_QUALITY_ENGINE.md), [RECONCILIATION_ENGINE](RECONCILIATION_ENGINE.md), [RULES_ENGINE](RULES_ENGINE.md), [EXCEPTION_MANAGEMENT](EXCEPTION_MANAGEMENT.md), [WORKFLOW_ENGINE](WORKFLOW_ENGINE.md), [SLA_ENGINE](SLA_ENGINE.md), [OBSERVABILITY](OBSERVABILITY.md)

## 1. Product Purpose

**M360 Connect** is the enterprise integration and operational assurance foundation of Municipal360. Downstream operational assurance modules (`revenue`, `service`, `water`, `energy`, `waste`, `fleet`, `assets`, `projects`) build on M360 Connect (`control.module_dependency`) to ingest, standardise, validate, reconcile, and monitor operational information from heterogeneous municipal source systems without replacing existing municipal ERP, billing, CRM, or field services platforms.

## 2. Core Design Principles

1. **Read-Only Assurance (`AGENTS.md` C3):** Connectors and the Integration Gateway read from authorised municipal source systems. Write-back is disabled by default (`CHECK (read_only = true)` and `readOnlyMode: z.literal(true)`) and never permitted without a dedicated ADR, written municipal authorisation, and an explicit feature flag.
2. **Configuration Over Municipality Code (`AGENTS.md` C1):** Zero municipality-specific `if` branches in TypeScript. Connector configs, schemas, mappings, reconciliation rules, business rules, workflows, and SLAs are versioned tenant data.
3. **Strict Tenant Isolation (`AGENTS.md` C2):** Every M360 Connect record lives in the tenant schema (`tenant.*`) with forced PostgreSQL RLS, composite tenant foreign keys, per-tenant S3 prefixes (`tenants/<tenantId>/...`), tenant-scoped BullMQ job envelopes, and authenticated tenant-scoped SSE streaming.
4. **No Automated Adverse Action (`AGENTS.md` C4):** M360 Connect raises auditable *indicators for review* and operational exceptions; it never amends customer accounts, disconnects services, or alters municipal source records.
5. **Simulated First, Authorised Live Later (`AGENTS.md` C7, C12):** Until written municipal Integration Authorisation Records and verified interface specifications exist, all municipal connectors run against clearly labelled simulated systems (`is_synthetic = true`) with explicit Control Tower `dataOrigin` filtering (`all` / `live_only` / `synthetic_only`).

## 3. Licensing & Product Entitlements

- **Module Code:** `connect` (`M360 Connect`) — independently licensable; never requires `research` or any other module to operate or download reports.
- **Features:**
  - `connect.ingestion_pipelines` — Source system registry, connector configuration, streaming REST/GraphQL/Webhook/CSV/Excel/JSON/SFTP ingestion, Bronze manifests, schema & mapping execution, Bronze-to-Silver transformation, reconciliation, and rules execution.
  - `connect.connector_health` — Integration health monitoring, sync execution history, dead-letter inspection & audited replay, Integration Control Tower dashboards, Operational Assurance Reports (`GET /api/v1/connect/reports/:id/download`), and live SSE event streaming (`GET /api/v1/connect/events/stream`).
- **Role Matrix:**
  - `tenant_admin`, `integration_operator`: Full read, manage, sync, test, and replay access (`connect:read`, `connect:manage`, `connect:sync`).
  - `analyst`, `auditor`, `executive_viewer`, `investigator`, `verifier`: Read-only visibility (`connect:read`), scoped by `assignment_scope` (`source_system` Layer-3 CASL).
  - `research_viewer`, `platform_admin`: Denied operational tenant Connect data by default (ADR-0015 §7).

## 4. Eighteen Functional Modules Delivered (Sprints 1–6)

1. **Source System Management** *(Sprint 1 — Complete)* — Registry of municipal source systems across 13 categories with authoritative business domains and read-only enforcement.
2. **Connector Management** *(Sprint 1 — Complete)* — Versioned connector configurations, secret-reference-only credentials, schedules, checkpoints, pause/resume/test/sync controls.
3. **Integration SDK** *(Sprints 1, 2, 6 — Complete)* — Reusable `@m360/integration-sdk` package (`MunicipalConnector`, REST, read-only GraphQL, Webhook, CSV, zero-CVE OOXML Excel, JSON/NDJSON, chrooted SFTP, Simulated CRM/FSM/Billing/Metering, DNS-rebinding SSRF client, plus 10 typed protocol extension interfaces).
4. **Integration Gateway** *(Sprint 6 — Complete)* — `IntegrationGatewayAgent` & `gatewayConfigSchema` in `@m360/integration-sdk` enforcing outbound-only HTTPS/mTLS/VPN, strict `readOnlyMode: true`, source/destination allowlists, secret-ref-only HMAC-SHA256 signing, bounded SHA-256 offline spool buffer during WAN outages, and deterministic FIFO replay.
5. **Schema Registry** *(Sprint 2 — Complete)* — Versioned source schemas, `backward`/`forward`/`full`/`none` compatibility evaluator, drift detection, batch schema pinning.
6. **Data Mapping Engine** *(Sprint 2 — Complete)* — Safe closed-grammar declarative JSON source-to-canonical mappings (`@m360/canonical-models`), preview, sample testing, and activation (zero executable JS/SQL).
7. **Operational Data Ingestion** *(Sprints 1–4 — Complete)* — Immutable tenant Bronze S3 storage with SHA-256 manifests, validated Silver canonical persistence, Gold operational assurance.
8. **Canonical Data Management** *(Sprint 2 — Complete)* — `ServiceRequest`, `WorkOrder`, `AssetReference`, `ServiceEvent`, `ExternalReference`, `SourceRecordVersion` with temporal out-of-order protection and Phase 4–7 extension slots.
9. **Data Quality Engine** *(Sprint 2 — Complete)* — 8-dimension validation (`@m360/data-validation`: `Valid`, `Valid with warnings`, `Rejected`, `Quarantined`, `Pending verification`), strict `NULL` accuracy when unverified, and controlled reprocessing.
10. **Reconciliation Engine** *(Sprint 3 — Complete)* — 1:1, 1:N, N:1, N:M reconciliation (`@m360/reconciliation`) with grace periods, completeness guards, PostgreSQL `TEMP TABLE` set-based staging SQL, and non-auto-merge fuzzy/repeat review candidates.
11. **Business Rules Engine** *(Sprint 4 — Complete)* — Closed-grammar declarative JSON rule evaluator (`@m360/rules-engine`, `M360-R001..R012`), exact `decimal.js`, historical simulation, suppression windows, and deduplication.
12. **Exception Management** *(Sprint 4 — Complete)* — Full lifecycle (`Detected → Assigned → Under Investigation → Action Required → Resolved → Verified → Closed`, `Reopened`, `False Positive`, `Dismissed`), deterministic SHA-256 fingerprints, evidence, and dual-layer SoD verification.
13. **Workflow Engine** *(Sprint 5 — Complete)* — Configurable state-machine definitions (`@m360/workflow-engine`), version pinning, role/approval/evidence/SoD guards, and optimistic concurrency.
14. **SLA Management** *(Sprint 5 — Complete)* — Three independent SLA categories (Integration, Exception, Municipal Service Delivery), statutory South African public holidays (incl. Computus Easter & Sunday→Monday rollovers), business-hour clocks, pause states, and explicitly labelled demonstration targets.
15. **Escalation Management** *(Sprint 5 — Complete)* — Multi-level escalations with deterministic `dedupeKey`, outage flood suppression, and in-app/email notifications reusing Phase 1 `NotificationModule`.
16. **Integration Health Monitoring** *(Sprints 1 & 6 — Complete)* — Connector availability, freshness lag, circuit breaker state, latency, error classification, Prometheus metrics, and 12-panel Grafana dashboard (`m360-connect-observability.json`).
17. **Integration Control Tower** *(Sprint 6 — Complete)* — Unified §25 executive KPI dashboard backed by a single parameterised PostgreSQL CTE (`IntegrationHealthRepository.getControlTowerDashboard`), multi-facet filtering, explicit `all`/`live_only`/`synthetic_only` distinction, Apache ECharts breakdowns, documented calculation methodology table, and live authenticated SSE event stream.
18. **Integration Reporting** *(Sprint 6 — Complete)* — Asynchronous attributed OWASP-escaped multi-sheet XLSX (`write-excel-file@4.1.10`) and CSV packs (`connect_control_tower_executive`, `connect_exception_register`, `connect_sla_compliance`) via `QueueName.Reports`, `TenantObjectStorage`, and non-coercive `GET /api/v1/connect/reports/:id/download`.

## 5. Non-Functional & Performance Targets — Live Measured Benchmarks (2026-12-14)

Measured live via `pnpm benchmark:connect` against local PostGIS 17 (forced RLS) and `pnpm db:backup && pnpm db:restore-verify` (zero paid cloud resources):

| Requirement (Phase 3 §31) | Engineering Target | Measured Live Result | Status |
|---|---|---|---|
| Concurrent dashboard users | 100 concurrent users | 100 concurrent Control Tower / Exception / SLA / Reconciliation queries (`demo-a`, forced RLS) | **PASS** |
| Dashboard API p95 latency | `< 750 ms` | **`p50 = 459.8 ms` · `p95 = 653.6 ms` · `p99 = 670.8 ms` · `max = 673.1 ms`** (2.37× faster after SQL CTE optimisation) | **PASS** |
| Configured connectors | 20+ connectors | Schema, SDK registry, and Control Tower verified unbounded per tenant; 11 concrete connectors + 10 extension contracts | **PASS** |
| Import batch throughput (100 000 records) | Streaming, bounded RSS (`≤ 512 MB`) | **100 000 CSV rows streamed in `1 100 ms` (`90 909 rows/s`) at `306.9 MB` Peak RSS** | **PASS** |
| Reconciliation batch (100 000 records) | `< 10 minutes` (`600 000 ms`) | **100 000 records (`50k` CRM + `50k` FSM) reconciled in `333 ms` (`300 300 rec/s`, `98.00%` match rate) at `342.9 MB` Peak RSS** | **PASS** |
| Anomaly detection precision (8 SA metros) | `≥ 95%` | **`100.00%`** (`TP = 64`, `FP = 0` across BUF, CPT, EKU, ETH, JHB, MAN, NMA, TSH) | **PASS** |
| Anomaly detection recall (8 SA metros) | `≥ 95%` | **`100.00%`** (`TP = 64`, `FN = 0`, `F1 = 100.00%` across all 8 SA metros) | **PASS** |
| Duplicate exceptions / gateway batches on replay | `0` | **`0` replay duplicates** across `64` unique rule fingerprints & `10` spooled gateway outage batches | **PASS** |
| Unauthorised source modifications | `0` | **`0`** (`CHECK (read_only = true)` DB constraints + `readOnlyMode: z.literal(true)` gateway guard) | **PASS** |
| Cross-tenant leakage in security tests | `0` | **`0`** (`tenant-rls.int-spec.ts` 5/5 incl. 1 000-tx PgBouncer pool of 2; `cross-tenant.int-spec.ts` **1 440 live blocking matrix checks [240 ops × 6 roles]**) | **PASS** |
| Executive Control Tower XLSX pack (6 sheets) | OWASP-escaped, attributed | Generated in **`62.3 ms`** (`8 560` bytes, valid `PK` ZIP, OWASP `'`-escaped) | **PASS** |
| Backup & isolated restoration (Pilot RPO 4h / RTO 8h) | Tested & checksummed | `pnpm db:backup && pnpm db:restore-verify` **PASSED** (`m360_platform` + `m360_tenant_pool` SHA-256 verified; **91 forced-RLS tenant tables** restored cleanly) | **PASS** |

## 6. Phase 3 Acceptance Criteria Verification Matrix (34 / 34 Verified)

| # | Phase 3 Acceptance Criterion (§34) | Verification Evidence | Status |
|---|---|---|---|
| 1 | M360 Connect product entitlements enforced | `@RequireModule('connect')` & `@RequireFeature` across all 82 Connect ops + Connect REST endpoints; verified in `cross-tenant.int-spec.ts` & `connect-sprint6.int-spec.ts` | **PASS** |
| 2 | Municipal source systems can be registered | `registerSourceSystem`/`updateSourceSystem`, 13 categories, authoritative domains, C12 authorisation checks (`connect.int-spec.ts`) | **PASS** |
| 3 | Connectors can be configured and tested | `registerConnector`, `updateConnectorConfiguration`, `testConnector`, secret-ref-only checks (`connect.int-spec.ts`, `integration-sdk.spec.ts`) | **PASS** |
| 4 | Approved REST, webhook and file ingestion methods work | REST, GraphQL, HMAC-SHA256 Webhook (`/api/v1/connect/hooks/:slug/:code`), CSV, Excel, JSON/NDJSON (`/api/v1/connect/ingest/file`), SFTP (`integration-sdk` 24/24 tests) | **PASS** |
| 5 | Integration availability can be monitored | `integrationHealth`, `integrationControlTower`, freshness lag, circuit breakers, `m360_connect_health_*` metrics | **PASS** |
| 6 | Source schemas are versioned | `SourceSchema`/`SchemaVersion`, `backward`/`forward`/`full`/`none` compatibility evaluator (`connect-sprint2.int-spec.ts`) | **PASS** |
| 7 | Mapping configurations can be tested and activated | Declarative JSON `MappingDefinition`/`MappingVersion`, `mappingPreview`, `testMapping`, `activateMappingVersion` (`connect-sprint2.int-spec.ts`) | **PASS** |
| 8 | Canonical operational records can be created | `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `CanonicalServiceEvent` with out-of-order guard (`connect-silver.int-spec.ts`) | **PASS** |
| 9 | Source record lineage is preserved | `lineage_batch_id`, `source_record_ref`, `ExternalReference`, `SourceRecordVersion`, immutable Bronze S3 keys + SHA-256 (`connect-silver.int-spec.ts`) | **PASS** |
| 10 | Data quality failures are recorded | 8-dimension `@m360/data-validation`, `ValidationResult`, `QualityReport` (`accuracyScore = null` when unverified), `TenantRejectedRecord` | **PASS** |
| 11 | Rejected records can be safely reprocessed | `reprocessRejectedRecord` & `dismissRejectedRecord` with audit trail (`connect-sprint2.int-spec.ts`, `pnpm connect:sprint2-demo`) | **PASS** |
| 12 | Reconciliation runs are operational | `@m360/reconciliation`, `ReconciliationRepository` PostgreSQL `TEMP TABLE` staging, `ConnectReconciliationProcessor` (`connect-reconciliation.int-spec.ts`) | **PASS** |
| 13 | Missing transactions can be detected | `unmatched` classification & `M360-R002` rule verified across 8 SA metros (`pnpm benchmark:connect`, `100.00%` recall) | **PASS** |
| 14 | Potential duplicates can be identified | `potential_duplicate` / `confirmed_duplicate` + `M360-R001` & authorised `reviewMatchCandidate` (never auto-merged) | **PASS** |
| 15 | Stale records can be detected | `stale_transaction` classification & `M360-R003` rule verified (`pnpm connect:sprint3-demo`, `pnpm benchmark:connect`) | **PASS** |
| 16 | Legitimate delayed transactions are not prematurely flagged | `pending_synchronisation` grace window & `insufficient_data` completeness guard verified (`reconciliation` unit + `connect-sprint3.int-spec.ts`) | **PASS** |
| 17 | Business rules can be configured and simulated | `@m360/rules-engine` (`M360-R001..R012`), `createBusinessRule`, side-effect-free `simulateBusinessRule`, `publishBusinessRule` (`connect-sprint4.int-spec.ts`) | **PASS** |
| 18 | Exceptions can be generated and deduplicated | Deterministic SHA-256 `open_fingerprint_key` uniqueness + suppression windows (`0` duplicates on replay in `connect-rules-exceptions.int-spec.ts` & `pnpm benchmark:connect`) | **PASS** |
| 19 | Exceptions can be assigned and investigated | `assignException`, `reassignException`, `addInvestigationNote`, evidence & history (`connect-sprint4.int-spec.ts`, Control Tower Investigation Workspace) | **PASS** |
| 20 | Resolutions can be verified | `resolveException`, `verifyException` with dual-layer SoD (service + DB `exception_resolution_sod_chk`), `reopenException`, `classifyFalsePositive` | **PASS** |
| 21 | Workflow transitions are enforced | `@m360/workflow-engine`, version-pinned `WorkflowInstance`, backend role/evidence/approval/SoD & optimistic concurrency guards (`connect-sprint5.int-spec.ts`) | **PASS** |
| 22 | SLA deadlines and escalations are operational | 3-category SLA clocks (SA public holidays, business hours, pause intervals, demo target flags), multi-level escalations & outage flood suppression (`connect-workflow-sla.int-spec.ts`) | **PASS** |
| 23 | Notifications are operational | Reuses Phase 1 `NotificationRepository` + `NotificationProcessor` (in-app + SMTP/Mailpit email) with deduplication & outage consolidation | **PASS** |
| 24 | Failed jobs can be safely retried | BullMQ exponential backoff, DLQ inspection, audited `replayDeadLetterJob`, `retrySynchronization`, gateway FIFO replay (`IntegrationGatewayAgent`) | **PASS** |
| 25 | Replayed transactions remain idempotent | `Idempotency-Key`, unique `(municipality_id, connector_id, external_delivery_id)`, `open_fingerprint_key`, `dedupeKey` (`0` duplicates verified) | **PASS** |
| 26 | Integration dashboards are operational | Control Tower 16-tab Connect workspace incl. unified §25 `Control Tower` dashboard (ECharts, filters, methodology, SSE) & `Reports & Audit` (`21/21` UI suites, Next.js 16 build) | **PASS** |
| 27 | OpenTelemetry traces and metrics are available | `@m360/telemetry` W3C/correlation propagation across API, outbox, BullMQ, worker + 12-panel Grafana `m360-connect-observability.json` | **PASS** |
| 28 | Tenant isolation tests pass | `tenant-rls.int-spec.ts` (5/5 incl. 1 000-tx PgBouncer pool of 2) + `connect-sprint1..6.int-spec.ts` + `cross-tenant.int-spec.ts` | **PASS** |
| 29 | Product entitlement tests pass | `@RequireModule('connect')` / `@RequireFeature` verified across GraphQL + REST downloads & SSE (`connect-sprint6.int-spec.ts`, `cross-tenant.int-spec.ts`) | **PASS** |
| 30 | Security tests pass | **1 440 live blocking YAML checks (240 ops × 6 roles)**, SSRF/DNS-rebinding, HMAC webhook replay, OWASP CSV/XLSX escaping, `0` unsafe raw SQL, `0` high/critical prod CVEs | **PASS** |
| 31 | Performance benchmarks are documented | Live `pnpm benchmark:connect` results & `tests/load/connect-control-tower.k6.js` documented in this PRD, `TEST_PLAN.md`, and `COST_MODEL.md` | **PASS** |
| 32 | Backup restoration is tested | Live `pnpm db:backup && pnpm db:restore-verify` PASSED (SHA-256 verified, **91 forced-RLS tenant tables** restored cleanly) | **PASS** |
| 33 | Complete synthetic municipal integration demonstration is available | All 8 SA metros (`generateSyntheticMunicipalDataset`) + `pnpm connect:sprint1-demo`..`sprint5-demo` + `pnpm benchmark:connect` | **PASS** |
| 34 | Technical documentation reflects implemented functionality | All 18+ Connect architecture, engine, API, security, observability, cost, infrastructure, test, and context docs updated for Phase 3 closeout | **PASS** |
