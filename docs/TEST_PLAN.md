# Test Plan

**Version:** 2.0 (Phase 2 COMPLETE — 18/18 ACs & **Phase 3 COMPLETE — Sprints 1–6, 34/34 ACs verified**, TypeScript) · Related: [SRS](SRS.md), [THREAT_MODEL](THREAT_MODEL.md), [SYNTHETIC_DATA](SYNTHETIC_DATA.md), [PHASE_3_IMPLEMENTATION_PLAN](PHASE_3_IMPLEMENTATION_PLAN.md), [M360_CONNECT_PRD](M360_CONNECT_PRD.md), [CONNECTOR_SDK](CONNECTOR_SDK.md), [INTEGRATION_GATEWAY](INTEGRATION_GATEWAY.md), [SCHEMA_REGISTRY](SCHEMA_REGISTRY.md), [DATA_MAPPING_ENGINE](DATA_MAPPING_ENGINE.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [DATA_QUALITY_ENGINE](DATA_QUALITY_ENGINE.md), [RECONCILIATION_ENGINE](RECONCILIATION_ENGINE.md), [RULES_ENGINE](RULES_ENGINE.md), [EXCEPTION_MANAGEMENT](EXCEPTION_MANAGEMENT.md), [WORKFLOW_ENGINE](WORKFLOW_ENGINE.md), [SLA_ENGINE](SLA_ENGINE.md), [M360_RESEARCH_PRD](M360_RESEARCH_PRD.md), [RESEARCH_METHODOLOGY](RESEARCH_METHODOLOGY.md)

## 1. Objectives

Prove that Municipal360 is **correct** (findings and indicators are right), **safe** (tenants are isolated, personal information protected), **reliable** (ingestion is idempotent and recoverable) and **fast enough** for metro volumes, with measured evidence rather than claims.

## 2. Test levels and tools

| Level | Scope | Tools | Where | Status |
|---|---|---|---|---|
| Unit | Domain code, application services, scalars, validators, policies, storage, telemetry, SSRF guard, `@m360/integration-sdk` (incl. `IntegrationGatewayAgent`, 24 tests), `@m360/canonical-models`, `@m360/data-validation`, `@m360/reconciliation`, `@m360/rules-engine`, `@m360/workflow-engine`, `@m360/revenue-engine`, Treasury/OCDS/document extractors, Connect & Research report builders, email adapter, SAST datetime, PKCE & Control Tower UI components (**21 suites, 32 tests**) | Jest 30 + ts-jest + Testing Library | Every PR | ✔ **170+ unit tests** (integration-sdk 24, control-tower 32, api 31, worker 22, canonical-models 10, permissions 10, auth 9, data-validation 7, reconciliation 6, rules-engine 5, revenue-engine 5, validation 5, workflow-engine 4, storage 4, telemetry 2) |
| Integration | Real PostGIS, PgBouncer, Valkey, JWKS, SeaweedFS S3; migrations; repositories; **Phase 3 COMPLETE Sprints 1–6 (`tenant-rls` 5/5 incl. 1 000-tx PgBouncer pool of 2, `connect-workflow-sla` 1/1, `connect-rules-exceptions` 1/1, `connect-reconciliation` 1/1, `connect-silver` 1/1, `connect-sync` 1/1, `connect` 3/3, `connect-sprint2` 2/2, `connect-sprint3` 1/1, `connect-sprint4` 1/1, `connect-sprint5` 1/1, `connect-sprint6` 1/1, `cross-tenant` 1 440-check blocking matrix)**; Phase 2 Research Sprints 1–6; Phase 1 core services | Jest + Testcontainers | Every PR | ✔ database (`tenant-rls` 5/5), worker (`connect-*`, `mfa-pipeline`), api (`connect`, `connect-sprint2`..`connect-sprint6`, `cross-tenant` **1 440-check matrix**) |
| GraphQL API | Operations, validation, limits, errors, pagination, Idempotency-Key, entitlement guards, **82 M360 Connect ops (16 S1 + 22 S2 + 7 S3 + 19 S4 + 15 S5 + 3 S6)** + **57 M360 Research ops** + Revenue & core admin/platform ops, GeoJSON, Valkey throttle | Supertest against the Nest app | Every PR | ✔ in api integration suite |
| REST API | Health, `/metrics` Prometheus exposition, HMAC-SHA256 `/api/v1/connect/hooks/:tenantSlug/:connectorCode`, `/api/v1/connect/ingest/file`, non-coercive `/api/v1/connect/reports/:id/download` (SHA-256 verified), authenticated tenant-scoped SSE `/api/v1/connect/events/stream`, `/api/v1/documents` & `/api/v1/exports`, problem details | Supertest | Every PR | ✔ health, `/metrics`, `/api/v1/connect/*`, `/api/v1/documents`, `/api/v1/exports` |
| Database migrations | Init script → platform & tenant migrations as migrator → dual drift check (including `reference_part` partitions & `reference_views` Silver/Gold views) + `db:check-rls` | Testcontainers + `prisma migrate diff --exit-code` | Every PR | ✔ (**91 forced-RLS tenant tables**, zero dual-schema drift) |
| Tenant isolation | Forced RLS (**91 tenant tables**), cross-tenant API suite, Valkey cache isolation, per-tenant S3 prefix enforcement, authenticated SSE tenant isolation, internal Splitz `control.business_opportunity` customer-tenant denial, 1 000-tx PgBouncer pool-leak, job isolation ([MULTI_TENANCY §8](MULTI_TENANCY.md)) | Jest + Testcontainers + PgBouncer | Every PR (blocking) | ✔ |
| Authentication / authorisation | Token validation, JWKS rotation, MFA claims, product/feature entitlement guard (`connect` + `research` + `revenue`), blocking YAML CASL matrix (**1 440 live checks across 240 ops × 6 roles**), strict `InternalOpportunity` gate (`platform_admin` + `internal_bd` only), custom roles, Layer-3 `org_unit`/`geo_area`/`source_system` scoping, SoD (config maker-checker + exception verification + workflow approvals), audited unmasking | Jest + signed test tokens | Every PR (blocking) | ✔ |
| Background processing | Envelope validation, Valkey leader-locked outbox relay (`SKIP LOCKED`), `connect-execution`/`connect-silver-transform`/`connect-reconciliation`/`connect-rules-evaluation`/`connect-sla-monitoring`/domain-events/notification/ingest/transform/analytics/reports consumers (12 queues), inbox idempotency, job execution history, dead-letter replay | Jest + PostGIS + Valkey | Every PR | ✔ |
| Data pipeline | Bronze → Silver (`COPY`) → Q1–Q9 DQ → Gold indicators & Municipal Money reconciliation on committed JHB FY2023 fixture + live metro sync (993k rows, R0.00 diff); idempotency; supersession; `bulk_csv` (`csv-parse`) & `RejectedRecord` quarantine | Jest + Testcontainers + live CLI | Every PR | ✔ (database & worker integration + 100k-row COPY in 4.67 s) |
| Reconciliation / rule accuracy | Precision, recall, false-positive rate on labelled synthetic data; zero duplicate exceptions on replay | Jest + generator ground truth + live CLIs | Every PR / Nightly | ✔ **100.00% Precision / 100.00% Recall** (`pnpm connect:sprint3-demo`); **0 duplicate exceptions on replay** (`pnpm connect:sprint4-demo` & `connect-rules-exceptions.int-spec.ts`) |
| End-to-end | Control Tower sign-in smoke & shell flows in Chromium | Playwright (`@playwright/test`) | PR smoke (`e2e-smoke`), nightly full | ✔ 1 smoke suite |
| Accessibility | WCAG 2.2 AA on key pages | `@axe-core/playwright` via Playwright | Every PR (`e2e-smoke`) | ✔ 0 violations |
| Load / performance | API and dashboard load; ingestion throughput; reconciliation batch; memory ceilings | `tests/load/connect-control-tower.k6.js` (100 VUs, `p95 < 750 ms`) & `tests/load/research-dashboards.k6.js` (100 VUs, `p95 < 800 ms`); `pnpm benchmark:connect` & `pnpm benchmark:research` | Weekly + before release | ✔ **Measured 2026-12-14 (`pnpm benchmark:connect`):** 100-concurrent Control Tower burst **`p95 = 653.6 ms < 750 ms`**; 100k CSV **`90 909 rows/s`** (`306.9 MB` RSS); 100k recon **`333 ms` (`300 300 rec/s`, `342.9 MB` RSS)**; 8-metro Precision & Recall **`100.00%`** (`0` replay duplicates); 6-sheet Executive XLSX **`62.3 ms`** |
| Security | Secrets, dependencies, images, SSRF/DNS-rebinding, gateway allowlists, zero unsafe SQL, SAST, DAST | gitleaks, `pnpm audit`, Trivy, Semgrep, OWASP ZAP | Every PR / nightly | ✔ gitleaks, audit (0 high/critical prod CVEs), 0 unsafe raw SQL calls, SSRF & gateway tests, **1 440-check matrix** |
| Backup and restore | Checksummed logical backup (`pnpm db:backup`) and isolated restore + forced-RLS verification (`pnpm db:restore-verify`) | Scripted TypeScript CLIs (`tools/`) | Local / Monthly (pilot) / DR | ✔ **verified 2026-12-14** (`m360_platform` + `m360_tenant_pool` SHA-256 checksums; **91 forced-RLS tenant tables** restored cleanly) |
| Acceptance | Municipal users validate scenarios | UAT scripts | Per pilot milestone | Pilot |

Commands: `pnpm test` (unit), `pnpm test:integration` (Docker required), `pnpm lint`, `pnpm typecheck`.

## 3. Test data

- **Synthetic only** in development, CI and demo ([SYNTHETIC_DATA](SYNTHETIC_DATA.md)); deterministic seeds; every record `is_synthetic = true`; ground-truth labels for injected anomalies.
- **Public data:** recorded Municipal Finance API responses (small, committed) and a nightly live smoke test (non-blocking).
- **Spatial:** synthetic shapes only (`syntheticSquare` helper) until official boundaries are licensed (D-09).
- **No real personal information** anywhere in tests, fixtures or logs (AGENTS.md C8). **No production data** in non-production environments.

## 4. Key suites

| Suite | Checks | Req |
|---|---|---|
| Platform database (✔) | Init script idempotent; migrations as non-superuser; seed idempotent; `m360_app` cannot create, truncate or bypass RLS and owns nothing; point-in-polygon; invalid geometry rejected by constraint; hostile input stays data | TEN-1, SEC |
| API (✔) | Liveness/readiness; security headers; correlation ids; keyset pagination without gaps; filters; bounded pagination; malformed cursor; PostGIS query; depth and complexity limits (HTTP 400); rate limiting; disclaimer present | API-1, API-2, C6, C10 |
| Worker (✔) | End-to-end job; duplicate idempotency key is a no-op; malformed job fails once without retries | MSG-4, MSG-5 |
| Tenancy (✔) | No context → zero rows; A cannot read/write B (every repository method); pooled connection leak test; job isolation; placement move | TEN-1..5 |
| Configuration (✔) | Overlap rejection (`btree_gist`); as-of resolution at boundaries (`effective_from` inclusive, `effective_to` exclusive); maker-checker SoD; Valkey cache isolation & invalidation; hash stamping; draft-only pack import; dry-run diff | CFG-1..7 |
| Audit (✔) | Chain verification detects insert, update and delete; append-only trigger & privilege revocation | AUD-1..3 |
| Messaging (✔) | Outbox atomicity (rollback leaves no event); duplicate delivery processed once; audited DLQ replay | MSG-1..5 |
| Ingestion | Same file twice → one batch; crash mid-batch resumes; control totals; quarantine reasons; 100 k rows within memory ceiling | ING-1..7, PERF-4 |
| Public data (✔) | Line-item vs subtotal rule (JHB FY2023 regression fixture); non-aggregatable dimension guard; value precedence; attribution on all Research responses | RES-R1..R6 |
| Reconciliation engine (✔) | 1:1 / 1:N / N:1 / N:M matching; PostgreSQL temp staging extraction; destination sync completeness gating (`insufficient_data`) & grace window (`pending_synchronisation`); 1:N multi-trade vs duplicate work orders; repeat citizen complaint & fuzzy candidate generation without auto-merge; authorised review updates & audit trail; ≥ 95% Precision & ≥ 95% Recall on labelled synthetic datasets (100% measured); 100 000-record throughput << 10 min; cross-tenant isolation (`53/53` forced RLS + `1 146`-check YAML matrix) | CON-R1..R7 |
| Rules engine & Exception management (✔) | Closed-grammar JSON AST limits (max depth 6, 40 leaves, prototype-pollution blocklist, zero JS/SQL); all 12 rules `M360-R001`–`M360-R012`; side-effect-free historical simulation; deterministic SHA-256 fingerprint deduplication (`0` duplicates on replay); suppression window; full lifecycle transitions (`Detected → Assigned → Under Investigation → Action Required → Resolved → Verified → Closed`, `Reopened`, `False Positive`, `Dismissed`); dual-layer SoD independent verification (service + DB CHECK); SHA-256 audit chain; cross-tenant isolation (`64/64` forced RLS + `1 260`-check YAML matrix) | RUL-1..7, EXC-1..6 |
| Revenue rules | Each template on labelled synthetic data: precision ≥ 0.95, recall ≥ 0.95; exposure never written to `confirmed_recoverable_amount` | REV-R1..R9, RUL-6 |
| Service rules | SLA with calendars, public holidays, pause states; duplicate detection with spatial tolerance | SRV-R1..R8 |
| Workflow, SLA & Escalations (✔) | Version-pinned state machines (v2 publish never alters v1 instance); allowed transitions only; mandatory evidence & approval gates; Segregation of Duties (`FORBIDDEN`); optimistic concurrency (`CONFLICT`); 3 independent SLA categories with South African public holidays (incl. Easter & Sunday→Monday rollovers), business hours, pause states & sync grace periods; multi-level escalation deduplication (`0` duplicates on replay) & outage flood suppression reusing Phase 1 `NotificationModule`; cross-tenant RLS (`77/77` Sprint 5 tables + `1 350`-check YAML matrix) | EXC-1..6, SLA-1..5 |
| Governance | Recalculation reproduces stored value from stored inputs and version | GOV-R2 |
| Water | Balance identities hold (components sum to system input volume); NRW ≠ physical losses | WAT-R1..R3 |

## 5. Security testing

- **Cross-tenant suite (blocking):** generated from `schema.gql` and the REST route table. For every operation, tenant A's principal addresses tenant B's identifiers (by id, filter, cursor, export, subscription) and expects `FORBIDDEN`/`NOT_FOUND` with no data. Also covers cache keys, object-storage URLs and jobs.
- **Authorisation matrix (blocking):** role × operation × scope expectations in YAML. A resolver or controller without an entry and a policy decorator fails CI.
- **GraphQL abuse:** depth, cost, alias amplification, batching, oversized variables, introspection in production mode (✔ partly).
- **PII leakage:** log-capture tests assert no ID numbers, phone numbers or e-mail addresses reach logs.
- **DAST:** OWASP ZAP baseline nightly against the demo build.
- **Penetration test:** independent, before the first pilot with real data and annually.

## 6. Performance targets

| Scenario | Target | Tool |
|---|---|---|
| GraphQL reads, 100 concurrent dashboard users (pilot profile) | p95 < 800 ms, error rate < 0.5 % | k6 |
| List queries with filters | p95 < 1.5 s | k6 |
| Import batch of 100 000 records (CSV and XLSX) | Completes; RSS ceiling ≤ 512 MB per transform worker | Node benchmark |
| 1 000 000 canonical records | Rule set and dashboards within targets | k6 + generator |
| Transform 1 M readings (4 vCPU / 16 GB worker) | < 10 min | Node benchmark |
| Revenue rule set on 1.5 M accounts × 12 months | < 60 min | Benchmark |
| Municipal Finance backfill, all v2 cubes | One night within politeness limits | Pipeline run |

Results are recorded with date, commit and environment. Targets are not promised to customers until measured.

## 7. Environments

| Environment | Use |
|---|---|
| Local | Developer tests (Docker for integration) |
| CI | Ephemeral containers per job |
| Demo | E2E nightly, DAST, k6, stakeholder demos |
| Pilot | UAT with municipal users, restore tests |

## 8. CI gates (implemented in `.github/workflows/ci.yml`)

1. Repository policy: required documents, valid YAML/JSON, no Python, synthetic flags, Compose config valid, Conventional Commits (PRs), gitleaks. ✔
2. Prisma schema valid; typecheck; lint (strict, type-checked); Prettier; unit tests; build. ✔
3. Committed GraphQL schema matches code. ✔
4. Integration tests on PostGIS and Valkey; migrations applied as migrator with no drift. ✔
5. `pnpm audit --prod` (high/critical block). ✔
6. Images built and scanned with Trivy (fixable critical/high block). ✔
7. From Sprint 1: cross-tenant and authorisation-matrix suites; coverage ratchet (≥ 80 % on services/domain/rules, never decreasing); Playwright smoke.
8. From Phase 1 end: every *M* requirement of the current phase has at least one linked test.

## 9. Defect management

Severity S1 (data leak, wrong financial figures shown as correct, security breach) → fix immediately, release blocked; S2 (feature broken, no workaround) → fix within the sprint; S3/S4 → backlog. Every S1 gets a post-incident review and a regression test.

## 10. Phase 5 Sprint 1 (M360 Governance) Verification Matrix (2026-12-14)

- **Domain Unit Suite (`@m360/governance-engine`):** `7/7` tests (`100%` lines/statements/functions, `93.87%` branches) covering SA 1 Jul–30 Jun municipal FY bounds, Zod 4 validation, lifecycle state transitions, immutability guards, canonical SHA-256 snapshotting, exact `decimal.js` ZAR summation, and deterministic zero-PII 8-metro synthetic dataset generation.
- **Database Forced-RLS & PgBouncer Pool-Leak Suite (`packages/database/test/tenant-rls.int-spec.ts`):** `5/5` tests proving **105/105 forced-RLS tenant tables** (`db:check-rls`), fail-closed unset context, cross-tenant rejection, and `1 000` interleaved PgBouncer pool-of-2 transactions with zero leakage.
- **API Integration & Blocking Authorisation Matrix (`apps/api/test/governance-sprint1.int-spec.ts`, `cross-tenant.int-spec.ts`):** `3/3` dedicated Sprint 1 tests (independent licensing, full IDP lifecycle, dual-layer maker-checker SoD, approved immutability, v2 clone + `btree_gist` non-overlap + historical preservation, idempotent replay, forced RLS isolation, SHA-256 audit chain) + `6/6` cross-tenant tests covering **273 protected GraphQL ops × 6 roles = 1 638 live blocking checks**.
- **Control Tower UI & Production Build (`apps/control-tower`):** `26/26` Jest suites (`43/43` tests incl. `GovernanceWorkspacePanel.spec.tsx`) + clean Next.js 16 production build.
- **Live End-to-End Demo CLI (`pnpm governance:sprint1-demo`):** Verified live against local PostgreSQL 17 + PostGIS 3.6 across all 5 verification stages.

## 11. Phase 5 Sprint 2 (M360 Governance SDBIP & Indicators) Verification Matrix (2026-12-15)

- **Domain Unit Suite (`@m360/governance-engine`):** `11/11` tests (`2/2` suites; `99.6%` lines, `98.81%` stmts, `92.45%` branches, `97.56%` funcs) covering leap-year SA 1 Jul–30 Jun reporting periods (`Q1`–`Q4`, `M01`–`M12`), all 10 measurement types, all 4 target directions (`higher_is_better`, `lower_is_better`, `threshold_range`, `milestone`), strict zero-denominator (`not_applicable`) & missing-data (`insufficient_data`) guards, non-composite scorecard validation, SHA-256 snapshotting, and deterministic 8-metro synthetic FY2026/27 datasets.
- **Database Forced-RLS & PgBouncer Pool-Leak Suite (`packages/database/test/tenant-rls.int-spec.ts`):** `5/5` tests proving **117/117 forced-RLS tenant tables** (`db:check-rls`), fail-closed unset context, cross-tenant rejection, and `1 000` interleaved PgBouncer pool-of-2 transactions with zero leakage.
- **API Integration & Blocking Authorisation Matrix (`apps/api/test/governance-sprint2.int-spec.ts`, `cross-tenant.int-spec.ts`):** `3/3` dedicated Sprint 2 tests (independent `governance` + `governance.indicator_tracking` feature gating, full SDBIP/indicator/baseline/target/scorecard lifecycle, dual-layer SoD, approved immutability, v2 target cloning, dual `btree_gist` non-overlap checks, idempotent replay, forced RLS isolation, SHA-256 audit chain) + `6/6` cross-tenant tests covering **304 protected GraphQL ops × 6 roles = 1 824 live blocking checks**.
- **Control Tower UI & Production Build (`apps/control-tower`):** `28/28` Jest suites (`49/49` tests incl. `GovernanceSdbipPanel.spec.tsx` & `GovernanceWorkspacePanel.spec.tsx`) + clean Next.js 16.5.1 production build.
- **Live End-to-End Demo CLI (`pnpm governance:sprint2-demo`):** Verified live against local PostgreSQL 17 + PostGIS 3.6 across all 5 verification stages (`0` replay duplicates, DB SoD block, approved immutability, dual `btree_gist` overlap guards, zero-denominator/missing-data guards, `demo-b` 0 rows, SHA-256 audit hash-chain valid).

## 12. Phase 5 Sprint 3 (M360 Governance Calculations, Submissions, Restatements & Budget Performance) Verification Matrix (2026-12-15)

- **Domain Unit Suite (`@m360/governance-engine`):** `22/22` tests (`3/3` suites; `99.4%` lines across package; `99.53%` lines on `calculation-engine.ts`, `97.56%` lines on `synthetic-calculation-data.ts`) verifying all 9 closed-grammar declarative formulas with exact `decimal.js`, deterministic SHA-256 execution/adjustment hashes, strict zero-denominator (`not_applicable`) and missing-data (`insufficient_data`, never coerced to `0`) handling, submission lifecycle & SoD transitions, non-composite scorecard evaluation (`compositeScorePct = null` unless approved methodology reference supplied), and deterministic zero-PII 8-metro Sprint 3 datasets.
- **Database Forced-RLS & PgBouncer Pool-Leak Suite (`packages/database/test/tenant-rls.int-spec.ts`):** `5/5` tests proving **129/129 forced-RLS tenant tables** (`db:check-rls`), fail-closed unset context, cross-tenant rejection, and `1 000` interleaved PgBouncer pool-of-2 transactions with zero leakage.
- **API Integration & Blocking Authorisation Matrix (`apps/api/test/governance-sprint3.int-spec.ts`, `cross-tenant.int-spec.ts`):** `3/3` dedicated Sprint 3 tests (independent `governance` + `governance.indicator_tracking` gating, declarative calculation + operational extraction from M360 Service/Revenue/Connect, zero-denominator/missing-data persistence, full submission → review → independent approval lifecycle, DB + app SoD rejection of self-approval & self-restatement, historical immutability preserving `original=resultValue` on restatement while returning `effectiveValue`, non-composite scorecard evaluation, C5/C6 budget rollup, idempotent replay, forced RLS isolation, SHA-256 audit chain) + `6/6` cross-tenant tests covering **333 protected GraphQL ops × 6 roles = 1 998 live blocking checks**.
- **Control Tower UI & Production Build (`apps/control-tower`):** `30/30` Jest suites (`54/54` tests incl. `GovernanceCalculationPanel.spec.tsx` & `GovernanceWorkspacePanel.spec.tsx`) + clean Next.js 16.5.1 production build.
- **Live End-to-End Demo CLI (`pnpm governance:sprint3-demo`):** Verified live against local PostgreSQL 17 + PostGIS 3.6 across all 5 verification stages (`0` replay duplicates; `85%` calc, `0/0 → null/not_applicable`, `null → null/insufficient_data`, M360 Revenue verified recoveries `R 619.29`; DB `perf_sub_sod_chk` & `perf_adj_sod_chk` blocked self-approval & self-restatement; `GovernanceVersionImmutableError` blocked silent overwrite; restatement preserved `original=85%` verbatim → `revised=84%`; Scorecard `SC-NMA-EXEC-2027` `compositeScorePct=null`; Budget Rollup FY2026/27 `programmes=R 4010000000.00`, `SDBIP targets=R 680000000.00`, `verifiedRecoveries=R 619.29`, `unverifiedExposure=R 2840.29`; `demo-b` sees `0` rows across all 6 Sprint 3 tables; SHA-256 audit hash-chain `valid=true`, `25` events).

## 13. Phase 5 Sprint 4 (M360 Governance Portfolio of Evidence, Verification & Report Snapshots) Verification Matrix (2026-12-15)

- **Domain Unit Suite (`@m360/governance-engine`):** `27/27` tests (`4/4` suites; `99.41%` lines across package; `evidence-verification.ts` `100%` stmts / `100%` funcs / `100%` lines / `91%` branches; `synthetic-evidence-data.ts` `96.66%` lines / `100%` branches) covering strict missing-vs-inadequate evidence completeness classification (`missing_evidence` vs `inadequate_evidence` vs `pending_review` vs `complete`), all 9 Phase 5 §14 verification & reconciliation checks with exact `decimal.js` & `indicatorOnly: true` (zero fraud/misconduct labels per C4), canonical SHA-256 hashing, dual-actor SoD guards, and deterministic zero-PII 8-metro Sprint 4 synthetic fixtures.
- **Database Forced-RLS & PgBouncer Pool-Leak Suite (`packages/database/test/tenant-rls.int-spec.ts`):** `5/5` tests proving **146/146 forced-RLS tenant tables** (`db:check-rls`), fail-closed unset context, cross-tenant rejection, and `1 000` interleaved PgBouncer pool-of-2 transactions with zero leakage (including all 5 Sprint 4 tables: `evidence_portfolio`, `evidence_item`, `evidence_reference`, `evidence_verification`, `governance_report_snapshot`).
- **API Integration & Blocking Authorisation Matrix (`apps/api/test/governance-sprint4.int-spec.ts`, `cross-tenant.int-spec.ts`):** `3/3` dedicated Sprint 4 real PostGIS/Valkey tests (independent `governance` + `governance.audit_evidence_pack` granular feature gating, Phase 1 `Document` SHA-256 checksum inheritance, missing vs inadequate completeness classification, dual-layer DB + app SoD blocking self-review & self-approval, Phase 3 shared `Exception` creation & deterministic fingerprint deduplication on replay, immutable locked `GovernanceReportSnapshot` v1 → v2 supersession preserving historical v1 verbatim, forced RLS isolation on `demo-b`, SHA-256 audit chain) + `6/6` cross-tenant tests covering **376 protected GraphQL ops × 6 roles = 2 256 live blocking checks**.
- **Control Tower UI & Production Build (`apps/control-tower`):** `33/33` Jest suites (`63/63` tests incl. `GovernanceEvidencePanel.spec.tsx` & `GovernanceWorkspacePanel.spec.tsx`) + clean Next.js 16.5.1 production build across all 15 Governance sub-tabs.
- **Live End-to-End Demo CLI (`pnpm governance:sprint4-demo`):** Verified live against local PostgreSQL 17 + PostGIS 3.6 across all 5 verification stages (`0` replay duplicates across 19 Sprint 4 rows; 4 portfolios distinguishing `POE-NMA-CAP-BAND-FY27=missing_evidence`, `POE-NMA-REV-REC-FY27=inadequate_evidence`, `POE-NMA-WTR-DUR-FY27=complete`, `POE-NMA-WTR-SLA-Q1=complete`; Phase 1 `Document` SHA-256 inherited=`true`; DB `ev_item_sod_chk` self-review blocked=`true` & independent review=`inadequate`; reconciliation detected `3` `indicatorOnly=true` findings and replay outcome=`deduplicated` onto same Phase 3 `Exception` with `recurrenceCount=3`; snapshot `SNAP-DEMO-S4-B33A40` self-approve DB `gov_rep_snap_sod_chk` blocked=`true`, locked overwrite blocked=`true`, v1 status after v2 approval=`superseded`; `demo-b` sees `0` rows across all 5 Sprint 4 tables; SHA-256 audit hash-chain `valid=true`, `28` events).
