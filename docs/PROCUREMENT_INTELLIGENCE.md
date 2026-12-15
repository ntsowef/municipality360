# M360 Research — Procurement & Supplier Intelligence Specification

**Version:** 1.0 (Phase 2 Sprint 4) · **Date:** 2026-12-13  
**Applies to:** `reference.procurement_process`, `reference.procurement_tender`, `reference.procurement_award`, `reference.procurement_contract`, `reference.procurement_supplier`, `OcdsProcurementClient`, `ProcurementSyncService`  
**Related:** [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md), [M360_RESEARCH_PRD](M360_RESEARCH_PRD.md), [FINANCIAL_INDICATORS](FINANCIAL_INDICATORS.md), [AGENTS.md](../AGENTS.md)

---

## 1. Official Data Sources & Verification Status (`AGENTS.md` C12)

| Source | Endpoint / Portal | Standard | Verification Status (2026-12-13) |
|---|---|---|---|
| **National Treasury OCPO OCDS API** | `https://ocds-api.etenders.gov.za/api/OCDSReleases` (Swagger: `/swagger/index.html`) | Open Contracting Data Standard (OCDS 1.1) | Documented public OCDS API confirmed; live HTTP probe timed out (`UND_ERR_CONNECT_TIMEOUT` after 15 s from this environment). Registered as `nt_procurement_ocds` (`enabled = false` until upstream connectivity is confirmed from deployment egress). |
| **National Treasury eTender Portal** | `https://www.etenders.gov.za` | HTML / PDF Tender Notices | Reference portal only; automated HTML scraping is prohibited. |
| **Authorised OCDS Release-Package Files** | Offline OCDS 1.1 JSON packages from OCPO / Open Contracting Data Registry | OCDS 1.1 | Supported natively via `ProcurementSyncService.ingestReleasePackage(...)` with deterministic `ocid` & SHA-256 deduplication. |

---

## 2. Coverage Limitations & Non-Inference Rules (Phase 2 §14)

Municipal360 displays explicit coverage-limitation banners on every procurement and supplier view:

1. **Partial Municipal Coverage:** In South Africa, national and provincial departments publish extensively to the National Treasury eTender / OCDS feed, whereas municipal participation is partial and varies significantly across metros and local municipalities. Absence of a tender or award in M360 does **not** imply that a municipality did not procure a system or service.
2. **Strict Non-Inference (`NULL` Preservation):**
   - Undisclosed tender budgets, award amounts, and contract values are stored as SQL `NULL` and displayed as **`Undisclosed (—)`** — never coerced to `R0.00` or estimated from unrelated tenders.
   - Undisclosed contract expiry dates (`period_end_date`), award dates, and award statuses are stored as SQL `NULL` — never inferred from standard 3-year contract cycles.
   - Supplier aggregate totals (`disclosedAwardTotal`, `disclosedContractTotal`) sum **only publicly disclosed amounts** and return `NULL` when every linked award/contract has an undisclosed value.
3. **Synthetic Fixture Separation (`AGENTS.md` C7):** Deterministic OCDS 1.1 fixtures used in testing and local demos carry `is_synthetic = true`, are excluded by default (`includeSynthetic = false`) from all GraphQL queries, and render an explicit `SYNTHETIC` badge when inspected in non-production environments.
4. **POPIA Minimisation (`AGENTS.md` C8):** Only juristic supplier identifiers (`ZA-CSD`, `ZA-CIPC`, legal entity names) and public organ-of-state metadata published in OCDS releases are ingested; individual bidder personal data is never collected.

---

## 3. Data Model & Idempotency (`reference.*`)

| Table | Business Key / Uniqueness | Purpose |
|---|---|---|
| `reference.procurement_process` | `ocid` (`UNIQUE`) | Contracting process metadata, matched SA `demarcation_code` (when buyer matches a catalogued municipality), OCDS status, ICT classification (`is_ict_related`, `ict_category`), published dates, `raw_release_sha256`, and `coverage_limitation_note`. |
| `reference.procurement_tender` | `(process_id, external_tender_id)` | Tender notices, published estimated values (`NUMERIC(20,2)` nullable), submission deadlines, briefing dates, and `documents_json`. |
| `reference.procurement_supplier` | `identifier_fingerprint` (`UNIQUE` SHA-256) | Deduplicated suppliers keyed deterministically by `SHA-256("ID:<scheme>:<id>")` when an official scheme/ID (`ZA-CSD` / `ZA-CIPC`) is present, or `SHA-256("NAME:<normalized_legal_name>")` otherwise. |
| `reference.procurement_award` | `(process_id, external_award_id)` | Published contract awards linked to `ProcurementProcess` and `Supplier`. |
| `reference.procurement_contract` | `(process_id, external_contract_id)` | Published signed contracts, period start/end dates, values, and `amendments_json`. |

---

## 4. ICT Category Classification

`classifyIctProcurement(title, description)` classifies South African municipal ICT tenders deterministically across 12 categories aligned with the M360 Technology Landscape (Sprint 5):

- `cybersecurity` (SOC, SIEM, firewall, endpoint detection, penetration testing)
- `erp` (ERP, mSCOA financial systems, SAP, Munsoft, Solar, SAMRAS)
- `billing` (municipal billing, revenue management, prepaid vending, meter reading software)
- `gis` (GIS, geospatial asset registers, ArcGIS, QGIS, cadastral mapping)
- `field_services` (work order dispatch, mobile workforce, fault dispatch)
- `crm` (CRM, call/contact centre software, citizen helpdesk portals)
- `asset_management` (IMQS, EAMS, CMMS, asset management systems)
- `fleet_management` (fleet management systems, vehicle tracking, telematics)
- `procurement` (e-Procurement, SCM systems, vendor portals)
- `cloud_infrastructure` (cloud hosting, data centres, DR/backup, virtualisation)
- `network_telecoms` (WAN, fibre optic, VoIP, network switches, Wi-Fi infrastructure)
- `general_ict` (software licences, Microsoft 365, end-user computing, IT support)

---

## 5. Connector Security & Observability

- **SSRF Allowlist Enforcement:** Every outbound HTTP call in `OcdsProcurementClient` passes `validateApprovedDataSourceUrl(url, ['ocds-api.etenders.gov.za'])` before issuing `fetch`, enforcing HTTPS-only and blocking private/loopback/metadata hosts.
- **Resilience:** 20 s per-request timeout (`AbortSignal.timeout`), bounded retries (`maxRetries = 3`) with exponential backoff, page size capped at `100`, max pages capped at `20` per sync job.
- **OpenTelemetry & Prometheus:** Spans `research.procurement.sync_ocds` and `ocds.fetch_releases_page` emit `m360_external_api_requests_total`, `m360_external_api_request_duration_ms`, and `m360_ingestion_records_imported_total`, and update `reference.data_source` health counters (`lastAttemptedImportAt`, `lastSuccessfulImportAt`, `consecutiveFailures`).
