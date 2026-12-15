# Phase 5 Implementation Plan — M360 Governance

**Product:** M360 Governance — Municipal Performance, Reform, Risk and Audit Assurance (`module_code = 'governance'`)  
**Product Owner:** Splitz Smart Solutions  
**Date:** 2026-12-15  
**Status:** Sprints 1–3 COMPLETE (46 Governance GraphQL ops, 129/129 forced-RLS tables, 1 998-check security matrix) · Sprints 4–8 Gated on Approval

---

## 1. Existing Functionality Assessment (Phases 1–4 Verified State)

An inspection of the live repository (`c:\Development\Municipal360`) verified the exact completion state of every prior phase before designing Phase 5:

| Phase / Product | Actual Status | Verified Codebase Evidence | Reusable Capabilities for M360 Governance |
|---|---|---|---|
| **Phase 1 — Core Platform** | **Complete** | `packages/{auth,permissions,validation,database,storage,telemetry,logger,shared-types}`, `apps/{api,worker,control-tower}` | Keycloak/OIDC + mandatory MFA, 3-layer CASL (30 permissions), control-plane 12-product catalogue & `ModuleEntitlement`/`FeatureEntitlement` guards, forced RLS across `tenant.*` + PgBouncer transaction pooling, `OrgUnit` & `GeoArea` (PostGIS), `ConfigItem`/`ConfigVersion` with `btree_gist` non-overlap + maker-checker SoD (`assertSegregatedActors`), `Document` (SeaweedFS S3 + SHA-256 checksums), `Notification` (in-app + SMTP), tamper-evident hash-chained `AuditEvent` + S3 WORM anchor, `SecurityEvent`, `IdempotencyKey`, transactional `Outbox` + BullMQ (13 queues), OpenTelemetry/Prometheus/Loki/Grafana, verified `db:backup` & `db:restore-verify`. |
| **Phase 2 — M360 Research** | **Complete (18/18 ACs)** | `apps/api/src/modules/research`, `apps/worker/src/processors/treasury-*`, 993k National Treasury rows, 9 Silver views, 4 Gold MVs, 7-sheet `write-excel-file@4.1.10` Executive Dossier | Historical National Treasury financial facts (original/adjusted budget, actuals, capex, opex, grants, repairs & maintenance, UIFW, audit opinions), peer benchmarking, research documents — consumable in Sprint 3/8 for Budget Performance & Executive Governance dashboards. |
| **Phase 3 — M360 Connect** | **Complete (34/34 ACs)** | `packages/{integration-sdk,canonical-models,data-validation,reconciliation,rules-engine,workflow-engine}`, 82 GraphQL ops, 16-tab Connect UI, 12-panel Grafana dashboard, k6 & live benchmark (`p95 = 653.6 ms < 750 ms`) | Reusable Connectors & `IntegrationGatewayAgent`, Data Quality Engine, Reconciliation Engine, safe declarative Rules Engine, State-Machine Workflow Engine (with SoD), calendar/business-hour SA-holiday SLA & Escalation Engines, deterministic Exception Management (`fingerprint` deduplication), canonical `ServiceRequest`/`WorkOrder`/`AssetReference` models. |
| **Phase 4A — M360 Revenue** | **Complete (Sprints 1–3)** | `packages/revenue-engine`, migrations `20261218000000..20261218200000`, 31 GraphQL ops, `RevenueReportService`, 13-tab Revenue UI | Billing accuracy, deduplicated `FinancialExposure`, strictly separated `RevenueRecovery` (with DB-level SoD `verified_by <> recorded_by`), exact `decimal.js` ZAR calculations — ready for Sprint 3/8 read-only Governance indicator inputs. |
| **Phase 4B — M360 Service** | **Partial (Sprints 4–5 complete; Sprint 6 NOT implemented)** | `packages/service-engine`, migrations `20261219000000_phase4b_sprint4_service_foundation` & `20261219100000_phase4b_sprint5_service_backlog_snapshot` (4 forced-RLS tables: `service_category`, `service_standard`, `service_routing_config`, `service_backlog_snapshot`), `ServiceDeliveryRepository`, `ServiceAssuranceRepository` | Service catalogue, effective-dated service standards, departmental routing, backlog snapshots, and work-order reconciliation over Phase 3 `CanonicalServiceRequest`/`CanonicalWorkOrder`. Missing: Service Control Tower & Executive Reports (Sprint 6). |
| **Phase 4C — M360 Indigent** | **Not Implemented (Sprints 7–12 pending)** | Only `control.module` (`indigent` + 3 features) and `CanonicalEntityType` enum entries (`household`, `indigent_application`, `indigent_beneficiary`, `subsidy_transaction`) exist. Zero `tenant.*` Indigent tables/services/UI exist. | Commercial product slot & canonical type anchors reserved; **zero** live operational Indigent data yet. |

