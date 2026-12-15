# Strategic Planning & IDP Management Specification (Phase 5 — Sprint 1)

**Product:** M360 Governance (`governance`)  
**Feature Gate:** `governance.strategic_planning`  
**Date:** 2026-12-14

---

## 1. Purpose

Provides municipal executives, strategic planning units, and departments with a structured, auditable, version-controlled foundation for managing Integrated Development Plans (IDPs), multi-year municipal strategies, departmental strategies, and sector plans.

All downstream M360 Governance modules (SDBIPs, Performance Indicators, MTSR/PIAPs, Audit Findings, Risk Registers, and Executive Oversight) anchor cleanly to the versioned objectives and programmes defined here.

---

## 2. Core Domain Concepts

1. **Strategic Plan (`StrategicPlan`):** Logical multi-year plan container identified uniquely by `(municipalityId, code)`. Supports four configurable plan types: `idp`, `municipal_strategy`, `departmental_strategy`, and `sector_plan`. Carries cycle start/end South African municipal financial years (`cycleStartYear`..`cycleEndYear`, e.g., `2023`–`2027` representing `FY2022/23–FY2026/27`), optional municipal entity name, optional responsible `OrgUnit`, and `isSynthetic` flag.
2. **Strategic Plan Version (`StrategicPlanVersion`):** Immutable planning snapshot inside a `StrategicPlan` carrying a monotonic `versionNumber`, `title`, `vision`, `mission`, structured `strategicPriorities` (JSON array), `effectiveFrom`/`effectiveTo` dates (1 July – 30 June municipal FY boundaries recommended and validated), `councilResolutionRef`, optional `documentId` FK to `tenant.document` (approved IDP PDF/evidence stored in SeaweedFS S3), `isDemonstrationPlan`, and deterministic `snapshotSha256`.
3. **Key Performance Area (`KeyPerformanceArea`):** Configurable thematic pillars scoped to a `StrategicPlanVersion` (e.g., Basic Service Delivery & Infrastructure, Municipal Financial Viability, Good Governance & Public Participation, Local Economic Development, Institutional Transformation). Never hardcoded to a single municipality (`AGENTS.md` C1).
4. **Strategic Objective (`StrategicObjective`):** Concrete multi-year objective belonging to a `StrategicPlanVersion` and `KeyPerformanceArea`, assigned to a responsible department (`ownerOrgUnitId` FK to `tenant.org_unit`, `responsibleDepartment`, `responsibleOfficialRef`), carrying `expectedOutcome` and optional `indicativeBudgetZar` (`Decimal(18,2)`).
5. **Strategic Programme (`StrategicProgramme`):** Multi-year implementation programme belonging to a `StrategicPlanVersion`, with departmental ownership (`ownerOrgUnitId`), `budgetReference`, `indicativeAllocationZar` (`Decimal(18,2)`), `startDate`/`endDate`, and lifecycle status (`planned`, `active`, `on_hold`, `completed`, `cancelled`).
6. **Strategic Initiative (`StrategicInitiative`):** Actionable initiative/project executing under a `StrategicProgramme`, with optional departmental owner (`ownerOrgUnitId`), spatial reference (`geoAreaId` FK to `tenant.geo_area`, `wardCode`), `indicativeBudgetZar`, planned dates, and status (`planned`, `in_progress`, `delayed`, `completed`, `cancelled`).
7. **Objective–Programme Link (`ObjectiveProgrammeLink`):** Many-to-many traceability link mapping `StrategicObjective` ↔ `StrategicProgramme` with `contributionNotes` and optional `allocationWeightPct` (`0.00`–`100.00`).

---

## 3. Versioning, Maker-Checker Approval & Historical Preservation

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> in_review: submitStrategicPlanVersion
  in_review --> approved: approveStrategicPlanVersion (checker != maker)
  in_review --> draft: return for edits (future)
  approved --> superseded: new amendment approved (auto-superseded)
  approved --> amended: approved amendment active
  approved --> retired: retire plan version
  amended --> superseded: subsequent amendment approved
  amended --> retired: retire plan version
```

### Enforced Governance Invariants
1. **Immutability After Approval:** Once a `StrategicPlanVersion` transitions to `approved`, `amended`, `superseded`, or `retired`, any attempt to add or mutate its KPAs, Objectives, Programmes, Initiatives, or Links is rejected (`BAD_USER_INPUT`). Changes require creating a new `draft` amendment version (which optionally clones child items or starts fresh), preserving the approved historical record intact.
2. **Dual-Layer Maker-Checker Segregation of Duties (SoD):**
   - **Application Layer:** `GovernanceStrategyService.approveStrategicPlanVersion` calls `assertSegregatedActors` so the approver (`principal.subject`) cannot be the `submittedBy` actor (or `createdBy` when submitted by the author).
   - **Database Layer:** PostgreSQL `CHECK (approved_by IS NULL OR submitted_by IS NULL OR approved_by <> submitted_by)` enforces SoD even against direct SQL mutations.
3. **Non-Overlapping Active Periods (`btree_gist`):** PostgreSQL `EXCLUDE USING gist` guarantees that no two `approved` or `amended` versions of the same `(municipality_id, strategic_plan_id)` can hold overlapping `[effective_from, effective_to)` date ranges. When approving an amendment version with `supersedePriorApproved = true`, the prior overlapping approved version is transitioned cleanly to `superseded` inside the same database transaction before the new version becomes `approved`.
4. **Tamper-Evident Audit & Outbox Lineage:** Every create, submit, approve, upsert, link, and synthetic import appends a hash-chained `AuditEvent` and publishes a `governance.*` transactional outbox event inside the same `withTenant` transaction.
