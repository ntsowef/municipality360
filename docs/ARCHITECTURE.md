# Architecture

**Version:** 0.2 (Phase 0, TypeScript re-baseline) · **Status:** Proposed · **Owner:** Solution architecture
Related: [ADRs](adr/), [MULTI_TENANCY](MULTI_TENANCY.md), [DATABASE_DESIGN](DATABASE_DESIGN.md), [GRAPHQL_API](GRAPHQL_API.md), [REST_API](REST_API.md), [DATA_ENGINEERING](DATA_ENGINEERING.md), [SECURITY](SECURITY.md), [INFRASTRUCTURE](INFRASTRUCTURE.md)

## 1. Drivers

| Driver | Consequence for the design |
|---|---|
| Municipal data is sensitive and politically exposed; POPIA applies | Municipality ownership on every row, row-level security, dedicated databases for metros, South African hosting, minimised personal information |
| Many heterogeneous, poorly documented source systems | Connector SDK with simulated adapters until documentation is authorised; Bronze layer keeps raw payloads; full lineage |
| Eight metros with different rules, tariffs and SLAs | Configuration engine with versions and effective dates; declarative rules; one codebase |
| Small team, constrained municipal budgets | Modular monolith (two deployables), PostgreSQL for nearly everything, no Kubernetes or data warehouse |
| Audit evidence must stand up to the Auditor-General | Immutable Bronze, hash-chained audit log, versioned rules and calculations |
| Four deployment models (shared SaaS, dedicated database, dedicated cloud, municipal private cloud) | Same OCI images everywhere; placement is configuration; OpenTofu + Ansible; no managed-service lock-in |
| Products licensed separately | Module entitlements checked in GraphQL guards, REST guards, job dispatch and UI navigation |
| One language mandated (TypeScript) | NestJS for API and workers, shared contracts in workspace packages (ADR-0013) |

## 2. System context

```mermaid
flowchart LR
  subgraph Municipality["Municipality (tenant)"]
    ERP["ERP / finance (e.g. SAP via approved middleware)"]
    BILL["Billing, metering, prepaid vending"]
    CRM["CRM / call centre"]
    FSM["Field service / work orders"]
    GIS["Municipal GIS"]
    TEL["Fleet telematics, IoT gateways"]
    USERS["Municipal users"]
  end
  NT["National Treasury Municipal Finance API (public)"]
  PUB["Other approved public sources (MDB, AGSA reports, Stats SA)"]
  IDP["Keycloak or municipal OIDC provider"]
  M360["Municipal360"]
  BI["Municipal Power BI (optional)"]
  SPLITZ["Splitz platform operations"]

  ERP & BILL & CRM & FSM & GIS & TEL -- "read-only extracts / APIs / webhooks" --> M360
  NT & PUB -- "published periodic data" --> M360
  USERS -- "HTTPS (web, later mobile)" --> M360
  M360 -- "OIDC" --> IDP
  M360 -- "governed exports / read views" --> BI
  SPLITZ -- "operations, no tenant data by default" --> M360
```

Municipal360 **reads** from municipal systems and never writes back (ADR-0009, AGENTS.md C3). It never controls infrastructure.

## 3. Architecture style

**API-first, GraphQL-first modular monolith** (ADR-0001, ADR-0014) in **TypeScript** (ADR-0013). One codebase, two application images, independently scaled processes:

| Process | Image | Runs | Scales on |
|---|---|---|---|
| `api` | `apps/api` | NestJS + Apollo GraphQL (`/graphql`), REST (`/api/v1`, `/health`) | Request rate, CPU |
| `worker-<queue>` | `apps/worker` | BullMQ processors for one queue class (`ingest`, `transform`, `recon`, `rules`, `notify`, `reports`, `analytics`, `archive`, `platform`) | Queue depth and age |
| `outbox-relay` | `apps/worker` | Moves committed outbox events to BullMQ | Event rate (one active instance, leader-locked) |
| `scheduler` | `apps/worker` | BullMQ job schedulers for timed jobs (connector schedules, SLA timers, refreshes) | Single active instance |
| `migrator` | `packages/database` | `prisma migrate deploy` + reference seed, then exits | Deploy time only |
| `control-tower` | `apps/control-tower` (Sprint 1) | Next.js web app (including the admin area) | Users |

