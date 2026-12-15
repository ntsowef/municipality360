# M360 Revenue — Historical Tariff Engine Specification

**Version:** 1.0 (Phase 4A Sprint 1)  
**Package:** `packages/revenue-engine` (`@m360/revenue-engine`)  
**Related:** [REVENUE_DATA_MODEL](REVENUE_DATA_MODEL.md), [M360_REVENUE_PRD](M360_REVENUE_PRD.md)

---

## 1. Design Goals

South African municipalities revise water, electricity, sanitation, refuse, and property-rate tariffs annually on **1 July** (municipal financial year start, MFMA) and occasionally amend mid-year schedules by Council resolution. Accurate billing assurance therefore requires:

1. **Historical version resolution (`resolveEffectiveTariffVersion`):** Given a tariff and a billing or consumption date (`asOfDate` in `YYYY-MM-DD`), resolve the exact `active` or `approved` `TariffVersion` whose half-open interval `[effectiveFrom, effectiveTo)` contains `asOfDate`.
2. **Non-overlapping schedule integrity:** Enforced both in TypeScript (`validateTariffSchedule`) and in PostgreSQL via a `btree_gist` exclusion constraint on `tenant.tariff_version`. Adjacent financial years `[2025-07-01, 2026-07-01)` and `[2026-07-01, 2027-07-01)` touch cleanly without gap or overlap.
3. **Exact decimal precision (`decimal.js`):** All intermediate products are computed with `Decimal` (20+ significant digits) and rounded per component line to **2 decimal places (`Decimal.ROUND_HALF_UP`)** in South African Rand (ZAR). JavaScript IEEE-754 `number` arithmetic is never used for monetary amounts.
4. **Deterministic schedule fingerprinting (`computeTariffScheduleSha256`):** Canonical sorted-key JSON SHA-256 hash stored on `tariff_version.schedule_sha256` so every historical calculation is reproducibly auditable.

---

## 2. Supported Tariff Component Kinds

| Component Kind | Calculation Formula | Typical SA Municipal Use Case |
|---|---|---|
| `fixed_basic` | `rateZar` (flat per billing period, independent of consumption; scaled if `billingPeriods` ≠ 1) | Monthly water/electricity availability or network basic charge |
| `free_basic_allowance` | Consumes `[tierMinUnits, tierMaxUnits)` at `R0.00` (VAT exempt) | Free Basic Water (e.g., 0–6 kL) or Free Basic Electricity (e.g., 0–50 kWh) for qualifying categories |
| `stepped_tier` | `unitsInTier = max(0, min(consumption, tierMax ?? ∞) - tierMin)`; `lineExclVat = round2(unitsInTier × rateZar)` | South African Inclined Block Tariffs (IBT) for domestic water and electricity |
| `flat_unit` | `lineExclVat = round2(consumption × rateZar)` | Commercial/industrial flat per-kL or per-kWh tariff |
| `demand_charge` | `lineExclVat = round2(maxDemandUnits × rateZar)` | Bulk industrial electricity kVA maximum-demand charge |

### Seasonal / Time-of-Use Filtering
If a component specifies `seasonCode` (e.g., `'high_demand'` for June–August Eskom winter or `'low_demand'` for September–May), it is applied only when the caller passes matching `seasonCode` (or omitted for all-year components).

### VAT Treatment
- Each component specifies `isVatExempt` (`boolean`).
- Standard municipal utility charges accrue VAT at `tariffVersion.vatRatePct` (typically `15.00%` in South Africa; property rates and qualifying free basic zero-rated supplies set `isVatExempt = true` or `vatRatePct = 0.00`).
- `lineVat = isVatExempt ? 0.00 : round2(lineExclVat × vatRatePct / 100)`.
- `totalInclVat = subtotalExclVat + totalVatZar`.

---

## 3. Schedule Validation Rules (`validateTariffSchedule`)

Before saving or executing a tariff schedule, the engine validates:
1. `effectiveTo` is either `null` (open-ended) or strictly greater than `effectiveFrom`.
2. `vatRatePct` is within `[0.00, 100.00]`.
3. At least one component exists; every `rateZar >= 0`.
4. For `stepped_tier` / `free_basic_allowance` components within the same `seasonCode`:
   - `tierMinUnits >= 0` is required.
   - If `tierMaxUnits` is present, `tierMaxUnits > tierMinUnits`.
   - Tiers sorted by `tierMinUnits` must NOT overlap (`next.tierMinUnits >= prev.tierMaxUnits`).
   - An open-ended (`tierMaxUnits = null`) tier may appear only as the highest tier in its season.
5. `consumptionUnits` for quote calculation must be finite and `>= 0` (missing consumption returns an explicit validation error rather than silently treating `null` as `0`, honouring §12).

---

## 4. Reproducible Audit Output (`TariffCalculationResult`)

Every call to `calculateTariffCharge` returns:
- `tariffCode`, `versionNumber`, `effectiveFrom`, `effectiveTo`, `scheduleSha256`, `asOfDate`
- `consumptionUnits`, `unitOfMeasure`, `vatRatePct`
- `lines[]`: `{ sortOrder, componentKind, label, unitsCharged, rateZar, isVatExempt, amountExclVatZar, vatAmountZar, amountInclVatZar }`
- `subtotalExclVatZar`, `totalVatZar`, `totalInclVatZar` (all canonical 2-decimal ZAR strings)
