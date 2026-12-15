# National Treasury Municipal Finance API — Integration Specification

**Version:** 1.0 (Verified Live 2026-12-13)  
**Official Documentation:** `https://municipaldata.treasury.gov.za/docs`  
**Base URL:** `https://municipaldata.treasury.gov.za/api`  
**Related:** [MUNICIPAL_FINANCE_API](MUNICIPAL_FINANCE_API.md), [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md), [RESEARCH_SOURCES](RESEARCH_SOURCES.md)

---

## 1. Live Discovery Summary (2026-12-13)

The National Treasury Municipal Finance Data API runs a public Babbage OLAP server operated with OpenUp. It requires **no authentication** (anonymous read-only HTTPS GET) and allows free commercial and non-commercial use provided attribution (source URL + publication date) and non-endorsement notices are displayed.

### Discovered Cubes (21 total)

| Group | Cubes | Policy in M360 Research |
|---|---|---|
| **Priority 1 — mSCOA v2 & UIFW (9)** | `incexp_v2`, `financial_position_v2`, `cflow_v2`, `capital_v2`, `repmaint_v2`, `aged_debtor_v2`, `aged_creditor_v2`, `grants_v2`, `uifwexp` | Active ingestion for 8 metros (FY2020+) |
| **Priority 2 — Reference & Overlay (3)** | `municipalities`, `audit_opinions`, `demarcation_changes` | Active ingestion (all 292 municipal records, 42 demarcation transitions, metro audit opinions) |
| **Priority 3 — Pre-mSCOA Legacy v1 (8)** | `incexp`, `bsheet`, `cflow`, `capital`, `repmaint`, `aged_debtor`, `aged_creditor`, `conditional_grants` | Registered as `schemaVersion = v1`, disabled by default, strictly prevented from joining with v2 without mapping (Q6) |
| **Excluded — Personal Data (1)** | `officials` | **Permanently blocked** (`is_blocked = true`, hard-rejected in client, worker & API) under POPIA / `AGENTS.md` C8 |

---

## 2. Endpoints, Pagination, Financial Periods & Bulk Download Options

| Mechanism | Endpoint | Verified Behaviour |
|---|---|---|
| Cube discovery | `GET /api/cubes` | Returns JSON list of all 21 cubes |
| Model metadata | `GET /api/cubes/{cube}/model` | Returns `label`, `update_cycle`, `last_updated` (timezone-naive SAST), `dimensions`, and `measures` |
| Dimension members | `GET /api/cubes/{cube}/members/{dim}` | Returns conformed `item` (`return_form_structure`, `composition`, `position_in_return_form`) and `function` lookups |
| Financial period discovery | `GET /api/cubes/{cube}/aggregate?drilldown=financial_year_end.year\|amount_type.code\|period_length.length&aggregates=amount.sum` | Returns exact published `(FY, amount_type, period_length)` cells (e.g. `repmaint_v2` returns 55 combinations up to `FY2027` MTREF outer budgets; `incexp_v2` JHB returns 64 combinations) |
| Paginated JSON facts | `GET /api/cubes/{cube}/facts?cut=...&order=...&page=N&pagesize=10000` | Hard capped at `pagesize=10000`; deterministic multi-key `order` required to prevent pagination drift |
| Filtered Bulk CSV stream | `GET /api/cubes/{cube}/facts?cut=...&order=...&format=csv` | Verified live `HTTP 200 text/csv` with dot-separated headers identical to JSON keys; streamed in M360 via Node `Readable.fromWeb` + `csv-parse@7.0.3` into bounded 2 500-row chunks |
| Pre-built Bulk Download Archives | `https://munimoney-media.openup.org.za/media/bulk_downloads/{cube}/{file}.csv` | Listed on `/docs` with `data-url`, `data-name`, and `data-md5`. Allowed in `nt_municipal_finance_api.allowedHosts` for optional Sprint 2 MD5-verified bulk ingestion without downloading unneeded national history |

---

## 3. Financial Period Conventions

