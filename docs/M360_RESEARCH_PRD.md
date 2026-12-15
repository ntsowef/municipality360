# M360 Research & Municipal Intelligence — Product Requirements Document & Phase 2 Implementation Checklist

**Version:** 1.0 (Phase 2 COMPLETE — Sprints 1–6 verified) · **Date:** 2026-12-14 · **Owner:** Splitz Smart Solutions  
**Related:** [PRD](PRD.md), [PROJECT_CONTEXT](PROJECT_CONTEXT.md), [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md), [TREASURY_INTEGRATION](TREASURY_INTEGRATION.md), [FINANCIAL_DATA_MODEL](FINANCIAL_DATA_MODEL.md), [FINANCIAL_INDICATORS](FINANCIAL_INDICATORS.md), [PROCUREMENT_INTELLIGENCE](PROCUREMENT_INTELLIGENCE.md), [RESEARCH_METHODOLOGY](RESEARCH_METHODOLOGY.md), [ADR-0022](adr/0022-phase2-research-data-source-registry-and-ingestion.md)

> **Non-endorsement & periodic data notice (AGENTS.md C6, C10):** M360 Research ingests publicly published South African municipal data. All public financial indicators are periodic reported figures — never real-time operational data. Municipal360 is not endorsed or certified by National Treasury, the Auditor-General of South Africa (AGSA), or any other government body.

---

## 1. Product Purpose & Licensing

**M360 Research** (`module_code = 'research'`) is an independently licensed product operating on the Phase 1 Municipal360 Core Platform. It turns publicly available South African municipal financial, audit, demographic, procurement, and institutional datasets into evidence-backed research profiles, peer comparisons, and (for explicitly authorised internal Splitz Smart Solutions staff only) commercial opportunity assessments.

### Product Entitlements & Access Separation

| Capability | Module / Feature Gate | Allowed Roles | Data Scope |
|---|---|---|---|
| Public Data Source Registry & Ingestion Controls (mutations) | Platform Control Plane (`PublicPipeline`) | `platform_admin` (control plane) | Shared `reference.*` |
| Data Sources, Datasets, Versions, Import Jobs & DQ Inspection (read) | `research` (when tenant-scoped) / `PublicPipeline` | `platform_admin`, `tenant_admin`, `analyst`, `auditor`, `integration_operator`, `research_viewer` | Shared `reference.*` |
| Municipal Profiles, Financial Intelligence, Validation Reports | `research` + `research.finance_benchmarks` | `tenant_admin`, `analyst`, `auditor`, `integration_operator`, `research_viewer` | Shared `reference.*` |
| Peer Comparisons & Attributed CSV/XLSX Exports | `research` + `research.peer_comparisons` | Read: Research roles; Export: `tenant_admin`, `analyst`, `auditor`, `research_viewer` | Exports stored per-tenant (`tenant.export_job`, S3 `tenants/<tenantId>/exports/...`) |
| Internal Business Opportunity Management (Sprint 5) | Control Plane (`InternalOpportunity`) | `platform_admin`, `internal_bd` ONLY (all 5 customer roles `FORBIDDEN`) | Strictly segregated in `control.business_opportunity` & `control.opportunity_assessment` |

---

## 2. Target Municipalities

