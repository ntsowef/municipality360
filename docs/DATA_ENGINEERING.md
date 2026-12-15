# Data Engineering Architecture

**Version:** 0.3 (Phase 2 Sprint 2) · Decisions: [ADR-0004](adr/0004-medallion-data-layers.md), [ADR-0016](adr/0016-prisma-with-sql-repositories.md), [ADR-0017](adr/0017-bullmq-valkey-outbox.md), [ADR-0018](adr/0018-node-streams-data-processing.md), [ADR-0022](adr/0022-phase2-research-data-source-registry-and-ingestion.md)
Related: [INTEGRATION_SPECIFICATION](INTEGRATION_SPECIFICATION.md), [MUNICIPAL_FINANCE_API](MUNICIPAL_FINANCE_API.md), [FINANCIAL_DATA_MODEL](FINANCIAL_DATA_MODEL.md), [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md), [DATABASE_DESIGN](DATABASE_DESIGN.md)

## 1. Layers

```mermaid
flowchart LR
  SRC["Sources: public APIs, extracts, webhooks, SFTP"] --> B["BRONZE<br/>S3, immutable raw payloads<br/>+ manifest rows (SHA-256, bytes, count)"]
  B --> S["SILVER<br/>validated canonical tables<br/>lineage_batch_id, source_record_ref"]
  S --> G["GOLD<br/>findings, reconciliations, indicators,<br/>exposure estimates, risk scores, marts"]
  G --> OUT["GraphQL · exports · Power BI views"]
  Q["Quarantine (rejected rows + reasons)"] -.-> S
  DQ["Data quality results"] -.-> S
  CFG["Configuration (contracts, mappings, rules) as of business date"] -.-> S & G
```

| Layer | Storage | Rules |
|---|---|---|
| **Bronze** | `s3://bronze/{tenant}/{source}/{dataset}/{yyyy}/{mm}/{dd}/{batch}/part-NNNNN.{ext}.gz` + `ingest_batch` / `raw_object` rows | Written once, never modified (object lock where available). SHA-256 per object. Retention per dataset. Public data uses tenant `public` |
| **Silver** | Tenant DB `slv_*` tables; public data in `reference.*` | Typed, validated, deduplicated; every row has `source_system_id`, `source_record_ref`, `lineage_batch_id`, `is_synthetic`, effective dating where the source has history |
| **Gold** | Tenant DB `gld_*` tables and materialised views | Every row references `rule_version_id` or `calculation_version_id` and its Silver inputs; recomputable from Silver |

## 2. Ingestion pipeline (per batch)

```mermaid
sequenceDiagram
  participant SCH as scheduler / webhook / upload
  participant ING as worker: ingest
  participant S3 as Object storage
  participant DB as Tenant DB
  participant TR as worker: transform
  SCH->>DB: outbox: connector.run_requested (idempotency key)
  DB-->>ING: relay → job
  ING->>DB: create/find ingest_batch by idempotency key (duplicate → stop)
  ING->>ING: adapter.extract() as async iterable (paged / streamed)
  ING->>S3: stream gzip parts (bounded buffers) + SHA-256
  ING->>DB: raw_object rows; batch = landed; outbox: ingest.batch_landed
  DB-->>TR: relay → job
  TR->>S3: stream parts back
  TR->>TR: parse (csv-parse / ExcelJS / JSON / XML) → Zod contract validation in chunks of 5 000
  TR->>DB: COPY valid rows → staging; COPY rejects → quarantine
  TR->>DB: set-based merge staging → slv_* (ON CONFLICT on natural key + source version)
  TR->>DB: control totals + DQ results; batch = loaded; outbox: canonical.batch_loaded
```

**Bounded memory:** every stage is a Node.js stream with back-pressure. Memory is proportional to chunk size, never file size. The default chunk is 5 000 rows, with a 64 MB high-water mark per stage. A 2 GB CSV is processed with the same footprint as a 2 MB one.

**Idempotency:** `idempotency_key = sha256(connector_id, dataset, window_start, window_end, source_object_sha256)`. Re-running an extraction returns the existing batch. Silver merges are keyed by `(municipality_id, source_system_id, source_record_ref, source_version)`.

**Recoverability:** a batch is a state machine (`requested → landed → loading → loaded | failed`). A crashed transform resumes from Bronze. No source re-extraction is needed. For public data ingestion jobs (`reference.ingestion_job`), slice/page checkpoints (`checkpoint_json`) are persisted after every completed page and slice so mid-batch crashes resume cleanly via `retryResearchImportJob` without re-fetching completed slices or inserting duplicates.

**Incremental delta sync & MD5 bulk archives (Phase 2 Sprint 2):** `DataSourceSchedulerService` schedules repeatable BullMQ jobs (`upsertJobScheduler`, `Africa/Johannesburg`) for sources configured with `auto_incremental_sync = true` and a valid 5-field `sync_schedule_cron`. `DataSourceSyncService.runIncrementalDeltaSync` compares upstream cube `/model` hashes against stored `DatasetVersion`s and enqueues bounded metro slices only when upstream metadata changed. `streamBulkCsvArchive` streams official National Treasury MD5-checksummed bulk archives (`munimoney-media.openup.org.za`) in a single pass through `crypto.createHash('md5')` + `csv-parse`, filtering strictly to target municipalities and FY2020+ and failing loudly on checksum mismatch (`Md5ChecksumMismatchError`). Malformed rows are quarantined in `reference.rejected_record` (`status = open | dismissed | reprocessed`) with operator triage auditability.

## 3. Silver: validation and canonicalisation

