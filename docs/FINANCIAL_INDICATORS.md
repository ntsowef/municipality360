# M360 Research — Financial Indicators & Calculation Specification

**Version:** 1.0 (Phase 2 Sprint 3) · **Date:** 2026-12-13  
**Applies to:** `reference.indicator_definition`, `reference.indicator_version`, `reference.research_indicator_value`, `reference_views.mv_gold_*`, `ResearchIndicatorService`  
**Related:** [FINANCIAL_DATA_MODEL](FINANCIAL_DATA_MODEL.md), [TREASURY_INTEGRATION](TREASURY_INTEGRATION.md), [RESEARCH_SOURCES](RESEARCH_SOURCES.md), [M360_RESEARCH_PRD](M360_RESEARCH_PRD.md), [AGENTS.md](../AGENTS.md)

---

## 1. Regulatory & Methodological Governance (`AGENTS.md` C6, C9, C10)

1. **No Unverified Regulatory Claims (`C9`):** All 10 financial indicators shipped in Phase 2 are explicitly tagged `origin = 'm360'` and `isVerifiedRegulatory = false`. Primary National Treasury **MFMA Circular No. 71** PDF documents (`mfma.treasury.gov.za`) are tracked in [RESEARCH_SOURCES.md](RESEARCH_SOURCES.md) as *Partly verified (secondary summaries; primary PDF still to retrieve)*. Until the primary Treasury PDF is retrieved and line-checked, **no M360 indicator is labelled an official MFMA Circular 71 norm**, and no pass/fail normative benchmarks are asserted as regulatory rulings.
   - *Known methodological difference flagged from secondary Circular 71 references:* Secondary references for Circular 71 *Cash / Cost Coverage* deduct **Unspent Conditional Grants** from cash & short-term investments in addition to bank overdrafts, whereas `research.cash_cost_coverage_months` v1 currently computes `(Cash + Short-term investments − Bank overdrafts) ÷ (Cash operating expenditure ÷ 12)`. This difference is transparently disclosed in every indicator methodology record and UI view.
2. **Exact Monetary Precision:** All calculations run in PostgreSQL `NUMERIC(20, 2)` and TypeScript `decimal.js` (`Decimal`). Floating-point arithmetic is prohibited for monetary figures and ratio numerators/denominators.
3. **Null vs Zero Preservation (`MFA-4`):**
   - When a required cube, financial year, or item set has no rows (SQL `NULL`), or when a ratio denominator is `NULL` or `0.00`, M360 **does not coerce missing data to zero**. Either no misleading value is fabricated or `value = null` (unavailable) is returned.
   - An indicator value of `0.00` is emitted only when both numerator and denominator exist and the measured numerator genuinely equals zero (for example, `R0.00` renewal/upgrading spend alongside non-zero total capital acquisitions, or `R0.00` reported UIFW expenditure).
4. **Value-Basis Precedence & Provisional Flag (`Q9`):**
   - **Actuals:** `AUDA` (Audited Actual) > `RAUD` (Restructured Audit) > `PAUD` (Pre-audit) > `ACT` (Actual). Any indicator calculated from `PAUD`, `ACT`, or incomplete monthly data (`financial_period < 12`) is marked `isProvisional = true`.
   - **Budgets:** `ADJB` (Adjusted Budget) > `ORGB` (Original Budget). MTREF outer-year projections (`IBY1`, `IBY2`) are never mixed with actuals or current-year budgets.
5. **mSCOA v1/v2 Non-Mixing (`Q6` / `RES-R5`):** Indicators operate strictly on **mSCOA v2 cubes from FY2019/20 (`financial_year_end >= 2020`) onwards**. Pre-FY2020 v1 figures use a different chart of accounts and are rejected with `BAD_USER_INPUT` (`Q6`).
6. **Periodic Data & Non-Endorsement (`C6`, `C10`):** Every indicator value stores `primary_cube`, `snapshot_id`, `source_published_at`, `source_retrieved_at`, and `inputs_ref` JSON provenance. Municipal360 is not endorsed or certified by National Treasury, the Auditor-General (AGSA), or any government body.

---

## 2. Catalogue of Versioned Indicators (10 Indicators — mSCOA v2)

All 10 definitions live in `reference.indicator_definition` with immutable SHA-256 `formula_hash` entries in `reference.indicator_version` (`schema_version = 'v2'`).

