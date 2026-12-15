# Integration Specification

**Version:** 0.2 (Phase 0, TypeScript) · Package: `packages/integration-sdk` (Phase 3) · Related: [ARCHITECTURE §8–10](ARCHITECTURE.md), [DATA_ENGINEERING](DATA_ENGINEERING.md), [MUNICIPAL_FINANCE_API](MUNICIPAL_FINANCE_API.md), [SECURITY](SECURITY.md)

## 1. Strategy

1. **Complement, don't replace.** M360 reads from systems of record. It does not become a system of record for billing, work orders or finance.
2. **Least-intrusive path first:** scheduled file extracts (SFTP/CSV/XLSX) → read-only reporting views or replicas → vendor APIs → middleware/event streams. Many municipalities can produce extracts long before an API can be approved.
3. **Read-only by default** (ADR-0009). No write-back in initial deployments.
4. **Verified documentation and written authorisation before any connector to a municipal system.** We do not assume access to SAP, billing or CRM APIs, and we never invent endpoints or credentials. Each connector has an *Integration Authorisation Record* (§9).
6. **Simulated adapters first.** Until a municipality authorises and documents an interface, every municipal connector runs as a *simulated adapter*: it produces payloads in the documented-or-assumed source shape from the synthetic generator, so the pipeline, contracts and mappings are exercised end to end. Simulated connectors carry `status = simulated` and their data `is_synthetic = true`.
5. **Every byte is traceable:** raw payload in Bronze, lineage to Silver and Gold.

## 2. Connector framework

A connector = **adapter** (transport, generic code) + **dataset contract** (schema, configuration) + **mapping** (to canonical, configuration) + **schedule** + **credentials reference**.

```mermaid
sequenceDiagram
  participant S as Scheduler / webhook
  participant I as worker: ingest (BullMQ)
  participant O as Object storage (Bronze)
  participant D as Tenant DB
  participant T as worker: transform (BullMQ)
  S->>D: outbox: connector.run_requested [idempotency key]
  D-->>I: outbox-relay → job (jobId = idempotency key)
  I->>D: create CONNECTOR_RUN, INGEST_BATCH (or return existing for same key)
  I->>I: adapter.extract() → AsyncIterable of chunks (paged / streamed, back-pressure)
  I->>O: stream gzip parts (SHA-256 per object)
  I->>D: RAW_OBJECT manifest rows, batch = landed, outbox: ingest.batch_landed
  D-->>T: outbox-relay → job
  T->>O: stream raw objects
  T->>T: Node streams: parse → Zod contract validation → map → dedupe (chunks of 5 000)
  T->>D: COPY to staging, merge Silver, quarantine rejects, DQ results
  T->>D: outbox: canonical.batch_loaded
```

### 2.1 Adapter interface (TypeScript, `packages/integration-sdk`)

```ts
export interface SourceAdapter<TConfig> {
  readonly adapterType: string;                     // "rest", "sftp_file", "webhook", "simulated", ...
  readonly configSchema: z.ZodType<TConfig>;        // validated before use; secrets are references only
  check(ctx: ConnectorContext<TConfig>): Promise<HealthResult>;
  discover?(ctx: ConnectorContext<TConfig>): Promise<SchemaSnapshot>;
  extract(ctx: ConnectorContext<TConfig>, window: ExtractWindow): AsyncIterable<RawChunk>; // streamed, back-pressured
  acknowledge?(ctx: ConnectorContext<TConfig>, chunk: RawChunk): Promise<void>;          // e.g. move SFTP file to /processed
}

export interface ConnectorContext<TConfig> {
  tenantId: string; connectorId: string; correlationId: string;
  config: TConfig;
  secrets: SecretResolver;                         // resolves secret_ref at call time; never logged
  http: ResilientHttpClient;                       // timeouts, retries with jitter, circuit breaker, allow-listed hosts
  signal: AbortSignal;                             // cancelled on shutdown or timeout
}
```

Adapters are pure integration code. They do not write to the database. The ingest processor owns batches, Bronze writes and idempotency, so every adapter gets those guarantees for free. Each adapter ships with a **simulated twin** fed by the synthetic generator.

