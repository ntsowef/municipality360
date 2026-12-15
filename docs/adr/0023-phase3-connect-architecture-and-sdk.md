# ADR-0023: Phase 3 M360 Connect Architecture, Tenant Integration Schema, and Integration SDK

- **Status:** Accepted (Sprint 1 Implementation) · **Date:** 2026-12-14
- **Related:** [ADR-0001](0001-modular-monolith.md), [ADR-0009](0009-read-only-assurance-mode.md), [ADR-0013](0013-typescript-platform-baseline.md), [ADR-0015](0015-tenancy-rls-and-placement.md), [ADR-0017](0017-bullmq-valkey-outbox.md), [ADR-0019](0019-monorepo-and-app-consolidation.md), [ADR-0021](0021-authorisation-casl-three-layers.md), [ADR-0022](0022-phase2-research-data-source-registry-and-ingestion.md)

## Context

Phase 2 introduced a public-data registry (`reference.data_source`, `reference.dataset`, `reference.ingestion_job`) in the platform database (`m360_platform`) for shared National Treasury datasets. Phase 3 introduces **M360 Connect**, which integrates private, tenant-specific municipal operational systems (ERP, CRM, Billing, Metering, Field Services, Asset Management, GIS, Fleet, etc.) and forms the operational assurance foundation for all subsequent Municipal360 products.

We must decide:
1. Where M360 Connect integration metadata, sync history, Bronze manifests, and health records live.
2. How the reusable Connector SDK is packaged and decoupled from NestJS/Prisma.
3. How outbound connector executions and inbound webhooks/file drops are isolated, queued, and secured.
4. How supply-chain rules (zero high/critical CVEs, 3-day release age) affect HTTP and file parsing libraries.

## Decision

1. **Tenant-Owned Integration Schema with Forced RLS:** All M360 Connect tables (`source_system`, `connector`, `connector_configuration`, `connector_credential_ref`, `sync_schedule`, `sync_checkpoint`, `sync_execution`, `integration_event`, `integration_health_check`) live in `packages/database/prisma/tenant/schema.prisma` (`tenant.*`), with `municipality_id UUID NOT NULL`, composite `(municipality_id, ...)` foreign keys, SQL `CHECK` constraints enforcing `read_only = true` and secret-reference-only storage, and forced PostgreSQL RLS (verified by blocking `pnpm db:check-rls`). Public Research registries (`reference.*`) remain strictly separated from private tenant operational systems.
2. **Standalone Pure-TypeScript SDK (`packages/integration-sdk`):** Create `@m360/integration-sdk` implementing `MunicipalConnector`, `ConnectorRegistry`, `SsrfSafeHttpClient` (URL allowlist + DNS-rebinding IP check + timeout + exponential backoff + jitter + token-bucket rate limiter + circuit breaker), `WebhookSignatureVerifier` (HMAC-SHA256 + timestamp tolerance), streaming `CsvFileConnector` (`csv-parse@7.0.3`), `JsonFileConnector`, `RestApiConnector`, deterministic 8-metro `SimulatedCrmConnector` / `SimulatedFsmConnector`, and typed extension interfaces for future protocols (GraphQL, Excel, SFTP, SOAP, XML, SAP OData, ArcGIS, OGC, MQTT, Enterprise Messaging).
3. **Dedicated Tenant Connector Execution Queue (`connect-execution`) + Transactional Outbox:** Add `QueueName.ConnectExecution` and route `integration.sync_requested` outbox events through `OutboxRelayService` so tenant operational syncs never share concurrency budgets with public National Treasury scrapes (`QueueName.Ingest`) and preserve transactional outbox guarantees.
4. **Consolidated Gateway Endpoints in `apps/api` (ADR-0019):** Host inbound HMAC-authenticated webhooks (`POST /api/v1/connect/hooks/:tenantSlug/:connectorCode`) and authenticated CSV/JSON ingestion (`POST /api/v1/connect/ingest/file`) inside `apps/api` under `/api/v1/connect/*`, backed by `@m360/storage` (`tenants/<tenantId>/bronze/connect/...`). Extract a standalone private-network gateway deployable only when a municipal pilot requires an on-premises outbound-only agent.
5. **Zero-CVE Runtime Dependencies:** Use Node 24/26 native `fetch` (undici) + `node:crypto` + `node:dns` + `csv-parse@7.0.3` inside `@m360/integration-sdk` instead of introducing `axios` or `exceljs@4.4.0` (which violates the blocking `pnpm audit --prod --audit-level high` gate per ADR-0022 / R31).
6. **Layer-3 CASL `source_system` Scoping & Entitlement Enforcement:** Enforce `@RequireModule('connect')` and `@RequireFeature('connect.ingestion_pipelines' | 'connect.connector_health')` on every Connect operation, expand `@m360/permissions` with `connect:read`, `connect:manage`, `connect:sync`, and wire existing `ScopeType.source_system` into `sourceSystemWhereForAbility`.

## Consequences

- Tenant operational integrations inherit forced RLS, per-tenant S3 prefix isolation, hash-chained audit trails, and transactional outbox reliability automatically.
- Adding new municipal adapters (SFTP, GraphQL, SAP OData, ArcGIS, MQTT) requires only implementing `MunicipalConnector` and registering it in `ConnectorRegistry`, without modifying core API/worker orchestration.
- Zero new production CVE exposure or `allowBuilds` exceptions are introduced in Sprint 1.