| # | Code | Category | Unit | Origin | Numerator | Denominator | Exclusions & Anti-Double-Count Rules |
|---|---|---|---|---|---|---|---|
| 1 | `research.opex_budget_execution_pct` | `budget` | `%` | `m360` | `incexp_v2` annual `SUM(value)` for `item_code BETWEEN '3000' AND '4300'` (`actualBasis`) | Same `item_code` range (`budgetBasis`: `ADJB > ORGB`) | Strictly `return_form_structure = 'line_item'`, `period_length = 'year'`, `superseded_at IS NULL`. Excludes all subtotals/headings. |
| 2 | `research.oprev_budget_realisation_pct` | `revenue` | `%` | `m360` | `incexp_v2` annual `SUM(value)` for `item_code BETWEEN '0300' AND '2800'` (`actualBasis`) | Same `item_code` range (`budgetBasis`: `ADJB > ORGB`) | Strictly `return_form_structure = 'line_item'`, `period_length = 'year'`. Excludes subtotals/headings and capital transfers outside `0300..2800`. |
| 3 | `research.capital_budget_spend_pct` | `capital` | `%` | `m360` | `capital_v2` annual `SUM(value)` where `extra_dim_code IN ('NEW','RENEWAL','UPGRADING')` (`actualBasis`) | Same filter (`budgetBasis`: `ADJB > ORGB`) | Excludes `extra_dim_code` values `'DEPRECIATION'` and `'REPAIR_MNT'`. Does **not** filter `return_form_structure = 'line_item'` because all `capital_v2` items have `return_form_structure = 'unknown'` in the live API. |
| 4 | `research.repairs_maintenance_pct_ppe` | `maintenance` | `%` | `m360` | `repmaint_v2` annual `SUM(value)` (`return_form_structure = 'line_item'`, codes `6001..6004`, `actualBasis`) | `financial_position_v2` annual `SUM(value)` for `item_code IN ('0220','0230')` (PPE + Investment Property, `actualBasis`) | Excludes subtotals/headings in `repmaint_v2`. Returns unavailable if either numerator or denominator cube is missing or PPE = 0. |
| 5 | `research.aged_debtors_over_90_pct` | `debtors` | `%` | `m360` | `aged_debtor_v2` latest monthly `ACT` period `SUM(value)` across `measure IN ('l120_amount','l150_amount','l180_amount','l1_amount','g1_amount')` | Same slice `SUM(value)` for `measure = 'total_amount'` | Strictly `extra_dim_code = ''` (income-source breakdown only, `item_code BETWEEN '1200' AND '1999'`, `return_form_structure = 'line_item'`), never summing `customer_group` (`2200..2599`) rows. `isProvisional = true` when latest period < 12. |
| 6 | `research.aged_creditors_over_30_pct` | `creditors` | `%` | `m360` | `aged_creditor_v2` latest monthly `ACT` period `total_amount − l30_amount` | Same slice `SUM(value)` for `measure = 'total_amount'` | Strictly `return_form_structure = 'line_item'` and `item_code NOT LIKE 'TP%'` (excludes top-10 creditor duplicate rows `TP01..TP10`). `isProvisional = true` when latest period < 12. |
| 7 | `research.cash_cost_coverage_months` | `liquidity` | `months` | `m360` | `financial_position_v2` annual `(0120 + 0125) − (0330 + 0350)` (Cash + Call investments − Overdrafts) | `(incexp_v2 actual opex − non-cash opex) ÷ 12`, excluding non-cash items `3000, 3500, 3600, 4000, 4200` | Requires positive annual cash opex. Does not yet subtract unspent conditional grants (see §1 C9 disclosure). |
| 8 | `research.uifw_expenditure_total` | `governance` | `ZAR` | `m360` | `uifwexp` annual `SUM(value)` (`unauthorised` + `irregular` + `fruitless`) | `NULL` (absolute monetary total) | Excludes superseded batches (`superseded_at IS NULL`). |
| 9 | `research.capital_renewal_upgrading_share_pct` | `capital` | `%` | `m360` | `capital_v2` annual `SUM(value)` where `extra_dim_code IN ('RENEWAL','UPGRADING')` (`actualBasis`) | `capital_v2` annual `SUM(value)` where `extra_dim_code IN ('NEW','RENEWAL','UPGRADING')` (`actualBasis`) | Excludes `'DEPRECIATION'` and `'REPAIR_MNT'`. Distinguishes asset preservation/upgrading from new greenfield capex. |
| 10 | `research.operating_surplus_margin_pct` | `financial_health` | `%` | `m360` | `incexp_v2` annual `Operating Revenue (0300..2800) − Operating Expenditure (3000..4300)` (`actualBasis`) | `incexp_v2` annual `Operating Revenue (0300..2800)` (`actualBasis`) | Strictly `return_form_structure = 'line_item'`, `period_length = 'year'`. Negative values indicate an operating deficit. |

---

## 3. Gold Materialized Views (`reference_views.mv_gold_*`)

To guarantee sub-second GraphQL analytical dashboard response times while keeping `prisma migrate diff --exit-code` at zero drift, Sprint 3 materializes four indexed Gold views in schema `reference_views`:

