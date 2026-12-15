# AGENTS.md: Working rules for contributors and AI coding agents

These rules apply to every change, by a person or an agent. Where they conflict with a convenience, the rule wins.

## 1. Read first

1. [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md): current phase, decisions, open questions.
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the ADRs in [docs/adr/](docs/adr/), especially ADR-0013 (stack and versions) and ADR-0015 (tenancy).
3. The document for the area you touch (for example [docs/GRAPHQL_API.md](docs/GRAPHQL_API.md), [docs/MULTI_TENANCY.md](docs/MULTI_TENANCY.md), [docs/INTEGRATION_SPECIFICATION.md](docs/INTEGRATION_SPECIFICATION.md)).

## 2. Non-negotiable constraints

| # | Rule |
|---|---|
| C1 | **No municipality-specific logic in code.** No `if (municipality === 'JHB')`. Differences go into configuration records with versions and effective dates. Code implements generic, parameterised templates. |
| C2 | **Tenant isolation.** Tenant data is reached only through `withTenant` / `TenantTx` (transaction-local context + RLS). Never pass a raw tenant client around. Never take the tenant from request arguments. Every new resolver or endpoint gets a cross-tenant test. |
| C3 | **Read-only towards municipal systems.** Connectors read. Write-back needs an ADR, written municipal authorisation, and a feature flag that is off by default. |
| C4 | **No automated adverse action.** The platform never amends accounts, disconnects services, or labels a customer as committing misconduct. Findings are *indicators for review*. |
| C5 | **Exposure is not recovery.** `estimatedExposure` and `confirmedRecoverableAmount` are separate fields. The second is set only by the verification workflow step. |
| C6 | **Public data is periodic.** Anything from the Municipal Finance API shows its source, financial year, amount type and import date, and is never labelled real-time. |
| C7 | **Synthetic data is labelled.** Synthetic records carry `is_synthetic = true` and the UI shows a banner. Synthetic data never enters a production tenant database. |
| C8 | **No real personal information** in the repository, fixtures, tests, logs, screenshots or issue trackers. |
| C9 | **Verify before you calculate.** Regulatory calculations (mSCOA mappings, water balance, indicator formulas, MTSR/PIAP measures) cite a source in [docs/RESEARCH_SOURCES.md](docs/RESEARCH_SOURCES.md). Items marked *unverified* there cannot be shipped as official calculations. |
| C10 | **No endorsement claims.** Do not state or imply government endorsement, certification, or independent verification authority. |
| C11 | **No paid resources** are provisioned, and no production deployments are made, without recorded approval. |
| C12 | **Never assume API access** to SAP or any municipal system. Connectors are built only against verified documentation and written authorisation; until then, simulated adapters only. Never invent endpoints or credentials. |
| C13 | **TypeScript only** for custom services, adapters, workers and business logic. No Python, Django, DRF, GeoDjango or Celery. SQL, shell and infrastructure languages are allowed where needed. |

## 3. Architecture rules

- Modular monolith in a pnpm/Turborepo workspace: `apps/api` (GraphQL + REST), `apps/worker` (BullMQ), `packages/*`. Create a package only when the first code needs it (ADR-0019).
- Module layers: resolver/controller/processor → application service → domain + repository. Resolvers are thin. Modules use each other only through exported application services or outbox events, never another module's repository.
- No circular module dependencies.
- GraphQL: code-first; explicit output types (never Prisma models); every list is a bounded cursor connection; every resolver has a policy decorator; regenerate `apps/api/schema.gql` with `pnpm --filter @m360/api schema:print` and commit it.
- REST only for health, webhooks, uploads, exports and machine integrations, under `/api/v1`.
- Cross-module side effects go through the **transactional outbox**. Never enqueue a job for uncommitted data from a request handler.
- Every job uses the envelope in `packages/shared-types` (idempotency key = job id, correlation id, tenant id). Every consumer is idempotent. Every mutation accepts `Idempotency-Key`.
- Bronze data is immutable. Silver rows carry `lineage_batch_id` and `source_record_ref`. Gold rows carry `rule_version_id` or `calculation_version_id`.
- Large data: Node streams with back-pressure, `COPY` into staging, set-based SQL. Never millions of ORM inserts. Never load a whole file into memory.

## 4. Code standards

- Node 26 LTS (24.13+ for local development), TypeScript **6.0** strict (not 7: see ADR-0013), NestJS 12, Prisma 7, BullMQ 6. Pin exact versions; respect the 3-day release-age policy; never add an install-script allowance without review.
- ESLint (strict type-checked) and Prettier must pass. `$queryRawUnsafe` / `$executeRawUnsafe` are forbidden: use tagged templates.
- Money is `Decimal(18,2)` in rand (`decimal.js` in code, `Decimal` scalar as a string on the wire). Quantities carry a unit column. Never floats for money.
- Timestamps are `timestamptz` in UTC. Display in `Africa/Johannesburg` (Luxon).
- Every index Prisma can name is declared in `schema.prisma`; RLS, CHECK constraints, partitions and spatial SQL go below the marker in migrations. CI fails on Prisma drift.
- Tests: Jest (unit) and Jest + Testcontainers (integration, real PostGIS and Valkey); Playwright (E2E); k6 (load). See [docs/TEST_PLAN.md](docs/TEST_PLAN.md).
- Migrations are reviewed. Destructive migrations need a rollback note and an expand/contract plan.
- Conventional Commits.

## 5. Process

- Branch from `main`; pull requests need one review and all CI jobs green.
- An architecturally significant decision needs an ADR (`docs/adr/NNNN-title.md`, template `0000-template.md`). Superseded ADRs are kept and marked.
- After each milestone, update [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md), [docs/CHANGELOG.md](docs/CHANGELOG.md) and the affected ADRs.
- Secrets never go into git. Use `.env` locally and the secrets manager elsewhere.

## 6. When unsure

Stop and record the question in [docs/ASSUMPTIONS_AND_DEPENDENCIES.md](docs/ASSUMPTIONS_AND_DEPENDENCIES.md) rather than guessing about a municipal requirement, a regulation or a system interface.
