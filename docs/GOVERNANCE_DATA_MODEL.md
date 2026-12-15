# M360 Governance — Data Model (Phase 5 — Sprints 1–3)

**Schema:** `tenant` (`packages/database/prisma/tenant/schema.prisma`)  
**Sprint 1 Migration:** `20261220000000_phase5_sprint1_governance_strategic_planning` (`7` tables)  
**Sprint 2 Migration:** `20261220200000_phase5_sprint2_governance_sdbip_indicators` (`7` tables)  
**Sprint 3 Migration:** `20261221100000_phase5_sprint3_governance_calculations_submissions` (`6` tables)  
**Forced-RLS Table Count After Sprint 3:** `129/129` tenant tables (`123` prior + `6` Sprint 3)

---

## 1. Entity Relationship Diagram (Sprint 1 Strategic Planning & IDP)

```mermaid
erDiagram
  ORG_UNIT ||--o{ STRATEGIC_PLAN : "owns (optional)"
  ORG_UNIT ||--o{ STRATEGIC_OBJECTIVE : "responsible dept"
  ORG_UNIT ||--o{ STRATEGIC_PROGRAMME : "responsible dept"
  ORG_UNIT ||--o{ STRATEGIC_INITIATIVE : "delivery dept"
  GEO_AREA ||--o{ STRATEGIC_INITIATIVE : "ward / region"
  DOCUMENT ||--o{ STRATEGIC_PLAN_VERSION : "attached IDP doc"

  STRATEGIC_PLAN ||--o{ STRATEGIC_PLAN_VERSION : "versions"
  STRATEGIC_PLAN_VERSION ||--o{ KEY_PERFORMANCE_AREA : "defines"
  STRATEGIC_PLAN_VERSION ||--o{ STRATEGIC_OBJECTIVE : "contains"
  STRATEGIC_PLAN_VERSION ||--o{ STRATEGIC_PROGRAMME : "contains"
  KEY_PERFORMANCE_AREA ||--o{ STRATEGIC_OBJECTIVE : "groups"
  STRATEGIC_PROGRAMME ||--o{ STRATEGIC_INITIATIVE : "executes"
  STRATEGIC_OBJECTIVE ||--o{ OBJECTIVE_PROGRAMME_LINK : "linked via"
  STRATEGIC_PROGRAMME ||--o{ OBJECTIVE_PROGRAMME_LINK : "linked via"
```

---

## 2. Sprint 1 Tables & Security Controls

| Table (`tenant.*`) | Primary / Composite Keys | Key Constraints & PostgreSQL Hardening | Forced RLS |
|---|---|---|---|
| `strategic_plan` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, code)` | `CHECK (cycle_end_year >= cycle_start_year AND cycle_start_year >= 2000 AND cycle_end_year <= 2100)`, composite FK to `org_unit` | Yes (`tenant_isolation`) |
| `strategic_plan_version` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, strategic_plan_id, version_number)` | `CHECK (version_number >= 1)`, `CHECK (effective_to IS NULL OR effective_to > effective_from)`, `CHECK (approved_by IS NULL OR submitted_by IS NULL OR approved_by <> submitted_by)`, `CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$')`, **`EXCLUDE USING gist` `strat_plan_ver_active_no_overlap`** on `(municipality_id, strategic_plan_id, daterange)` for `status IN ('approved', 'amended')`, composite FK to `strategic_plan` & `document` | Yes (`tenant_isolation`) |
| `key_performance_area` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, plan_version_id, code)` | `CHECK (display_order >= 0)`, `CHECK (weight_pct IS NULL OR (weight_pct >= 0 AND weight_pct <= 100))`, composite FK to `strategic_plan_version` | Yes (`tenant_isolation`) |
| `strategic_objective` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, plan_version_id, code)` | `CHECK (priority_order >= 0)`, `CHECK (indicative_budget_zar IS NULL OR indicative_budget_zar >= 0)`, composite FKs to `strategic_plan_version`, `key_performance_area`, `org_unit` | Yes (`tenant_isolation`) |
| `strategic_programme` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, plan_version_id, code)` | `CHECK (indicative_allocation_zar IS NULL OR indicative_allocation_zar >= 0)`, `CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date)`, composite FKs to `strategic_plan_version`, `org_unit` | Yes (`tenant_isolation`) |
| `strategic_initiative` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, strategic_programme_id, code)` | `CHECK (indicative_budget_zar IS NULL OR indicative_budget_zar >= 0)`, `CHECK (planned_start_date IS NULL OR planned_end_date IS NULL OR planned_end_date >= planned_start_date)`, composite FKs to `strategic_programme`, `org_unit`, `geo_area` | Yes (`tenant_isolation`) |
| `objective_programme_link` | `id (uuidv7)`, unique `(municipality_id, id)`, unique `(municipality_id, strategic_objective_id, strategic_programme_id)` | `CHECK (allocation_weight_pct IS NULL OR (allocation_weight_pct >= 0 AND allocation_weight_pct <= 100))`, composite FKs to `strategic_objective` & `strategic_programme` | Yes (`tenant_isolation`) |

