# M360 Research — Financial Data Model

**Version:** 1.0 (Phase 2 Sprint 2) · **Date:** 2026-12-13  
**Schemas:** `reference` (Prisma-managed), `reference_part` (PostgreSQL declarative list partitions), `reference_views` (cube-specific Silver analytical views)  
**Related:** [DATABASE_DESIGN](DATABASE_DESIGN.md), [TREASURY_INTEGRATION](TREASURY_INTEGRATION.md), [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md), [ADR-0016](adr/0016-prisma-and-raw-sql-boundaries.md), [ADR-0022](adr/0022-phase2-research-data-source-registry-and-ingestion.md)

---

## 1. Medallion Architecture

M360 Research separates raw acquisition, validated storage, and curated analytical outputs across three immutable-lineage stages:

| Layer | Storage | Immutability & Lineage | Key Entities |
|---|---|---|---|
| **Bronze** | S3 `m360-bronze` (`bronze/public/mfa/{cube}/{stamp}/...json.gz`) + `reference.public_raw_object` | Append-only gzipped payloads with SHA-256 digest, HTTP status, source URL, byte size, and batch FK | `DataSource`, `Dataset`, `DatasetVersion`, `PublicIngestBatch`, `PublicRawObject`, `IngestionJob` |
| **Silver** | PostgreSQL `reference.mfa_fact` (`PARTITION BY LIST ("cube")` → 10 partitions in `reference_part`) + conformed dimensions + `reference_views.*` | Set-based streaming `COPY FROM STDIN` (`MfaCopyLoader`, 5 000-row chunks); Q4 supersession (`superseded_at`, `superseded_by_batch_id`); invalid rows quarantined in `reference.rejected_record` | `Municipality`, `FinancialPeriod`, `MfaItem`, `MfaFunction`, `MfaAmountType`, `DemarcationChange`, `MfaAuditOpinion`, `MfaFact`, `RejectedRecord`, `PublicDqResult`, 9 `reference_views.*` views |
| **Gold** | PostgreSQL `reference.research_indicator_value` | Versioned formulas (`IndicatorDefinition` + immutable SHA-256 `IndicatorVersion`) computed via `decimal.js` & set-based SQL with `inputs_ref` and `source_published_at` | `IndicatorDefinition`, `IndicatorVersion`, `ResearchIndicatorValue` |

---

## 2. Conformed Dimensions

### `reference.financial_period` (South African Municipal Financial Calendar)
- South African municipal financial years run **1 July to 30 June** (`financial_year_end = 2023` represents **FY2022/23**, `2022-07-01` → `2023-06-30`).
- Unique business key: `(financial_year_end, period_length, financial_period)`.
- Seeded deterministically for **FY2020–FY2027** (152 rows):
  - `period_length = 'year'`, `financial_period = YYYY`, `is_annual = true` (e.g., `FY2022/23 Annual`).
  - `period_length = 'month'`, `financial_period = 1..12` (`1 = Jul`, `12 = Jun`), with `quarter_number = 1..4`.
  - `period_length = 'month'`, `financial_period = 13..14`, `is_audit_adjustment = true` (National Treasury post-year-end audit adjustment periods at 30 June).
  - `period_length = 'quarter'`, `financial_period = 1..4`.
- **Non-mixing rule:** Annual rows (`period_length = 'year'`) are never summed with monthly (`period_length = 'month'`) or quarterly (`period_length = 'quarter'`) rows.

### `reference.mfa_amount_type`
Distinguishes budgets, actuals, and grant transfer flows explicitly:
- **Budgets (precedence):** `ADJB` (Adjusted Budget) > `ORGB` (Original Budget) > `TABB` (Tabled Budget). MTREF outer-year projections (`IBY1`, `IBY2`) are never conflated with actuals.
- **Actuals (precedence):** `AUDA` (Audited Actual) > `RAUD` (Restructured Audit) > `PAUD` (Pre-audit) > `ACT` (Actual). Any metric derived from non-audited bases (`PAUD`/`ACT`) is flagged `isProvisional = true` (Q9).
- **Grants:** `TRFR` (Transferred) vs `ACT` (Actual Spend) vs `SCHD` (Scheduled).

### `reference.mfa_item` & `reference.mfa_function`
- Scoped by `(cube, code)` because mSCOA item codes differ across cubes (`incexp_v2` vs `financial_position_v2` vs `cflow_v2` vs `aged_debtor_v2` vs `aged_creditor_v2` vs `repmaint_v2`).
- `mfa_item.return_form_structure` (`line_item | subtotal | heading | unknown`) prevents parent-category double-counting.

---

## 3. Declarative Partitioning & Exact Monetary Precision

