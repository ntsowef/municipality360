# National Treasury Municipal Finance Data API — Investigation

**Purpose:** Phase 0 investigation for the first working pipeline (Phase 2, M360 Research).
**Investigated:** 2026-12-12, by reading the official documentation and making live anonymous GET requests.
**Evidence key:** **[V-live]** confirmed by a live API call on 2026-12-12; **[V-doc]** stated in the official documentation or terms page; **[Unverified]** not confirmed.

## 1. What it is

National Treasury publishes municipal financial data from the **Local Government Database** through the *Municipal Money* portal and an open API. The code is maintained by OpenUp (`github.com/OpenUpSA/municipal-data`, MIT licence for the code).

- Portal: `https://municipalmoney.gov.za/`
- Data and API site: `https://municipaldata.treasury.gov.za/` (docs at `/docs`)
- API base: `https://municipaldata.treasury.gov.za/api` [V-doc][V-live]

Data is **periodic, as-submitted municipal reporting**. Per the documentation, Municipal Money is updated quarterly from snapshots of the Local Government Database [V-doc]. M360 must never present it as real-time or operational data (constraint C6).

## 2. Access characteristics

| Aspect | Finding | Evidence |
|---|---|---|
| Authentication | None. Anonymous GET worked. | V-live |
| Methods | GET only | V-doc (summary) |
| Formats | JSON (`application/json`); `format=csv` documented | V-live / V-doc |
| Caching | `Cache-Control: max-age=300` | V-live |
| Page size | Default and **hard maximum 10 000**: `pagesize=20000` returned `page_size: 10000` | V-live |
| Rate limits | Not documented; no rate-limit headers seen | Unverified: assume polite limits (≤ 2 concurrent requests, back-off on 429/5xx) |
| Change detection | Each cube's `/model` returns `last_updated` (no time zone) and `update_cycle` | V-live |
| Bulk downloads | `https://munimoney-media.openup.org.za/media/bulk_downloads/index.json` lists CSV/XLSX files with MD5/SHA1 | V-live. **Most files are dated 2023-09**, so they are stale for v2 cubes. Use the API as the primary source; bulk files only for v1 backfill. |

## 3. Endpoints

| Endpoint | Use | Evidence |
|---|---|---|
| `GET /api/cubes` | List cubes | V-live |
| `GET /api/cubes/{cube}/model` | Dimensions, attributes, measures, aggregates, `last_updated` | V-live |
| `GET /api/cubes/{cube}/facts` | Row-level facts, paginated. Returns `total_fact_count`, `data`, `page`, `page_size` | V-live |
| `GET /api/cubes/{cube}/aggregate` | Server-side sums. Returns `cells`, `summary`, `total_cell_count` | V-live |
| `GET /api/cubes/{cube}/members/{dimension}` | Distinct dimension members, e.g. `amount_type` | V-live |

**Query parameters:** `cut`, `drilldown`, `aggregates`, `order`, `page`, `pagesize`, `format`.

- `cut` uses `ref:value`, joined with `|`. String values go in double quotes: `cut=demarcation.code:"NMA"|financial_year_end.year:2023` [V-live].
- `drilldown` takes attribute refs joined with `|`.
- `aggregates` takes measure refs such as `amount.sum`.
- `order` is comma-separated, e.g. `financial_year_end.year:desc`.
- The docs example `municipality.code` is **stale**. v2 cubes use `demarcation.code`; the municipalities cube uses `municipality.demarcation_code`.

## 4. Cubes

21 cubes are published [V-live]. Coverage according to the portal: v1 = 2009-10 to 2018-19 (pre-mSCOA); v2 = 2019-20 onwards (mSCOA-sourced) [V-doc].