| Materialized View | Unique Index (for `CONCURRENTLY`) | Purpose |
|---|---|---|
| `mv_gold_annual_financial_profile` | `(demarcation_code, financial_year_end, amount_type)` | Wide annual profile joining operating revenue/expenditure, capital (`NEW`/`RENEWAL`/`UPGRADING`), R&M, cash, PPE, cashflow, grants, and UIFW |
| `mv_gold_revenue_expenditure_breakdown` | `(demarcation_code, financial_year_end, amount_type, flow_class, item_code)` | Line-item operating revenue (`0300..2899`) and operating expenditure (`3000..4399`) with `is_non_cash_opex` tags for budget vs actual & share % analysis |
| `mv_gold_capital_infrastructure` | `(demarcation_code, financial_year_end, amount_type, capital_type_code, function_code)` | Capital acquisitions by `NEW`/`RENEWAL`/`UPGRADING` and mSCOA function for infrastructure intelligence |
| `mv_gold_debt_ageing_latest` | `(demarcation_code, financial_year_end)` | Latest monthly `ACT` aged debtors (income-source only) and aged creditors (excluding `TP*`) per municipality and FY |

### Refresh Mechanism & Role Separation
- Application and worker runtime sessions connect as unprivileged `m360_app`, which owns no DDL objects.
- Migration `20261217000000_phase2_sprint3_gold_materialized_views` defines a narrow `SECURITY DEFINER` function owned by `m360_migrator`:
  - `reference_views.refresh_gold_materialized_views(p_concurrently BOOLEAN DEFAULT true)` with fixed `SET search_path = pg_catalog, reference_views, reference` and no dynamic SQL.
  - `REVOKE ALL FROM PUBLIC; GRANT EXECUTE TO m360_app;`
- `ResearchIndicatorService.computeIndicators(...)` refreshes all four Gold views automatically after computing indicators, and platform operators can trigger refreshes independently via GraphQL `refreshResearchViews` → BullMQ `QueueName.Analytics` (`research.refresh_views`).

---

## 4. Reconciled Reference Example — City of Johannesburg (`JHB`, FY2022/23)

All figures below were live-verified against the National Treasury Municipal Finance Data API (`AUDA` / `ADJB` / `ACT` Period 12, `R0.00` variance against `/api/cubes/incexp_v2/aggregate`):

| Indicator / Metric | Basis | Numerator (ZAR) | Denominator (ZAR) | Computed Result |
|---|---|---|---|---|
| Operating Revenue Budget Realisation | `AUDA` / `ADJB` | `60,648,176,628.00` | `67,209,556,748.00` | `90.24%` |
| Operating Expenditure Budget Execution | `AUDA` / `ADJB` | `61,017,743,170.00` | `65,191,197,370.00` | `93.60%` |
| Operating Surplus / (Deficit) Margin | `AUDA` | `-369,566,542.00` | `60,648,176,628.00` | `-0.61%` |
| Capital Budget Spend | `AUDA` / `ADJB` | `6,645,901,983.00` | `6,469,928,181.00` | `102.72%` |
| Capital Renewal & Upgrading Share | `AUDA` | `3,117,909,457.00` (`RENEWAL` `1,062,874,104` + `UPGRADING` `2,055,035,353`) | `6,645,901,983.00` | `46.91%` |
| Repairs & Maintenance % of PPE & Inv. Property | `AUDA` | `1,489,850,768.00` | `85,789,918,474.00` | `1.74%` |
| Aged Debtors > 90 Days % | `ACT` (P12) | `42,541,778,765.00` | `48,388,506,940.00` | `87.92%` |
| Aged Creditors > 30 Days % | `ACT` (P12) | `843,556,289.00` | `8,057,920,285.00` | `10.47%` |
| Cash / Cost Coverage (M360) | `AUDA` | `3,673,041,948.00` (net cash) | `4,281,127,775.00` / mo | `0.86 months` |
| Total UIFW Expenditure | `AUDA` | `2,109,906,000.00` | — | `R 2,109,906,000.00` |

---

## 5. Known Source Data Quality Caveats

- **Upstream LGDB Reporting Outliers Preserved Faithfully:** National Treasury publishes municipal mSCOA returns as submitted by municipal CFOs (see Municipal Money Limitations). For example, in live FY2022/23 `capital_v2` `AUDA` data, single leaf rows reported by `NMA` (`item 1510`, `RENEWAL`, `R11.25bn`) and `TSH` (`item 1290`, `NEW`, `R8.11bn`) produce unusually large annual capital totals (`R32.03bn` and `R12.88bn` respectively). M360 **never silently alters or fabricates source numbers**; instead, raw upstream totals are surfaced faithfully alongside Q1–Q9 validation notices and source attribution so municipal analysts can inspect and verify anomalous disclosures against audited Annual Financial Statements.
- **Unmatched Budget Line Items:** In `repmaint_v2`, certain line items (such as `6001 Employee Related Costs` for `JHB` FY2022/23) have `AUDA` actuals but no `ADJB` budget row in National Treasury's published cube. M360 displays `budgetAmount = null` (`—` in the UI) rather than `R0.00`.
