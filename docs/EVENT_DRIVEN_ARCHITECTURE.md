# Event-Driven Architecture (Outbox, BullMQ Queues & Versioned Domain Events)

**Version:** 1.0 (Phase 3 — Sprint 1) · **Related:** [ARCHITECTURE](ARCHITECTURE.md), [INTEGRATION_ARCHITECTURE](INTEGRATION_ARCHITECTURE.md), [OBSERVABILITY](OBSERVABILITY.md), [ADR-0017](adr/0017-bullmq-valkey-outbox.md)

## 1. Core Guarantees

Municipal360 uses **PostgreSQL transactional outbox (`tenant.outbox_event`)** paired with **BullMQ 6 on Valkey 9 (`maxmemory-policy: noeviction`)** to guarantee reliable, tenant-isolated asynchronous processing without dual-write races:

1. **Transactional outbox atomicity:** Request handlers commit domain state, `tenant.audit_event`, and `tenant.outbox_event` inside the same `withTenant` transaction. Jobs are never enqueued for uncommitted data.
2. **Leader-locked polling (`OutboxRelayService`):** Workers acquire a short Valkey lease and claim pending outbox rows per active tenant using `FOR UPDATE SKIP LOCKED`, routing each event to its dedicated BullMQ queue with deterministic `jobId = outboxEvent.id`.
3. **At-least-once delivery with idempotent consumers:** Every worker validates the typed Zod envelope (`@m360/shared-types`), re-verifies tenant status (`TenantStatus.active`) in `control.tenant`, runs inside `withTenant` forced-RLS transactions, and deduplicates via `tenant.inbox` (`processOnce`), `SyncExecution.idempotencyKey`, and `IntegrationEvent(municipality_id, connector_id, external_delivery_id)`.
4. **Error classification & DLQ replay:** Transient failures (HTTP 429/5xx, network timeout, open circuit cooldown) retry with exponential backoff; permanent failures (malformed envelope, invalid credentials, SSRF block, unsupported connector) throw BullMQ `UnrecoverableError` to quarantine immediately without pointless retries. Dead letters are inspected and replayed per tenant with full audit logging via `deadLetterJobs` / `replayDeadLetterJob`.

## 2. Queue Topology (`packages/shared-types/src/queues.ts`)

| Queue Name (`QueueName`) | Producer | Consumer (`apps/worker`) | Purpose |
|---|---|---|---|
| `platform` | API / CLI | `PlatformHeartbeatProcessor` | Readiness heartbeats & platform control jobs |
| `domain-events` | `OutboxRelayService` | `DomainEventsProcessor` | Generic tenant domain event inbox consumers |
| `notifications` | `OutboxRelayService` | `NotificationProcessor` | In-app & SMTP email dispatch (`SmtpEmailAdapter` / `NoopEmailAdapter`) |
| `ingest` | API / Scheduler | `ResearchIngestProcessor` | Public data ingestion (National Treasury MFA, OCDS 1.1) |
| `transform` | API / Worker | `ResearchTransformProcessor` | Silver transforms & Q1–Q9 validation |
| `analytics` | API / Worker | `ResearchAnalyticsProcessor` | Indicators, Gold materialized view refresh, peer benchmarks |
| `reports` | `OutboxRelayService` | `ResearchReportsProcessor` | Async attributed CSV/XLSX exports |
| **`connect-execution`** *(Phase 3 S1)* | `OutboxRelayService` | `ConnectExecutionProcessor` | **Tenant-scoped M360 Connect connector syncs (`connect.execute_sync`)** |

*Planned Sprint 2–5 queues (created when their first processor ships per ADR-0019):* `connect-mapping`, `connect-quality`, `connect-reconciliation`, `connect-rules`, `connect-sla`.

## 3. Versioned Domain Events (`DomainEvent`)

Defined in `packages/shared-types/src/queues.ts`. Every event payload includes `eventVersion`, `correlationId`, tenant scope (`municipalityId` from the outbox row), and UTC timestamps, and **never** includes resident PII, raw credentials, or raw source payloads:

| Event Topic | Lifecycle Stage | Status |
|---|---|---|
| `integration.sync_requested` | Outbox trigger routed to `connect-execution` (`ConnectJob.ExecuteSync`) | **Active (Sprint 1)** |
| `integration.started` | Emitted when `ConnectSyncService` marks a `SyncExecution` `running` | **Active (Sprint 1)** |
| `integration.completed` | Emitted when a sync completes with record/batch/drift summary | **Active (Sprint 1)** |
| `integration.failed` | Emitted on sync failure with classified `errorCategory`, `retryable`, `circuitState` | **Active (Sprint 1)** |
| `integration.recovered` | Emitted when a previously degraded/failing/open-circuit connector succeeds | **Active (Sprint 1)** |
| `data.ingested` | Emitted when Bronze objects & `IntegrationEvent` manifests land (REST, Webhook, File, Sim) | **Active (Sprint 1)** |
| `data.validation.failed` | Data quality rejection / quarantine event | Sprint 2 |
| `canonical.record.updated` | Silver canonical entity insert / versioned update | Sprint 2 |
| `reconciliation.started` / `reconciliation.completed` | Reconciliation run lifecycle | Sprint 3 |
| `rule.triggered` | Business rule evaluation match | Sprint 4 |
| `exception.detected` / `exception.assigned` / `exception.resolved` / `exception.verified` | Exception management lifecycle | Sprint 4 |
| `sla.approaching` / `sla.breached` | SLA clock threshold and breach triggers | Sprint 5 |

## 4. Controlled Replay & Worker Recovery

- **Operator replay:** `retrySynchronization(executionId)` creates a new linked `SyncExecution` (`triggerType = replay`, `replayedFromExecutionId`, incremented `attemptNumber`) and publishes a fresh `integration.sync_requested` outbox event.
- **Zero duplicates on replay:** If a worker is killed mid-sync or an operator replays an execution, already-landed batches hit the composite unique constraint `(municipality_id, connector_id, external_delivery_id)` on `tenant.integration_event` and are cleanly skipped (`duplicateBatchesSkipped`, `recordsStored = 0`). Completed `SyncExecution` rows short-circuit immediately (`skipped_already_completed`).
- **Graceful shutdown:** NestJS `enableShutdownHooks()` closes BullMQ workers cleanly, draining active jobs before exit and releasing Valkey leader locks.
