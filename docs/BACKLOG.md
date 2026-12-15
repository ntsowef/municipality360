# Prioritised Product Backlog

**Version:** 0.2 (Phase 0, TypeScript re-baseline) · Estimates in story points (1, 2, 3, 5, 8, 13). Priority: **P1** must for the phase, **P2** should, **P3** could. Requirement IDs refer to [SRS](SRS.md) and [PRD](PRD.md).

## Epics (in delivery order)

| Epic | Name | Phase | Est. pts |
|---|---|---|---|
| E0 | Phase 0 foundation (monorepo, API/worker skeleton, Prisma/PostGIS, BullMQ, CI) | 0 | **done** |
| E1 | Platform skeleton, web shell and CI/CD hardening | 1 | 37 |
| E2 | Tenancy and isolation (RLS, placement, context) | 1 | 37 |
| E3 | Identity, authorisation (OIDC, MFA, CASL) | 1 | 31 |
| E4 | Audit, outbox and messaging | 1 | 26 |
| E5 | Configuration engine | 1 | 34 |
| E6 | Geography reference | 1 | 13 |
| E7 | Public data pipeline (Municipal Finance API) | 2 | 47 |
| E8 | M360 Research UI and indicators | 2 | 42 |
| E9 | Connector SDK and ingestion (simulated adapters first) | 3 | 47 |
| E10 | Data quality | 3 | 21 |
| E11 | Rules and reconciliation engines | 3 | 42 |
| E12 | Exception management and workflow engine | 3 | 37 |
| E13 | Synthetic data generator and scenarios | 3–4 | 34 |
| E14 | M360 Revenue | 4 | 55 |
| E15 | M360 Service | 4 | 47 |
| E16 | Reporting, exports, Power BI views | 4 | 26 |
| E17 | Security hardening and pen-test readiness | 4 | 26 |
| E18 | M360 Governance | 5 | 55 |
| E19 | M360 Water (foundations) | 6 | 34 |
| E20 | Energy, Fleet, Waste, Assets, Projects | 6–7 | — |
| E21 | Mobile field application (Expo) | 8 | — |

## E0: Phase 0 foundation (completed 2026-12-12)

| ID | Delivered |
|---|---|
| E0-1 | pnpm 12 workspace + Turborepo; strict TypeScript 6 base config; ESLint (strict type-checked) + Prettier; commitlint; supply-chain policy (release age 3 days, install scripts allow-list) |
| E0-2 | `apps/api`: NestJS 12, Apollo 5 code-first GraphQL with depth/complexity limits, Decimal/BigInt scalars, keyset pagination, standard error codes, rate limiting, Helmet, correlation ids, Pino logging, REST health probes |
| E0-3 | `apps/worker`: BullMQ processor with envelope validation, idempotency, unrecoverable failures |
| E0-4 | `packages/database`: Prisma 7 + adapter-pg, platform schema with `reference.municipality` (PostGIS, GiST, CHECK constraints), spatial repository, seed of 8 metros from the live API, Testcontainers helper |
| E0-5 | Local Compose environment (PostGIS, Valkey `noeviction`, SeaweedFS, Keycloak, Mailpit; `app` and `observability` profiles); hardened OCI images on Node 26 |
| E0-6 | CI: policy, quality, integration (PostGIS/Valkey), migration drift, audit, image scan; SHA-pinned actions |
| E0-7 | Documentation set, ADRs 0013–0021, cost model tool in TypeScript |

## Phase 1 stories (Core platform, Sprints 1–4)

