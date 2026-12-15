# ADR-0006: Transactional outbox, RabbitMQ and Celery

- **Status:** Superseded by ADR-0017 (BullMQ on Valkey with a transactional outbox). RabbitMQ and Celery are no longer part of the stack. · **Date:** 2026-12-12

## Context
Domain changes trigger asynchronous work (transformations, rule runs, notifications). Publishing to a broker inside a request risks lost or phantom events.

## Decision
Write events to an outbox table in the same transaction as the change; a relay publishes committed events to RabbitMQ (topic exchange). Celery workers on dedicated queues run jobs. Consumers record processed event ids in an inbox table (idempotency). Failed messages go to dead-letter queues and a dead-letter table with UI replay. Mutating APIs accept `Idempotency-Key`. RabbitMQ uses quorum queues in HA deployments. Valkey provides caching, locks and rate-limit counters, not durable messaging.

## Consequences
- At-least-once delivery with idempotent handling; no lost events on crashes.
- Relay process and inbox tables to operate; small publish latency.

## Alternatives considered
- *Publishing directly from request handlers:* inconsistent on failure.
- *Kafka:* heavier to operate; not needed at current volumes.
- *Redis/Valkey as broker:* weaker durability guarantees.