---

## 3. Precision, Timezone & Drift Rules (`AGENTS.md` §4)

- **Monetary Amounts:** `indicative_budget_zar` and `indicative_allocation_zar` use `NUMERIC(18,2)` (`Decimal(18,2)` in Prisma, `decimal.js` in TypeScript, `Decimal` string scalar on GraphQL — never floating-point numbers).
- **Timestamps & Dates:** Audit timestamps (`created_at`, `updated_at`, `submitted_at`, `approved_at`) use `TIMESTAMPTZ(6)` in UTC; business effective/plan dates use `DATE`. Display formatting uses `Africa/Johannesburg`.
- **Prisma 7 Zero-Drift Compliance:** Every B-tree index Prisma can model is declared in `packages/database/prisma/tenant/schema.prisma`. PostgreSQL `CHECK`, `EXCLUDE USING gist`, and `FORCE ROW LEVEL SECURITY` statements live below `-- ---- Hand-written:` in `migration.sql` so `prisma migrate diff` reports `No difference detected`.

---

## 4. Sprint 2 SDBIP & Performance Indicator Tables (`20261220200000_phase5_sprint2_governance_sdbip_indicators`)

| Table (`tenant.*`) | Composite Keys & FKs | PostgreSQL Hardening | Forced RLS |
|---|---|---|---|
| `performance_plan` | `(municipality_id, id)`, unique `(municipality_id, code)`, optional FKs to `strategic_plan_version`, `org_unit` | `CHECK (financial_year_end BETWEEN 2001 AND 2100)` | Yes (`tenant_isolation`) |
| `performance_plan_version` | `(municipality_id, id)`, unique `(municipality_id, performance_plan_id, version_number)`, FKs to `performance_plan`, `document` | `CHECK (version_number >= 1)`, `CHECK (effective_to IS NULL OR effective_to > effective_from)`, DB SoD `CHECK (approved_by IS NULL OR submitted_by IS NULL OR lower(trim(approved_by)) <> lower(trim(submitted_by)))`, SHA-256 `CHECK`, **`EXCLUDE USING gist` `perf_plan_ver_active_no_overlap`** on `(municipality_id, performance_plan_id, daterange)` for `status IN ('approved', 'amended')` | Yes (`tenant_isolation`) |
| `indicator_definition` | `(municipality_id, id)`, unique `(municipality_id, code)`, optional FKs to `strategic_objective`, `key_performance_area`, `org_unit` | All 10 measurement types, 4 target directions, 4 frequencies, 6 aggregation methods | Yes (`tenant_isolation`) |
| `indicator_version` | `(municipality_id, id)`, unique `(municipality_id, indicator_definition_id, version_number)`, FK to `indicator_definition` | `CHECK (version_number >= 1)`, `CHECK (effective_to IS NULL OR effective_to > effective_from)`, SHA-256 `CHECK`, **`EXCLUDE USING gist` `ind_ver_active_no_overlap`** for `status = 'approved'` | Yes (`tenant_isolation`) |
| `indicator_baseline` | `(municipality_id, id)`, unique `(municipality_id, indicator_definition_id, financial_year_end)`, FK to `indicator_definition` | `CHECK (financial_year_end BETWEEN 2001 AND 2100)` | Yes (`tenant_isolation`) |
| `indicator_target` | `(municipality_id, id)`, unique `(municipality_id, performance_plan_version_id, indicator_version_id, period_code)`, FKs to `performance_plan_version`, `indicator_version` | `CHECK (period_end >= period_start)`, `CHECK (threshold_min IS NULL OR threshold_max IS NULL OR threshold_max >= threshold_min)`, `CHECK (allocated_budget_zar IS NULL OR allocated_budget_zar >= 0)` | Yes (`tenant_isolation`) |
| `scorecard` | `(municipality_id, id)`, unique `(municipality_id, code)`, FKs to `performance_plan_version`, optional `org_unit`, `geo_area`, `strategic_programme` | `allow_composite_score BOOLEAN DEFAULT false` (never auto-invents composite scores per Phase 5 §15) | Yes (`tenant_isolation`) |