**Baseline Metrics Prior to Phase 5 Sprint 1:**
- Workspace packages: `17` (`packages/governance-engine` becomes #18).
- Tenant forced-RLS tables: `98/98` verified by `pnpm db:check-rls` (Sprint 1 adds `7` → `105/105`).
- Blocking YAML authorisation matrix: `247` protected GraphQL operations × `6` roles = `1 482` live security checks.
- Control Tower Jest suites: `24/24` suites (`38/38` tests).
- Latest tenant migration: `20261219100000_phase4b_sprint5_service_backlog_snapshot`.

---

## 2. Phase 5 Architecture Gap Analysis & Missing Prerequisites

### 2.1 Functional & Architectural Gaps Closed by Phase 5
1. **No Governance Domain Package:** No pure-TypeScript package exists for municipal financial-year boundaries (1 July – 30 June), multi-year IDP cycle validation, deterministic SHA-256 plan snapshots, indicator calculation methodologies, risk matrix scoring, or 8-metro synthetic governance baselines.
2. **No Governance Tenant Tables:** `packages/database/prisma/tenant/schema.prisma` contains zero tables for Strategic Plans/IDPs, SDBIPs, Indicators/Calculations, Portfolios of Evidence, MTSR/PIAPs, Audit Findings/CAPs, Risk Registers, or Compliance Calendars.
3. **Incomplete Governance Feature Entitlements & CASL Permissions:** `control.module` already seeds `governance` with zero commercial prerequisites (independently licensable), plus `governance.indicator_tracking` and `governance.audit_evidence_pack`, but lacks `governance.strategic_planning`, `governance.reform_management`, and `governance.risk_compliance`. `packages/permissions` has no `StrategicPlan`/`StrategicObjective`/`StrategicProgramme` CASL subjects or `governance:*` permissions.
4. **No Governance GraphQL Module, Demo CLI, or Control Tower UI:** `apps/api/src/modules/governance/` does not exist; `ControlTowerShell.tsx` defines the `governance` module slot in `ALL_MODULES` but renders no Governance workspace yet.

### 2.2 Missing Prerequisites & Explicit Handling Policy
| Missing Prerequisite | Impact on Phase 5 | Approved Mitigation (Phase 5 §2, §24 & `AGENTS.md` C9) |
|---|---|---|
| **M360 Service Sprint 6** (Service Control Tower & Executive Reports) | Sprint 8 Executive Governance dashboards cannot consume unreleased Service Sprint 6 report packs yet. | Define a clean read-only `GovernanceOperationalSourcePort` interface. Consume verified Phase 3 `CanonicalServiceRequest`/`CanonicalWorkOrder` and Phase 4B Sprints 4–5 `ServiceCategory`/`ServiceStandard`/`ServiceBacklogSnapshot` where available; never misrepresent unreleased Sprint 6 report surfaces as operational. |
| **M360 Indigent (Phase 4C, Sprints 7–12)** | Sprint 3/8 Indigent benefit allocation & FBS subsidy indicators have no live tenant tables yet. | Support authorised CSV/XLSX imports, controlled manual submissions, and clearly labelled synthetic demonstration fixtures (`isSynthetic = true`) via documented interfaces until Phase 4C ships. |
| **Primary South African Statutory Texts (`D-01` in `docs/RESEARCH_SOURCES.md`)** | MSA 32 of 2000, MFMA 56 of 2003, Municipal Planning & Performance Management Regulations (2001), MFMA Circular 88 & addenda, MTSR Programme Operations Manual, PIAP templates, Public Audit Act 25 of 2004, and POPIA 4 of 2013 remain `To retrieve` / `Failed 2026-12-12`. | Enforce `AGENTS.md` C9 & C10 strictly: build M360 Governance as a **generic, configurable governance & assurance engine**. Tag all seeded strategic plans, KPAs, targets, and future indicators with `isSynthetic = true` and `isDemonstrationPlan = true`. Never hardcode unverified statutory deadlines, Circular 88 formulas, or grant eligibility rules as official until primary sources are retrieved and recorded in `docs/MUNICIPAL_REGULATORY_RESEARCH.md`. |
| **Excel / PDF Export Libraries** | Prompt §3 lists `ExcelJS` and `PDFKit` / `Puppeteer`. Per `ADR-0022`, `exceljs@4.4.0` carries high/critical transitive CVEs (`unzipper`, `tmp`, `archiver@5`) that fail our blocking `pnpm audit --prod --audit-level high` gate. | Retain audited `write-excel-file@4.1.10` (0 high/critical CVEs) for XLSX exports; evaluate vulnerability-free PDF generation (`pdfkit` pinned and audited) in Sprint 8 when oversight PDF reporting packs are implemented. |

---

## 3. Shared Service Dependency Analysis

M360 Governance is **independently licensable** (`governance` has **zero** rows in `control.module_dependency`). It inherits Phase 1–3 shared platform infrastructure directly without creating duplicate engines:

```mermaid
flowchart TD
  GOV["M360 Governance (apps/api/modules/governance + @m360/governance-engine)"]
  CORE["Phase 1 Core Platform (Auth/OIDC, CASL 3-Layer, Tenancy/RLS, OrgUnit, GeoArea, Document S3, Notification, Audit Hash-Chain, Outbox/BullMQ, Telemetry)"]
  CONN["Phase 3 Shared Engines (Workflow Engine, SLA Engine, Escalation Engine, Rules Engine, Reconciliation Engine, Data Quality Engine, Exception Management)"]
  RES["Phase 2 M360 Research (Optional Read Port: National Treasury Budgets & Audit Opinions)"]
  REV["Phase 4A M360 Revenue (Optional Read Port: Billing Accuracy, Exposure, Verified Recovery)"]
  SVC["Phase 4B M360 Service (Optional Read Port: Canonical Service Requests & Standards)"]
  IND["Phase 4C M360 Indigent (Future Port: Authorised Import / Synthetic Fallback)"]

  GOV --> CORE
  GOV --> CONN
  GOV -.->|"If licensed & present"| RES
  GOV -.->|"If licensed & present"| REV
  GOV -.->|"If licensed & present"| SVC
  GOV -.->|"Import / Synthetic until Phase 4C"| IND
```

---

## 4. Proposed Prisma Model Architecture (8-Sprint Blueprint)

All Governance tables live in schema `tenant` with `municipality_id UUID NOT NULL`, composite uniqueness `(municipality_id, id)`, composite foreign keys preventing cross-tenant references, UTC `timestamptz(6)` timestamps, `Decimal(18,2)` ZAR money fields, `is_synthetic BOOLEAN`, and PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY`.

### 4.1 Sprint 1 Models (Implemented Now — 7 Forced-RLS Tables → `105/105` Total)
1. `StrategicPlan` (`strategic_plan`) — Multi-year municipal strategic plan / IDP master record (`idp`, `municipal_strategy`, `departmental_strategy`, `sector_plan`), cycle bounds (`cycleStartYear`, `cycleEndYear`), municipality/entity ownership, department (`ownerOrgUnitId`), `isSynthetic`.
2. `StrategicPlanVersion` (`strategic_plan_version`) — Immutable versioned planning snapshot (`draft` → `in_review` → `approved` → `amended` | `superseded` | `retired`), vision, mission, strategic priorities (`Json`), council resolution ref, optional `documentId` FK to `tenant.document`, `effectiveFrom`/`effectiveTo` protected by PostgreSQL `btree_gist` `EXCLUDE USING GIST` non-overlap constraint for active (`approved`/`amended`) versions, DB-level maker-checker SoD constraint (`approved_by IS NULL OR submitted_by IS NULL OR approved_by <> submitted_by`), and SHA-256 `snapshotSha256`.
3. `KeyPerformanceArea` (`key_performance_area`) — Configurable municipal KPA scoped to a `StrategicPlanVersion` (`code`, `name`, `description`, `displayOrder`, `weightPct Decimal(5,2)?`, `isDemonstrationKpa`).
4. `StrategicObjective` (`strategic_objective`) — Strategic objective linked to a `StrategicPlanVersion` and `KeyPerformanceArea`, with `ownerOrgUnitId` FK to `tenant.org_unit`, `responsibleDepartment`, `responsibleOfficialRef`, `expectedOutcome`, `indicativeBudgetZar Decimal(18,2)?`, `priorityOrder`.
5. `StrategicProgramme` (`strategic_programme`) — Strategic programme linked to a `StrategicPlanVersion`, with `ownerOrgUnitId` FK to `tenant.org_unit`, `responsibleDepartment`, `responsibleOfficialRef`, `budgetReference`, `indicativeAllocationZar Decimal(18,2)?`, `startDate`, `endDate`, `status`.
6. `StrategicInitiative` (`strategic_initiative`) — Concrete initiative/project under a `StrategicProgramme` with optional `ownerOrgUnitId`, `geoAreaId` FK to `tenant.geo_area`, `wardCode`, `indicativeBudgetZar Decimal(18,2)?`, `plannedStartDate`, `plannedEndDate`, `status`.
7. `ObjectiveProgrammeLink` (`objective_programme_link`) — Many-to-many join between `StrategicObjective` and `StrategicProgramme` with `contributionNotes` and optional `allocationWeightPct Decimal(5,2)`.

### 4.2 Planned Models for Sprints 2–8 (Not Migrated in Sprint 1)
- **Sprint 2 (SDBIP & Indicators):** `PerformancePlan`, `PerformancePlanVersion`, `IndicatorDefinition`, `IndicatorVersion`, `IndicatorBaseline`, `IndicatorTarget`, `Scorecard`.
- **Sprint 3 (Calculation & Submissions):** `CalculationMethodology`, `CalculationExecution`, `IndicatorResult`, `PerformanceSubmission`, `PerformanceReview`, `PerformanceAdjustment`.
- **Sprint 4 (Evidence & Verification):** `EvidencePortfolio`, `EvidenceItem`, `EvidenceReference`, `EvidenceVerification` (reusing `tenant.document`, `tenant.exception`, `tenant.workflow_instance`).
- **Sprint 5 (MTSR & PIAP):** `ReformProgramme`, `SectorStrategy`, `InstitutionalRoadmap`, `InvestmentPlan`, `PiapPlan`, `ReformCommitment`, `ReformMilestone`.
- **Sprint 6 (Audit Management):** `AuditEngagement`, `AuditFinding`, `ManagementResponse`, `AuditActionPlan`, `CorrectiveAction`, `FollowUpReview` (reusing Phase 3 Workflow, SLA, Escalation, Notification).
- **Sprint 7 (Risk & Compliance):** `RiskRegister`, `Risk`, `RiskAssessment`, `RiskControl`, `RiskMitigation`, `RiskReview`, `ComplianceObligation`, `ComplianceAssessment`, `ReportingDeadline`.
- **Sprint 8 (Oversight & Reporting):** `OversightCommittee`, `ReportingPack`, `OversightResolution` + approved report snapshots & exports.

---

## 5. Phase 5 Eight-Sprint Implementation Backlog

| Sprint | Focus | Scope Summary | Status |
|---|---|---|---|
| **Sprint 1** | **Strategic Planning & IDP Foundation** | `governance` product/feature entitlements, `@m360/governance-engine`, 7 forced-RLS tables + `btree_gist` + DB SoD, `GovernanceStrategyRepository`, NestJS `GovernanceModule` (16 GraphQL ops), blocking YAML security matrix, Control Tower Strategic Planning pages, 8-metro synthetic fixtures, demo CLI, full Testcontainers & CI verification. | **Complete (Verified 2026-12-14)** |
| **Sprint 2** | **SDBIP & Performance Indicators** | Annual SDBIP `PerformancePlan`/`PerformancePlanVersion` (1 Jul – 30 Jun FY, maker-checker SoD, `btree_gist` non-overlap), `IndicatorDefinition`/`IndicatorVersion` (all 10 measurement types, 4 target directions, `btree_gist` non-overlap), `IndicatorBaseline`, `IndicatorTarget` (annual/quarterly/monthly), configurable `Scorecard` (6 types, no arbitrary composite scores), 16 GraphQL ops, Control Tower SDBIP/Indicators UI, 8-metro synthetic SDBIP fixtures, demo CLI & tests. | **Complete (Verified 2026-12-15)** |
| **Sprint 3** | **Performance Calculations & Submissions** | Closed-grammar declarative calculation engine (`decimal.js`, 8 formula kinds, zero-denominator → `not_applicable`, missing data → `insufficient_data`), 6 forced-RLS tables (`129/129`) with DB SoD (`perf_sub_sod_chk`, `perf_adj_sod_chk`), BullMQ `governance-calculation` queue + transactional outbox, optional read-only Phase 2/3/4 product consumption, multi-stage review/approval/lock/restatement workflow, non-composite scorecard evaluation, budget performance alignment, 14 GraphQL ops (`46` Governance ops), Control Tower 4-tab Sprint 3 workspace (12 Governance tabs), live `pnpm governance:sprint3-demo` & Testcontainers verification. | **Complete (Verified 2026-12-15)** |
| **Sprint 4** | **Portfolio of Evidence & Verification** | `EvidencePortfolio`, `EvidenceItem` (over Phase 1 `tenant.document` S3), `EvidenceReference`, `EvidenceVerification` (raising deduplicated non-punitive review exceptions in Phase 3 `tenant.exception`, `indicatorOnly = true`), and immutable `GovernanceReportSnapshot` (5 forced-RLS tables + 3 DB SoD CHECKs → `146/146` RLS), `@m360/governance-engine` completeness (missing vs inadequate) & 9-check reconciliation engine (`27/27` tests, `99.41%` lines), 13 GraphQL ops gated on `governance.audit_evidence_pack` (`59` Governance ops, `2 256`-check matrix), 3-tab Control Tower Sprint 4 UI (15 Governance tabs), live `pnpm governance:sprint4-demo` & Testcontainers verification. | **Complete (Verified 2026-12-15)** |
| **Sprint 5** | **MTSR & PIAP Management** | Reform programmes (water/sanitation, electricity, solid waste), sector strategies, PIAP commitments & milestones, verification readiness & authorised evidence export packs. | Planned |
| **Sprint 6** | **Audit Management & Corrective Action Plans** | Audit engagements, official vs internal control vs system anomaly classifications, management responses, CAP workflow (`Finding Registered → Closed`), follow-up verification, recurring findings. | Planned |
| **Sprint 7** | **Enterprise Risk & Compliance** | Configurable municipality risk matrices (inherent/residual), controls, mitigations linked to objectives/exceptions/audit findings, configurable compliance obligations & reporting calendar. | Planned |
| **Sprint 8** | **Executive Governance Control Tower & Hardening** | Executive Governance Control Tower dashboard, oversight committees/reporting packs/resolutions, CSV/XLSX/PDF snapshot exports, k6 benchmarks, backup/restore verification, security hardening & cost model finalisation. | Planned |

---

## 6. Sprint 1 Implementation Checklist & Acceptance Criteria

### Checklist
- [x] Pre-implementation repository inspection, gap analysis, regulatory research plan, and ADR-0025.
- [ ] `packages/governance-engine` (`@m360/governance-engine`) with Zod 4 schemas, SA municipal FY helpers (1 Jul – 30 Jun), status transition validator, SHA-256 snapshot hasher, 8-metro synthetic generator, and Jest unit tests (≥ 85% coverage).
- [ ] `control.module_feature` additions (`governance.strategic_planning`, `governance.reform_management`, `governance.risk_compliance`), `demo-a` seeded with `governance` (leaving `demo-b` without `governance` for negative entitlement verification), zero cross-product prerequisites.
- [ ] `packages/permissions` CASL subjects (`StrategicPlan`, `StrategicObjective`, `StrategicProgramme`) & 4 permissions (`governance:read`, `governance:manage`, `governance:approve`, `governance:verify`).
- [ ] `packages/telemetry` `recordGovernanceOperation` metrics (low-cardinality, zero PII) + 100% coverage unit tests.
- [ ] Prisma tenant schema (`7` models, `4` enums) + zero-drift migration `20261220000000_phase5_sprint1_governance_strategic_planning` (`105/105` forced-RLS tables, `btree_gist` active-period non-overlap, DB-level SoD CHECK constraint).
- [ ] `GovernanceStrategyRepository` (`TenantTx`-only, blocked from direct presentation imports in `eslint.config.mjs`) + `seedDemoTenantGovernanceSprint1`.
- [ ] `apps/api/src/modules/governance/` (16 GraphQL operations, `@RequireTenant()`, `@RequireModule('governance')`, `@RequireFeature('governance.strategic_planning')`, `@CheckPolicies(...)`, Layer-3 `org_unit` scope awareness, maker-checker SoD, `Idempotency-Key`, hash-chained audit, transactional outbox).
- [ ] Regenerated `apps/api/schema.gql`, updated blocking `tests/security/authorisation-matrix.yaml` (`263` ops × `6` roles = `1 578` checks), and `apps/api/test/governance-sprint1.int-spec.ts`.
- [ ] Executable `pnpm governance:sprint1-demo` proving full lifecycle, SoD enforcement, historical preservation, idempotent replay, audit hash chain, and cross-tenant isolation.
- [ ] Next.js Control Tower `GovernanceWorkspacePanel.tsx` gated dynamically on `governance` + `governance:read` + Jest unit tests + Next.js 16 production build.
- [ ] All monorepo CI, Testcontainers, RLS, Prisma zero-drift, circular-dependency, and `pnpm audit --prod --audit-level high` gates green.

### Sprint 1 Acceptance Criteria
1. **Independent Licensing:** `governance` has zero entries in `control.module_dependency`; tenants without `governance` (e.g., `demo-b`) receive `FORBIDDEN` on every Governance query/mutation, and Control Tower hides the Governance tab.
2. **Strategic Plan & IDP Versioning:** Strategic plans support multi-year cycles, draft/in_review/approved/amended/superseded lifecycle, vision/mission/priorities, council resolution refs, optional `Document` attachments, and PostgreSQL `btree_gist` protection against overlapping active effective periods.
3. **Maker-Checker SoD & Historical Immutability:** Approving a `StrategicPlanVersion` enforces `approvedBy !== submittedBy` (both in application logic via `assertSegregatedActors` and in PostgreSQL CHECK constraint). Approved/superseded versions reject edits and remain preserved when amended by a new version.
4. **Full Strategic Hierarchy & Departmental Ownership:** KPAs, Strategic Objectives (linked to `OrgUnit` departments), Strategic Programmes, Strategic Initiatives, and many-to-many Objective↔Programme links are persisted with tenant-scoped composite FKs and forced RLS (`105/105` tables).
5. **Deterministic Synthetic Fixtures & C7/C9 Compliance:** 8-metro synthetic configurations (`BUF`, `CPT`, `EKU`, `ETH`, `JHB`, `MAN`, `NMA`, `TSH`) carry `isSynthetic = true` and `isDemonstrationPlan = true`, contain zero real PII, and replay idempotently with zero duplicates.
6. **Security & Zero Regression:** Zero cross-tenant leakage in Testcontainers RLS + PgBouncer tests, 100% pass across the expanded `1 578`-check blocking authorisation matrix, zero Prisma drift, and zero high/critical production vulnerabilities.

---

## 7. Technical Risks & Mitigation Measures

| Risk | Severity | Mitigation |
|---|---|---|
| **R-G1: Premature hardcoding of unverified statutory indicators/deadlines (`AGENTS.md` C9)** | High | Keep Sprint 1–8 models strictly configurable; mark all seeded KPAs/plans `isDemonstrationPlan = true` and `isSynthetic = true`; document retrieval state in `docs/MUNICIPAL_REGULATORY_RESEARCH.md`. |
| **R-G2: Self-approval or silent modification of approved historical IDPs** | High | Enforce maker-checker SoD at both application (`assertSegregatedActors`) and PostgreSQL `CHECK (approved_by IS NULL OR submitted_by IS NULL OR approved_by <> submitted_by)` layers; block edits to `approved`/`superseded` versions; create new amendment versions instead. |
| **R-G3: Overlapping active strategic plan periods causing ambiguous reporting rollups** | Medium | Enforce `EXCLUDE USING gist (municipality_id WITH =, strategic_plan_id WITH =, daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[)') WITH &&) WHERE (status IN ('approved', 'amended'))` in PostgreSQL. |
| **R-G4: Cross-tenant or cross-department leakage of draft strategic plans** | High | Forced RLS on all 7 new tables (`105/105`), composite FKs starting with `municipality_id`, `TenantTx`-only repository, Layer-3 `org_unit` scope filtering, and automated cross-tenant + blocking YAML matrix tests. |
| **R-G5: Commercial coupling to unreleased Phase 4C (Indigent) or Phase 4B S5–6** | Medium | Maintain zero rows for `governance` in `control.module_dependency`; consume Phase 2–4 products strictly via optional read interfaces or authorised imports. |
| **R-G6: Infrastructure cost overrun for analytics/PDF reporting** | Medium | Reuse existing shared PostgreSQL/Valkey/SeaweedFS/NestJS/Next.js stack; maintain provisional shared demonstration/limited pilot infrastructure planning allowance of **R10,000–R18,000/month** pending measured Sprint 8 workloads; provision zero paid cloud infrastructure without approval (`AGENTS.md` C11). |