| ID | Story | Pts | Pri | Req |
|---|---|---|---|---|
| E1-1 | `apps/control-tower`: Next.js + React 19 + Tailwind + shadcn/ui in `packages/ui`; synthetic-data banner and source-attribution components; component tests with Jest and Testing Library | 5 | P1 | — |
| E1-2 | `packages/graphql`: GraphQL Code Generator from `apps/api/schema.gql`; typed Apollo Client hooks; CI check that generated types are current | 3 | P1 | CORE-11 |
| E1-3 | Playwright smoke suite in CI (login → shell → `platformInfo`) with axe-core checks | 3 | P1 | ACC-1 |
| E1-4 | Coverage ratchet and `madge --circular` check in CI | 2 | P1 | MNT-1 |
| E1-5 | OpenTelemetry (`packages/telemetry`): traces for HTTP, GraphQL, Prisma, BullMQ; `/metrics` for Prometheus; Loki log shipping in Compose `observability` profile | 5 | P1 | OBS-1 |
| E1-6 | Renovate configuration honouring the release-age policy; grouped updates | 2 | P2 | MNT-2 |
| E1-7 | Throttler storage in Valkey (multi-replica rate limits) | 2 | P2 | API-1 |
| E1-8 | Demo environment IaC (OpenTofu + Ansible), `plan` only until approved | 8 | P2 | — |
| E1-9 | SBOM (CycloneDX) and cosign signing of images; registry decision (SEC-O5) | 3 | P2 | — |
| E1-10 | Fastify vs Express benchmark for the API adapter (ADR-0013 follow-up) | 2 | P3 | PERF-1 |
| E1-11 | ESLint import boundaries between modules and layers (ARCHITECTURE §5.1) | 2 | P1 | MNT-1 |
| E2-1 | Control-plane schema: `tenant`, `tenant_placement` (secret reference only), `module`, `module_entitlement`, `tenant_domain`; migrations; seed demo tenants | 5 | P1 | TEN-1 |
| E2-2 | Tenant Prisma schema (`prisma/tenant`) and `TenantClient`; client registry per database from the control plane | 5 | P1 | TEN-1 |
| E2-3 | `withTenant` transaction-local context; `TenantTx` for repositories; lint rule forbidding raw tenant client use | 5 | P1 | TEN-2 |
| E2-4 | RLS policy pattern in migrations + CI check that every `municipality_id` table has forced RLS and a policy | 5 | P1 | TEN-1 |
| E2-5 | Tenant resolution for GraphQL/REST/jobs: token claim ∩ control plane ∩ header; fail closed | 5 | P1 | TEN-2, TEN-3 |
| E2-6 | Cross-tenant test harness: two tenants in the pooled DB, generated per-operation BOLA tests, pool-leak test behind PgBouncer | 8 | P1 | I1, I2 |
| E2-7 | Per-tenant object-storage prefix and S3 client factory | 4 | P2 | TEN-5 |
| E3-1 | `packages/auth`: OIDC bearer validation with `jose` (JWKS cache, rotation, issuer/audience/expiry) | 5 | P1 | IAM-1 |
| E3-2 | MFA assertion (`acr`/`amr`) with per-tenant claim mapping; `UNAUTHENTICATED` when absent | 3 | P1 | IAM-2 |
| E3-3 | `packages/permissions`: CASL abilities from roles and scopes; `@CheckPolicies` guard; `accessibleBy` in repositories | 8 | P1 | IAM-3 |
| E3-4 | Web login (OIDC PKCE), token refresh, tenant switcher, licence-aware navigation | 5 | P1 | IAM-1 |
| E3-5 | Field masking middleware + audited unmask | 5 | P2 | IAM-5 |
| E3-6 | Segregation-of-duties checker; service accounts (client credentials) bound to one tenant | 5 | P2 | IAM-4 |
| E4-1 | Audit event table with hash chain; DB role without UPDATE/DELETE | 5 | P1 | AUD-1, AUD-2 |
| E4-2 | Audit chain verification command + daily anchor to object-locked storage | 3 | P1 | AUD-3 |
| E4-3 | Outbox table, `publishEvent()` within transactions, outbox relay (SKIP LOCKED, leader lock) | 5 | P1 | MSG-1 |
| E4-4 | Inbox table + idempotent consumer helper | 3 | P1 | MSG-2 |
| E4-5 | `Idempotency-Key` interceptor for mutations and POST endpoints | 5 | P1 | MSG-3 |
| E4-6 | Dead-letter listing and audited replay (GraphQL, `integration_operator`) | 5 | P2 | MSG-4 |
| E5-1 | ConfigItem/ConfigVersion with effective-dating exclusion constraint | 5 | P1 | CFG-1, CFG-2 |
| E5-2 | JSON Schema registry (Zod → JSON Schema) and validation of configuration bodies | 5 | P1 | CFG-1 |
| E5-3 | Maker-checker approval through the workflow engine core | 5 | P1 | CFG-3 |
| E5-4 | `resolveConfig(domain, key, asOf)` with caching and version stamping | 3 | P1 | CFG-4 |
| E5-5 | Configuration UI: list, diff, submit, approve | 8 | P1 | CFG-3 |
| E5-6 | Configuration pack import/export (drafts only) + baseline pack | 5 | P2 | CFG-6 |
| E5-7 | Dry-run hook (used by rules in Phase 3) | 3 | P3 | CFG-5 |
| E6-1 | GeoArea model (region/ward/service area/DMA) with PostGIS and GraphQL `GeoJSON` | 3 | P1 | CORE-6 |
| E6-2 | Import MDB ward boundaries for the 8 metros (after licence check D-09) with Turf.js validation | 5 | P1 | CORE-6 |
| E6-3 | MapLibre map component with ward layer | 5 | P2 | — |

