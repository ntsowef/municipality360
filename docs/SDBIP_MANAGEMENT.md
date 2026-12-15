# SDBIP Management Specification (Phase 5 — Sprint 2)

**Product:** M360 Governance (`governance`)  
**Feature Gate:** `governance.indicator_tracking`  
**Date:** 2026-12-15  
**Related:** [IDP_MANAGEMENT.md](IDP_MANAGEMENT.md), [PERFORMANCE_INDICATORS.md](PERFORMANCE_INDICATORS.md), [MUNICIPAL_REGULATORY_RESEARCH.md](MUNICIPAL_REGULATORY_RESEARCH.md)

---

## 1. Purpose

Provides configurable annual Service Delivery and Budget Implementation Plans (SDBIPs) and supporting departmental performance plans anchored to Sprint 1 Strategic Plans / IDPs (`StrategicPlanVersion`), Strategic Objectives (`StrategicObjective`), Key Performance Areas (`KeyPerformanceArea`), and Organisational Units (`OrgUnit`).

In keeping with `AGENTS.md` C1, C9, and C10:
- Supports South African municipal financial years running **1 July to 30 June** (`financialYearEnd = 2027` represents `FY2026/27`: `2026-07-01` to `2027-06-30`).
- Supports standard quarterly reporting periods (**Q1** Jul–Sep, **Q2** Oct–Dec, **Q3** Jan–Mar, **Q4** Apr–Jun) and optional monthly periods (**M01** Jul through **M12** Jun, leap-year aware).
- Complements official municipal SDBIP and National Treasury reporting processes; never claims regulatory certification, statutory approval authority, or automated National Treasury submission.

---

## 2. SDBIP Plan Hierarchy & Versioning

1. **Performance Plan (`PerformancePlan`):** Annual performance plan container identified uniquely by `(municipalityId, code)`. Supports four configurable scopes:
   - `municipal_sdbip` — Top-layer municipal SDBIP.
   - `departmental_sdbip` — Departmental / directorate SDBIP.
   - `entity_sdbip` — Municipal entity performance plan (e.g., trading service entity).
   - `programme_plan` — Strategic programme or reform delivery plan.
   Optionally links to a Sprint 1 `StrategicPlanVersion` and `ownerOrgUnitId` (`tenant.org_unit`).
2. **Performance Plan Version (`PerformancePlanVersion`):** Immutable versioned SDBIP snapshot supporting:
   - **Lifecycle States:** `draft` → `in_review` → `approved` | `amended` → `superseded` | `retired`.
   - **Maker-Checker Segregation of Duties (SoD):** Enforced at both application layer (`assertSegregatedActors`) and PostgreSQL `CHECK (approved_by IS NULL OR submitted_by IS NULL OR lower(trim(approved_by)) <> lower(trim(submitted_by)))` (`perf_plan_ver_sod_chk`).
   - **Non-Overlapping Active Periods (`btree_gist`):** PostgreSQL `EXCLUDE USING gist` (`perf_plan_ver_active_no_overlap`) guarantees no two `approved`/`amended` versions of the same `(municipality_id, performance_plan_id)` have overlapping `[effective_from, effective_to)` date windows.
   - **Historical Preservation:** Approved mid-year SDBIP adjustments create a new version (optionally cloning targets from v1) and transition the prior version to `superseded` cleanly, preserving the original adopted baseline and SHA-256 `snapshotSha256`.
   - **Document Lineage:** Optional composite FK `documentId` linking to the approved SDBIP PDF in `tenant.document` (SeaweedFS S3).
   - **Demonstration Tagging:** Explicit `isDemonstrationPlan` and `isSynthetic` flags distinguish demonstration configurations from council/mayoral-adopted plans.

---

## 3. Target Alignment & Budget References

Each `IndicatorTarget` binds a versioned indicator (`IndicatorVersion`) to a `PerformancePlanVersion` for a concrete reporting period (`annual`, `quarterly`, or `monthly`) with:
- Period bounds (`periodCode`, `periodStart`, `periodEnd`) validated against the plan's South African municipal financial year.
- Exact `Decimal(18,4)` numeric `targetValue`, optional `thresholdMin` / `thresholdMax` (mandatory when `targetDirection = threshold_range`), and optional `targetText` (for `milestone` or `qualitative` indicators).
- Optional `budgetReference` (e.g., municipal vote/mSCOA project ref) and `allocatedBudgetZar` (`Decimal(18,2)` — never floats).
- Explicit `isDemonstrationTarget` and `isSynthetic` provenance markers.
