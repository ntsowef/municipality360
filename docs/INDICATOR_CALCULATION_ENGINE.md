# M360 Governance — Indicator Calculation Engine, Performance Submissions & Budget Performance (Phase 5 — Sprint 3)

**Product:** M360 Governance (`module_code = 'governance'`, feature `governance.indicator_tracking`)  
**Engine Package:** `@m360/governance-engine` (`packages/governance-engine/src/calculation-engine.ts`)  
**Migration:** `20261221100000_phase5_sprint3_governance_calculations_submissions` (`6` forced-RLS tables → `129/129` verified)  
**Queue:** `governance-calculation` (`QueueName.GovernanceCalculation`, BullMQ on Valkey via transactional outbox)  
**Date:** 2026-12-15

---

## 1. Declarative Calculation Architecture (No Arbitrary Code or Raw SQL)

Per Phase 5 §11 and `AGENTS.md` C1/C9/C13, M360 Governance **never executes user-supplied JavaScript, eval(), or unrestricted raw SQL**. Instead, every automated indicator calculation is defined as a versioned, bounded, declarative JSON `CalculationMethodology` bound to an `IndicatorVersion`:

| Formula Kind (`CalculationFormulaKind`) | Mathematical Expression (`decimal.js`, `scale = 4`) | Zero-Denominator / Missing-Data Rule |
|---|---|---|
| `percentage` | `(numerator / denominator) * 100` | `denominator == 0` → `resultValue = null`, `status = not_applicable` (`isZeroDenominator = true`); missing numerator or denominator → `insufficient_data` (never `0`) |
| `ratio` | `numerator / denominator` | Same strict zero-denominator (`not_applicable`) & missing-data (`insufficient_data`) guard |
| `direct_count` | `numerator` | Missing numerator → `insufficient_data` |
| `financial_sum` | `numerator` (exact ZAR `Decimal(18,2)`) | Missing numerator → `insufficient_data` |
| `average_duration` | `numerator / denominator` (e.g., total hours / closed tickets) | `denominator == 0` → `not_applicable`; missing → `insufficient_data` |
| `cumulative_sum` | `priorCumulative + currentPeriodDelta` (or sum of period series) | Empty/missing series → `insufficient_data` |
| `milestone_binary` | `milestoneCompleted ? 1 : 0` (`milestoneCompleted` boolean) | `null`/`undefined` → `insufficient_data` |
| `qualitative_manual` | Controlled manual narrative submission (`resultText`) | Empty text → `insufficient_data` |

### Supported Operational & Authorised Data Sources (`CalculationSourceKind`)
1. `m360_service` — Read-only aggregate metrics from `tenant.canonical_service_request`, `tenant.canonical_work_order`, `tenant.service_resolution` (verified resolutions, SLA compliance, mean time to restore).
2. `m360_revenue` — Read-only aggregate metrics from `tenant.billing_record`, `tenant.financial_exposure`, `tenant.revenue_recovery` (strictly reading `actual_recovered_amount_zar` where `status = 'actual_recovery_confirmed'` for recovery KPIs — never mixing exposure with recovery per `AGENTS.md` C5!).
3. `m360_connect` — Read-only aggregate metrics from `tenant.reconciliation_result`, `tenant.quality_report` (reconciliation rate, DQ completeness).
4. `m360_research` — Read-only historical National Treasury financial facts from `reference_views` / `FinancialViewRepository` (original budget, adjusted budget, capex, opex, grant utilisation, repairs & maintenance — always labelled periodic public data per `AGENTS.md` C6).
5. `authorised_import` — Controlled tabular/file import metrics (used for future Phase 4C/6/7 domains such as Indigent or Water until live modules are connected).
6. `manual_submission` — Controlled departmental manual entry with mandatory source reference & review workflow.

---

## 2. Historical Reproducibility & Immutability

Every calculation execution persists an immutable `CalculationExecution` record capturing:
- `executionRef`, `indicatorVersionId`, `calculationMethodologyId` (and exact `methodologySha256`),
- `reportingPeriodCode`, `periodStart`, `periodEnd`,
- `sourceDatasetVersionsJson` (source system/table versions & timestamps),
- `sourceRecordRefsJson` (bounded lineage references — never raw citizen PII),
- `numeratorValue`, `denominatorValue`, `exclusionCount`, `exclusionRefsJson`,
- `computedValue`, `outcome` (`achieved`, `not_achieved`, `insufficient_data`, `not_applicable`, `pending_verification`), `varianceValue`,
- `dataQualityWarningsJson`, `executionDurationMs`, and canonical `reproducibilitySha256`.

Once a `PerformanceSubmission` reaches `approved` or `locked`, the linked `IndicatorResult` **cannot be silently recalculated or overwritten**. Any subsequent change MUST execute `restatePerformanceResult`, which:
1. Requires `governance:approve` AND independent authorisation (`approvedBy !== requestedBy`, enforced by `assertSegregatedActors` + DB CHECK `perf_adj_sod_chk`).
2. Preserves the original `IndicatorResult` value verbatim and records an append-only `PerformanceAdjustment` (`originalValue`, `revisedValue`, `originalOutcome`, `revisedOutcome`, `reason`, `supportingEvidenceRef`, `requestedBy`, `approvedBy`, `adjustmentSha256`).
3. Emits an immutable hash-chained `AuditEvent` and transactional `OutboxEvent`.

---

## 3. Performance Submission & Approval Lifecycle (Phase 5 §12)

```text
draft / calculated
  ──(submitPerformanceResult)──▶ submitted
  ──(reviewPerformanceResult: departmental)──▶ departmental_review
  ──(reviewPerformanceResult: evidence)──▶ evidence_review
  ──(approvePerformanceResult [SoD: approver ≠ submitter])──▶ approved / locked
  ──(restatePerformanceResult [SoD: approver ≠ requester])──▶ restated (original preserved + PerformanceAdjustment)
```

At `submitted`, `departmental_review`, or `evidence_review`, a reviewer may transition the submission to `returned_for_correction` (with mandatory `reviewComment`), enabling revised resubmission while preserving the full `PerformanceReview` audit log.

---

## 4. Organisational Scorecard Evaluation & Budget Performance (Phase 5 §15 & §16)

- **Organisational Scorecards (`performanceScorecard`):** Aggregates period outcomes across all indicators registered on a `Scorecard` into explicit counts: `achievedCount`, `notAchievedCount`, `pendingVerificationCount`, `insufficientDataCount`, `notApplicableCount`. **Never generates an arbitrary composite score** unless `scorecard.allowCompositeScore === true` with an approved `compositeMethodologyRef`.
- **Budget Performance (`budgetPerformance`):** Combines M360 Research published National Treasury periodic data (`originalBudgetZar`, `adjustedBudgetZar`, `actualExpenditureZar`, `capitalExpenditureZar`, `operationalExpenditureZar`, `revenueActualZar`, `grantRevenueZar`, `repairsMaintenanceZar`, exact `decimal.js` `budgetVarianceZar` & `expenditureExecutionPct`) with M360 Revenue verified recoveries (`actualRecoveredAmountZar` vs `netDeduplicatedExposureZar`) and Sprint 1/2 `StrategicProgramme` / `IndicatorTarget` allocations. Explicitly labels accounting basis (`cash` vs `accrual` vs `commitment` vs `approved_budget`), data provenance (`public_periodic_treasury` / `operational` / `synthetic`), and never claims expenditure alone demonstrates service delivery outcomes (`AGENTS.md` C5, C6, C9).