## Phase 2 stories (Research)

| ID | Story | Pts | Pri | Req |
|---|---|---|---|---|
| E7-1 | `public_mfa` adapter: cubes, model, facts paging (10 000), back-off, politeness limiter | 5 | P1 | RES-R1 |
| E7-2 | Model change detection (daily) and snapshot records | 3 | P1 | RES-R1 |
| E7-3 | Bronze writer (gzip JSON pages, manifest, SHA-256, idempotency) | 5 | P1 | ING-2 |
| E7-4 | Silver normaliser (Node streams + COPY) → `reference.mfa_fact` (long format), conformed dimensions | 8 | P1 | RES-R1 |
| E7-5 | Supersession of amended submissions | 5 | P1 | — |
| E7-6 | Validation rules and per-municipality completeness report | 8 | P1 | RES-R2, RES-7 |
| E7-7 | Reconciliation test against Municipal Money published figures | 5 | P1 | RES-R6 |
| E7-8 | Backfill orchestration (257 municipalities, v2 cubes) with throttling | 3 | P1 | — |
| E7-9 | v1 cube ingestion (historic, flagged non-comparable) | 5 | P3 | RES-R5 |
| E8-1 | Indicator definition/version model shared with Governance | 5 | P1 | GOV-R1 |
| E8-2 | Research indicators: budget vs actual, R&M %, capital spend %, debtor ageing, cash coverage, UIFW trend (formulas cited; Circular 71 alignment only after D-03) | 8 | P1 | RES-3..6 |
| E8-3 | Municipality profile page with source and quality notices | 5 | P1 | RES-2 |
| E8-4 | Compare view (municipalities × years), ECharts, TanStack Table | 8 | P1 | RES-3 |
| E8-5 | Validation report UI | 3 | P1 | RES-7 |
| E8-6 | Async CSV/XLSX export (ExcelJS) with attribution and formula escaping | 5 | P2 | RES-8 |
| E8-7 | Peer groups by category/MIIF | 3 | P2 | RES-9 |
| E8-8 | Audit opinions overlay (AGSA, after source verification) | 5 | P3 | RES-10 |

## Phase 3 stories (summary)

| ID | Story | Pts | Pri |
|---|---|---|---|
| E9-1..8 | `packages/integration-sdk` (adapter interface, resilient HTTP client, circuit breaker, secret resolver); simulated twins; `file_drop` (SFTP/upload; CSV/XLSX/JSON/XML streaming); `rest`; `webhook`; dataset contracts; mappings and code tables; quarantine; control totals | 47 | P1 |
| E10-1..4 | Data quality checks, scores, trends, thresholds → integration exceptions | 21 | P1 |
| E11-1..8 | `packages/rules-engine` (condition grammar, SQL compiler + interpreter with shared corpus), template SDK, rule runs, fingerprints, suppression, `packages/reconciliation` (exact, normalised, fuzzy, spatial-temporal), dry run, exposure calculator | 42 | P1 |
| E12-1..7 | `packages/workflow-engine`, case model, SLA timers + calendars, evidence, bulk actions, case UI, `caseUpdated` subscription | 37 | P1 |
| E13-1..6 | Generator framework (seeded, labelled, Faker.js with fixed seeds), TSH and BUF scenarios, ground-truth labels, volume profiles, demo tenant seeding | 34 | P1 |

## Phases 4–8 (epic level)

| Epic | Key stories |
|---|---|
| E14 Revenue | REV-R1..R9 templates; tariff engine (effective-dated); exposure vs confirmed reporting; EKU, MAN, CPT scenarios; 10 M-row performance test |
| E15 Service | SRV-R1..R8; SLA engine; map views; JHB scenario |
| E16 Reporting | Report packs (PDF/XLSX), scheduled delivery, sign-off, governed Power BI views |
| E17 Security | ZAP in CI, authorisation matrix completeness, WebAuthn for admins, ClamAV pipeline, pen test and remediation |
| E18 Governance | Programmes, PIAPs, indicators with lineage, evidence workflow, risks, corrective actions, dashboards; MTSR templates after D-01 |
| E19 Water | Water balance model and calculator (after D-05), DMA management, bulk/reservoir data, NMA scenario |
| E20 Energy, Fleet, Waste, Assets, Projects | Specified at the start of Phases 6–7 |
| E21 Mobile | Expo field verification app with SQLite offline store and SecureStore, only when a module needs field verification |
