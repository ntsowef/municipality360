# Phase 0 Deliverables and Acceptance Criteria

**Version:** 0.2 · **Date:** 2026-12-12 · **Status:** Submitted for approval
Each deliverable from the master brief §33 has acceptance criteria and evidence. "Met" means the criteria were checked on 2026-12-12; it does not mean the design is approved.

## 1. Documents and designs

| # | Deliverable | Acceptance criteria | Evidence | Status |
|---|---|---|---|---|
| 1 | Product requirements document | Vision, goals with measures, non-goals, personas, prioritised requirements per module, metro scenarios labelled as hypotheses, release criteria | [PRD](PRD.md) | Met |
| 2 | Functional requirements specification | Uniquely identified, testable functional requirements for core, data platform and Phase 1–5 modules | [SRS §3–5](SRS.md) | Met |
| 3 | Software requirements specification | Non-functional requirements incl. brief §27 targets, external interfaces, constraints, traceability | [SRS §6–8](SRS.md) | Met |
| 4 | Enterprise solution architecture | Drivers, context, containers, deployment models, versions, each linked to an ADR | [ARCHITECTURE](ARCHITECTURE.md), ADRs 0001–0021 | Met |
| 5 | NestJS module architecture | Layers and allowed imports, module map by phase, request flow, dependency rules | [ARCHITECTURE §5–6](ARCHITECTURE.md), ADR-0019 | Met |
| 6 | GraphQL API design | Scalars, pagination, limits, error codes, auth model, phased schema outline, change management; implemented subset matches the committed schema | [GRAPHQL_API](GRAPHQL_API.md), [`schema.gql`](../apps/api/schema.gql) | Met |
| 7 | Prisma database design | Conventions, two Prisma schemas, Prisma/SQL split, migration rules; implemented subset migrates with no drift | [DATABASE_DESIGN](DATABASE_DESIGN.md), ADR-0016 | Met |
| 8 | Conceptual and logical ERDs | Conceptual model and logical ERDs for control plane, reference, tenant core, data platform, assurance | [DATABASE_DESIGN §3–7](DATABASE_DESIGN.md) | Met |
| 9 | Multi-tenancy design | Placement model, transaction-local context, RLS policy pattern, entry-point validation, break-glass, isolation tests | [MULTI_TENANCY](MULTI_TENANCY.md), ADR-0015 | Met (implementation Sprint 1) |
| 10 | Integration framework design | TypeScript adapter interface, adapter catalogue, contracts, reliability controls, authorisation record, simulated adapters | [INTEGRATION_SPECIFICATION](INTEGRATION_SPECIFICATION.md) | Met |
| 11 | Event-driven processing architecture | Outbox, BullMQ queues, envelope, idempotency, retries, dead letters, replay, correlation ids | [ARCHITECTURE §8](ARCHITECTURE.md), [DATA_ENGINEERING §5](DATA_ENGINEERING.md), ADR-0017 | Met (heartbeat path implemented) |
| 12 | Data engineering architecture | Bronze/Silver/Gold rules, streaming pipeline with bounded memory, queue catalogue, analytical thresholds, performance tests defined | [DATA_ENGINEERING](DATA_ENGINEERING.md), ADR-0018 | Met |
| 13 | Security threat model | STRIDE per data flow, OWASP API Top 10 mapping, residual risk, open items | [THREAT_MODEL](THREAT_MODEL.md), [SECURITY](SECURITY.md) | Met |
| 14 | Infrastructure topology | Reference topology diagram; five profiles each with architecture, compute, memory, DB, storage, network, transfer, security, monitoring, backup, DR, availability, RTO, RPO, cost, staffing, scaling thresholds | [INFRASTRUCTURE](INFRASTRUCTURE.md), [DISASTER_RECOVERY](DISASTER_RECOVERY.md) | Met |
| 15 | Infrastructure cost model in ZAR | Unit rates with basis, per-profile monthly/annual costs, sensitivity, reproducible from a tool | [COST_MODEL](COST_MODEL.md), `pnpm cost-model` | Met (estimates; quotes pending D-04) |
| 16 | Three-year total cost of ownership | 3-year TCO per profile, on-demand and committed, method stated | [COST_MODEL §3](COST_MODEL.md) | Met |
| 17 | Prioritised product backlog | Epics in order, Phase 1–2 stories with points, priority and requirement links | [BACKLOG](BACKLOG.md) | Met |
| 18 | Twelve-month development roadmap | Phases with dates, exit criteria, technical and commercial milestones, dependencies, exclusions | [ROADMAP](ROADMAP.md) | Met |
| 19 | Sprint 1 implementation plan | Goal, stories with acceptance criteria, DoD, demo script, risks, decisions needed | [SPRINT_01_PROPOSAL](SPRINT_01_PROPOSAL.md) | Met (awaiting approval) |
| 20 | Acceptance criteria for initial deliverables | This document | — | Met |

