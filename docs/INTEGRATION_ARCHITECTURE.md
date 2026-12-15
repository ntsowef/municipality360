# M360 Connect — Enterprise Integration Architecture

**Version:** 1.0 (Phase 3 Sprint 1) · **Date:** 2026-12-14 · **Related:** [ARCHITECTURE](ARCHITECTURE.md), [INTEGRATION_SPECIFICATION](INTEGRATION_SPECIFICATION.md), [CONNECTOR_SDK](CONNECTOR_SDK.md), [INTEGRATION_GATEWAY](INTEGRATION_GATEWAY.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md)

## 1. Architectural Boundary

M360 Connect extends the Phase 1/2 modular monolith without introducing microservices, Kafka, Kubernetes, or Python services (ADR-0001, ADR-0013, ADR-0019):

- **Control Plane (`m360_platform.control`):** Manages tenant onboarding, database placement (T1/T2/T3), and `connect` module/feature entitlements (`connect.ingestion_pipelines`, `connect.connector_health`).
- **Tenant Operational Database (`m360_tenant_pool` / dedicated `m360_tenant_<code>`, schema `tenant`):** Owns all municipal source systems, connectors, configurations, credential references, schedules, checkpoints, sync executions, Bronze manifests (`integration_event`), and health checks — all protected by forced PostgreSQL RLS (`m360.tenant_id`).
- **Per-Tenant Bronze Storage (`@m360/storage`):** Immutable gzipped raw payloads written strictly under `tenants/<tenantId>/bronze/connect/<connectorCode>/<executionId>/...` with SHA-256 digests verified on read and recorded in `tenant.integration_event`.
- **Event-Driven Execution (`tenant.outbox_event` → `OutboxRelayService` → BullMQ `connect-execution`):** Every sync request commits state + audit + outbox atomically in one tenant transaction before any worker job is enqueued (ADR-0017).

## 2. End-to-End Sprint 1 Data Flow

```mermaid
sequenceDiagram
  participant OP as Operator / Scheduler
  participant API as apps/api (ConnectResolver)
  participant DB as Tenant PostgreSQL (Forced RLS)
  participant RELAY as OutboxRelayService
  participant Q as Valkey BullMQ (connect-execution)
  participant W as ConnectExecutionProcessor
  participant SDK as @m360/integration-sdk
  participant S3 as Tenant S3 Bronze

  OP->>API: startSynchronization(connectorId) [Idempotency-Key]
  API->>DB: BEGIN withTenant → create SyncExecution(queued) + AuditEvent + OutboxEvent(integration.sync_requested) → COMMIT
  RELAY->>DB: FOR UPDATE SKIP LOCKED claim outbox
  RELAY->>Q: enqueue connect.execute_sync (jobId = event.id)
  Q->>W: deliver job (tenantId, executionId, correlationId)
  W->>DB: withTenant → mark SyncExecution(running) + emit integration.started
  W->>SDK: connector.fetchRecords(ctx, checkpoint) [SSRF + DNS-rebinding guard + retry + circuit breaker]
  loop Each streamed SourceRecordBatch
    W->>S3: putBytes(tenants/{tenantId}/bronze/connect/..., gzipped JSON, SHA-256)
    W->>DB: insert IntegrationEvent manifest (idempotent on external_delivery_id)
  end
  W->>DB: update SyncCheckpoint + SyncExecution(completed) + IntegrationHealthCheck + emit data.ingested & integration.completed
```

## 3. Webhook & File Ingestion Flows (REST `/api/v1/connect`)

### 3.1 Inbound Authenticated Webhooks (`POST /api/v1/connect/hooks/:tenantSlug/:connectorCode`)

1. Resolve active tenant via `TenantResolutionService.resolveActiveTenantBySlug(tenantSlug)` — fail closed (`404`/`403`) if inactive or missing `connect` + `connect.ingestion_pipelines` licence.
2. Load active `webhook` connector, active `ConnectorConfiguration`, and `ConnectorCredentialReference` inside `withTenant`.
3. Resolve HMAC secret via `SecretResolver` (never persisted in DB or logged).
4. Verify `X-M360-Signature: sha256=<hex>` over exact raw request bytes (`crypto.timingSafeEqual`) and verify `X-M360-Timestamp` within configured replay window (`±300s`). Failures return `401 Unauthorized` and write `tenant.security_event` (`webhook.auth_failed`).
5. Enforce replay protection via `X-M360-Delivery-Id` unique constraint `(municipality_id, connector_id, external_delivery_id)`: duplicate delivery IDs return `200 OK` `{ status: 'duplicate_ignored', idempotent: true }` without writing duplicate Bronze objects.
6. Write gzipped raw payload to tenant S3 Bronze storage **before** returning `202 Accepted`, then atomically persist `SyncExecution`, `IntegrationEvent`, `IntegrationHealthCheck`, and `OutboxEvent` (`data.ingested`).

### 3.2 Operational File Ingestion (`POST /api/v1/connect/ingest/file`)

- Protected by OIDC + MFA + `TenantGuard` + `ModuleEntitlementGuard(connect, connect.ingestion_pipelines)` + `PoliciesGuard(create, SyncExecution)`.
- Validates file size limit, format (`csv` or `json`), and parses via `@m360/integration-sdk` (`CsvFileConnector` / `JsonFileConnector`) to extract row count, schema signature, and drift flags.
- Computes deterministic SHA-256 over the original file payload; re-submitting the same file to the same connector with the same checksum or `Idempotency-Key` is idempotent (zero duplicate manifests).

## 4. Reliability & Failure-Handling Model

| Control | Implementation |
|---|---|
| **Idempotency** | `SyncExecution.idempotencyKey` unique per tenant; `IntegrationEvent(connector_id, external_delivery_id)` unique per tenant; BullMQ `jobId = outboxEvent.id` |
| **Error Classification** | `retryable` (HTTP 408, 429, 5xx, timeout, network reset) vs `unrecoverable` (HTTP 400/401/403/404, SSRF/DNS block, invalid config, invalid format → BullMQ `UnrecoverableError`) |
| **Exponential Backoff + Jitter** | Configurable `backoffBaseMs` and `maxRetries` at both SDK HTTP level and BullMQ queue level |
| **Circuit Breaker** | Per-connector failure counter & state (`closed` → `open` after `circuitBreakerThreshold` consecutive failures → `half_open` after `circuitBreakerCooldownMs`); open circuit fails fast without hammering degraded municipal systems and records `IntegrationHealthCheck(failing)` + `integration.failed` |
| **Controlled Replay** | `retrySynchronization(executionId)` creates a linked replay execution (`replayedFromExecutionId`), audited in `tenant.audit_event`, preserving original checkpoint & Bronze lineage |
| **Schema Drift Detection** | Every sync hashes the discovered field/type signature (`schemaHash`) and compares against `SyncCheckpoint.lastSchemaHash`, flagging `schemaDriftDetected = true` without silently discarding records |

## 5. Medallion Extension (Bronze → Silver → Gold)

- **Bronze (Sprint 1 — Live):** Immutable tenant S3 payloads (`tenants/<tenantId>/bronze/connect/...`) + `tenant.integration_event` manifests + `tenant.sync_execution` lineage.
- **Silver (Sprint 2):** Schema validation + declarative JSON data mapping → canonical `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `CanonicalServiceEvent`, `ExternalReference`, `SourceRecordVersion`.
- **Gold (Sprints 3–5):** Reconciliation results, Data Quality reports, Rule executions, Exceptions, SLA clocks, and Control Tower management intelligence.