---

## 5. Sprint 3 Calculation Engine, Submissions & Authorised Restatement Tables (`20261221100000_phase5_sprint3_governance_calculations_submissions`)

| Table (`tenant.*`) | Composite Keys & FKs | PostgreSQL Hardening | Forced RLS |
|---|---|---|---|
| `calculation_methodology` | `(municipality_id, id)`, unique `(municipality_id, indicator_version_id, code)`, FK to `indicator_version` | Closed-grammar `formula_kind` (8 kinds) & `source_kind` (6 kinds), strict declarative `config_json` (no raw SQL/JS), `CHECK (methodology_sha256 ~ '^[0-9a-f]{64}$')` | Yes (`tenant_isolation`) |
| `calculation_execution` | `(municipality_id, id)`, unique `(municipality_id, execution_ref)`, FKs to `indicator_version`, optional `calculation_methodology` | Append-only reproducible execution ledger (`Decimal(18,4)` numerator/denominator/computedValue/variance, `is_zero_denominator`, dataset/record lineage refs, `CHECK (period_end >= period_start)`, `CHECK (exclusion_count >= 0 AND duration_ms >= 0)`, outcome enum `CHECK`, `reproducibility_sha256` regex `CHECK`) | Yes (`tenant_isolation`) |
| `indicator_result` | `(municipality_id, id)`, unique `(municipality_id, performance_plan_version_id, indicator_version_id, reporting_period_code)`, FKs to `performance_plan_version`, `indicator_version`, optional `indicator_target` & `calculation_execution` | Historical lock (`is_locked`, `locked_at`) preventing silent overwrite of approved results; original `result_value` preserved verbatim even after restatement; `result_sha256` regex `CHECK` | Yes (`tenant_isolation`) |
| `performance_submission` | `(municipality_id, id)`, unique `(municipality_id, submission_ref)`, unique `(municipality_id, indicator_result_id)`, FKs to `indicator_result`, optional `org_unit` | Multi-stage lifecycle (`draft`/`calculated` → `submitted` → `departmental_review` → `evidence_review` → `approved`/`locked` → `restated`, plus `returned_for_correction`), **DB maker-checker SoD `perf_sub_sod_chk`** (`approved_by IS NULL OR submitted_by IS NULL OR lower(trim(approved_by)) <> lower(trim(submitted_by))`) | Yes (`tenant_isolation`) |
| `performance_review` | `(municipality_id, id)`, FK to `performance_submission` | Append-only departmental & evidence review log (`CHECK (review_stage IN ('departmental_review', 'evidence_review'))`, `decision`: `approved_for_next_stage`/`returned_for_correction`/`rejected_evidence`) | Yes (`tenant_isolation`) |
| `performance_adjustment` | `(municipality_id, id)`, unique `(municipality_id, adjustment_ref)`, FKs to `indicator_result`, `performance_submission`, optional `document` | Append-only authorised restatement ledger preserving `original_value`/`revised_value`/`original_outcome`/`revised_outcome`/`restatement_reason`/`supporting_evidence_ref`; **DB maker-checker SoD `perf_adj_sod_chk`** (`lower(trim(approved_by)) <> lower(trim(requested_by))`), `adjustment_sha256` regex `CHECK` | Yes (`tenant_isolation`) |

