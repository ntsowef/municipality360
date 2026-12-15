# Observability Architecture (OpenTelemetry, Prometheus, Grafana & Loki)

**Version:** 2.0 (Phase 3 COMPLETE — Sprints 1–6) · **Date:** 2026-12-14 · **Related:** [ARCHITECTURE](ARCHITECTURE.md), [INTEGRATION_ARCHITECTURE](INTEGRATION_ARCHITECTURE.md), [EVENT_DRIVEN_ARCHITECTURE](EVENT_DRIVEN_ARCHITECTURE.md), [SECURITY](SECURITY.md), [INFRASTRUCTURE](INFRASTRUCTURE.md)

## 1. Purpose and Design Principles

Municipal360 provides end-to-end operational visibility across GraphQL requests, REST webhooks, file uploads, operational report exports, authenticated SSE streams, external source-system calls, transactional outbox relay, all 12 BullMQ worker queues, and PostgreSQL/PostGIS operations without exposing resident personal information, credentials, or raw source payloads in telemetry (`AGENTS.md` C8).

Core principles:
1. **Composable OpenTelemetry JS v3 (`@m360/telemetry`)** — `@opentelemetry/sdk-trace`, `AsyncLocalStorageContextManager`, and `PrometheusExporter({ preventServerStart: true })` expose `/metrics` directly on API and worker HTTP ports without heavy native/gRPC dependencies or leaked open handles in Jest.
2. **Low-cardinality labels only** — Metrics label strictly by low-cardinality enums (`connector_type`, `trigger_type`, `business_domain`, `strategy`, `classification`, `fact_type`, `severity`, `sla_category`, `level`, `outcome`, `status`, `queue`, `job_name`, `operation_name`, `source`, `dataset`). **Never** attach tenant IDs, record IDs, URLs with query strings, account numbers, or user identifiers to Prometheus labels.
3. **Structured JSON logging with trace correlation (`@m360/logger`)** — Pino logs automatically inject `trace_id`, `span_id`, and `x-correlation-id` via `getActiveTraceLogContext()`, and redact `authorization`, `cookie`, `secret`, `token`, `password`, and `x-api-key` headers.
4. **Zero PII or credentials in spans or metrics** — Outbound HTTP spans record host, HTTP status, and duration only; webhook spans record outcome (`accepted | duplicate | rejected`) only.

## 2. End-to-End Trace Context Propagation

```mermaid
flowchart LR
  UI["Control Tower (Next.js)"] -->|x-correlation-id + W3C traceparent| API["NestJS API (GraphQL / REST / SSE)"]
  API -->|withSpan: graphql / connect.*| PG[(PostgreSQL + tenant.outbox_event)]
  PG -->|correlation_id persisted| Relay["Worker OutboxRelayService"]
  Relay -->|BullMQ envelope + correlationId| Valkey[(Valkey 12 Queues)]
  Valkey --> Sync["ConnectExecutionProcessor"]
  Sync -->|Bronze S3 + data.ingested| Silver["ConnectSilverTransformProcessor"]
  Silver -->|Canonical + DQ| Recon["ConnectReconciliationProcessor"]
  Recon -->|reconciliation.completed| Rules["ConnectRulesEvaluationProcessor"]
  Rules -->|Exceptions + SLA Clocks| SLA["ConnectSlaMonitoringProcessor"]
  SLA -->|Escalations| Notif["NotificationProcessor"]
```

| Boundary | Span / propagation mechanism | Status |
|---|---|---|
| GraphQL requests | Apollo telemetry plugin (`m360_graphql_*`) + `x-correlation-id` echo | Complete (Phase 1–3) |
| REST endpoints (webhooks, file ingest, documents, exports, Connect report downloads, SSE) | `withSpan('m360-api', ...)` + `x-correlation-id` | Complete (Phase 1–3) |
| Connector testing & external HTTP calls | `withSpan('m360-api', 'connect.test_connector')` + `SsrfSafeHttpClient` correlation propagation | Complete (Phase 3 S1) |
| Transactional outbox → BullMQ (12 queues) | `correlation_id` stored on `tenant.outbox_event` and copied into every typed BullMQ job envelope | Complete (Phase 1–3) |
| Bronze ingestion, Silver mapping/DQ, Reconciliation, Rules, Exceptions, Workflows, SLA, Escalations, Reports | Dedicated `withSpan('m360-worker', ...)` spans + `recordConnect*` / `recordResearchReport` / `recordWorkerJob` metrics | Complete (Phase 2–3 S6) |