| Cube | Label | Version | `update_cycle` / `last_updated` (2026-12-12) | M360 priority |
|---|---|---|---|---|
| `municipalities` | Municipalities | — | quarter / 2026-10-22 | **P1** (reference) |
| `incexp_v2` | Income and Expenditure (v2) | mSCOA | quarter / 2026-12-08 | **P1** |
| `financial_position_v2` | Financial Position (v2) | mSCOA | quarter / 2026-12-08 | P1 |
| `cflow_v2` | Cash Flow (v2) | mSCOA | quarter / 2026-12-08 | P1 |
| `capital_v2` | Capital Acquisition (v2) | mSCOA | quarter / 2026-12-08 | P1 |
| `repmaint_v2` | Repairs and Maintenance (v2) | mSCOA | quarter / 2026-12-08 | P1 |
| `aged_debtor_v2` | Aged Debtor Analysis (v2) | mSCOA | quarter / 2026-12-08 | **P1** |
| `aged_creditor_v2` | Aged Creditor Analysis (v2) | mSCOA | quarter / 2026-12-08 | P1 |
| `grants_v2` | Grants (v2) | mSCOA | quarter / 2026-12-08 | P1 |
| `uifwexp` | Unauthorised, Irregular, Fruitless and Wasteful Expenditure | — | year / 2026-12-08 | P1 |
| `audit_opinions` | Audit Opinions | — | year / 2026-12-08 | P2 |
| `incexp`, `bsheet`, `cflow`, `capital`, `repmaint`, `aged_debtor`, `aged_creditor`, `conditional_grants` | v1 equivalents | pre-mSCOA | `conditional_grants` last updated 2020-10 | P3 (historic backfill; not comparable with v2) |
| `demarcation_changes` | Demarcation Changes | — | quarter / 2016-12 | P2 (code mapping) |
| `officials` | Municipal Officials | — | — | **Excluded**: contains names and contact details. The terms prohibit using personal data (POPIA minimisation). |

"Budgets and actual expenditure" are not a separate cube. They are the `amount_type` dimension of the v2 cubes (`ORGB`, `ADJB`, `ACT`, `AUDA` and so on).

### 4.1 Common v2 dimensions [V-live]

| Dimension | Attributes | Notes |
|---|---|---|
| `demarcation` | `code`, `label` | Municipal Demarcation Board code. The 8 metros are **BUF, CPT, EKU, ETH, JHB, MAN, NMA, TSH** (confirmed via `municipalities` cut `category:"A"`). |
| `item` | `code`, `label`, `position_in_return_form`, `return_form_structure`, `composition` | `return_form_structure` is `line_item` or `subtotal` (see §6). Not present with all attributes on `capital_v2`. |
| `function` | `code`, `label`, `category_label`, `subcategory_label` | mSCOA function segment (incexp_v2, capital_v2) |
| `financial_year_end` | `year` | Non-aggregatable. Year in which the municipal financial year (1 July – 30 June) ends. |
| `period_length` | `length` | `month` or `year`. Non-aggregatable. |
| `financial_period` | `period` | For `month`: period 1–12 of the financial year (period 1 = July is assumed from the municipal July–June year; **unverified**, MFA-6). For `year`: the year. |
| `amount_type` | `code`, `label` | Non-aggregatable. 13 codes, below. |
| `capital_type` | `code`, `label` | capital_v2 only |
| `grant` | `code`, `label` | grants_v2 only |
| `customer_group` | `code` | aged_debtor_v2 only |

### 4.2 Amount types (13) [V-live, `/members/amount_type`]

| Code | Label | M360 use |
|---|---|---|
| `ORGB` | Original Budget | Budget vs actual |
| `TABB` | Tabled Budget | Informational |
| `ADJB` | Adjusted Budget | Budget vs actual (preferred budget once available) |
| `ACT` | Actual | In-year actuals (monthly/quarterly) |
| `PAUD` | Pre-audit | Year-end before audit |
| `AUDA` | Audited Actual | Preferred year-end figure ("audit outcome figures audited by the Auditor-General" [V-doc]) |
| `RAUD` | Restructured Audit | Restated audited figures |
| `IBY1`, `IBY2` | Forecast 1 and 2 years ahead of budget year | MTREF outer years |
| `ITY1`, `ITY2` | No label published | Treat as unlabelled forecasts. **Meaning unverified.** |
| `SCHD` | Approved payment schedule | Grants |
| `TRFR` | Transferred from Provincial Departments to Municipalities | Grants |

