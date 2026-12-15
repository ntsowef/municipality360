# Data Dictionary

**Version:** 0.3 (Phase 2 Sprint 2) · Scope: canonical (Silver) entities, assurance (Gold) entities and the public reference data needed in Phases 1–4. Module-specific entities for Phases 6–7 are added when those phases start.
Related: [DATABASE_DESIGN](DATABASE_DESIGN.md), [FINANCIAL_DATA_MODEL](FINANCIAL_DATA_MODEL.md), [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md). Classification: **P** public · **I** internal · **C** confidential · **PI** personal information (POPIA).

## 1. Common columns

| Column | Type | Description |
|---|---|---|
| `id` | uuid (v7) | Surrogate key |
| `municipality_id` | uuid | Owning tenant (municipality). On every tenant table; first column of composite keys; enforced by row-level security ([MULTI_TENANCY](MULTI_TENANCY.md)) |
| `version` | int | Optimistic concurrency token on mutable rows |
| `source_system_id` | uuid | FK to `source_system` |
| `source_record_ref` | text | Natural key in the source (e.g. work order number). Masked in UI if classified PI. |
| `source_version` | text | Source change marker (timestamp, version number or row hash) |
| `lineage_batch_id` | uuid | FK to `ingest_batch` |
| `is_synthetic` | boolean | True for demonstration data; UI shows a banner |
| `valid_from`, `valid_to` | date | Effective dating (configuration and slowly-changing reference data) |
| `created_at`, `updated_at` | timestamptz | UTC |

## 2. Public reference data (`m360_platform`, schema `reference`)

| Entity.field | Type | Class. | Description / source |
|---|---|---|---|
| `ref_municipality.demarcation_code` | text | P | MDB code, e.g. `NMA`. Source: MFA `municipalities.municipality.demarcation_code` |
| `ref_municipality.category` | text | P | `A` metro, `B` local, `C` district |
| `ref_municipality.miif_category` | text | P | Municipal Infrastructure Investment Framework category |
| `ref_municipality.population` | bigint | P | MFA `municipalities` measure `area` (column `population`) — see MFA-3 |
| `mfa_fact.cube` | text | P | Source cube, e.g. `incexp_v2` |
| `mfa_fact.financial_year_end` | int | P | Year in which the July–June financial year ends |
| `mfa_fact.period_length` | text | P | `month` / `year` |
| `mfa_fact.financial_period` | int | P | Month number in the financial year, or the year |
| `mfa_fact.amount_type` | text | P | `ORGB`, `ADJB`, `ACT`, `PAUD`, `AUDA`, `RAUD`, … ([MUNICIPAL_FINANCE_API §4.2](MUNICIPAL_FINANCE_API.md)) |
| `mfa_fact.item_code` | text | P | mSCOA-derived return-form item |
| `mfa_fact.function_code` | text | P | mSCOA function segment (where present) |
| `mfa_fact.return_form_structure` | text | P | `line_item` or `subtotal`; totals use `line_item` only |
| `mfa_fact.measure` | text | P | `amount` or ageing measure (`l30_amount` … `g1_amount`, `bad_amount`, `badi_amount`) |
| `mfa_fact.value` | numeric(18,2) | P | Rand, whole numbers in source; null preserved |
| `mfa_fact.is_comparative_restatement` | boolean | P | True for prior-year comparatives outside the cube's native range |
| `mfa_snapshot.source_last_updated` | text | P | Raw `last_updated` from `/model` |
| `research_indicator_value.value_basis` | text | P | Amount type actually used after precedence (`AUDA > RAUD > PAUD > ACT`) |
| `data_source.allowed_hosts` | text[] | I | SSRF destination hostname allowlist (DB CHECK non-empty) |
| `data_source.secret_ref` | text | I | Secret-manager / env key identifier only (DB CHECK rejects raw tokens/URLs) |
| `data_source.sync_schedule_cron` | varchar(60) | I | Optional 5-field cron schedule for automated incremental delta syncs |
| `dataset.is_blocked` | boolean | I | Permanent POPIA block flag (`officials` cube, AGENTS.md C8) |
| `dataset_version.schema_hash` | char(64) | P | Canonical SHA-256 of upstream `/model` metadata for drift detection |
| `ingestion_job.checkpoint_json` | jsonb | I | `{ completedSlices, lastPageBySlice, lastUpdatedAt }` for crash recovery |
| `rejected_record.status` | enum | I | Quarantine triage status: `open`, `dismissed`, `reprocessed` (with `triaged_by`, `triaged_at`, `triage_notes`) |
| `financial_period.period_label` | varchar(80) | P | Conformed SA municipal calendar label (e.g., `FY2022/23 Annual`, `FY2022/23 M12 (Jun 2023)`, `FY2022/23 Q4`) |
| `reference_views.v_*` | SQL views (9) | P | Cube-specific Silver analytical views with baked-in anti-double-counting rules ([FINANCIAL_DATA_MODEL §4](FINANCIAL_DATA_MODEL.md)) |

