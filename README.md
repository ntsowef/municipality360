# Municipal360

**South African Municipal Intelligence and Service Delivery Assurance Platform**, by Splitz Smart Solutions.

Municipal360 (M360) helps municipalities find and fix the gaps between their existing systems: billing, metering, CRM, field service, finance, GIS and fleet. It reconciles their data, raises exceptions with an evidence trail, and reports performance. It complements municipal systems rather than replacing them, and its first deployments run in **read-only assurance mode**.

> **Status: Phase 1 Complete · Phase 2 COMPLETE (M360 Research — 18/18 ACs) · Phase 3 COMPLETE (M360 Connect — 34/34 ACs) · Phase 4A COMPLETE (M360 Revenue Sprints 1–3) · Phase 4B COMPLETE (M360 Service Sprints 4–6) · Phase 4C Sprints 7–9 COMPLETE (M360 Indigent) · Phase 5 Sprints 1–4 COMPLETE (M360 Governance — Strategic Planning/IDP, SDBIP/Indicators, Declarative Performance Calculations/Submissions/Restatements/Scorecards/Budget Performance, and Portfolio of Evidence/Verification/Immutable Report Snapshots).** Forced PostgreSQL RLS across **146 tenant tables** (verified by `db:check-rls` and 1 000-tx PgBouncer pool-of-2), OIDC + MFA, commercial licensing across 12 non-coercive M360 products + `@RequireModule`/`@RequireFeature`, 3-layer CASL (39 permissions) + **2 256-check blocking YAML authorisation matrix [376 ops × 6 roles]**, append-only SHA-256 audit chain + S3 WORM anchor, Configuration Engine, PostGIS `GeoArea`, OpenTelemetry/Prometheus/Loki/Grafana, **M360 Governance Sprints 1–4** (`@m360/governance-engine`, 25 forced-RLS Governance tables with `btree_gist` non-overlap & DB SoD, 59 GraphQL ops, BullMQ `governance-calculation` worker, 15-tab Control Tower Governance workspace, live `pnpm governance:sprint1-demo`..`sprint4-demo`), **M360 Indigent Sprints 7–9** (10-tab workspace, live `pnpm indigent:sprint7-demo`..`sprint9-demo`), **M360 Service Sprints 4–6**, **M360 Revenue Sprints 1–3**, **M360 Connect Sprints 1–6** (`p95 = 653.6 ms < 750 ms`, 8-metro Precision & Recall `100.00%`), and **M360 Research Sprints 1–6**.

> Municipal360 is not endorsed or certified by National Treasury, the Auditor-General or any other government body. It is not an official verification authority.

## Products

One shared core platform, eleven separately licensable modules:

| Module | Purpose | Phase |
|---|---|---|
| M360 Connect | Integration, connector health, data quality | 1–3 |
| M360 Research | Public municipal finance data and comparisons | 2 |
| M360 Revenue | Revenue and billing assurance | 4 |
| M360 Service | Service delivery and SLA assurance | 4 |
| M360 Governance | Reform performance (MTSR, PIAPs), indicators, audit evidence | 5 |
| M360 Water / Energy | Water balance, non-revenue water, distribution losses | 6 |
| M360 Fleet / Waste / Assets / Projects | Operations, infrastructure and contractor assurance | 7 |

## Technology (verified 2026-12-12, see [ADR-0013](docs/adr/0013-typescript-platform-baseline.md))

Node.js 26 LTS · TypeScript 6 (strict) · NestJS 12 · Apollo Server 5 (code-first GraphQL) · Prisma 7 · PostgreSQL 17 + PostGIS 3.6 · BullMQ 6 on Valkey 9 · Keycloak 26 · pnpm 12 + Turborepo · Jest, Supertest, Testcontainers · Docker, GitHub Actions. Next.js web app from Sprint 1.

## Repository layout