Each worker deployment sets its own concurrency, memory limit and replica count. Extracting a hot domain later means moving its queue processors into a new deployable. Module boundaries (§5) keep that possible.

## 4. Container view

```mermaid
flowchart TB
  subgraph Edge
    NGINX["Nginx reverse proxy + WAF (ModSecurity CRS)"]
  end
  subgraph App["Application tier"]
    WEB["control-tower (Next.js)"]
    API["api (NestJS, Apollo, REST)"]
  end
  subgraph Workers["Worker tier (apps/worker image)"]
    RELAY["outbox-relay"]; SCHED["scheduler"]
    WI["ingest"]; WT["transform"]; WR["recon + rules"]; WN["notify"]; WP["reports"]; WA["analytics"]
  end
  subgraph Data["Data tier (no internet)"]
    PLAT[("PostgreSQL m360_platform: control plane + public reference")]
    POOL[("PostgreSQL m360_tenant_pool: pooled tenants, RLS")]
    DED[("PostgreSQL m360_tenant_CODE: dedicated tenants")]
    S3[("S3 object storage: Bronze, evidence, exports")]
    VK[("Valkey: BullMQ, cache, rate limits")]
  end
  KC["Keycloak / municipal OIDC"]
  OBS["OpenTelemetry → Prometheus · Grafana · Loki"]

  NGINX --> WEB & API
  WEB -- "GraphQL" --> API
  API --> PLAT & POOL & DED & S3 & VK
  RELAY --> POOL & DED
  RELAY --> VK
  SCHED --> VK
  VK --> WI & WT & WR & WN & WP & WA
  WI --> S3
  WT --> S3 & POOL & DED
  WR & WA & WP --> POOL & DED
  WP --> S3
  API -. "JWKS" .-> KC
  App & Workers -. "traces, metrics, logs" .-> OBS
```

## 5. NestJS module architecture

### 5.1 Layers inside a module

Every business module in `apps/api/src/modules/<module>/` (and its processors in `apps/worker/src/processors/<module>/`) uses the same layers. Dependencies point inwards only.

```mermaid
flowchart LR
  P["Presentation<br/>resolvers, REST controllers, processors<br/>(thin: map, authorise, delegate)"] --> A["Application services<br/>use cases, transactions, policy checks, outbox writes"]
  A --> D["Domain<br/>entities, value objects, domain services, rule templates<br/>(pure TypeScript, no Nest, no Prisma)"]
  A --> R["Persistence<br/>repositories (Prisma + tagged-template SQL)"]
  A --> I["Integration adapters<br/>connector SDK implementations"]
  R --> DB[("PostgreSQL")]
```

| Layer | Allowed to import | Never imports |
|---|---|---|
| Presentation (`*.resolver.ts`, `*.controller.ts`, `*.processor.ts`, `*.types.ts`) | Application services, GraphQL/REST DTOs | Prisma client, repositories |
| Application (`*.service.ts`) | Domain, repositories, other modules' **exported** services, outbox | Other modules' repositories or Prisma models for writes |
| Domain (`domain/*.ts`) | Other domain code, `decimal.js`, `luxon` | NestJS, Prisma, HTTP |
| Persistence (`*.repository.ts`) | `@m360/database`, tenant-scoped transaction helper | Presentation |

Rules (ESLint import boundaries from Sprint 1, backlog E1-11):
- Modules talk to each other through exported application services or through domain events via the outbox. Never through another module's repository.
- No circular module dependencies (checked by `madge --circular` in CI).
- CQRS (separate read models) only where it simplifies, for example dashboards reading materialised views.

### 5.2 Module map

**Core platform (Phase 1).**

| Module | Responsibility | Key packages |
|---|---|---|
| `tenancy` | Tenants, placements, tenant context (request, job, subscription), tenant-scoped transactions | `packages/database` |
| `identity` | OIDC token validation, principal, MFA assertion, service accounts | `packages/auth` |
| `authorisation` | CASL abilities, policy guard, field masking | `packages/permissions` |
| `licensing` | Module entitlements, feature flags | — |
| `configuration` | Versioned, effective-dated configuration with maker-checker ([MUNICIPAL_CONFIGURATION](MUNICIPAL_CONFIGURATION.md)) | `packages/validation` |
| `geo` | Wards, regions, service areas, DMAs (PostGIS) | `packages/gis` |
| `audit` | Hash-chained, append-only audit events | — |
| `messaging` | Outbox, inbox, job envelope, dead-letter views | `packages/shared-types` |
| `files` | Secure upload (pre-signed), malware scan, evidence storage | — |
| `notifications` | E-mail and in-app notifications, digests | — |
| `health`, `platform`, `reference` | Probes, platform metadata, public reference data | (exist now) |