| Step | Implementation |
|---|---|
| Schema validation | Dataset contract (configuration) compiled to a Zod schema; unknown columns → schema-drift warning; missing required → batch fails |
| Type coercion | Explicit per field: decimals via `decimal.js` (no floats), dates via Luxon with the declared source zone, enums via mapping tables |
| Code mapping | Configuration mapping tables (e.g. FSM `COMP` → `completed`); unmapped → quarantine `unmapped_code` |
| PII handling | Contract-declared PII fields are tokenised (HMAC with tenant key) or dropped before Silver |
| Duplicate detection | Within batch (natural key) and against Silver (source version); duplicates counted, not silently dropped |
| Geometry | Coordinates validated to South African bounds where declared; `ST_MakeValid` rejected (invalid geometry → quarantine) |
| Control totals | Record counts, amount sums and hash totals compared across source manifest, Bronze and Silver; mismatch → integration exception |

## 4. Gold: calculation

- **Set-based SQL** for rule templates, reconciliations, indicators and aggregates, executed inside tenant-scoped transactions (`withTenant`).
- **Configuration as of business date:** each run resolves rule, tariff and indicator versions effective for the data period and stores their ids and body hashes.
- **Exposure vs recovery:** calculations write `estimated_exposure` with `exposure_basis` only. `confirmed_recoverable_amount` is set solely by the verification workflow (AGENTS.md C5).
- **Recomputation:** Gold for a window can be deleted and recomputed from Silver deterministically. Results carry `run_id` so superseded runs are traceable.
- **Materialised views** for dashboards refresh `CONCURRENTLY` after `canonical.batch_loaded` or on schedule. Their `refreshed_at` is shown in the UI.

## 5. Queue catalogue (BullMQ on Valkey)

| Queue | Job types (examples) | Default concurrency per worker | Attempts / back-off | Notes |
|---|---|---|---|---|
| `platform` | `platform.heartbeat` | 4 | 3 / exponential | **Implemented** (end-to-end test) |
| `ingest` | `connector.run`, `public.mfa.extract_cube` | 4 | 5 / exponential with jitter, max 30 min | Network-bound; politeness limiter per source |
| `transform` | `batch.load`, `batch.reprocess` | 2 | 3 | Memory-bound; one batch per worker thread |
| `recon` | `recon.run` | 2 | 3 | CPU and DB; worker threads for fuzzy matching |
| `rules` | `rule.evaluate`, `rule.dry_run` | 2 | 3 | Set-based SQL |
| `notify` | `notification.send`, `digest.build` | 8 | 5 | SMTP rate-limited |
| `reports` | `export.build`, `report.render` | 2 | 3 | PDF/XLSX rendering; streams to S3 |
| `analytics` | `mv.refresh`, `indicator.compute` | 1 | 3 | One refresh per view at a time (job id = view name) |
| `archive` | `partition.archive`, `retention.apply` | 1 | 3 | Off-peak schedule |

Every job uses the envelope in `packages/shared-types` (`idempotencyKey` = `jobId`, `correlationId`, `tenantId`, `requestedAt`, `payload`). Invalid envelope → `UnrecoverableError`. Replay of failed jobs is an audited action in M360 Connect.

## 6. Public data pipeline (first pipeline, Phase 2)

National Treasury Municipal Finance API → Bronze (every page, gzip JSON) → `reference.mfa_fact` (long format) → Research indicators. The mandatory rules in [MUNICIPAL_FINANCE_API §6](MUNICIPAL_FINANCE_API.md) apply: line items vs subtotals (no double counting), non-aggregatable dimensions, value precedence (AUDA > PAUD > ACT for actuals), supersession of amended submissions, 10 000-row page cap, and model-change detection. Every displayed value shows source URL, financial year, amount type and import date, and is labelled periodic published data (AGENTS.md C6).

## 7. Analytical options and thresholds

| Need | Default | Consider instead (benchmark first) |
|---|---|---|
| Joins and aggregates over ≤ 100 M rows | PostgreSQL with partitions, BRIN, materialised views | — |
| Archived Bronze/Silver scans | Parquet in S3 queried by DuckDB in a worker | When ad hoc historic analysis is required |
| CPT-scale interval data (≥ 100 M reads/day) | Partitioned PostgreSQL + aggregation at ingest | TimescaleDB, or DuckDB/Arrow over Parquet, with an ADR |
| In-process columnar transforms | Streams + SQL | Apache Arrow when a profiled transform is CPU-bound in JS |

## 8. Performance targets (to be measured, not guaranteed)

| Target (brief §27) | Test |
|---|---|
| 100 000 records per import batch within bounded memory | Synthetic CSV and XLSX of 100 k rows; RSS ceiling asserted |
| 1 000 000 canonical records | Synthetic generator; rule set and dashboards p95 under targets |
| 100 concurrent dashboard users | k6 against the demo profile |
| Independent worker scaling | Scale `transform` without touching `api`; throughput scales near-linearly to the DB limit |
| Recoverable, idempotent processing | Kill a worker mid-batch; re-run; assert no duplicate Silver or Gold rows |

Results are recorded in [TEST_PLAN §6](TEST_PLAN.md). No capacity is promised to a municipality before these are measured.

## 9. Retention and controlled deletion

Per-dataset retention in configuration. Expired Silver partitions are archived to Parquet and dropped. Bronze objects expire by lifecycle policy after the retention date. Deletion runs as audited `archive` jobs. Tenant offboarding follows [MULTI_TENANCY §10](MULTI_TENANCY.md).
