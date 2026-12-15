# ADR-0017: BullMQ on Valkey with a transactional outbox

- **Status:** Proposed · **Date:** 2026-12-12 · **Supersedes:** ADR-0006

## Context

The brief mandates BullMQ on Redis or Valkey, a transactional outbox, at-least-once delivery, idempotent consumers, dead-letter handling, replay controls and correlation IDs. It allows RabbitMQ only if integration requirements justify it. ADR-0006 chose RabbitMQ and Celery, both now out of scope.

## Decision

- **Valkey 9** (BSD licence, Redis-compatible) is the BullMQ backend, configured with `maxmemory-policy noeviction` (eviction would silently lose jobs) and append-only persistence. HA deployments use a primary, a replica and Sentinel.
- **Queues per workload class**, each with its own worker deployment, concurrency and memory limit: `platform`, `ingest`, `transform`, `recon`, `rules`, `notify`, `reports`, `analytics`, `archive`. A queue is created when a module needs it.
- **Job envelope** (`packages/shared-types`): `idempotencyKey` (also used as the BullMQ `jobId`, so duplicate enqueues are no-ops), `correlationId`, `tenantId` (null only for platform jobs), `requestedAt`, `payload`. Workers validate the envelope with Zod. A malformed job throws `UnrecoverableError`: no retries, and it stays in the failed set for review.
- **Transactional outbox:** a domain change and its event are written in the same PostgreSQL transaction (`outbox_event`). An outbox relay (in the worker deployment) polls committed rows with `FOR UPDATE SKIP LOCKED` and enqueues BullMQ jobs using the event id as `jobId`. Request handlers never enqueue jobs whose effect depends on uncommitted data.
- **Idempotent consumers:** consumers record `(consumer, event_id)` in an `inbox` table in the same transaction as their effect. Redelivery is a no-op.
- **Retries and dead letters:** exponential back-off with jitter, a bounded number of attempts per queue, and then the failed set, which is the dead-letter store. It is surfaced in the M360 Connect UI with replay (role `integration_operator`, audited). Removing failed jobs requires the same role.
- RabbitMQ (or another broker) is reconsidered only if a municipal integration requires AMQP or broker federation. That needs a new ADR.

## Consequences

- Verified 2026-12-12 against real Valkey: end-to-end processing, a duplicate `jobId` as a no-op, and an invalid envelope failing once (`attemptsMade = 1` with `attempts: 5`).
- Valkey becomes stateful infrastructure that must be backed up and monitored (queue depth, failed count, memory).
- BullMQ 6 moved the raw client behind `queue.getBackend().client`; readiness probes use that.

## Alternatives considered

- *RabbitMQ:* stronger routing, but an extra system and not mandated. Not justified by current requirements.
- *PostgreSQL-only queue (e.g. pg-boss):* fewer moving parts, but the brief mandates BullMQ.