```
apps/api/                 NestJS API: GraphQL (/graphql, 376 protected ops) + REST (/health, /metrics, /api/v1/connect/hooks/*, /api/v1/connect/ingest/file, /api/v1/connect/reports/:id/download, /api/v1/connect/events/stream, /api/v1/revenue/reports/:id/download, /api/v1/service/reports/:id/download, /api/v1/documents, /api/v1/exports). schema.gql is the committed contract
apps/worker/              BullMQ processors (15 queues incl. connect-*, revenue-reconciliation, service-assurance & governance-calculation) + M360 Connect/Revenue/Service/Governance/Research processors + outbox relay + CLI demo tools (`pnpm connect:sprint1-demo`..`sprint5-demo`, `pnpm revenue:sprint1-demo`..`sprint3-demo`, `pnpm service:sprint4-demo`..`sprint6-demo`, `pnpm indigent:sprint7-demo`..`sprint9-demo`, `pnpm governance:sprint1-demo`..`sprint4-demo`)
apps/control-tower/       Next.js 16 + React 19 + Tailwind 4 UI (OIDC PKCE, core admin panels, M360 Connect 16-tab Workspace, M360 Revenue 13-tab Workspace, M360 Service 13-tab Workspace & MapLibre Map, M360 Indigent 10-tab Workspace, M360 Governance 15-tab Workspace, M360 Research Dashboards/Knowledge/Opportunities/Reports, SAST dates, Playwright WCAG 2.2 AA)
packages/integration-sdk/ Pure-TypeScript MunicipalConnector SDK (11 connectors: REST, GraphQL, Webhook, CSV, Excel, JSON/NDJSON, SFTP, Simulated CRM/FSM/Billing/Metering) + Private-Network `IntegrationGatewayAgent` + DNS-rebinding SSRF client & circuit breaker
packages/canonical-models/ Canonical Silver municipal entity contracts (ServiceRequest, WorkOrder, AssetReference, ServiceEvent + Phase 4–7 slots), out-of-order/reopening temporal guard & closed-grammar declarative JSON Data Mapping Engine
packages/data-validation/ Schema Registry compatibility evaluator (`backward`/`forward`/`full`/`none`) & 8-dimension Data Quality Engine (strict `NULL` accuracy when unverified) + 12 baseline rules
packages/reconciliation/  Enterprise Reconciliation Engine: 1:1 / 1:N / N:1 / N:M matching, 7 strategies, 11 classifications, grace-period & completeness gating, non-auto-merge fuzzy/repeat candidates, and ground-truth precision/recall benchmark evaluator
packages/rules-engine/    Closed-grammar declarative JSON Business Rules Engine (`M360-R001`–`M360-R012`, exact `decimal.js`, historical dry-run simulator, deterministic SHA-256 exception fingerprinting, suppression windows & exception lifecycle state machine)
packages/workflow-engine/ Version-pinned state-machine Workflow Engine (role/evidence/approval/SoD guards), 3-category SLA business-hour calculator (South African public holidays + pause intervals), and multi-level escalation engine with outage flood suppression
packages/revenue-engine/  Pure-TypeScript M360 Revenue exact tariff calculator, transactional reconciliation, overlap-deduplicated exposure & recovery verification engine
packages/service-engine/  Pure-TypeScript M360 Service catalogue, service standards, departmental routing, request intelligence & work-order reconciliation engine
packages/indigent-engine/ Pure-TypeScript M360 Indigent versioned policy engine, NULL-preserving household income aggregation, socioeconomic/eligibility assessment, simulated external verification, beneficiary/renewal/reassessment/appeals lifecycle engine, POPIA masking & salted SHA-256 identity hashing
packages/governance-engine/ Pure-TypeScript M360 Governance strategic planning, IDP & SDBIP versioning, SA municipal FY reporting calendar, 10-type / 4-direction indicator engine, closed-grammar declarative calculation engine, Portfolio of Evidence completeness & 9-check performance verification engine, SHA-256 snapshotting & 8-metro synthetic baseline generators
packages/database/        Dual Prisma schemas (platform + tenant with 146 forced-RLS tables verified by db:check-rls), repositories, RLS & audit CLIs
packages/storage/         Per-tenant S3 object storage (`tenants/<tenantId>/...`) and immutable Public Bronze gzip storage (`bronze/public/mfa/...`)
packages/validation/      Zod -> JSON Schema Draft 2020-12 configuration registry, semantic validators, canonical SHA-256, structural diff, pack import/export
packages/telemetry/       OpenTelemetry JS v3 tracing, Prometheus metrics (GraphQL, worker, external API, Research, Connect, Revenue, Service, Indigent & Governance), and Pino trace-log correlation
packages/auth/            OIDC JWT verification (jose JWKS + key rotation) and configurable MFA assertion
packages/permissions/     CASL 3-layer abilities (@casl/prisma), 39-permission catalogue across all platform & product domains, custom roles, segregation of duties, field masking
packages/graphql/         Typed GraphQL operations & types generated from apps/api/schema.gql
packages/shared-types/    Queue names, job envelopes, and SSRF destination allowlist validator shared by api, worker, and database
packages/logger/          Pino options with PII redaction and OpenTelemetry trace-context mixin
config/packs/             Versioned baseline configuration packs (imported as drafts only)
infrastructure/           Docker image, local service config (Postgres init, Keycloak realm), monitoring (Prometheus, Loki, OTel Collector, provisioned Grafana dashboards), OpenTofu, Ansible
data/synthetic/           Synthetic scenario specifications for the eight metros (no real data)
tools/                    cost-model.ts, check-repo.ts, check-circular.ts, anchor-audit.ts, backup-db.ts, restore-verify.ts (run with node directly)
docs/                     Product, architecture, operations and decision records
```