### 2.2 Adapters

| Adapter | Transport / format | Notes | Phase |
|---|---|---|---|
| `rest` | HTTPS JSON/XML, OAuth2 client credentials / API key / mTLS (Node `fetch`/undici) | Pagination strategies (page, cursor, offset, link header), rate limiting, conditional requests (ETag) | 2 |
| `graphql` | HTTPS GraphQL with persisted or allow-listed queries | Cursor pagination, cost-aware page sizes | 3+ |
| `public_mfa` | Specialisation of `rest` for the Municipal Finance API | Model change detection, 10 000-row pages | 2 |
| `file_drop` | SFTP pull (key auth, `ssh2-sftp-client`), or upload via pre-signed S3 URL | CSV (`csv-parse`, encoding detection, delimiter config), XLSX (ExcelJS streaming reader, sheet/range config), JSON (streaming), XML (hardened parser, entities disabled), fixed width; manifest/trailer record checks | 3 |
| `webhook` | HTTPS POST to `/api/v1/connect/hooks/{connector}` | HMAC signature, timestamp tolerance, replay protection, 2xx only after Bronze write | 3 |
| `soap` | SOAP 1.1/1.2 (WSDL-driven TypeScript client) | Only where the vendor offers nothing else | 4+ |
| `db_readonly` | Read-only DB views/replicas via an approved gateway | Never against production OLTP without DBA approval; query windows | 4 |
| `erp_middleware` | Vendor-approved middleware (e.g. SAP Integration Suite / PI-PO, or the municipality's ESB), consuming published interfaces | Only with interface specifications from the municipality and vendor | 4+ |
| `gis` | OGC WFS/WMS, ArcGIS REST Feature Service, GeoPackage/Shapefile upload | Geometry validation, CRS transformation | 3 |
| `metering` | Head-end/MDM exports (CSV/XML), prepaid vending exports | Interval data goes to telemetry tables | 6 |
| `field_service` | FSM vendor API or extract | Status history required for stale detection | 4 |
| `telematics` | Vendor REST/webhooks | GPS points, trips, fuel | 7 |
| `iot` | MQTT gateway (municipal or vendor broker) → `ingest` queue via an MQTT.js subscriber | Read-only subscription; introduced only with Water/Energy telemetry (ADR-0018) | 6 |

## 3. Dataset contracts

Each dataset has a versioned contract in configuration:

```yaml
dataset: field_service.work_orders
contract_version: 2
format: csv
encoding: utf-8
primary_key: [work_order_no]
expected_frequency: PT1H
expected_volume: {min: 50, max: 20000}         # per run, used for anomaly alerts
fields:
  - {name: work_order_no, type: string, required: true}
  - {name: crm_reference, type: string, required: false}
  - {name: status, type: string, required: true, mapping: mapping.fsm.status_codes}
  - {name: created_at, type: datetime, tz: Africa/Johannesburg, required: true}
  - {name: completed_at, type: datetime, tz: Africa/Johannesburg}
  - {name: latitude, type: decimal, range: [-35, -22]}
  - {name: longitude, type: decimal, range: [16, 33]}
pii_fields: []                                   # declared PII is hashed/masked per policy
```

Schema validation uses the contract. Unknown columns produce a **schema-drift warning**; missing required columns fail the batch.

## 4. Reliability controls

| Control | Implementation |
|---|---|
| Idempotency | `idempotency_key = hash(connector_id, dataset, window_start, window_end, source_file_sha256)`. A repeat returns the existing batch. Silver upserts by `(source_system_id, source_record_ref, source_version)`. |
| Retries | BullMQ exponential back-off with jitter; max attempts per adapter; no retry on 4xx except 408/429 (`UnrecoverableError`) |
| Circuit breaker | Per connector (state in Valkey): open after N consecutive failures, half-open probe after a cool-down; health = `failing` while open |
| Dead letters | Jobs that exhaust retries stay in the BullMQ failed set; failed records go to quarantine. Both are listed in M360 Connect with error, payload reference and an audited replay action (role `integration_operator`) |
| Reconciliation | Control totals: record counts, hash totals, sum of amounts, trailer records; compared between source manifest, Bronze and Silver |
| Late and out-of-order data | Event time vs. processing time kept; late records reprocess affected Gold windows |
| Back-fill | Window-based re-extraction; idempotent; throttled |
| Lineage | `lineage_batch_id` + `source_record_ref` on every Silver row; Gold stores input references |

## 5. Connector health

Health states: `healthy`, `late` (no data within `expected_frequency × tolerance`), `degraded` (errors or rejects above threshold), `failing` (circuit open), `disabled`.

Metrics exported per connector: last success time, rows in/out/rejected, duration, error rate, freshness lag, schema-drift flag. Health changes raise notifications and, for M360 Connect customers, **integration exceptions** handled in the same exception workflow as business findings (e.g. "CRM→FSM acknowledgements missing for 3 hours").

## 6. Canonical model mapping

Mappings are configuration (`mappings` domain): field mapping, code translation tables (e.g. FSM status `COMP`/`CLSD` → canonical `completed`), unit conversions, time-zone handling, and mSCOA item mapping. Unmapped codes are quarantined with reason `unmapped_code` and listed for the data steward.

## 7. Public data integration

The first pipeline is the National Treasury Municipal Finance API; details and mandatory rules are in [MUNICIPAL_FINANCE_API](MUNICIPAL_FINANCE_API.md). Further public sources (to be verified for licence and access before use): Municipal Demarcation Board boundaries, Stats SA municipal profiles and census tables, Department of Water and Sanitation Blue/Green/No Drop reports, Auditor-General MFMA reports (PDF; reference only).

## 8. Security of integrations

- Credentials only in the secrets manager; connectors hold a `secret_ref`.
- Outbound connections from a fixed egress IP for municipal allow-lists; inbound webhooks via the WAF with signature checks.
- SFTP: key-based, per-tenant chrooted accounts, files scanned and checksummed, moved after processing.
- Private-cloud deployments: connectors run inside the municipal network; no inbound internet path required.
- Payloads are classified at the dataset contract level; PII fields are tokenised before Silver.

## 9. Integration Authorisation Record (required before building a municipal connector)

| Field | Content |
|---|---|
| Source system and owner | System name, vendor, business owner, technical owner |
| Legal basis | Contract/SLA clause, POPIA purpose, data-sharing agreement reference |
| Documentation | Interface specification version, verified by whom and when |
| Access mode | Extract / read-only view / API / middleware; read-only confirmed |
| Data scope | Datasets, fields, PII fields and their treatment |
| Environments | Test endpoint available? Production access window? |
| Approvals | Municipal ICT, data owner, information officer (POPIA), Splitz architect |

## 10. Initial connector backlog by scenario

| Scenario | Datasets needed | Likely first transport |
|---|---|---|
| Stale/duplicate work orders (JHB hypothesis) | CRM service requests; FSM work orders with status history | CSV extracts, then API |
| Prolonged estimated readings (EKU, MAN hypotheses) | Meter readings with reading type; bills; accounts; tariffs | Monthly billing-cycle extracts |
| System availability and missing transactions (TSH) | Interface logs, transaction counts per interface, incident tickets | Log exports, monitoring API |
| Infrastructure maintenance and capital exceptions (BUF) | Asset register, maintenance work orders, capital project schedule and spend | XLSX, ERP report extracts |
| Water balance (NMA) | Bulk meter readings, billed metered/unmetered consumption, DMA definitions, leak repairs | CSV extracts + GIS |
| Smart meter validation (CPT) | AMI interval data, MDM exports, billing determinants | Bulk files (high volume) |
| Water tanker operations (ETH) | Tanker trips (telematics), delivery logs, service points | Telematics API + CSV |

All scenarios are **hypotheses** to be validated with each municipality; demonstrations use synthetic data ([SYNTHETIC_DATA](SYNTHETIC_DATA.md)).