Phase 2 starts with the **eight South African metropolitan municipalities** reusing the MDB demarcation codes established in Phase 1 (`BUF`, `CPT`, `EKU`, `ETH`, `JHB`, `MAN`, `NMA`, `TSH`), while already storing all **292 municipal records** (257 active municipalities + 35 historical/disestablished pre-2016 codes flagged `is_disestablished = true` from National Treasury's 42 `demarcation_changes` records) so scaling beyond the 8 metros requires zero schema redesign.

---

## 3. Fourteen Business Modules Scope

1. **Municipal Research Profiles** — Municipality summary, MIIF peer group, AGSA audit opinions, key indicators, provenance notices. *(Core foundation live; extended in Sprints 3–5.)*
2. **Data Source Registry** — Configurable public source catalogue with SSRF host allowlists, secret-reference-only auth, health & freshness tracking. *(Complete in Sprint 1.)*
3. **Dataset Management** — Discovered cubes/datasets, schema versions (v1/v2), discovered financial periods, schema drift detection, POPIA block flags (`officials`). *(Complete in Sprint 1.)*
4. **Data Ingestion** — Resilient Treasury connector (paginated JSON + streaming `bulk_csv` via `csv-parse`), checkpointed/cancellable/retriable `IngestionJob`s, immutable Bronze gzip storage, PostgreSQL `COPY`, `RejectedRecord` quarantine. *(Complete in Sprint 1; scheduled/incremental expansion in Sprint 2.)*
5. **Financial Intelligence** — Budget vs actual, revenue/expenditure analysis, cash flow, financial position, aged debtors/creditors, UIFW, grants. *(Foundation live; dedicated analytical views & materialized views in Sprints 2–3.)*
6. **Infrastructure Expenditure Intelligence** — Capital expenditure (`NEW`/`RENEWAL`/`UPGRADING` excluding `DEPRECIATION`/`REPAIR_MNT`), Repairs & Maintenance as % of PPE & Investment Property, grant utilisation. *(Foundation live; deep views in Sprint 3.)*
7. **Municipal Benchmarking** — Multi-municipality & multi-year peer comparisons, Stats SA per-capita / per-household denominators, boundary-change flags, no unsupported composite scores. *(MIIF comparison live; demographic denominators & MapLibre views in Sprint 4.)*
8. **Procurement Intelligence** — Officially documented OCDS / eTender procurement processes, tender notices, awards, contracts, amendments, ICT classification, coverage limitations. *(Sprint 4 — subject to live connectivity verification.)*
9. **Supplier Intelligence** — Suppliers, award concentrations, cross-municipality visibility from public awards only (never inferring undisclosed values). *(Sprint 4.)*
10. **Research Document Management** — Reuses `@m360/storage` (`bronze/public/research-documents/...`) for annual reports, IDPs, SDBIPs, budgets, AGSA reports, procurement specs, and MTSR docs; pure-Node safe text extraction (PDF `/FlateDecode` & operators, OOXML `.docx`/`.xlsx`, plain text) with page citations, manual verification workflow, and prompt-injection/OCR warnings. *(Complete in Sprint 5.)*
11. **Municipal Technology Landscape** — Structured register of publicly documented ERP, CRM, GIS, field services, billing, asset, fleet, procurement, cybersecurity, and cloud investments distinguishing `confirmed` investments from `research_hypothesis` leads. *(Complete in Sprint 5.)*
12. **Research Findings** — Structured analyst findings (indicators for review, `AGENTS.md` C4) linked to page-referenced `EvidenceReference` records (documents, financial facts, procurement notices, audit reports, public URLs) with manual verification. *(Complete in Sprint 5.)*
13. **Business Opportunity Management** — Internal Splitz Smart Solutions workspace (`Identified → Researching → Validated → Qualified → Proposal Preparation → Procurement Opportunity → Won / Lost / Archived`) with Go/Hold/No-Go commercial assessments, strictly isolated in `control.*` and gated by CASL `InternalOpportunity` (`platform_admin` + `internal_bd` only). *(Complete in Sprint 5.)*
14. **Research Reporting** — Multi-section Municipal Intelligence Executive Dossier (7-sheet XLSX / sectioned CSV) plus 5 targeted analytical packs with OWASP formula-injection escaping, SAST timestamps, and mandatory attribution/non-endorsement provenance. *(Complete in Sprint 6.)*

---

## 4. Phase 2 Implementation Checklist (6-Sprint Plan)

### Sprint 1 — Data Source Registry, Dataset Metadata, Treasury Connector & Initial Import (**COMPLETE — Awaiting Sprint 2 Approval**)
- [x] Verify Phase 1 platform baseline (86 baseline unit + 67 integration + 1 Playwright WCAG 2.2 AA green).
- [x] Inspect official National Treasury Municipal Finance API `/docs` & live `/api/cubes` (21 cubes, `/aggregate` financial periods, `format=csv`, pre-built bulk download URLs, 5 anti-double-counting rules).
- [x] Add `reference.data_source`, `reference.dataset`, `reference.dataset_version`, `reference.ingestion_job`, `reference.rejected_record` with zero Prisma drift (`20261216100000_phase2_sprint1_data_source_registry`).
- [x] Enforce SSRF destination allowlist (`validateApprovedDataSourceUrl`) & secret-reference-only CHECK constraint (`data_source_secret_ref_no_inline_creds_chk`).
- [x] Seed 9 authorised South African public data sources with honest live verification status.
- [x] Install `csv-parse@7.0.3` (0 deps, supply-chain clean) and upgrade `MunicipalFinanceApiClient` with SSRF allowlist, financial period discovery, `streamFactsCsv` (`format=csv`), `startPage` checkpointing, and OpenTelemetry spans/metrics.
- [x] Implement `DataSourceSyncService` (`syncTreasuryCatalogue` marking `officials` POPIA-blocked; checkpointed, cancellable, retriable `runIngestionJob` supporting `paginated_json` & `bulk_csv` + `RejectedRecord` quarantine + Q1–Q9 validation).
- [x] Expose 12 new Sprint 1 GraphQL queries/mutations (`researchDataSources`, `researchDataSource`, `registerDataSource`, `updateDataSource`, `researchDatasets`, `researchDatasetVersions`, `syncDataSourceMetadata`, `startResearchImport`, `cancelResearchImportJob`, `retryResearchImportJob`, `researchImportJobs`, `researchRejectedRecords`) + expand blocking YAML authorisation matrix to **91 ops × 6 roles = 546 live checks**.
- [x] Add Control Tower `Data Sources & Imports` UI (`ResearchSourcesPanel`) + unit tests.
- [x] Demonstrate live bounded Sprint 1 metadata sync + `bulk_csv` import for `repmaint_v2` (8 metros × FY2023–FY2024) + prove idempotent re-run (0 duplicates) + pass all automated tests.
- [x] Publish Sprint 1 documentation (`M360_RESEARCH_PRD`, `DATA_SOURCE_REGISTRY`, `TREASURY_INTEGRATION`, `ADR-0022`) and stop for user approval before Sprint 2.

### Sprint 2 — Financial Data Models, Bronze/Silver Hardening, Scheduled Bulk Ingestion & Validation (**COMPLETE — Awaiting Sprint 3 Approval**)
- [x] Add conformed `reference.financial_period` dimension table (152 seeded SA municipal FY2020–FY2027 annual, monthly, quarterly, and audit-adjustment 13/14 periods) and 9 cube-specific Silver analytical views in `reference_views.*` (zero Prisma drift, verified exact to the Rand across all 8 metros on live data, strict NULL ≠ 0 preservation).
- [x] Add BullMQ repeatable/scheduled incremental delta syncs (`DataSourceSchedulerService`, `DataSourceSyncService.runIncrementalDeltaSync`) detecting changed `DatasetVersion`s and enqueueing only modified metro slices, plus mid-batch crash-recovery checkpoint integration tests proving zero re-fetches of completed slices and zero duplicates.
- [x] Add single-pass MD5-verified streaming bulk CSV archive ingestion (`discoverBulkDownloadArchives` + `streamBulkCsvArchive` + `runBulkArchiveImport`) for National Treasury `munimoney-media.openup.org.za` archives filtered strictly to target municipalities & FY2020+ (failing loudly on tampered MD5).
- [x] Add rejected-record triage workflow (`open → dismissed | reprocessed`), ingestion metrics, schedule config & `researchFinancialSummary` across GraphQL (97 ops × 6 roles = 582 live blocking matrix checks) and Control Tower UI (`ResearchSourcesPanel`).
- [x] Publish [docs/FINANCIAL_DATA_MODEL.md](FINANCIAL_DATA_MODEL.md) and update [docs/DATA_ENGINEERING.md](DATA_ENGINEERING.md) & [docs/DATA_DICTIONARY.md](DATA_DICTIONARY.md).

### Sprint 3 — Financial Indicators, Gold Analytical Views, GraphQL Analytics & Dashboards (**COMPLETE — Awaiting Sprint 4 Approval**)
- [x] Verify MFMA Circular 71 status (`AGENTS.md` C9): primary National Treasury PDF still pending retrieval; all 10 versioned indicators explicitly tagged `origin = 'm360'`, `isVerifiedRegulatory = false` with transparent Circular 71 difference disclosure in [FINANCIAL_INDICATORS.md](FINANCIAL_INDICATORS.md).
- [x] Add 4 Gold PostgreSQL materialized views in `reference_views` (`mv_gold_annual_financial_profile`, `mv_gold_revenue_expenditure_breakdown`, `mv_gold_capital_infrastructure`, `mv_gold_debt_ageing_latest`) with unique indexes for `REFRESH MATERIALIZED VIEW CONCURRENTLY`, zero Prisma 7 drift, narrow `SECURITY DEFINER` refresh RPC callable by unprivileged `m360_app`, and BullMQ `research.refresh_views` analytics job (`20261217000000_phase2_sprint3_gold_materialized_views`).
- [x] Expand versioned indicator suite from 8 → **10 indicators** (`research.capital_renewal_upgrading_share_pct` & `research.operating_surplus_margin_pct`), recomputed live across all 8 metros × FY2022–FY2024 (**231 live Gold indicator values**).
- [x] Add 4 new Sprint 3 GraphQL operations (`researchNationalOverview`, `researchRevenueExpenditureAnalysis`, `researchInfrastructureIntelligence`, `refreshResearchViews`), expanding the blocking authorisation matrix to **101 ops × 6 roles = 606 live checks**.
- [x] Expand Control Tower M360 Research with `ResearchFinancialIntelligencePanel` (National Research Overview, Revenue Analysis, Expenditure Analysis, Capital & Infrastructure, Maintenance Analysis) using Apache ECharts 6 & TanStack Table 8 + component tests.
- [x] Publish [docs/FINANCIAL_INDICATORS.md](FINANCIAL_INDICATORS.md).

### Sprint 4 — Municipal Benchmarking, MapLibre Spatial Views, Procurement & Supplier Intelligence (**COMPLETE — Awaiting Sprint 5 Approval**)
- [x] Seed verified Stats SA Census 2022 population denominators (`reference.demographic_metric`, cross-checked against live Treasury `municipalities.area` for all 8 metros; `households` kept `null` per `AGENTS.md` C9 until primary Stats SA household tables are retrieved) and WGS 84 civic centre coordinates on `reference.municipality`.
- [x] Add `Benchmark` persistence (`reference.research_benchmark`), exact `decimal.js` peer-group distributions (min, Q1, median, Q3, max, mean — no unsupported composite performance scores), per-capita & per-household (`NULL`-preserved) benchmarking, boundary/comparability warnings, and interactive **MapLibre GL JS (`maplibre-gl@6.21.0`)** spatial comparison map (`ResearchSpatialMap`).
- [x] Re-verify National Treasury OCDS API (`ocds-api.etenders.gov.za` timed out `UND_ERR_CONNECT_TIMEOUT` at 15 s); implement OCDS 1.1 connector (`OcdsProcurementClient` + `ProcurementSyncService` supporting both live OCDS API polling and authorised offline release-package ingestion), `ProcurementProcess`, `Tender`, `Award`, `Contract`, `Supplier` models, 12-category ICT classifier, strict non-inference (`NULL` for undisclosed values/expiry dates), synthetic fixture separation (`is_synthetic = true`), coverage-limitation banners, 8 new GraphQL operations, and Control Tower Benchmarking & Procurement/Supplier UI.
- [x] Publish [docs/PROCUREMENT_INTELLIGENCE.md](PROCUREMENT_INTELLIGENCE.md).

### Sprint 5 — Research Documents, Findings/Evidence, Technology Landscape & Business Opportunities (**COMPLETE — Awaiting Sprint 6 Approval**)
- [x] Add `reference.research_document`, `reference.research_finding`, `reference.evidence_reference`, `reference.technology_system`, `reference.municipal_technology_investment`, and strictly control-plane isolated `control.business_opportunity` & `control.opportunity_assessment` (`20261217200000_phase2_sprint5_research_docs_tech_and_opportunities`, zero Prisma 7 drift, CHECK constraints, `m360_app` grants).
- [x] Reuse `@m360/storage` (`PublicBronzeStorage` under `bronze/public/research-documents/...`) with SHA-256 verification and pure-Node safe text extractor (`ResearchDocumentExtractorService` via BullMQ `research.document.extract`) supporting PDF `/FlateDecode`, OOXML `.docx`/`.xlsx`, and plain text with scanned-page `needsManualOcrReview` flagging, untrusted-instructions warnings, page-referenced citations, and manual human verification.
- [x] Implement CASL `'InternalOpportunity'` strictly for `platform_admin` and `internal_bd` (excluded from tenant `PERMISSION_CATALOGUE`; all 5 customer tenant roles verified `FORBIDDEN`), 9-stage validated commercial lifecycle (`ALLOWED_OPPORTUNITY_TRANSITIONS`), activity log, Go/Hold/No-Go assessments, 14 new GraphQL operations, and Control Tower `ResearchKnowledgePanel` & `ResearchOpportunitiesPanel`.
- [x] Publish [docs/RESEARCH_METHODOLOGY.md](RESEARCH_METHODOLOGY.md).

### Sprint 6 — Analytical Reporting, Performance Benchmarking, Security Review & Deployment Validation (**COMPLETE**)
- [x] Multi-section Municipal Intelligence Executive Dossier (`research_municipal_dossier`: 7-sheet XLSX via `write-excel-file` & sectioned CSV with OWASP formula-injection escaping and mandatory attribution/non-endorsement tab) + `research_benchmarks` & `research_procurement` export packs + Control Tower `Reports` builder (`ResearchReportsPanel`) & unit/integration tests.
- [x] `k6` 100-VU dashboard load suite (`tests/load/research-dashboards.k6.js`) & live Node.js performance/memory benchmark (`pnpm benchmark:research`) verified against 993,060 live Silver rows (**100-concurrent burst `p95 = 670.5 ms < 800 ms`**, **100k streaming CSV `71,948 rows/s` with Peak RSS `288.0 MB ≤ 512 MB`**, **7-sheet dossier `520.6 ms`**).
- [x] Provisioned 10-panel Grafana Phase 2 telemetry dashboard (`infrastructure/monitoring/grafana/dashboards/m360-research-observability.json`) + `m360_data_freshness_lag_seconds`, `m360_research_reports_generated_total`, and `m360_research_report_duration_ms` Prometheus metrics & `research.report.generate` OTel span.
- [x] Completed Phase 2 security review (0 high/critical `pnpm audit --prod`, 0 `.$queryRawUnsafe`/`$executeRawUnsafe` calls across 357 files, 972-check blocking YAML authorisation matrix, 46/46 forced-RLS tenant tables, Playwright WCAG 2.2 AA 0 violations) and updated `INFRASTRUCTURE.md`, `COST_MODEL.md`, `TEST_PLAN.md`, and `RISK_REGISTER.md`.

---

## 5. Phase 2 Acceptance Criteria Verification Matrix (Phase 2 §26 — 18 / 18 Verified)

| # | Acceptance Criterion | Verification Evidence | Status |
|---|---|---|---|
| 1 | M360 Research enabled through Phase 1 product entitlements | `@RequireModule('research')` + `@RequireFeature(...)` enforced in `ResearchResolver` & `ResearchKnowledgeService`; tested in `research.int-spec.ts` | ✔ |
| 2 | Eight metropolitan municipality profiles available | `BUF`, `CPT`, `EKU`, `ETH`, `JHB`, `MAN`, `NMA`, `TSH` (plus 257 active + 35 historical codes) seeded & live-verified | ✔ |
| 3 | Treasury datasets discovered and imported | `MunicipalFinanceApiClient` + `DataSourceSyncService` discovered 21 cubes (blocking `officials`), imported **993,060+ live Silver rows** across 8 metros | ✔ |
| 4 | Imported records retain source metadata | `sourceUrl`, `retrievedAt`, `sourcePublishedAt`, `amountType`, `financialYear`, `lineage_batch_id`, `isRealTime: false`, disclaimer on all responses | ✔ |
| 5 | Repeated imports do not create duplicate financial records | Deterministic supersession (`is_active`) & composite idempotency verified in `mfa-research.int-spec.ts` & `mfa-pipeline.int-spec.ts` | ✔ |
| 6 | Failed imports can be safely retried | `checkpoint_json` slice/page resume (`retryResearchImportJob`), mid-batch crash-recovery integration test proves 0 duplicate rows & 0 re-fetches | ✔ |
| 7 | Missing values distinguished from zero | Strict SQL `NULL` & GraphQL nullable `Decimal` preservation verified across 9 Silver views, 4 Gold MVs, benchmarks (`households = null`), and OCDS | ✔ |
| 8 | Financial indicators reconcile with official reference figures | R0.00 exact reconciliation against live National Treasury Municipal Money API on JHB FY2022/23; documented in `FINANCIAL_INDICATORS.md` | ✔ |
| 9 | Financial dashboards support multiple reporting periods | `ResearchFinancialIntelligencePanel` & `ResearchWorkspacePanel` support FY2020–FY2025 selection with Q6 v1/v2 separation | ✔ |
| 10 | Comparable municipalities can be benchmarked | `BenchmarkRepository` + `ResearchBenchmarkingPanel` + `ResearchSpatialMap` (MapLibre GL JS `6.21.0`); 66 live metro benchmarks, zero composite scores | ✔ |
| 11 | Available procurement records can be searched | `OcdsProcurementClient` + `ProcurementSyncService` + `ResearchProcurementPanel` (12 ICT categories, deadlines, coverage limitations, non-inference `NULL`s) | ✔ |
| 12 | Research findings retain supporting evidence | `ResearchFinding` + `EvidenceReference` (1-based `page_number > 0`, `documentId`/`procurementProcessId`/URL, `verifyResearchEvidence`, C4 notice) | ✔ |
| 13 | Technology landscape register is operational | `TechnologySystem` + `MunicipalTechnologyInvestment` across all 10 ICT categories explicitly separating `confirmed` vs `research_hypothesis` | ✔ |
| 14 | Internal business opportunities properly access-controlled | `control.business_opportunity` gated exclusively by CASL `'InternalOpportunity'` (`platform_admin` & `internal_bd` only; all 5 customer roles `FORBIDDEN` in 972-check matrix) | ✔ |
| 15 | Reports can be exported | Multi-sheet 7-tab Executive Dossier XLSX & sectioned CSV + 5 packs via `ResearchExportService`, `/api/v1/exports`, and Control Tower `Reports` panel | ✔ |
| 16 | Import telemetry is observable | OTel spans + Prometheus `/metrics` (`m360_external_api_*`, `m360_ingestion_*`, `m360_data_freshness_lag_seconds`, `m360_research_report_*`, `m360_worker_memory_rss_bytes`) + 10-panel Grafana dashboard | ✔ |
| 17 | Automated security and integration tests pass | Unit + PostGIS/Valkey integration suites + 972-check blocking matrix + 46/46 forced RLS + 0 high/critical audit CVEs + 0 unsafe SQL calls + WCAG 2.2 AA | ✔ |
| 18 | Infrastructure costs and limitations are documented | Revised Phase 2 sizing, measured benchmarks (`p95 = 670.5 ms`, `288 MB` RSS), ZAR monthly/annual costs, storage growth, and risks documented in `INFRASTRUCTURE.md`, `COST_MODEL.md`, `RISK_REGISTER.md` | ✔ |