### 4.3 Measures [V-live]

- `incexp_v2`, `financial_position_v2`, `cflow_v2`, `capital_v2`, `repmaint_v2`, `grants_v2`, `uifwexp`: `amount`.
- `aged_debtor_v2`: `total_amount`, `l30_amount`, `l60_amount`, `l90_amount`, `l120_amount`, `l150_amount`, `l180_amount`, `l1_amount` (181 days – 1 year), `g1_amount` (over 1 year), `bad_amount` (bad debts written off), `badi_amount` (impairment).
- `aged_creditor_v2`: same ageing buckets without `bad_amount`/`badi_amount`.
- `municipalities`: measure ref `area` whose label and column are **population**. This naming quirk must be mapped explicitly.
- Amounts are whole rand. Nulls should be treated as zero according to the documentation summary (**unverified verbatim**). M360 stores nulls as null in Silver and applies a documented zero-fill only in Gold.

## 5. Observed volumes [V-live]

| Query | Rows |
|---|---|
| `municipalities` records | 292 (8 category A, 240 B, 44 C). This includes municipalities disestablished by boundary changes; map them with `demarcation_changes`. |
| Distinct demarcation codes reporting `incexp_v2` for FY2024 | 257 (matches the current number of municipalities) |
| `incexp_v2/facts` for NMA, FY2023 | 7 981 |
| `aged_debtor_v2/facts` for all municipalities, FY2023 | 519 829 (52 pages of 10 000) |

Estimate: a full v2 backfill of all cubes for all 257 municipalities is in the order of tens of millions of rows. That is within PostgreSQL capacity and is the reason the pipeline streams pages and loads with `COPY` (ADR-0018).

## 6. Data quality findings and mandatory ingestion rules

| # | Finding | Evidence | Rule |
|---|---|---|---|
| Q1 | **Return forms mix line items and subtotals.** For JHB FY2023 `AUDA`, `line_item` rows sum to R125.09 bn and `subtotal` rows to R127.95 bn. A naïve sum reports R253 bn. | V-live | Totals use `return_form_structure = 'line_item'` only, or a named subtotal item. Never sum across both. |
| Q2 | `amount_type`, `period_length` and `financial_year_end` are non-aggregatable. | V-live (model) | Every Gold metric fixes one amount type, one period length and one year. Validation rejects queries that aggregate across them. |
| Q3 | Prior-year comparatives appear (e.g. FY2018 `AUDA`/`PAUD` rows in `incexp_v2`, which starts in FY2020). | V-live | Keep them in Silver, flag `is_comparative_restatement`, and exclude them from the v1/v2 boundary analysis unless explicitly selected. |
| Q4 | Submissions are amended through later-month adjustments; quarters then lock. The API may contain amended numbers. | V-doc | Bronze snapshots are immutable and versioned. Silver keeps the latest value per natural key with `superseded_at` history. Reports show the snapshot date. |
| Q5 | Audited values may be missing. Treasury reports fall back to pre-audit, then budget; the API does not. | V-doc | Gold selects values with an explicit, configurable precedence (`AUDA > RAUD > PAUD > ACT`) and records which amount type was used (`value_basis`). |
| Q6 | v1 (pre-mSCOA) and v2 (mSCOA) item codes differ. | V-doc | No v1/v2 trend line without a reviewed mapping table. Until then, charts break at FY2019/FY2020 and show a notice. |
| Q7 | The data is only as complete as municipal submissions; Treasury accepts no liability. | V-doc (terms) | Every Research view shows a source-quality notice. Validation results are published per municipality and year (completeness by period, missing cubes, negative values where unexpected). |
| Q8 | `last_updated` has no time zone. | V-live | Store as text plus parsed `timestamptz` assumed `Africa/Johannesburg`; flag the assumption. |
| Q9 | The portal banner says data "is in the process of being verified for completeness and integrity". | V-doc | Show the latest-quarter data as provisional. |

