# M360 Connect — Data Quality Engine Specification

**Version:** 1.0 (Phase 3 — Sprint 2) · **Date:** 2026-12-14 · **Package:** `@m360/data-validation` · **Related:** [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [DATA_MAPPING_ENGINE](DATA_MAPPING_ENGINE.md), [TEST_PLAN](TEST_PLAN.md)

## 1. Purpose & Integrity Rules

The **Data Quality Engine** evaluates incoming operational records across all eight enterprise data quality dimensions before and during Silver canonical persistence.

Non-negotiable integrity principles:
1. **Never silently discard invalid records:** Every rejected or quarantined record is persisted in `tenant.rejected_record` (`TenantRejectedRecord`) with full validation evidence (`validationEvidenceJson`), reason codes, and its immutable Bronze storage key (`bronzeStorageKey`).
2. **Honest accuracy reporting (§14):** Municipal360 **never claims that data is accurate** unless accuracy can be checked against an authoritative reference dataset. When no authoritative reference exists for a batch/entity, `QualityReport.accuracyScore` is explicitly `NULL` (unverified), never fabricated as `100%`.
3. **Controlled reprocessing:** Authorised operators (`connect:manage` / `connect:sync`) can inspect rejected records, submit an audited JSON correction, re-run full validation + canonical upsert (`reprocessRejectedRecord`), or dismiss with a mandatory reason (`dismissRejectedRecord`), preserving full audit history.

## 2. Eight Data Quality Dimensions

| Dimension | Enum | Evaluated Checks (Configurable + Baseline Catalogue) |
|---|---|---|
| **Completeness** | `completeness` | Mandatory fields non-empty (`externalReference`, `externalWorkOrderRef`, `externalAssetRef`, `serviceCategory`, `assetCategory`, `reportedAt`) |
| **Validity** | `validity` | Allowed enum values, regex patterns, numeric ranges, non-empty well-formed identifiers |
| **Consistency** | `consistency` | Cross-field temporal logic (`completedAt >= startedAt`, `resolvedAt >= reportedAt`, unless approved explanation/override is provided) |
| **Uniqueness** | `uniqueness` | Duplicate external identifiers within an ingestion batch (flagged & deduplicated cleanly) |
| **Timeliness** | `timeliness` | Future clock-skew guard (timestamps > 15 min ahead of UTC now) and configurable staleness thresholds |
| **Referential Integrity** | `referential_integrity` | Referenced municipality exists (guaranteed by RLS), work order references an authorised service request (`relatedServiceRequestRefs`), optional `orgUnitId` / `geoAreaId` / `assetReferenceId` exist |
| **Geographic Validity** | `geographic_validity` | Valid WGS 84 latitude/longitude within South African operating envelope (`lat ∈ [-35.5, -21.5]`, `lng ∈ [16.0, 33.5]`), rejecting `(0, 0)` null-island placeholders |
| **Accuracy** | `accuracy` | Evaluated **only** when a verified authoritative reference list/map is supplied in the validation context; otherwise reported `pending_verification` / `accuracyScore = NULL` |

## 3. Record Classifications

Every evaluated record receives a deterministic classification:

| Classification | Persistence Action |
|---|---|
| `valid` | Persisted to Silver canonical table; all rules passed |
| `valid_with_warnings` | Persisted to Silver canonical table; non-blocking warnings recorded in `ValidationResult` |
| `pending_verification` | Recorded in `TenantRejectedRecord` (or flagged for verification when authoritative accuracy/reference confirmation is required) |
| `quarantined` | Held in `TenantRejectedRecord` (`status = open`), NOT written to canonical table until reviewed/corrected |
| `rejected` | Held in `TenantRejectedRecord` (`status = open`), NOT written to canonical table; `SyncExecution.recordsRejected` incremented |

## 4. Declarative Rule Format (Zero Arbitrary Code)

```json
{
  "code": "DQ-WO-003",
  "name": "Work order completion cannot precede start",
  "targetEntity": "work_order",
  "dimension": "consistency",
  "severity": "error",
  "failureOutcome": "quarantined",
  "definition": {
    "kind": "date_order",
    "earlierField": "startedAt",
    "laterField": "completedAt",
    "allowIfPresentField": "approvalRef"
  }
}
```

Supported closed rule kinds:
- `required_field` — field must be non-null, non-empty string/array
- `regex_match` — string must match safe bounded regular expression
- `enum_in` — value must be within allow-listed values
- `numeric_range` — value within `[min, max]`
- `date_order` — `laterField >= earlierField` (with optional `allowIfPresentField` explanation/approval bypass)
- `geo_bounds` — latitude/longitude within valid WGS 84 and South African bounding box, rejecting `(0, 0)`
- `not_future_timestamp` — timestamp not more than `maxFutureMinutes` ahead of evaluation time
- `batch_unique` — external identifier appears at most once per batch
- `reference_exists` — reference value(s) exist in provided authoritative set (`service_requests`, `assets`, `org_units`, `geo_areas`, or `accuracy_reference`)

## 5. Forced-RLS Tenant Models

- `ValidationRule` (`tenant.validation_rule`) & `ValidationRuleVersion` (`tenant.validation_rule_version`)
- `ValidationResult` (`tenant.validation_result`)
- `QualityReport` (`tenant.quality_report`) — stores counts per classification and `Decimal(5,2)` dimension scores (with `accuracyScore` nullable)
- `TenantRejectedRecord` (`tenant.rejected_record`) — stores quarantine payload, reason codes, evidence JSON, Bronze pointer, and reprocessing lineage
