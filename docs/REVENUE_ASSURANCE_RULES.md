# M360 Revenue — Configurable Revenue Assurance Rules, Exposure Deduplication & Recovery Verification

**Version:** 1.0 (Phase 4A Sprint 3)  
**Product:** M360 Revenue (`revenue`)  
**Reused Shared Engines:** `@m360/rules-engine` (Phase 3 Sprint 4), `ExceptionRepository`, `WorkflowRepository`, `@m360/revenue-engine`  
**Related:** [M360_REVENUE_PRD](M360_REVENUE_PRD.md), [REVENUE_DATA_MODEL](REVENUE_DATA_MODEL.md), [FINANCIAL_RECONCILIATION](FINANCIAL_RECONCILIATION.md), [TARIFF_ENGINE](TARIFF_ENGINE.md), [RULES_ENGINE](RULES_ENGINE.md), [EXCEPTION_MANAGEMENT](EXCEPTION_MANAGEMENT.md)

---

## 1. Governance Invariants (`AGENTS.md` C1, C3–C5, C8)

1. **Configuration, Never Hardcoded Municipality Branches (C1):** All 12 revenue assurance rules are stored as versioned, tenant-scoped `tenant.business_rule` + `tenant.rule_version` records using the closed declarative JSON AST from `@m360/rules-engine`. Thresholds (consecutive estimated reading limits, variance tolerance in ZAR, abnormal consumption bands) are configurable per municipality without code forks.
2. **Read-Only Assurance & No Automated Adverse Action (C3, C4):** Every rule and every `FinancialExposure` record carries `indicatorOnly = true`. The platform never modifies municipal ERP customer accounts, issues credit/debit adjustments directly, applies interest/penalties, or triggers service disconnections.
3. **Strict Separation of Exposure vs Recovery (C5):** Potential financial exposure (`grossExposureZar`, `deduplicatedExposureZar`) is **never** presented or summed as confirmed recoverable revenue (`confirmedRecoverableAmountZar`) or actual collected recovery (`actualRecoveredAmountZar`). Recovery amounts are stored separately in `tenant.revenue_recovery` and require independent human verification with Segregation of Duties.
4. **Zero Double-Counting of Overlapping Financial Exposure:** Overlapping findings affecting the same `(customer_account, billing_period, meter_or_service)` are deterministically grouped so executive totals never inflate potential municipal exposure.

---

## 2. The 12 Configurable Municipal Revenue Assurance Rule Classes

All 12 rule templates (`M360-REV-001` – `M360-REV-012`) are seeded into `tenant.business_rule` for revenue-licensed tenants and execute on the shared `@m360/rules-engine` closed grammar (zero arbitrary scripts, ADR-0020):

| Rule Code | Discrepancy Class | Default Severity | Shared Exception Category | Independent Verification | Description & Analytical Indicator |
|---|---|---|---|---|---|
| `M360-REV-001` | `missing_billing_record` / `unbilled_consumption` | `high` | `reconciliation_gap` | Required | Active meter recorded positive consumption in a billing period with no non-reversed consumption billing record. |
| `M360-REV-002` | `duplicate_billing` | `high` | `duplicate_transaction` | Required | Two or more non-reversed consumption billing records exist for the same account, meter, service, and billing period. |
| `M360-REV-003` | `incorrect_tariff_charge` | `high` | `reconciliation_gap` | Required | Billed charge differs from the effective-dated `TariffVersion` `Decimal.js` calculation (e.g., stale prior-FY tariff applied after 1 July) beyond configured ZAR tolerance. |
| `M360-REV-004` | `prolonged_estimated_reading` | `medium` | `data_quality` | Optional | Active conventional meter has `>= N` (default `3`) consecutive estimated readings without an actual or verified AMI read. |
| `M360-REV-005` | `abnormal_consumption` | `medium` | `data_quality` | Optional | Period consumption deviates outside configurable high/low municipal tolerance bands or shows sustained zero-consumption on an active meter. |
| `M360-REV-006` | `incorrect_meter_account_link` | `high` | `referential_integrity` | Required | Active utility meter is unlinked (`customerAccountId IS NULL`), linked to a closed/inactive account, or assigned a mismatched service/customer tariff category. |
| `M360-REV-007` | `unallocated_payment` | `medium` | `reconciliation_gap` | Optional | Customer receipt sits in unallocated suspense (`allocationStatus = unallocated` or `unallocatedAmountZar > 0`) awaiting manual cashier/account matching. |
| `M360-REV-008` | `missing_vending_record` | `medium` | `reconciliation_gap` | Optional | Active linked prepaid electricity/water meter recorded zero STS vending tokens during the billing period (review indicator for bypass/fault/vacancy, never assumed misconduct). |
| `M360-REV-009` | `unreconciled_account_balance` | `high` | `reconciliation_gap` | Required | Payment marked `allocated` has `SUM(payment_allocation.allocated_amount_zar)` diverging from `payment.amount_zar - payment.unallocated_amount_zar` beyond R 0.01. |
| `M360-REV-010` | `incorrect_rebate` | `medium` | `reconciliation_gap` | Required | Property rates or utility rebate applied does not match the configured property category, valuation threshold, or municipal rebate schedule. |
| `M360-REV-011` | `missing_indigent_subsidy` | `high` | `reconciliation_gap` | Required | Account flagged as indigent (`isIndigentFlagged = true`) shows missing expected Free Basic Services (FBS) water/electricity subsidy credit in billing or prepaid vending. |
| `M360-REV-012` | `unsupported_account_adjustment` | `high` | `evidence_gap` | Required | Manual billing adjustment (`chargeType = adjustment`) exceeds configured threshold without a valid supporting approval/source reference. |