## 7. Licence and attribution [V-doc, municipalmoney.gov.za/terms v1.0]

- Free for commercial and non-commercial use; may download, copy, publish, adapt and extract.
- **Must** acknowledge the source and the **date of publication** wherever the data is used.
- Must not imply National Treasury endorsement or use its logos.
- Must not use personal data from the datasets (hence `officials` is excluded).
- Provided "as is", without warranty; South African law applies.

M360 attribution string (displayed on every Research page and export):
> *Source: National Treasury, Municipal Finance Data (municipaldata.treasury.gov.za), cube `{cube}`, published {last_updated}, retrieved {imported_at}. Municipal360 is not endorsed by National Treasury.*

## 8. Ingestion requirements (input to Phase 2)

1. **Discovery:** call `/api/cubes` and each `/model`. Store the model JSON in Bronze. Raise a schema-drift warning if dimensions or measures change.
2. **Change detection:** poll `/model` daily. Ingest a cube only when `last_updated` changes, or on manual request.
3. **Extraction unit:** one cube × one financial year × (optionally) one municipality, through `/facts` with `pagesize=10000`, paging until `page × page_size ≥ total_fact_count`. Use stable `order` on all dimension keys so paging is deterministic.
4. **Bronze:** each page goes to object storage as gzipped JSON at `bronze/public/mfa/{cube}/{last_updated}/{fy}/{page}.json.gz`, with a manifest row (`ingest_batch`, `raw_object`) containing URL, query, HTTP status, SHA-256, row count and timestamps.
5. **Politeness:** at most 2 concurrent requests, exponential back-off with jitter on 429/5xx/timeouts, an identifying but generic User-Agent (`Municipal360-Research/1.0`), and the scheduled run outside South African business hours.
6. **Silver:** a streaming TypeScript normaliser loads `mfa_fact` via `COPY` + merge (long format, one measure per row) with conformed dimensions `municipality`, `financial_year`, `mscoa_item`, `mscoa_function`, `amount_type`. The natural key is (cube, demarcation, item, function, capital_type/grant/customer_group, fy, period_length, period, amount_type, measure).
7. **Validation:** rules Q1–Q9 plus schema, type, domain checks (known demarcation codes, period range) and completeness by municipality and period. Results are stored per batch and shown to users.
8. **Gold:** definitions for comparable indicators (for example *repairs and maintenance as % of PPE*, *debtor days*, *cash coverage*, *capital budget spend %*, *UIFW expenditure trend*). Each definition is versioned and cites the formula source. **Formulas that claim alignment with MFMA Circular 71 ratios must be verified against the circular before release (dependency D-03).**
9. **Reconciliation:** compare our Gold totals for a sample of metros and years with the published Municipal Money figures. A tolerance breach blocks publication.

## 9. Limitations to communicate to users

- Quarterly at best, with lags. Not operational or real-time.
- Self-reported by municipalities; may be incomplete, amended later, or unaudited.
- Pre-2019/20 data uses a different chart of accounts.
- No personal data, no account-level or ward-level detail: it cannot support revenue assurance at customer level. That needs authorised municipal data (Phase 4).

## 10. Open items

| ID | Item |
|---|---|
| MFA-1 | Confirm the meaning of `ITY1`/`ITY2` with National Treasury or OpenUp. |
| MFA-2 | Ask whether there is a rate limit or a preferred bulk refresh mechanism for v2 data. |
| MFA-3 | Confirm whether the `area` measure is population and its source year. |
| MFA-4 | Verify the "nulls are zero" statement in the verbatim docs. |
| MFA-5 | Obtain the item-code mapping between v1 and v2 forms, if one exists. |
| MFA-6 | Confirm that monthly `financial_period` 1 is July (check against a known published monthly figure). |