Further apps and packages (control-tower web app, graphql codegen, auth, permissions, rules and workflow engines, integration SDK) are created when their first feature is built ([ADR-0019](docs/adr/0019-monorepo-and-app-consolidation.md)).

## Getting started

Prerequisites: Docker with Compose v2, Node.js 24.13+ (26 recommended), pnpm 12 (`npm install -g --allow-scripts=pnpm pnpm@12.29.0`), Git.

```bash
cp .env.example .env              # replace every CHANGE_ME (PowerShell: Copy-Item .env.example .env)
docker compose up -d              # PostGIS, Valkey, S3 (SeaweedFS), Keycloak, Mailpit
pnpm install                      # honours the 3-day release-age policy
pnpm build
pnpm db:migrate && pnpm db:seed   # platform + tenant databases: schemas, 8 metros, modules, demo tenants (local)
pnpm db:check-rls                 # verify every tenant table has municipality_id and forced RLS
pnpm dev:api                      # http://127.0.0.1:36400/graphql   (or: node --env-file=.env apps/api/dist/main.js)
pnpm dev:worker
pnpm dev:web                      # http://127.0.0.1:36100 (Next.js Control Tower)
```

Or run everything in containers: `docker compose --profile app up -d --build`.

Try it:

```bash
curl -s http://127.0.0.1:36400/health/ready
curl -s http://127.0.0.1:36400/graphql -H 'content-type: application/json' \
  -d '{"query":"{ municipalities(first: 3) { edges { node { demarcationCode name source { retrievedAt isRealTime } } } pageInfo { hasNextPage endCursor } } }"}'
```

Checks (the same as CI):

```bash
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test
pnpm test:integration             # Docker required: real PostGIS and Valkey via Testcontainers
pnpm check:repo                   # required documents, YAML/JSON validity, policy checks
pnpm cost-model                   # regenerate the cost tables
```

### Local services

Ports use the **36xxx range** on 127.0.0.1 so the stack runs next to other projects. Override in `.env`.