## 3. Complete Prometheus Metrics Catalogue (`packages/telemetry/src/metrics.ts`)

All metrics are exported in OpenMetrics/Prometheus text format via `GET /metrics` on `apps/api` and optional `WORKER_METRICS_PORT` on `apps/worker` (`100%` unit line coverage on `metrics.ts`).

### 3.1 Platform, API & Worker Queues (Phase 1)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `m360_graphql_operations_total` | Counter | `operation_name`, `operation_type`, `outcome`, `error_code` | Total GraphQL operations executed |
| `m360_graphql_operation_duration_ms` | Histogram | `operation_name`, `operation_type`, `outcome`, `error_code` | GraphQL operation execution latency (ms) |
| `m360_outbox_events_relayed_total` | Counter | `outcome` | Outbox events relayed (`published` / `failed`) |
| `m360_worker_jobs_total` | Counter | `queue`, `job_name`, `outcome` | BullMQ jobs processed (`completed` / `failed` / `unrecoverable`) |
| `m360_worker_job_duration_ms` | Histogram | `queue`, `job_name`, `outcome` | BullMQ worker job duration (ms) |
| `m360_queue_jobs_current` | Gauge | `queue`, `state` | Live queue depth across all 12 queues (`waiting`, `active`, `failed`, `delayed`) |
| `m360_worker_memory_rss_bytes` | Gauge | `source`, `dataset` | Worker process RSS memory (bytes) during ingestion & reconciliation |

### 3.2 M360 Research Public Data Pipeline (Phase 2)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `m360_external_api_requests_total` | Counter | `source`, `operation`, `http_status`, `outcome` | Outbound external public data API requests |
| `m360_external_api_request_duration_ms` | Histogram | `source`, `operation`, `http_status`, `outcome` | Outbound external API latency (ms) |
| `m360_ingestion_records_imported_total` | Counter | `source`, `dataset`, `import_mode` | Public Silver rows loaded |
| `m360_ingestion_records_rejected_total` | Counter | `source`, `dataset`, `import_mode` | Public rows quarantined |
| `m360_ingestion_duration_ms` | Histogram | `source`, `dataset`, `import_mode` | End-to-end public dataset import duration (ms) |
| `m360_data_freshness_lag_seconds` | Gauge | `source`, `dataset` | Elapsed seconds since last successful import |
| `m360_research_reports_generated_total` | Counter | `dataset`, `format`, `outcome` | Attributed Research & Connect CSV/XLSX reports generated |
| `m360_research_report_duration_ms` | Histogram | `dataset`, `format`, `outcome` | End-to-end report generation duration (ms) |