**Data and assurance platform (Phases 2–3):** `connect` (connector registry, schedules, health, dead letters), `ingestion` (Bronze writes, manifests), `canonical` (Silver models), `dataquality`, `rules` (`packages/rules-engine`), `reconciliation` (`packages/reconciliation`), `exceptions` (`packages/workflow-engine`), `indicators`, `reporting`.

**Product modules (Phases 2–7):** `research`, `revenue`, `service`, `governance`, `water`, `energy`, `fleet`, `waste`, `assets`, `projects`. **Rule:** product modules depend on the platform, never on each other. Shared data (for example billed consumption used by Water and Revenue) lives in `canonical`.

## 6. Request flow (GraphQL)

```mermaid
sequenceDiagram
  participant C as Client
  participant N as Nginx/WAF
  participant A as api: guards
  participant R as Resolver
  participant S as Application service
  participant Rp as Repository
  participant DB as Tenant DB (RLS)
  C->>N: POST /graphql (Bearer token, x-m360-tenant)
  N->>A: forward (rate limit at edge)
  A->>A: correlation id · throttle · depth/complexity limits · JWT + MFA · tenant ∈ token ∩ control plane · module licensed
  A->>R: principal + tenant context
  R->>S: command/query DTO
  S->>S: CASL object-level checks
  S->>Rp: scoped query
  Rp->>DB: BEGIN; set_config('m360.tenant_id', $tenant, true); SELECT … ; COMMIT
  DB-->>Rp: rows (RLS-filtered)
  Rp-->>S: entities
  S-->>R: result
  R-->>C: explicit output types (no Prisma models)
```

## 7. Multi-tenancy (summary)

Defined in [MULTI_TENANCY](MULTI_TENANCY.md) and ADR-0015: one tenant schema with `municipality_id` and forced RLS, transaction-local tenant context (`SET LOCAL` semantics), pooled or dedicated placement per tenant, `m360_app` without `BYPASSRLS`, and platform operators without tenant access except audited break-glass.

## 8. Event-driven processing

```mermaid
flowchart LR
  subgraph TX["One PostgreSQL transaction"]
    W["state change"] --> OB["outbox_event row"]
  end
  OB --> RL["outbox-relay (SKIP LOCKED)"]
  RL -->|"jobId = event id"| Q[["BullMQ queue (Valkey)"]]
  Q --> PR["processor"]
  PR -->|"inbox(consumer, event_id) + effect in one transaction"| DB[("tenant DB")]
  PR -->|"after N attempts"| FAIL["failed set = dead letters → Connect UI replay"]
```

| Property | How it is achieved |
|---|---|
| No lost or phantom events | Outbox written in the same transaction as the change (ADR-0017) |
| At-least-once delivery | BullMQ retries with exponential back-off and jitter |
| Exactly-once *effect* | Inbox table keyed `(consumer, event_id)`; `jobId` = idempotency key deduplicates enqueues |
| Malformed jobs do not loop | Envelope validated with Zod; invalid → `UnrecoverableError` (verified: one attempt, then failed) |
| Tenant isolation in jobs | `tenantId` in every envelope; worker opens tenant-scoped transactions only |
| Traceability | `correlationId` from the originating request in every log line, span and job |
| Back-pressure | Per-queue concurrency, rate limiters, and streaming chunk sizes ([DATA_ENGINEERING](DATA_ENGINEERING.md)) |
| Replay | Failed jobs replayable by `integration_operator`, audited; Bronze lets any Silver batch be rebuilt |

Queue catalogue and job types: [DATA_ENGINEERING §5](DATA_ENGINEERING.md).

## 9. Data architecture (summary)