## 6. Sprint 4 Tables — Portfolio of Evidence, Performance Verification & Immutable Report Snapshots (Implemented 2026-12-15)

Migration: `packages/database/prisma/tenant/migrations/20261222000000_phase5_sprint4_governance_evidence_verification/migration.sql` (5 forced-RLS tables → **25 Governance tables**; **146/146 forced-RLS tenant tables verified by `db:check-rls`** and `tenant-rls.int-spec.ts` `5/5`, zero Prisma 7 drift).

| Table | Primary / Composite Keys | Purpose & Database Constraints | Forced RLS |
|---|---|---|---|
| `evidence_portfolio` | `(municipality_id, id)`, unique `(municipality_id, portfolio_ref)`, unique `(municipality_id, indicator_result_id)`, FKs to `indicator_result`, optional `performance_submission` | Portfolio of Evidence container tracking `required_categories_json`, `minimum_item_count >= 1` (`ev_port_min_items_chk`), and `completeness_status` explicitly distinguishing `missing_evidence` from reviewed `inadequate_evidence` (Phase 5 §13) | Yes (`tenant_isolation`) |
| `evidence_item` | `(municipality_id, id)`, unique `(municipality_id, portfolio_id, item_ref, version_number)`, optional FK to Phase 1 `tenant.document` (zero S3 duplication), self-FK `supersedes_item_id` | Versioned evidence artifact (`document`, `source_transaction`, `calculation_record`, `photograph`, `financial_report`, `completion_record`, `other`); inherits authoritative `sha256` from `tenant.document` when linked; `ev_item_sha256_chk`, `ev_item_ver_pos_chk`, and **DB maker-checker SoD `ev_item_sod_chk`** (`verified_by IS NULL OR lower(trim(verified_by)) <> lower(trim(uploaded_by))`) | Yes (`tenant_isolation`) |
| `evidence_reference` | `(municipality_id, id)`, FK to `evidence_item`, index `(municipality_id, source_system_code, source_record_ref)` | Structured operational/financial/calculation lineage pointer (`calculation_execution`, `canonical_service_request`, `canonical_work_order`, `service_resolution`, `revenue_recovery`, `financial_exposure`, `mfa_fact`, `document`, `external_record`) with canonical `reference_sha256` (`ev_ref_sha256_chk`) enabling duplicate supporting citation detection | Yes (`tenant_isolation`) |
| `evidence_verification` | `(municipality_id, id)`, unique `(municipality_id, verification_ref)`, FKs to `evidence_portfolio`, `indicator_result`, optional FK to Phase 3 `tenant.exception` | Independent verification & performance reconciliation record separating `verification_tier` (`management_review`, `internal_review`, `external_readiness`), exact `Decimal(18,4)` `reported_value`/`calculated_value`/`variance_value`, non-punitive `findings_json` (`indicatorOnly = true`), `non_endorsement_notice`, **DB SoD `ev_ver_sod_chk`** (`submitted_by_ref IS NULL OR lower(trim(verified_by)) <> lower(trim(submitted_by_ref))`), `ev_ver_sha256_chk`, `ev_ver_findings_nonneg_chk` | Yes (`tenant_isolation`) |
| `governance_report_snapshot` | `(municipality_id, id)`, unique `(municipality_id, snapshot_code, version_number)`, FK to `performance_plan_version` | Immutable versioned historical report snapshot (`sdbip_quarterly`, `mid_year_assessment`, `annual_performance_evidence`, `organisational_scorecard`, `evidence_verification_pack`); `payload_sha256` (`gov_rep_snap_sha256_chk`), `gov_rep_snap_ver_pos_chk`, **DB maker-checker SoD `gov_rep_snap_sod_chk`** (`approved_by IS NULL OR lower(trim(approved_by)) <> lower(trim(generated_by))`); prior approved versions preserved as `superseded` | Yes (`tenant_isolation`) |