| Service | Address | Notes |
|---|---|---|
| Control Tower (when running) | `http://127.0.0.1:36100` | Next.js web shell (OIDC PKCE against Keycloak) |
| API (when running) | `http://127.0.0.1:36400` | `/graphql`, `/health/live`, `/health/ready` |
| PostgreSQL 17 + PostGIS 3.6 | `127.0.0.1:36432` | databases `m360_platform`, `m360_tenant_pool`, `keycloak`; roles `m360_migrator` (schema owner), `m360_app` (DML only, no RLS bypass) |
| Valkey 9 | `127.0.0.1:36379` | password from `.env`; `noeviction` (BullMQ) |
| SeaweedFS S3 | `http://127.0.0.1:36333` (master UI `:36334`) | local only, no S3 auth |
| Keycloak 26.8 | `http://127.0.0.1:36080` | realm `m360`, TOTP required |
| Mailpit | `http://127.0.0.1:36025` (SMTP `:36026`) | captures outgoing mail |
| Prometheus / Grafana | `:36090` / `:36300` | `observability` profile |

Database init scripts run automatically on first start and are idempotent (see the header of `infrastructure/local/postgres/init/01-databases.sh` to re-apply). To reset everything: `docker compose down -v` (deletes local data).

## Documentation

Start with [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md).