Bronze (S3, immutable raw payloads with SHA-256 manifests) → Silver (canonical PostgreSQL tables with `lineage_batch_id`, `source_record_ref`) → Gold (findings, reconciliations, indicators, risk scores, report marts with `rule_version_id` / `calculation_version_id`). Details: [DATA_ENGINEERING](DATA_ENGINEERING.md) and ADR-0004. Processing uses Node streams, `COPY` and set-based SQL (ADR-0018).

## 10. Integration (summary)

A TypeScript connector SDK (`packages/integration-sdk`) with adapters for REST, GraphQL, SOAP, webhooks, SFTP, CSV/XLSX/JSON/XML, GIS services, ERP middleware, metering, field service, telematics and MQTT gateways. Every connector has a configuration, a secret reference, a dataset contract, a mapping and a schedule. **Simulated adapters only** until a municipality provides authorised documentation (AGENTS.md C12). See [INTEGRATION_SPECIFICATION](INTEGRATION_SPECIFICATION.md).

## 11. Frontend

`apps/control-tower` (Sprint 1): Next.js (App Router), React 19, TypeScript strict, Tailwind CSS, shadcn/ui components in `packages/ui`, Apollo Client with GraphQL Code Generator types (`packages/graphql`), React Hook Form + Zod, TanStack Table, Apache ECharts, MapLibre GL JS with self-hosted vector tiles or approved municipal GIS services. Module routes are hidden when not licensed. Synthetic data always shows a banner. Public data always shows its source, period, amount type and import date. Accessibility target WCAG 2.2 AA; initial JavaScript budget ≤ 250 kB gzipped per route.

Mobile (`apps/field-mobile`, Expo + React Native, SQLite offline store, SecureStore for tokens) is introduced only when a module needs field verification (Phase 8 at the latest).

## 12. Security architecture (summary)

[SECURITY](SECURITY.md) and [THREAT_MODEL](THREAT_MODEL.md): OIDC with MFA, CASL authorisation at three layers (ADR-0021), RLS, TLS everywhere, encryption at rest with per-tenant keys for object storage, secrets in OpenBao or a cloud secrets manager, hash-chained audit log, malware scanning, GraphQL cost limits, supply-chain controls (release-age cooling-off, denied install scripts, SHA-pinned CI actions, image scanning).

## 13. Observability

- **Logs:** Pino JSON with `service`, `environment`, `correlationId`, `tenantId` (never personal information; redaction list in `packages/logger`) → Grafana Loki.
- **Traces and metrics:** OpenTelemetry SDK (`packages/telemetry`, Sprint 2) with HTTP, GraphQL, Prisma, pg and BullMQ instrumentation → OTLP collector → Prometheus (metrics) and Grafana. BullMQ queue depth, age and failed counts per queue. Connector freshness per tenant.
- **SLOs (pilot):** API availability 99.5 % per month; p95 GraphQL read latency < 800 ms; ingestion freshness within each connector's configured window.

## 14. Deployment models

| Model | Shape |
|---|---|
| Shared SaaS | One stack in a South African region; `m360_platform` + pooled tenant DB for smaller municipalities; dedicated DBs for metros |
| Dedicated database | Shared application tier, dedicated PostgreSQL cluster and keys for one tenant (T2) |
| Dedicated cloud | Full stack in a dedicated account/subscription for one metro (T3) |
| Municipal private cloud | Same OCI images on municipal VMs or the municipality's approved container platform; Ansible; municipal OIDC; offline image bundles |

Runtime: Docker Compose under systemd on VMs for demo and pilot; the municipality's approved container platform where one exists. **Kubernetes, Kafka and microservices are deferred** until operational load justifies them (ADR-0001), with the justification recorded in an ADR. See [INFRASTRUCTURE](INFRASTRUCTURE.md) and [DEPLOYMENT](DEPLOYMENT.md).

## 15. Technology versions (verified 2026-12-12)

See ADR-0013 for the full table and the reasons for each pin. Key points: Node 26.15 LTS, TypeScript 6.0.3 (not 7: NestJS GraphQL compatibility), NestJS 12.6, Apollo Server 5.5.4 (end of life 2027-06-10; upgrade tracked as R23), graphql 16.15, Prisma 7.10.1 (8.0 is still a release candidate), BullMQ 6.7.13, Valkey 9.0, PostgreSQL 17 + PostGIS 3.6, Keycloak 26.8, pnpm 12.29 with a 3-day release-age policy.