## 3. Canonical (Silver) entities — tenant DB

### 3.1 Property and account

| Field | Type | Class. | Description |
|---|---|---|---|
| `slv_property.erf_number` | text | I | Erf / stand reference |
| `slv_property.land_use` | text | I | Mapped land-use category |
| `slv_property.ward_id` | uuid | I | FK `geo_area` (kind = ward) |
| `slv_property.location` | geometry(Point,4326) | I | Centroid; no full address by default |
| `slv_account.account_status` | text | C | `active`, `closed`, `suspended`, `disconnected`, `unknown` (mapped) |
| `slv_account.customer_category` | text | C | `domestic`, `business`, `industrial`, `government`, `indigent`, … (mapped) |
| `slv_account.tariff_code` | text | C | Source tariff code, mapped to `tariffs` configuration |
| `slv_account.holder_token` | text | PI (pseudonymised) | HMAC of holder identifier, tenant key; only when a rule needs identity matching |

### 3.2 Metering and billing

| Field | Type | Class. | Description |
|---|---|---|---|
| `slv_meter.serial_token` | text | C | Meter serial (masked in UI) |
| `slv_meter.meter_type` | text | I | `conventional`, `prepaid`, `smart`, `bulk` |
| `slv_meter.service` | text | I | `water`, `electricity` |
| `slv_reading.read_date` | date | C | Reading date |
| `slv_reading.reading` | numeric(18,4) | C | Register value |
| `slv_reading.consumption` | numeric(18,4) | C | Derived or supplied consumption for the period |
| `slv_reading.unit` | text | I | `kl`, `kWh` |
| `slv_reading.reading_type` | text | C | `actual`, `estimate`, `customer`, `interim`, `final` (mapped) |
| `slv_reading.estimate_reason` | text | C | Mapped reason (no access, meter faulty, …) |
| `slv_bill.bill_period` | text | C | `YYYY-MM` billing period |
| `slv_bill_line.quantity` / `rate` / `amount` | numeric | C | Billed determinants |
| `slv_bill_line.mscoa_item_code` | text | I | Revenue item mapping |
| `slv_payment.amount` / `paid_on` / `channel` | numeric/date/text | C | Payment record |
| `slv_vend.amount` / `units` / `vended_at` | numeric/timestamptz | C | Prepaid vending transaction |

### 3.3 Service delivery

| Field | Type | Class. | Description |
|---|---|---|---|
| `slv_service_request.category` | text | I | Mapped service category (configuration `service_standards`) |
| `slv_service_request.logged_at` | timestamptz | I | When the request was logged |
| `slv_service_request.channel` | text | I | `call_centre`, `app`, `walk_in`, `email`, `social` |
| `slv_service_request.location` | geometry(Point) | I | Location (no caller details) |
| `slv_work_order.crm_reference` | text | I | Link to the originating request (may be missing — a finding) |
| `slv_work_order.status` | text | I | Canonical status (mapped) |
| `slv_work_order_status.at` | timestamptz | I | Status history; basis for stale and mismatch detection |
| `slv_work_order.completion_evidence` | jsonb | I | Refs to photos/sign-offs in the source system |

### 3.4 Assets

| Field | Type | Class. | Description |
|---|---|---|---|
| `slv_asset.asset_class` | text | I | Mapped class (pipe, pump station, substation, vehicle, …) |
| `slv_asset.condition_grade` | text | I | Condition per configured scale |
| `slv_asset.replacement_cost` | numeric(18,2) | I | From asset register |
| `slv_asset.criticality` | text | I | Configured criticality |

## 4. Assurance (Gold) entities