- **List Partitioning (`reference.mfa_fact`):** Partitioned by `cube` (`PARTITION BY LIST ("cube")`, primary key `(cube, id)`), with 10 child partitions stored in schema `reference_part` (`mfa_fact_incexp_v2`, `mfa_fact_financial_position_v2`, `mfa_fact_cflow_v2`, `mfa_fact_capital_v2`, `mfa_fact_repmaint_v2`, `mfa_fact_aged_debtor_v2`, `mfa_fact_aged_creditor_v2`, `mfa_fact_grants_v2`, `mfa_fact_uifwexp`, `mfa_fact_default`). Keeping child partitions in `reference_part` preserves PostgreSQL partition pruning while keeping `prisma migrate diff --exit-code` strictly zero-drift.
- **Exact Numeric Types:** All financial amounts are stored as `NUMERIC(20, 2)` (`Decimal(20, 2)`) in PostgreSQL and processed with `decimal.js` in TypeScript. Floating-point arithmetic is prohibited for monetary figures.
- **Null vs Zero Preservation (`MFA-4`):** Empty or null upstream values (`null` in JSON, `""` in CSV) remain SQL `NULL` in `reference.mfa_fact` and in `FinancialViewRepository` summaries. Missing values are **never** coerced to `0.00`. Malformed non-numeric strings (e.g. `"N/A"`) are quarantined into `reference.rejected_record` (`INVALID_DECIMAL_VALUE`) rather than silently zeroed or dropped.
- **Supersession & Lineage (`Q4`):** Every Silver row carries `lineage_batch_id`. Upstream restatements set `superseded_at` and `superseded_by_batch_id` on the prior row in a set-based SQL merge without deleting historical records. All analytical views enforce `WHERE superseded_at IS NULL`.

---

## 4. Cube-Specific Silver Analytical Views (`reference_views.*`)

Every view bakes live-verified National Treasury anti-double-counting rules into PostgreSQL SQL (queried strictly via `Prisma.sql` tagged templates in `FinancialViewRepository`):

| View | Cube & Granularity | Baked-in Anti-Double-Counting Filter | Verified JHB FY2022/23 AUDA Control Total |
|---|---|---|---|
| `v_incexp_annual_line_items` | `incexp_v2` (`year`) | `return_form_structure = 'line_item'`, classifies `0300..2899` (`revenue`), `3000..4399` (`expenditure`), flags non-cash opex (`3000,3500,3600,4000,4200`) | Rev `R60,648,176,628.00` · Exp `R61,017,743,170.00` (R0.00 diff vs `/aggregate`) |
| `v_capital_annual_acquisitions` | `capital_v2` (`year`) | `extra_dim_code IN ('NEW', 'RENEWAL', 'UPGRADING')` (excludes `DEPRECIATION` & `REPAIR_MNT`; `capital_v2` has `return_form_structure = 'unknown'`) | `R6,645,901,983.00` |
| `v_repmaint_annual` | `repmaint_v2` (`year`) | `return_form_structure = 'line_item'` (`6001..6004`) | `R1,489,850,768.00` |
| `v_financial_position_annual` | `financial_position_v2` (`year`) | `period_length = 'year'`, `measure = 'amount'` (`0120`/`0125` cash, `0220`/`0230` PPE + Inv. Property) | Cash & PPE exact to cent |
| `v_cashflow_annual` | `cflow_v2` (`year`) | `period_length = 'year'`, `measure = 'amount'` (`0230` or `0120..0180 + 0200..0220` operating net; `0430` year-end cash) | Ops `R4,072,950,764.00` · Year-end `R4,722,549,104.00` |
| `v_aged_debtors_monthly` | `aged_debtor_v2` (`month`) | `extra_dim_code = ''` & `return_form_structure = 'line_item'`, splits `grouping = 'income_source'` (`1200..1999`) vs `'customer_group'` (`2200..2599`) | P12 Income Source `R48,388,506,940.00` |
| `v_aged_creditors_monthly` | `aged_creditor_v2` (`month`) | `return_form_structure = 'line_item'` & `item_code NOT LIKE 'TP%'` (excludes Top 10 Creditor duplicate rows) | P12 `R8,057,920,285.00` |
| `v_grants_annual` | `grants_v2` (`year`) | `period_length = 'year'`, `extra_dim_code AS grant_code`, separates `TRFR` vs `ACT` | `TRFR` `R1,994,050,000.00` · `ACT` `R2,065,051,490.00` |
| `v_uifw_annual` | `uifwexp` (`year`) | `period_length = 'year'`, `item_code IN ('unauthorised','irregular','fruitless')` | `R2,109,906,000.00` |

---

## 5. Quarantine & Triage Model (`reference.rejected_record`)

- Every malformed row carries `batch_id`, `job_id`, `cube`, `row_ref`, `reason_code` (`MISSING_DEMARCATION_CODE`, `INVALID_FINANCIAL_YEAR`, `INVALID_DECIMAL_VALUE`), `reason_detail`, and `raw_payload_json`.
- Operators triage records through `triageRejectedRecord` (`open → dismissed | reprocessed`) with `triaged_by`, `triaged_at`, and `triage_notes` recorded permanently.