*(Sprint 2 deterministic transactional checks emit `M360-REV-001`..`004`, `007`..`009`, plus `missing_meter_reading`; `M360-REV-005`, `006`, `010`, `011`, `012` are configured in the rules catalogue and ready for both master-data hygiene evaluation and Phase 4C Indigent subsidy cross-checks.)*

---

## 3. Deterministic Financial Exposure Overlap Deduplication

When multiple anomalies affect the **same underlying billed service** in the same period (for example, an `incorrect_tariff_charge` AND a `duplicate_billing` or `unbilled_consumption` on the same `(municipalityId, periodCode, accountNumber, meterNumber)`), naively summing `estimatedVarianceZar` across every finding double-counts exposure.

### Deduplication Algorithm (`deduplicateFinancialExposures` in `@m360/revenue-engine`)
1. **Overlap Group Key (`overlapGroupKey`):**
   - For account + meter findings: `SHA-256(municipalityId | periodCode | accountNumber | meterNumber)`.
   - For account-only findings (e.g., payment/account-level): `SHA-256(municipalityId | periodCode | accountNumber | primaryEntityType | primaryEntityRef)`.
   - For unassigned suspense receipts (no account): `SHA-256(municipalityId | periodCode | UNASSIGNED | primaryEntityRef)`.
2. **Primary Selection Within Each Group:**
   - Sort findings in the group descending by `grossExposureZar` (exact `Decimal`), tie-breaking deterministically by category priority then lexicographical `findingFingerprint`.
   - The top-ranked finding is marked `isPrimaryInOverlapGroup = true` with `deduplicatedExposureZar = grossExposureZar`.
   - Every secondary overlapping finding in the same group is preserved in full for auditability with `isPrimaryInOverlapGroup = false`, `deduplicatedExposureZar = 0.00`, and `supersededByFingerprint = primary.findingFingerprint`.
3. **Exact Conservation Invariant (to the cent, `Decimal(18,2)`):**
   $$\text{grossExposureZar} = \text{netDeduplicatedExposureZar} + \text{overlapSuppressedZar}$$

---

## 4. Six-Stage Financial Assurance Lifecycle & Segregation of Duties

M360 Revenue tracks every monetary indicator through 6 strictly separated stages (Phase 4 §6 & `AGENTS.md` C5):

| Stage (`FinancialExposureStage`) | Meaning | Monetary Field | Actor & Guardrail |
|---|---|---|---|
| 1. `potential_exposure` | Automated indicator detected by reconciliation/rules. | `deduplicatedExposureZar` | System / assessment run; `indicatorOnly = true`. |
| 2. `under_investigation` | Linked to shared `tenant.exception` & assigned investigator. | `deduplicatedExposureZar` | `revenue:manage` / investigator. |
| 3. `confirmed_billing_error` | Investigator substantiates error with evidence & calculation. | `confirmedBillingErrorZar` | `revenue:manage`; requires rationale note. |
| 4. `authorised_correction` | Municipal finance manager approves external ERP correction. | `authorisedCorrectionZar` | `revenue:manage`; records `erpCorrectionRef` (read-only: never writes to ERP). |
| 5. `verified_adjustment` | Independent verifier confirms ERP billing adjustment posted. | `verifiedAdjustmentZar`, `confirmedRecoverableAmountZar` | **`revenue:verify` + dual-layer SoD (`verifiedBy !== recordedBy` & `verifiedBy !== investigatedBy`)**. |
| 6. `actual_recovery` | Independent verifier confirms cash collection / settlement. | `actualRecoveredAmountZar` | **`revenue:verify` + dual-layer SoD + PostgreSQL `rev_rec_sod_chk` constraint**. |
| *(Terminal non-error)* `closed_no_action` | Reviewed and closed as valid/false positive (zero recovery). | `0.00` | Audited reason required; preserves full history. |

Database constraint `rev_rec_sod_chk` on `tenant.revenue_recovery` guarantees:
```sql
CHECK (verified_by IS NULL OR verified_by <> recorded_by)
```
making self-verification structurally impossible even below the application layer.