### 3.3 M360 Connect Operational Assurance Suite (Phase 3 Sprints 1–6)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `m360_connect_sync_total` | Counter | `connector_type`, `trigger_type`, `outcome` | Sync executions (`completed`, `partial`, `failed`) |
| `m360_connect_sync_duration_ms` | Histogram | `connector_type`, `trigger_type`, `outcome` | End-to-end sync duration (ms) |
| `m360_connect_records_received_total` | Counter | `connector_type`, `trigger_type` | Records landed into tenant Bronze storage |
| `m360_connect_records_rejected_total` | Counter | `connector_type`, `trigger_type` | Records rejected/quarantined during Connect ingestion |
| `m360_connect_health_checks_total` | Counter | `connector_type`, `status` | Connector health checks (`healthy`, `degraded`, `failing`, `late`, `unknown`) |
| `m360_connect_health_latency_ms` | Histogram | `connector_type`, `status` | Connector test/sync health-check latency (ms) |
| `m360_connect_webhook_events_total` | Counter | `outcome` | Inbound HMAC webhook outcomes (`accepted`, `duplicate`, `rejected`) |
| `m360_connect_reconciliation_runs_total` | Counter | `business_domain`, `strategy`, `outcome` | Reconciliation runs executed |
| `m360_connect_reconciliation_duration_ms` | Histogram | `business_domain`, `strategy`, `outcome` | Reconciliation processing duration (ms) |
| `m360_connect_reconciliation_outcomes_total` | Counter | `business_domain`, `classification` | Reconciled record outcomes across all 11 classifications |
| `m360_connect_rule_evaluations_total` | Counter | `fact_type`, `outcome` | Business rule evaluation passes |
| `m360_connect_rule_evaluation_duration_ms` | Histogram | `fact_type`, `outcome` | Business rule evaluation latency (ms) |
| `m360_connect_exceptions_total` | Counter | `severity`, `event` | Exception lifecycle events (`created`, `deduplicated`, `suppressed`, `resolved`, `verified`, `closed`, `reopened`, `false_positive`) |
| `m360_connect_workflow_transitions_total` | Counter | `entity_type`, `action_code`, `outcome` | Backend-validated workflow transitions (`completed`, `denied`) |
| `m360_connect_sla_evaluations_total` | Counter | `sla_category`, `outcome` | SLA clock evaluation passes |
| `m360_connect_sla_breaches_total` | Counter | `sla_category`, `event` | SLA `approaching` and `breached` transitions |
| `m360_connect_escalations_total` | Counter | `level`, `outcome` | Escalation outcomes (`triggered`, `suppressed_outage_flood`, `acknowledged`) |
| `m360_governance_operations_total` | Counter | `operation`, `outcome` | M360 Governance strategic planning, IDP, and assurance operations (`ok`, `error`; zero PII) |
| `m360_governance_operation_duration_ms` | Histogram | `operation`, `outcome` | M360 Governance operation processing latency (ms) |

## 4. Provisioned Grafana Dashboards (`infrastructure/monitoring/`)

Start the local observability profile:

```bash
docker compose --profile observability up -d
```

Provisioned configuration and dashboards:
- `otel-collector.yaml` — OpenTelemetry Collector (`0.167.0`) OTLP receiver & pipeline
- `prometheus.yml` — Prometheus scrape configuration for API & worker `/metrics`
- `loki-config.yaml` — Grafana Loki (`3.7.11`) structured log store
- `grafana/provisioning/datasources/prometheus.yml` & `loki.yml` — Auto-provisioned data sources
- `grafana/dashboards/m360-platform-overview.json` — Platform API, Outbox & BullMQ overview
- `grafana/dashboards/m360-research-observability.json` — 10-panel M360 Research ingestion, freshness, RSS & report dashboard
- `grafana/dashboards/m360-connect-observability.json` — **12-panel M360 Connect Operational Assurance dashboard** covering connector availability/latency, sync failure rate & duration, Bronze received vs rejected & webhooks, all 5 Connect BullMQ queue depths, reconciliation p95 latency & outcome classifications, rules latency & exception generation, SLA breaches/escalations/flood suppression, Control Tower API p95 & worker RSS memory, and PII-redacted Loki logs

## 5. Alerting & Flood Suppression

- **Integration health degradation:** Alert when `rate(m360_connect_sync_total{outcome="failed"}[15m]) > 0` or `integrationControlTower.failedConnectors > 0` / `lateConnectors > 0`.
- **Webhook abuse or secret drift:** Alert on sustained increases in `m360_connect_webhook_events_total{outcome="rejected"}` alongside `tenant.security_event`.
- **Queue backlog & memory pressure:** Alert when `m360_queue_jobs_current{queue=~"connect-.*",state="waiting"}` grows persistently or `m360_worker_memory_rss_bytes > 536870912` (512 MB).
- **Outage flood suppression:** Multi-level escalations automatically consolidate source-outage alert bursts (`>= outageClusterThreshold` within `outageSuppressionWindowMinutes`) into a single advisory while auditing suppressed escalations under `m360_connect_escalations_total{outcome="suppressed_outage_flood"}`.