| Area | Documents |
|---|---|
| Product | [PRODUCT_STRATEGY](docs/PRODUCT_STRATEGY.md), [PRD](docs/PRD.md), [M360_CONNECT_PRD](docs/M360_CONNECT_PRD.md), [PHASE_3_IMPLEMENTATION_PLAN](docs/PHASE_3_IMPLEMENTATION_PLAN.md), [M360_RESEARCH_PRD](docs/M360_RESEARCH_PRD.md), [ROADMAP](docs/ROADMAP.md), [BACKLOG](docs/BACKLOG.md), [SPRINT_01_PROPOSAL](docs/SPRINT_01_PROPOSAL.md) |
| Requirements | [SRS](docs/SRS.md), [MUNICIPAL_CONFIGURATION](docs/MUNICIPAL_CONFIGURATION.md) |
| Architecture | [ARCHITECTURE](docs/ARCHITECTURE.md), [INTEGRATION_ARCHITECTURE](docs/INTEGRATION_ARCHITECTURE.md), [EVENT_DRIVEN_ARCHITECTURE](docs/EVENT_DRIVEN_ARCHITECTURE.md), [OBSERVABILITY](docs/OBSERVABILITY.md), [MULTI_TENANCY](docs/MULTI_TENANCY.md), [DATABASE_DESIGN](docs/DATABASE_DESIGN.md), [DATA_DICTIONARY](docs/DATA_DICTIONARY.md), [adr/](docs/adr/) |
| M360 Connect | [SOURCE_SYSTEM_REGISTRY](docs/SOURCE_SYSTEM_REGISTRY.md), [CONNECTOR_SDK](docs/CONNECTOR_SDK.md), [INTEGRATION_GATEWAY](docs/INTEGRATION_GATEWAY.md), [SCHEMA_REGISTRY](docs/SCHEMA_REGISTRY.md), [DATA_MAPPING_ENGINE](docs/DATA_MAPPING_ENGINE.md), [CANONICAL_DATA_MODEL](docs/CANONICAL_DATA_MODEL.md), [DATA_QUALITY_ENGINE](docs/DATA_QUALITY_ENGINE.md), [RECONCILIATION_ENGINE](docs/RECONCILIATION_ENGINE.md), [RULES_ENGINE](docs/RULES_ENGINE.md), [EXCEPTION_MANAGEMENT](docs/EXCEPTION_MANAGEMENT.md), [WORKFLOW_ENGINE](docs/WORKFLOW_ENGINE.md), [SLA_ENGINE](docs/SLA_ENGINE.md) |
| M360 Governance | [M360_GOVERNANCE_PRD](docs/M360_GOVERNANCE_PRD.md), [PHASE_5_IMPLEMENTATION_PLAN](docs/PHASE_5_IMPLEMENTATION_PLAN.md), [GOVERNANCE_ARCHITECTURE](docs/GOVERNANCE_ARCHITECTURE.md), [MUNICIPAL_REGULATORY_RESEARCH](docs/MUNICIPAL_REGULATORY_RESEARCH.md), [IDP_MANAGEMENT](docs/IDP_MANAGEMENT.md), [SDBIP_MANAGEMENT](docs/SDBIP_MANAGEMENT.md), [PERFORMANCE_INDICATORS](docs/PERFORMANCE_INDICATORS.md), [INDICATOR_CALCULATION_ENGINE](docs/INDICATOR_CALCULATION_ENGINE.md), [PORTFOLIO_OF_EVIDENCE](docs/PORTFOLIO_OF_EVIDENCE.md), [PERFORMANCE_VERIFICATION](docs/PERFORMANCE_VERIFICATION.md), [GOVERNANCE_DATA_MODEL](docs/GOVERNANCE_DATA_MODEL.md) |
| APIs | [GRAPHQL_API](docs/GRAPHQL_API.md), [REST_API](docs/REST_API.md) |
| Data | [DATA_ENGINEERING](docs/DATA_ENGINEERING.md), [DATA_SOURCE_REGISTRY](docs/DATA_SOURCE_REGISTRY.md), [TREASURY_INTEGRATION](docs/TREASURY_INTEGRATION.md), [FINANCIAL_DATA_MODEL](docs/FINANCIAL_DATA_MODEL.md), [FINANCIAL_INDICATORS](docs/FINANCIAL_INDICATORS.md), [PROCUREMENT_INTELLIGENCE](docs/PROCUREMENT_INTELLIGENCE.md), [RESEARCH_METHODOLOGY](docs/RESEARCH_METHODOLOGY.md), [INTEGRATION_SPECIFICATION](docs/INTEGRATION_SPECIFICATION.md), [RULES_ENGINE](docs/RULES_ENGINE.md), [WORKFLOW_ENGINE](docs/WORKFLOW_ENGINE.md), [MUNICIPAL_FINANCE_API](docs/MUNICIPAL_FINANCE_API.md), [SYNTHETIC_DATA](docs/SYNTHETIC_DATA.md) |
| Security | [SECURITY](docs/SECURITY.md), [THREAT_MODEL](docs/THREAT_MODEL.md) |
| Operations | [INFRASTRUCTURE](docs/INFRASTRUCTURE.md), [DEPLOYMENT](docs/DEPLOYMENT.md), [DISASTER_RECOVERY](docs/DISASTER_RECOVERY.md), [COST_MODEL](docs/COST_MODEL.md) |
| Quality and risk | [TEST_PLAN](docs/TEST_PLAN.md), [RISK_REGISTER](docs/RISK_REGISTER.md), [ASSUMPTIONS_AND_DEPENDENCIES](docs/ASSUMPTIONS_AND_DEPENDENCIES.md), [PHASE_0_ACCEPTANCE](docs/PHASE_0_ACCEPTANCE.md) |
| History and sources | [CHANGELOG](docs/CHANGELOG.md), [RESEARCH_SOURCES](docs/RESEARCH_SOURCES.md) |

## Ground rules

- No municipality-specific business rules in source code: they live in versioned configuration.
- Tenant data only through tenant-scoped transactions with row-level security.
- No real personal information in this repository. Demonstration data is synthetic and labelled as such.
- No access to municipal systems without written authorisation and verified documentation; simulated adapters until then.
- No paid infrastructure and no production deployment without approval.
- Public financial data is shown as published, periodic data, never as real-time operational data.

See [AGENTS.md](AGENTS.md) for contributor and AI-agent working rules.
"# municipality360" 