- South African municipal financial years run **1 July to 30 June**; `financial_year_end.year = 2023` denotes **FY2022/23** (ending 30 June 2023).
- `period_length.length`: `'year'` (annual totals, `financial_period.period = YYYY`) vs `'month'` (`financial_period.period = 1..12` where `1 = July`, `12 = June`; also `13/14` in some cubes for audit adjustments). Never sum monthly rows with annual rows.
- `amount_type.code` precedence for actuals: `AUDA` (Audited Actual) > `RAUD` (Restructured Audit) > `PAUD` (Pre-audit) > `ACT` (Actual). For budgets: `ADJB` (Adjusted Budget) > `ORGB` (Original Budget) > `TABB` (Tabled Budget). Outer-year MTREF projections (`IBY1`, `IBY2`) appear up to `FY2027` and must never be conflated with actuals.
- `last_updated` strings carry **no timezone offset** (e.g. `"2026-12-08T09:52"`). M360 parses them assuming `Africa/Johannesburg` (SAST, UTC+2) and stores UTC `timestamptz` (Q8).

---

## 4. Verified Data Quirks & Anti-Double-Counting Rules (Mandatory)

Verified directly against live National Treasury responses on 2026-12-13:

1. **`incexp_v2` mixes `heading`, `line_item`, and `subtotal` rows:** Always filter `return_form_structure = 'line_item'` (JHB FY2023 AUDA `line_item` total = `R125,087,958,025.00`, reconciling to `R0.00` against live `/aggregate`).
2. **`capital_v2` embeds `DEPRECIATION` and `REPAIR_MNT` rows:** True capital acquisition spend must filter `extra_dim_code IN ('NEW', 'RENEWAL', 'UPGRADING')`.
3. **`aged_debtor_v2` duplicates aggregate and subgroup rows:** Reported monthly (`period_length = 'month'`, `amount_type = 'ACT'`) and mixes `customer_group.code = ''` aggregates with subgroup codes (`2227`, `2301`, etc.). Always filter `extra_dim_code = ''` and separate Income Source (`1200..1999`) from Customer Group (`2200..2599`).
4. **`aged_creditor_v2` mixes category line items (`0100..0950`) with Top 10 Creditors (`TP01..TP10`):** Always filter `item_code NOT LIKE 'TP%'`.
5. **`municipalities` cube maps population in the `area` measure:** Explicitly mapped to `reference.municipality.population` during normalisation.
6. **Null ≠ Zero:** Missing values from JSON (`null`) or CSV (`""`) remain SQL `NULL` in Silver `reference.mfa_fact` and are distinguished from explicit `0.00`.

---

## 5. Connector Resilience & Known Limitations

- **Politeness & Concurrency:** Strict FIFO semaphore capped at **≤ 2 concurrent requests**, custom `User-Agent: Municipal360-Research/1.0`, request timeouts (`30 s` JSON / `60 s` CSV stream), exponential backoff with jitter on HTTP `429` / `5xx` (honouring `Retry-After`), permanent failure on non-429 `4xx`.
- **Idempotency & Supersession:** Deterministic natural key + `PublicIngestBatch.idempotencyKey` prevents duplicate Silver rows across repeated runs and across `paginated_json` vs `bulk_csv` transports. Upstream amendments supersede old rows (`superseded_at`, `superseded_by_batch_id`) without deleting history (Q4).
- **Known Limitations:**
  - `last_updated` timezone is assumed SAST (`last_updated_tz_assumed = true`).
  - National Treasury occasionally publishes restatements in v2 cubes for FY2018–2019 (`is_comparative_restatement = true`, flagged by Q3).
  - Pre-mSCOA v1 cubes cannot be directly trended against v2 cubes without an official crosswalk (blocked by Q6).
  - Primary MFMA Circular 71 PDF has not yet been retrieved into `docs/RESEARCH_SOURCES.md` (D-03), so computed indicators remain tagged `origin = 'm360'`, `isVerifiedRegulatory = false` (`AGENTS.md` C9).