## 2. Repository and environment

| Item | Acceptance criteria | Verification (2026-12-12) | Status |
|---|---|---|---|
| Monorepo structure | pnpm workspaces + Turborepo; apps and packages per ADR-0019; no empty business modules | `pnpm install` under the release-age policy; `turbo run typecheck lint test build` → 18/18 tasks successful | Met |
| Minimal NestJS + GraphQL | API starts; `/graphql` serves queries; limits and errors behave as documented | Local run against the Compose stack; 12 integration tests (Supertest) | Met |
| Prisma + PostgreSQL/PostGIS | Migration applies as non-superuser; app role cannot bypass RLS or own tables; spatial query works; no drift | 7 database integration tests; `migrate diff --exit-code` = 0 | Met |
| Redis-compatible infrastructure + BullMQ | Valkey with `noeviction`; job processed end to end; duplicate job id no-op; malformed job not retried | 3 worker integration tests; readiness probe checks the queue | Met |
| Local Docker Compose | Backing services healthy; `app` profile builds and runs api, worker, migrator; config valid | `docker compose config` valid; `app` profile built and verified end to end on Node 26 (`migrator` exit 0, `api` healthy, `worker` processing jobs; see §3) | Met |
| Initial CI pipeline | Policy, quality, integration, drift, audit, image scan jobs; actions pinned | `.github/workflows/ci.yml`; policy, quality (`format:check` + `schema:print`), integration, drift, `pnpm audit --prod --audit-level high` (0 findings) and image builds verified locally (not yet run on GitHub / Trivy: no remote, D-10) | Met locally |
| Environment templates | Every variable documented; no secrets; `.env` gitignored | `.env.example`; `git check-ignore .env` | Met |
| Compatible versions verified | Registry checks, peer ranges, release dates; incompatibilities documented | ADR-0013; RESEARCH_SOURCES §4 | Met |
| Municipal Finance API investigation | Datasets, usage terms, limitations, ingestion rules documented | [MUNICIPAL_FINANCE_API](MUNICIPAL_FINANCE_API.md) (live-verified in Phase 0; metro identifiers re-checked 2026-12-12) | Met |
| Synthetic datasets for 8 metros | Scenario specs with seeds, volumes, injected anomalies, `is_synthetic: true` | `data/synthetic/scenarios/*.yaml`; `pnpm check:repo` | Met |
| Assumptions, dependencies, risks | Owners, dates, mitigations; new technical risks from version checks | [ASSUMPTIONS_AND_DEPENDENCIES](ASSUMPTIONS_AND_DEPENDENCIES.md), [RISK_REGISTER](RISK_REGISTER.md) | Met |

## 3. Container verification

Completed on 2026-12-12 and recorded in [PROJECT_CONTEXT §6](PROJECT_CONTEXT.md): all three `node:26.15.0-trixie-slim` images (`m360-migrator:local`, `m360-api:local`, `m360-worker:local`) built and verified under read-only rootfs and non-root `node` execution against PostGIS and Valkey (`noeviction`).

## 4. Explicit non-deliverables (respected)

No production municipal integrations; no paid cloud resources; no production deployment; no business modules beyond the public reference catalogue; no real personal information.
