# M360 Governance — Performance Verification & Reconciliation Architecture

**Status:** Implemented (Phase 5 — Sprint 4, 2026-12-15) · **Product:** M360 Governance (`governance.audit_evidence_pack`) · **Constraint Alignment:** `AGENTS.md` C4, C5, C6, C7, C9, C10; Phase 5 §14

---

## 1. Verification Philosophy & Non-Negotiable Safeguards

M360 Governance reconciles reported performance information against deterministic calculation records, supporting operational/financial records, approved targets, and Portfolio of Evidence completeness requirements.

Three non-negotiable rules govern every verification result:

1. **Indicators for Review Only (`AGENTS.md` C4):** Discrepancies raised by performance reconciliation are strictly classified as *indicators for review* (`indicatorOnly = true`). Municipal360 **never** automatically classifies an unsupported reported result, variance, or missing evidence as fraud, misconduct, irregular expenditure, or an official audit finding.
2. **Tier Separation (`AGENTS.md` C10):** Verification explicitly separates:
   - `management_review` — departmental / executive management quality assurance;
   - `internal_review` — independent internal audit or performance assurance review;
   - `external_readiness` — internal readiness check ahead of external verification.
   Municipal360 never claims to conduct official Auditor-General (AGSA) or National Treasury independent verification.
3. **Dual-Layer Maker-Checker Segregation of Duties:** The actor verifying a portfolio or performance submission must never be the actor who submitted the performance result or uploaded the evidence (`verified_by ≠ submitted_by_ref`), enforced both in `@m360/permissions` (`assertSegregatedActors`) and PostgreSQL `CHECK` constraint `ev_ver_sod_chk`.

---

## 2. Reconciled Variance Classes (Phase 5 §14)

`reconcilePerformanceEvidence` in `@m360/governance-engine` evaluates all eight required reconciliation checks deterministically with exact `decimal.js` arithmetic:

| Finding Code | Detection Condition | Default Severity | Shared Exception Category |
|---|---|---|---|
| `unsupported_reported_result` | Reported performance exceeds evidence-supported / calculated performance, or an `achieved` outcome is claimed without adequate supporting evidence | `high` | `evidence_gap` |
| `missing_evidence` | Required evidence categories or minimum active items are absent from the portfolio | `high` | `evidence_gap` |
| `inadequate_evidence` | Submitted evidence items were reviewed and classified as `inadequate` | `high` | `evidence_gap` |
| `duplicate_supporting_record` | Multiple active `EvidenceReference` rows cite the identical `(sourceSystemCode, sourceRecordRef)` within the same portfolio or period | `medium` | `duplicate_transaction` |
| `period_mismatch` | Evidence item or reference `reportingPeriodCode` does not match the indicator result's reporting period | `medium` | `data_quality` |
| `methodology_mismatch` | Active calculation methodology on the indicator version differs from the methodology SHA-256 / formula recorded on the result's calculation execution | `high` | `reconciliation_gap` |
| `unapproved_exclusion` | Calculation execution recorded exclusions (`exclusionCount > 0`) without an approved exclusion justification reference on the indicator version | `medium` | `data_quality` |
| `data_quality_issue` | Underlying calculation execution or result carries unresolved data-quality warnings, or financial/operational supporting records are incomplete | `medium` | `data_quality` |
| `reported_vs_calculated_variance` | Absolute difference `|reportedValue - calculatedValue|` exceeds the configured numeric tolerance (`default 0.0001` via `decimal.js`) | `high` | `reconciliation_gap` |

*(Note: `inadequate_evidence` is emitted separately from `missing_evidence` so reviewers can immediately see whether evidence was absent versus rejected during review.)*

---

## 3. Shared Phase 3 Exception Integration (Zero Duplication)

When `reconcilePerformanceEvidence` detects one or more actionable findings and `raiseExceptionIfFindings = true` (default):

1. `GovernanceEvidenceRepository` computes a deterministic 64-hex SHA-256 fingerprint over `(municipalityId, indicatorResultId, reportingPeriodCode, sortedFindingCodes)` using the exact fingerprint contract from `@m360/governance-engine`.
2. It ensures the tenant-scoped Governance verification rule (`M360-GOV-VER-001`, `RuleFactType.reconciliation_result`) exists idempotently within the active `TenantTx` (so standalone Governance tenants without Connect Sprint 4 seeded still work seamlessly).
3. It calls Phase 3's `ExceptionRepository.upsertDeduplicatedException` to create or deduplicate the open review exception in `tenant.exception`, setting `requireIndependentVerification = true` and recording the verification digest and finding summary in `evidenceMetadataJson`.
4. The resulting `exception.id` is linked via composite tenant FK `(municipality_id, exception_id)` on `tenant.evidence_verification`.
5. **Idempotent replay guarantee:** Re-running reconciliation against an unchanged discrepancy increments `recurrence_count` on the existing open exception and produces **zero duplicate open exceptions**.

---

## 4. Verification Outcomes & Traceability

Every `EvidenceVerification` row persists:
- `verification_tier` (`management_review`, `internal_review`, `external_readiness`),
- `verification_status` (`verified`, `verified_with_findings`, `missing_evidence`, `inadequate_evidence`, `reconciliation_exception_raised`, `pending`),
- `completeness_status` (`complete`, `missing_evidence`, `inadequate_evidence`, `pending_review`),
- exact `Decimal(18,4)` `reported_value`, `calculated_value`, and `variance_value`,
- structured `findings_json` (each finding explicitly tagged `indicatorOnly: true`),
- `exception_id` FK to `tenant.exception` when raised,
- `verification_sha256` (64-hex SHA-256 canonical digest), and
- hash-chained `AuditEvent` + transactional `OutboxEvent` (`governance.evidence_verified` / `governance.reconciliation_exception_raised`).
