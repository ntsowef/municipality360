# M360 Research — Public Data Source Registry

**Version:** 0.1 (Phase 2 Sprint 1) · **Date:** 2026-12-13  
**Schema:** `reference.data_source`, `reference.dataset`, `reference.dataset_version`, `reference.ingestion_job`, `reference.rejected_record`

---

## 1. Governance & Security Controls

Every external public data source used by M360 Research must be registered in `reference.data_source` before any connector may fetch from it.

### SSRF Destination Allowlist (`@m360/shared-types` `validateApprovedDataSourceUrl`)
- **Database invariant:** `data_source_allowed_hosts_nonempty_chk` guarantees every `DataSource` specifies at least one approved destination hostname (`allowed_hosts TEXT[]`).
- **Runtime invariant:** Every outbound connector request (`MunicipalFinanceApiClient` and future connectors) validates the fully constructed URL against `validateApprovedDataSourceUrl`:
  1. Enforces `https:` only (local `http://127.0.0.1` is permitted solely when explicitly opted-in by automated tests).
  2. Rejects embedded credentials (`user:pass@host`).
  3. Rejects loopback (`127.0.0.0/8`, `::1`, `localhost`), RFC 1918 private networks (`10/8`, `172.16/12`, `192.168/16`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`, `metadata.google.internal`), CGNAT (`100.64.0.0/10`), IPv6 ULA (`fc00::/7`), and internal pseudo-TLDs (`.local`, `.internal`, `.localhost`).
  4. Rejects any hostname not explicitly listed in `DataSource.allowedHosts` (exact match or `*.domain` suffix).

### Credentials & Secrets Hygiene
- `data_source.secret_ref` holds a **secret manager or environment key identifier only** — never a raw token, password, or URL.
- Enforced at both application (`DataSourceRepository`) and PostgreSQL (`data_source_secret_ref_no_inline_creds_chk`) layers, rejecting `://`, `Bearer`, `Basic`, `password=`, and `token=`.

### POPIA Personal-Data Minimisation (`AGENTS.md` C8)
- Datasets containing personal details of named municipal officials (such as National Treasury's `officials` cube) are recorded in `reference.dataset` with `is_blocked = true`, `enabled = false`, and an explicit `block_reason`, and are hard-blocked inside `MunicipalFinanceApiClient`, `DataSourceSyncService`, and `ResearchService.startResearchImport`.

---

## 2. Seeded South African Public Data Sources (Verified 2026-12-13)

| Code | Publishing Organisation | Category | Integration Type | Auth | Enabled | Live Probe Status (2026-12-13) | Allowed Hosts |
|---|---|---|---|---|---|---|---|
| `nt_municipal_finance_api` | National Treasury (with OpenUp) | `public_finance` | `rest_api` | `none` | **Yes** | **HTTP 200** (`/api/cubes` 21 cubes, `/docs`, `/aggregate`, `/facts?format=csv`) | `municipaldata.treasury.gov.za`, `munimoney-media.openup.org.za` |
| `nt_municipal_money` | National Treasury | `public_finance` | `portal_reference` | `none` | **Yes** | **HTTP 200** (reconciliation reference) | `municipalmoney.gov.za` |
| `nt_procurement_ocds` | National Treasury (OCPO) | `procurement` | `ocds_api` | `none` | No | Re-probed 2026-12-13 (`UND_ERR_CONNECT_TIMEOUT` at 15 s); Sprint 4 OCDS 1.1 connector (`OcdsProcurementClient`) + authorised offline package ingestion implemented; remains disabled until deployment egress reaches `ocds-api.etenders.gov.za` | `ocds-api.etenders.gov.za` |
| `nt_etender_portal` | National Treasury | `procurement` | `portal_reference` | `none` | No | Timed out; reference portal only (no scraping) | `www.etenders.gov.za`, `etenders.gov.za` |
| `agsa_mfma_reports` | Auditor-General South Africa | `audit` | `manual_upload` | `none` | **Yes** | **HTTP 200** (structured opinions via Treasury `audit_opinions`; PDF reports in Sprint 5) | `www.agsa.co.za`, `agsa.co.za` |
| `statssa_demographics` | Statistics South Africa | `demographics` | `manual_upload` | `none` | **Yes** | **HTTP 200** (Census 2022 population verified via Treasury `municipalities.area` in `reference.demographic_metric`; household counts preserved as `NULL` pending primary Stats SA table verification per C9) | `www.statssa.gov.za`, `statssa.gov.za` |
| `mdb_boundaries` | Municipal Demarcation Board | `demarcation` | `manual_upload` | `none` | No | Fetch failed; kept disabled pending D-09 boundary licence confirmation | `www.demarcation.org.za`, `demarcation.org.za` |
| `dws_water_reports` | Dept. of Water & Sanitation | `water_sanitation` | `manual_upload` | `none` | **Yes** | Manual PDF ingestion planned in Sprint 5 (no open REST API verified) | `ws.dws.gov.za`, `www.dws.gov.za` |
| `municipal_official_documents` | SA Municipalities & National Treasury CSP | `municipal_reports` | `manual_upload` | `none` | **Yes** | Authorised upload & verification for Annual Reports, IDPs, SDBIPs, Budgets & MTSR docs (Sprint 5) | `municipalmoney.gov.za`, `mfma.treasury.gov.za` |

---

## 3. Dataset Metadata, Version Drift & Job Lifecycle

1. **Discovery (`syncDataSourceMetadata`):** Queries `/api/cubes`, records POPIA-blocked cubes (`officials`), pulls `/model` for each enabled cube, writes immutable Bronze `model.json.gz` (SHA-256 checksummed), computes canonical `schema_hash`, and inserts a new `reference.dataset_version` row when `versionLabel` or `schemaHash` changes — flagging `schema_drift_detected = true` whenever upstream dimensions or measures change.
2. **Financial Period Discovery:** Queries `/aggregate?drilldown=financial_year_end.year|amount_type.code|period_length.length` and persists discovered periods into `dataset.available_periods_json` and `dataset.last_available_period`.
3. **Checkpointed, Cancellable, Retriable Imports (`reference.ingestion_job`):**
   - Bounded by `demarcationCodes` (≤ 20 per job; defaults to the 8 metros, never auto-importing national history) and `financialYears` (FY2020+).
   - Supports `paginated_json` (page-by-page checkpoints) and `bulk_csv` (streaming `/facts?format=csv` through `csv-parse` into bounded chunks → Bronze gzip → PostgreSQL `COPY`).
   - Checks `cancel_requested` between every slice and page/chunk.
   - Retrying a `failed` or `cancelled` job resumes cleanly from `checkpoint_json.completedSlices` / `lastPageBySlice`.
4. **Quarantine (`reference.rejected_record`):** Malformed rows (missing `demarcation.code`, invalid `financial_year_end`, or non-numeric measure strings — while strictly preserving legitimate empty/null cells as SQL `NULL`, never `0`) are written to `reference.rejected_record` linked to both `batch_id` and `job_id`.
