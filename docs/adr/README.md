# Architecture Decision Records

ADRs are never deleted. A replaced decision is marked **Superseded** and links to its successor, so the reasoning stays traceable.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-modular-monolith.md) | API-first modular monolith; no microservices or Kubernetes yet | Proposed (amended by 0013: NestJS, not Django) |
| [0002](0002-postgresql-postgis.md) | PostgreSQL + PostGIS as the primary data store; no cloud data warehouse | Proposed |
| [0003](0003-tenancy-model.md) | Tenancy: control plane + database per tenant | **Superseded** by 0015 |
| [0004](0004-medallion-data-layers.md) | Bronze/Silver/Gold layers on object storage and PostgreSQL | Proposed |
| [0005](0005-configuration-engine.md) | Configuration engine with versions and effective dates | Proposed (amended by 0020) |
| [0006](0006-outbox-messaging.md) | Transactional outbox, RabbitMQ, Celery | **Superseded** by 0017 |
| [0007](0007-polars-and-deferred-components.md) | Polars for transformations; defer specialised components | **Superseded** by 0018 |
| [0008](0008-identity-oidc.md) | Keycloak or municipal OIDC with mandatory MFA | Proposed |
| [0009](0009-read-only-assurance-mode.md) | Read-only assurance mode; no automated adverse action | Proposed |
| [0010](0010-public-data-live-api.md) | Municipal Finance data via the live API, bulk files as fallback | Proposed |
| [0011](0011-local-dev-stack.md) | Local development stack (Python era) | **Superseded** by 0013 |
| [0012](0012-synthetic-data-policy.md) | Synthetic demonstration data policy | Proposed |
| [0013](0013-typescript-platform-baseline.md) | **TypeScript platform baseline and verified versions** (re-baselines Phase 0) | Proposed |
| [0014](0014-graphql-first-api.md) | GraphQL-first API (Apollo, code-first); REST for integrations | Proposed |
| [0015](0015-tenancy-rls-and-placement.md) | Tenancy: municipality ownership, row-level security, pooled or dedicated placement | Proposed |
| [0016](0016-prisma-with-sql-repositories.md) | Prisma for standard access; SQL repositories for PostGIS, RLS and bulk loads | Proposed |
| [0017](0017-bullmq-valkey-outbox.md) | BullMQ on Valkey with a transactional outbox and idempotent consumers | Proposed |
| [0018](0018-node-streams-data-processing.md) | Data processing with Node.js streams and SQL; DuckDB/Arrow only on evidence | Proposed |
| [0019](0019-monorepo-and-app-consolidation.md) | pnpm/Turborepo monorepo; combine logical apps until load justifies splitting | Proposed |
| [0020](0020-declarative-rules-and-workflows.md) | Declarative JSON rules and workflows; no user-supplied code | Proposed |
| [0021](0021-authorisation-casl-three-layers.md) | Authorisation with NestJS guards and CASL at resolver, service and repository | Proposed |
| [0022](0022-phase2-research-data-source-registry-and-ingestion.md) | Phase 2 Research data source registry, partitioned MFA medallion pipeline & XLSX security pin | Proposed |
| [0023](0023-phase3-connect-architecture-and-sdk.md) | **Phase 3 M360 Connect tenant-scoped integration architecture & reusable Connector SDK** | Proposed |
| [0024](0024-phase4-revenue-service-indigent-architecture.md) | **Phase 4 product architecture (M360 Revenue, M360 Service & M360 Indigent), 12-product non-coercive catalogue & exact tariff engine** | Proposed |
| [0025](0025-phase5-governance-architecture.md) | **Phase 5 M360 Governance architecture, independent licensing, versioned IDP/Strategic Planning & C9 regulatory boundary** | Proposed |

Status becomes **Accepted** when the Phase 0 package is approved. New ADRs use [0000-template.md](0000-template.md).
