# Performance Indicators & Scorecards Specification (Phase 5 — Sprint 2)

**Product:** M360 Governance (`governance`)  
**Feature Gate:** `governance.indicator_tracking`  
**Date:** 2026-12-15

---

## 1. Indicator Taxonomy (10 Measurement Types & 4 Target Directions)

Every municipal indicator is defined cleanly in `tenant.indicator_definition` and versioned with effective-dated methodologies in `tenant.indicator_version`:

### Supported Measurement Types (`IndicatorMeasurementType`)
1. `count` — Discrete count (e.g., burst repairs verified, households registered).
2. `percentage` — Ratio expressed as percentage (`0`–`100+`, denominator-guarded).
3. `financial_amount` — Monetary amount in South African Rand (`ZAR`, `Decimal`).
4. `ratio` — Dimensionless ratio (e.g., cost coverage, liquidity ratio).
5. `duration` — Elapsed time (hours, days, minutes).
6. `milestone` — Deliverable stage completion.
7. `binary` — Yes/No or Achieved/Not Achieved compliance gate.
8. `cumulative` — Year-to-date cumulative volume or spend.
9. `point_in_time` — Snapshot reading as at period end.
10. `qualitative` — Structured narrative/expert governance assessment.

### Supported Target Directions (`IndicatorTargetDirection`)
Municipal360 **never assumes higher is always better** (Phase 5 §10):
- `higher_is_better`: Achieved when `actual >= target` (e.g., service restoration within SLA %, revenue collection %).
- `lower_is_better`: Achieved when `actual <= target` (e.g., water loss %, average repair duration in hours, overdue audit findings).
- `threshold_range`: Achieved when `thresholdMin <= actual <= thresholdMax` (e.g., capital budget spend band `90%–100%`, avoiding both underspending and unauthorized overspending).
- `milestone`: Evaluated against structured milestone status/evidence completion.

### Zero Denominator & Missing Data Invariants (`AGENTS.md` C9, Phase 5 §10)
- **Missing information is NEVER treated as zero (`0`).** A `null` actual or missing source feed evaluates to `insufficient_data`.
- **Zero denominators NEVER coerce to `0%` or `100%`.** Division by zero evaluates explicitly to `not_applicable` (`value = null`).

---

## 2. Indicator Versioning & Effective Dates

- `IndicatorDefinition` holds stable identity (`code`, `name`, `strategicObjectiveId`, `keyPerformanceAreaId`, `ownerOrgUnitId`, `responsibleDepartment`, `responsibleOfficialRef`, `reviewerOfficialRef`, `measurementType`, `targetDirection`, `reportingFrequency`, `aggregationMethod`, `unitOfMeasure`).
- `IndicatorVersion` holds effective-dated methodology metadata (`versionNumber`, `status`: `draft | approved | superseded | retired`, `calculationMethodology`, `numeratorDefinition`, `denominatorDefinition`, `applicablePopulation`, `approvedExclusions`, `dataSourcesJson`, `evidenceRequirementsJson`, `effectiveFrom`, `effectiveTo`, `versionSha256`) protected by PostgreSQL `btree_gist` non-overlap constraint `ind_ver_active_no_overlap` across active (`approved`) versions.
- `IndicatorBaseline` captures historical baselines per financial year with `baselineValue Decimal(18,4)?`, `baselineText?`, `sourceReference`, `auditStatus`, and `isVerifiedBaseline`.

---

## 3. Configurable Organisational Scorecards (`Scorecard`)

Supports six organisational views without generating unapproved arbitrary composite scores (Phase 5 §15):
- `municipal_executive`
- `departmental`
- `municipal_entity`
- `regional`
- `ward`
- `strategic_programme`

Each scorecard links to a `PerformancePlanVersion` and optional `ownerOrgUnitId`, `geoAreaId`, or `strategicProgrammeId`, stores explicit indicator groupings and optional council-approved weights (`indicatorWeightsJson`), and defaults `allowCompositeScore = false`. Individual employee performance appraisals are explicitly excluded from MVP scope.