| Field | Type | Description |
|---|---|---|
| `gld_finding.rule_instance_version_id` | uuid | Exact rule configuration used |
| `gld_finding.subject_type` / `subject_id` | text / uuid | What the finding is about |
| `gld_finding.fingerprint` | text | Deterministic hash (rule + subject + period) for de-duplication across runs |
| `gld_finding.severity` | text | `low`, `medium`, `high`, `critical` |
| `gld_finding.estimated_exposure` | numeric(18,2) | **Indicative** financial exposure; never presented as recoverable |
| `gld_finding.exposure_basis` | text | Method and assumptions used |
| `gld_finding.confirmed_recoverable_amount` | numeric(18,2) | Set only in the `verifying` workflow state by a verifier |
| `gld_finding.evidence_refs` | jsonb | Silver row references |
| `exception_case.state` | text | Workflow state |
| `exception_case.due_at` | timestamptz | SLA due time for the current state |
| `exception_case.resolution_code` | text | Configured codes (e.g. `data_error`, `process_gap`, `confirmed_issue`, `no_issue`) |
| `gld_indicator_value.period` | text | Reporting period (`2026Q2`, `2026-03`, `FY2026`) |
| `gld_indicator_value.status` | text | `calculated` → `reviewed` → `verified` → `approved` (internal workflow; not external verification) |
| `indicator_version.methodology` | text | Human-readable method, sources and limitations |
| `indicator_input_ref` | — | Source records and their batch ids for each indicator value |

## 5. Code lists (canonical)

| List | Values |
|---|---|
| `service` | `water`, `sanitation`, `electricity`, `refuse`, `roads`, `stormwater`, `other` |
| `reading_type` | `actual`, `estimate`, `customer`, `interim`, `final`, `unknown` |
| `work_order_status` | `new`, `acknowledged`, `scheduled`, `in_progress`, `on_hold`, `completed`, `cancelled`, `closed` |
| `finding_severity` | `low`, `medium`, `high`, `critical` |
| `water_balance_component` | see [SRS §5.6](SRS.md) |
| `data_origin` | `public`, `municipal_authorised`, `synthetic` |
| `research_document_category` | `annual_report`, `idp`, `sdbip`, `budget`, `business_plan`, `audit_report`, `procurement_specification`, `mtsr_document`, `other` |
| `research_verification_status` | `unverified`, `verified`, `disputed` |
| `tech_landscape_category` | `erp`, `crm`, `gis`, `field_services`, `billing`, `asset_management`, `fleet_management`, `procurement`, `cybersecurity`, `cloud_infrastructure` |
| `tech_verification_status` | `confirmed`, `research_hypothesis`, `retired` |
| `opportunity_stage` | `identified`, `researching`, `validated`, `qualified`, `proposal_preparation`, `procurement_opportunity`, `won`, `lost`, `archived` |

### Phase 2 Sprint 5 Research Knowledge & Internal Opportunity Entities

| Table | Schema | Purpose & Classification |
|---|---|---|
| `research_document` | `reference` | Public municipal documents (Annual Reports, IDPs, SDBIPs, budgets, AGSA/MTSR PDFs) archived under Bronze S3 (`bronze/public/research-documents/...`) with SHA-256 checksums, page-segmented `extracted_pages_json`, mandatory OCR/untrusted-data `extraction_warning`, and manual `verification_status` (`is_synthetic` flagged). |
| `research_finding` | `reference` | Structured analytical findings (**indicators for human review only**, `AGENTS.md` C4) across 9 research domains with manual verification audit trail. |
| `evidence_reference` | `reference` | Page-referenced (`CHECK (page_number > 0)`) citations linking findings to `research_document`, `procurement_process`, financial facts, audit reports, or public URLs. |
| `technology_system` | `reference` | Canonical municipal ICT software/vendor catalogue across 10 `tech_landscape_category` classes. |
| `municipal_technology_investment` | `reference` | Documented municipal ICT investments explicitly distinguishing `confirmed` from `research_hypothesis` (`published_contract_value` `NULL` when undisclosed). |
| `business_opportunity` | `control` | **Confidential internal Splitz Smart Solutions** 9-stage commercial opportunity pipeline targeting a `control.module` product (`InternalOpportunity`-gated; never exposed to customer tenants). |
| `opportunity_assessment` | `control` | **Confidential internal Splitz** Go / Hold / No-Go commercial and risk assessments linked to `control.business_opportunity`. |

## 6. Glossary

| Term | Meaning |
|---|---|
| Bronze / Silver / Gold | Raw / canonical / derived data layers |
| Finding | A rule or reconciliation result about one subject; an indicator for review, not a conclusion |
| Exception case | A workflow item grouping one or more findings for investigation |
| Exposure | Estimated monetary effect of a finding, unverified |
| DMA | District Metered Area |
| NRW | Non-revenue water |
| mSCOA | Municipal Standard Chart of Accounts |
| MTSR | Metro Trading Services Reform (National Treasury programme; details pending verification, D-01) |
| PIAP | Performance Improvement Action Plan |
| SDBIP | Service Delivery and Budget Implementation Plan |
