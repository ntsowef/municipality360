# M360 Revenue — Financial & Transactional Reconciliation Specification (Phase 4A Sprint 2)

**Version:** 1.0 (Phase 4A Sprint 2)  
**Packages:** `@m360/revenue-engine`, `@m360/database`, `apps/api/src/modules/revenue`, `apps/worker`  
**Related:** [M360_REVENUE_PRD](M360_REVENUE_PRD.md), [REVENUE_DATA_MODEL](REVENUE_DATA_MODEL.md), [TARIFF_ENGINE](TARIFF_ENGINE.md), [RECONCILIATION_ENGINE](RECONCILIATION_ENGINE.md)

---

## 1. Non-Negotiable Financial Assurance Principles

1. **Exact Decimal Arithmetic (`decimal.js` + PostgreSQL `NUMERIC`):** All monetary comparisons (`billedAmountInclVatZar`, `expectedTariffInclVatZar`, `varianceZar`, `amountZar`, `unallocatedAmountZar`) use `Decimal(18,2)` with `Decimal.ROUND_HALF_UP`. Consumption and meter readings use `Decimal(14,4)`. IEEE-754 floats are never used.
2. **Missing ≠ Zero (`Phase 4 §12`):** A missing meter reading or null consumption value is NEVER coerced to `0`. Missing readings raise a `missing_meter_reading` review indicator rather than computing a false R0.00 expected charge.
3. **Read-Only Indicators for Review (`AGENTS.md` C3–C4):** Reconciliation never alters ERP balances, posts journal adjustments, or disconnects municipal services. Every output record carries `indicatorOnly = true`.
4. **Estimated Variance ≠ Confirmed Recovery (`AGENTS.md` C5):** Sprint 2 outputs `estimatedVarianceZar` (potential discrepancy indicator). Confirmed billing errors and verified recoveries are governed strictly by Sprint 3's separated verification workflow (`RevenueRecovery`).
5. **Zero Duplicate Replay:** Every transactional record (`meter_reading`, `consumption_record`, `billing_record`, `payment`, `vending_transaction`) carries a deterministic SHA-256 fingerprint and tenant-scoped natural uniqueness constraint so replaying an import batch creates zero duplicate rows.

---

## 2. Sprint 2 Reconciliation Checks

| # | Category Code | Inputs Reconciled | Detection Logic (Configurable Thresholds) | Severity |
|---|---|---|---|---|
| 1 | `missing_meter_reading` | Active conventional / smart AMI `Meter` vs `MeterReading` in `BillingPeriod` | Active non-prepaid meter linked to an active account has zero readings in `[startDate, endDate]`. | `medium` |
| 2 | `prolonged_estimated_reading` | `MeterReading` (`isEstimated = true`) | `consecutiveEstimatedCount >= estimatedReadingThreshold` (default `3` consecutive billing cycles). | `medium` |
| 3 | `unbilled_consumption` | `ConsumptionRecord` (`consumptionUnits > 0`) vs non-reversed `BillingRecord` (`chargeType = consumption`) | Meter/account has positive consumption in the period with no non-reversed consumption billing record. Computes exact expected ZAR via `calculateTariffCharge` when a tariff is assigned! | `high` |
| 4 | `duplicate_billing` | Non-reversed `BillingRecord` rows grouped by `(customerAccountId, meterId, serviceType, billingPeriodId, chargeType = consumption)` | Count `> 1` non-reversed consumption bills for the identical meter, service, and billing period. Estimates over-billing variance as sum of duplicate rows beyond the primary charge. | `high` |
| 5 | `incorrect_tariff_charge` | Non-reversed consumption `BillingRecord` vs `TariffVersion` effective on `billingDate` via `@m360/revenue-engine` `calculateTariffCharge` | `|billedAmountInclVatZar - expectedInclVatZar| > tariffToleranceZar` (default `R 1.00`). Uses the exact historical tariff version effective on `billingDate` (e.g. FY2025/26 vs FY2026/27). | `high` |
| 6 | `unallocated_payment` | `Payment` (`allocationStatus` / `unallocatedAmountZar` / `customerAccountId`) | Payment is `unallocated`, has `unallocatedAmountZar > 0`, or has no linked `customerAccountId`. | `medium` |
| 7 | `missing_vending_record` | Active prepaid `Meter` (`meterKind = prepaid`) vs `VendingTransaction` in `BillingPeriod` | Active prepaid meter linked to an active account has zero vending tokens recorded during the billing period (potential bypass / uncaptured third-party vending feed indicator for review). | `medium` |
| 8 | `unreconciled_account_balance` | `Payment` vs sum of `PaymentAllocation` rows | Sum of `PaymentAllocation.allocatedAmountZar` differs from `Payment.amountZar - Payment.unallocatedAmountZar` beyond `R 0.01`, or over-allocated (`sum > amountZar`). | `high` |

---

## 3. Deterministic Finding Fingerprinting & Control Totals

Every finding carries a canonical SHA-256 `findingFingerprint` computed over:
```
sha256(municipalityId | periodCode | category | primaryEntityType | primaryEntityRef)
```
This ensures Sprint 3's exception & investigation workflows can deduplicate repeated period reconciliations cleanly with zero duplicate open exceptions.

Each reconciliation execution also returns exact `Decimal(18,2)` period control totals:
- `totalBilledExclVatZar`, `totalBilledVatZar`, `totalBilledInclVatZar`
- `totalExpectedTariffInclVatZar` (across tariff-verifiable consumption bills)
- `totalPaymentsZar`, `totalAllocatedPaymentsZar`, `totalUnallocatedPaymentsZar`
- `totalVendingAmountZar`, `totalVendingUnits`
- `totalEstimatedVarianceZar` *(potential discrepancy indicator — NOT confirmed recovery)*

---

## 4. Historical Period Boundary Assurance

Because South African municipal tariff schedules roll over on **1 July**, Sprint 2 reconciles every `BillingRecord` against the `TariffVersion` effective on its exact `billingDate` (half-open `[effectiveFrom, effectiveTo)`):
- A June `2026-06` bill (`billingDate = 2026-06-25`) is validated against **FY2025/26 v1** rates.
- A July `2026-07` bill (`billingDate = 2026-07-25`) is validated against **FY2026/27 v2** rates.
Applying an old FY2025/26 tariff rate to a July `2026-07` consumption bill is automatically flagged as `incorrect_tariff_charge` with exact cent-level expected vs billed variance!
