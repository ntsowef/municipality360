# M360 Governance — Portfolio of Evidence Architecture

**Status:** Implemented (Phase 5 — Sprint 4, 2026-12-15) · **Product:** M360 Governance (`governance.audit_evidence_pack`) · **Constraint Alignment:** `AGENTS.md` C1–C13, Phase 5 §13, §25, §29, §30

---

## 1. Purpose & Reuse Principles

The Portfolio of Evidence (PoE) domain provides verifiable, tamper-evident supporting evidence for municipal performance indicator results, SDBIP submissions, and oversight reporting packs.

Rather than duplicating document storage infrastructure, M360 Governance composes directly over Phase 1's secure per-tenant S3 object storage (`@m360/storage` + `tenant.document` + `REST /api/v1/documents`):

- **Zero binary duplication:** Uploaded files live exclusively in per-tenant S3 prefixes (`tenants/<tenantId>/...`) tracked by `tenant.document` with immutable SHA-256 content digests.
- **Structured evidence metadata:** `tenant.evidence_portfolio`, `tenant.evidence_item`, and `tenant.evidence_reference` link uploaded documents, operational source transactions, calculation executions, approved financial records, completion records, and photographs to specific `IndicatorResult`, `PerformanceSubmission`, and `PerformancePlanVersion` records.
- **Zero unrestricted raw exports:** General governance portfolios and report snapshots store summarised, POPIA-minimised metadata and reference pointers rather than unrestricted citizen personal identifiers or raw source payloads (Phase 5 §13, §30).

---

## 2. Core Data Entities (Forced RLS)

All five Sprint 4 tables reside in schema `tenant` with `municipality_id UUID NOT NULL`, composite tenant-scoped foreign keys, SHA-256 `CHECK` constraints, and PostgreSQL `FORCE ROW LEVEL SECURITY`:

| Table | Purpose | Key Invariants |
|---|---|---|
| `tenant.evidence_portfolio` | Evidence container for an indicator result / submission / reporting period | Unique `(municipality_id, portfolio_ref)` and `(municipality_id, indicator_result_id)`; tracks `required_categories_json`, `minimum_item_count`, `completeness_status` |
| `tenant.evidence_item` | Individual versioned evidence artifact (document, calculation record, financial report, photograph, completion record, source transaction) | Optional composite FK to `tenant.document`; mandatory `checksum_sha256` (64-hex CHECK), `source_system_code`, `source_record_ref`, `reporting_period_code`, `uploaded_by`, `version_number`, `verification_status` |
| `tenant.evidence_reference` | Structured lineage link from an `EvidenceItem` to a concrete source entity (`calculation_execution`, `canonical_service_request`, `canonical_work_order`, `revenue_recovery`, `financial_exposure`, `mfa_fact`, `document`, `external_record`) | Preserves source system, record ref, reporting period, and deterministic SHA-256 reference digest; detects duplicate supporting record citations |
| `tenant.evidence_verification` | Independent verification & reconciliation evaluation of a portfolio and indicator result | Enforces DB-level maker-checker SoD (`ev_ver_sod_chk`: `submitted_by_ref IS NULL OR lower(verified_by) <> lower(submitted_by_ref)`); separates `verification_tier` (`management_review` vs `internal_review` vs `external_readiness`); optional FK to Phase 3 `tenant.exception` |
| `tenant.governance_report_snapshot` | Immutable versioned historical report snapshot (`sdbip_quarterly`, `mid_year_assessment`, `annual_performance_evidence`, `organisational_scorecard`, `evidence_verification_pack`) | Enforces DB-level SoD (`gov_rep_snap_sod_chk`: `approved_by IS NULL OR lower(approved_by) <> lower(generated_by)`); immutable once `approved`, with SHA-256 `payload_sha256` and explicit `source_references_json` |

---

## 3. Evidence Categories & Versioning

Supported `EvidenceCategory` values:

1. `document` — council resolutions, departmental memos, signed registers, completion certificates.
2. `source_transaction` — linked CRM service requests, FSM work orders, billing or indigent benefit records.
3. `calculation_record` — immutable `tenant.calculation_execution` runs with `reproducibility_sha256`.
4. `photograph` — geo-tagged or approved municipal inspection photographs (stored in `tenant.document` without citizen PII).
5. `financial_report` — approved expenditure summaries, grant reports, or periodic National Treasury extracts (clearly attributed per `AGENTS.md` C6).
6. `completion_record` — signed physical completion certificates or M360 Service `service_resolution` records.
7. `other` — municipality-configured supporting artifacts.

When an existing evidence item is superseded by a corrected version, the previous item is marked `superseded` (never silently deleted) and the new item increments `version_number` with `supersedes_item_id` pointing to the prior record.

---

## 4. Evidence Completeness Rules: Missing vs. Inadequate

Per Phase 5 §13, the completeness evaluator in `@m360/governance-engine` (`evaluateEvidenceCompleteness`) **strictly distinguishes**:

| Completeness Status | Meaning |
|---|---|
| `missing_evidence` | No non-superseded items exist, total active items fall below `minimumItemCount`, or one or more `requiredCategories` have zero submitted items. |
| `inadequate_evidence` | Required categories and minimum counts were submitted, **but** independent review classified one or more active items as `inadequate` (e.g., wrong period, unsigned, unreadable, or mismatched scope). |
| `pending_review` | Required categories and minimum counts are present and no active items are rejected, but one or more active items remain `pending_review`. |
| `complete` | All required categories and minimum counts are satisfied by active items verified as `adequate`. |

This distinction ensures management and oversight committees never conflate an empty submission folder with a submission whose attached evidence was reviewed and found insufficient.

---

## 5. Immutable Historical Report Snapshots

`GovernanceReportSnapshot` captures a deterministic, SHA-256 fingerprinted JSON snapshot of approved indicators, restatement trails, scorecard evaluations, and portfolio verification statuses for a reporting period:

- Draft snapshots (`approval_status = 'draft'`) may be reviewed before approval.
- Approving a snapshot enforces maker-checker SoD (`approved_by ≠ generated_by`) at both application and database (`gov_rep_snap_sod_chk`) layers and locks the snapshot immutably (`approval_status = 'approved'`).
- Re-capturing a snapshot for the same `(snapshot_code)` increments `version_number` and transitions the previous approved snapshot to `superseded`, preserving full historical auditability without overwriting prior published reports.
- Every snapshot explicitly labels synthetic demonstration data (`is_synthetic`, `is_demonstration_snapshot`) and records `AGENTS.md` C10 disclaimers noting that internal snapshots do not replace statutory National Treasury or Auditor-General submissions.
