# Database Design (Prisma + PostgreSQL/PostGIS)

**Version:** 0.2 (Phase 0) · Decisions: [ADR-0002](adr/0002-postgresql-postgis.md), [ADR-0015](adr/0015-tenancy-rls-and-placement.md), [ADR-0016](adr/0016-prisma-with-sql-repositories.md)
Related: [MULTI_TENANCY](MULTI_TENANCY.md), [DATA_DICTIONARY](DATA_DICTIONARY.md), [DATA_ENGINEERING](DATA_ENGINEERING.md), [MUNICIPAL_CONFIGURATION](MUNICIPAL_CONFIGURATION.md)

## 1. Databases and schemas

| Database | PostgreSQL schemas | Contents | Personal information | Prisma schema |
|---|---|---|---|---|
| `m360_platform` | `control`, `reference` | Tenants, placements, licences, module catalogue, platform operators; public reference data (municipalities, Municipal Finance data, boundaries) | Platform staff accounts only | `packages/database/prisma/schema.prisma` (exists: `reference.municipality`) |
| `m360_tenant_pool` / `m360_tenant_<code>` | `tenant` | All tenant operational data: configuration, Bronze manifests, Silver, Gold, exceptions, audit, outbox | Yes, minimised (§8) | `packages/database/prisma/tenant/schema.prisma` (Sprint 1) |

Two Prisma schemas generate two clients (`PlatformClient`, `TenantClient`), so tenant code cannot accidentally query platform tables and vice versa.

## 2. Conventions

| Topic | Rule |
|---|---|
| Naming | Prisma models in PascalCase, fields in camelCase, mapped with `@map`/`@@map` to snake_case tables and columns |
| Identifiers | `id UUID` generated as UUIDv7 (`@default(uuid(7))`, time-ordered, index-friendly). High-volume fact tables (readings, telemetry, Municipal Finance facts) use `BIGINT GENERATED ALWAYS AS IDENTITY` plus a natural-key unique index |
| Tenant ownership | Every tenant table has `municipality_id UUID NOT NULL`, the first column of every composite index, and forced RLS ([MULTI_TENANCY §5](MULTI_TENANCY.md)) |
| Foreign keys | Composite `(municipality_id, parent_id)` within tenant data, so a row can never reference another tenant's row |
| Audit timestamps | `created_at`, `updated_at` as `timestamptz(6)` in UTC; `created_by`, `updated_by` where users mutate rows |
| Optimistic concurrency | `version INT NOT NULL DEFAULT 1`, incremented on each update; updates use `WHERE id = $1 AND version = $2` and raise `CONFLICT` when zero rows match |
| Money | `Decimal @db.Decimal(18,2)` in rand. Never floats. Exposed as the GraphQL `Decimal` scalar (string) |
| Quantities | `Decimal @db.Decimal(18,4)` plus an explicit `unit` column (`kl`, `kWh`, `kg`, `km`, `l`) |
| Time | Stored UTC; displayed in Africa/Johannesburg. Business dates (billing period, financial year) are `date` or explicit period fields, not timestamps |
| Effective dating | `valid_from date`, `valid_to date NULL` with a `btree_gist` exclusion constraint forbidding overlaps for the same key (hand-written SQL) |
| Lineage | Silver: `source_system_id`, `source_record_ref`, `lineage_batch_id`, `is_synthetic`. Gold: `rule_version_id` or `calculation_version_id` and input references |
| Spatial | `Unsupported("geometry(<type>, 4326)")`; GiST index declared in Prisma **and** created in SQL; metric calculations transform to the appropriate Hartebeesthoek94 Lo zone (EPSG:2046–2055) when configured |
| Deletion | No soft delete on evidence-bearing tables. Corrections are new versions. Retention deletes are batch jobs with an audit record |
| Enums | Prisma enums for closed technical sets; municipality-specific code lists are **configuration**, not enums (AGENTS.md C1) |

## 3. Conceptual model

```mermaid
flowchart TB
  subgraph Platform
    TEN["Tenant"] --- PLC["Placement"]
    TEN --- ENT["Module entitlement"]
    MUNI["Municipality (public)"] --- MFA["Municipal Finance facts (public)"]
    TEN -. "is a" .- MUNI
  end
  subgraph TenantCore["Tenant core"]
    ORG["Org units: entities, departments"] --- USR["User profiles, role assignments, scopes"]
    GEO["Geography: regions, wards, service areas, DMAs"]
    CFG["Configuration items and versions"]
    AUD["Audit events"]
  end
  subgraph DataPlatform["Data platform"]
    SRC["Source systems and connectors"] --> BAT["Ingest batches (Bronze manifests)"]
    BAT --> CAN["Canonical records (Silver)"]
    CAN --> DQ["Data quality results"]
  end
  subgraph Assurance
    RULE["Rules and reconciliation definitions"] --> FIND["Findings and reconciliation results (Gold)"]
    FIND --> CASE["Exception cases and workflow history"]
    CASE --- EVD["Evidence"]
    IND["Indicators, targets, actual values"] --- EVD
    GOVN["Reform programmes, action plans, corrective actions, risks"] --- IND
  end
  CFG -.-> RULE & IND
  GEO -.-> CAN & CASE
  CAN --> RULE
```

## 4. Logical model: platform database

### 4.1 Control plane (`control` schema, Sprint 1)

```mermaid
erDiagram
  TENANT ||--o{ TENANT_PLACEMENT : "placed in"
  TENANT ||--o{ MODULE_ENTITLEMENT : licenses
  MODULE ||--o{ MODULE_ENTITLEMENT : "licensed as"
  TENANT ||--o{ TENANT_DOMAIN : "served at"
  TENANT }o--|| MUNICIPALITY : "is"
  TENANT {
    uuid id PK
    uuid municipality_id FK "reference.municipality"
    string slug "e.g. demo-nma, nma"
    string status "onboarding|active|suspended|offboarded"
    bool is_demo "synthetic data only"
    string hosting_region
  }
  TENANT_PLACEMENT {
    uuid id PK
    uuid tenant_id FK
    string tier "T1|T2|T3"
    string database_name
    string connection_secret_ref "secrets manager reference, never credentials"
    date valid_from
    date valid_to
  }
  MODULE { string code PK "research|connect|revenue|service|governance|water|energy|fleet|waste|assets|projects" string name }
  MODULE_ENTITLEMENT { uuid tenant_id FK string module_code FK date valid_from date valid_to string licence_ref }
  TENANT_DOMAIN { uuid tenant_id FK string hostname }
```

### 4.2 Reference data (`reference` schema)

`reference.municipality` **exists** (migration `20261212000000_init_reference`, seeded with the eight metros from the live Municipal Finance API). The Municipal Finance tables arrive in Phase 2.

```mermaid
erDiagram
  MUNICIPALITY ||--o{ MFA_FACT : reports
  MFA_CUBE ||--o{ MFA_FACT : contains
  MFA_CUBE ||--o{ MFA_SNAPSHOT : "published as"
  MFA_SNAPSHOT ||--o{ PUBLIC_INGEST_BATCH : "ingested by"
  PUBLIC_INGEST_BATCH ||--o{ MFA_FACT : loads
  PUBLIC_INGEST_BATCH ||--o{ PUBLIC_DQ_RESULT : validates
  INDICATOR_DEFINITION ||--o{ INDICATOR_VERSION : versions
  INDICATOR_VERSION ||--o{ RESEARCH_INDICATOR_VALUE : computes
  MUNICIPALITY {
    uuid id PK
    string demarcation_code UK "e.g. NMA"
    string name
    string long_name
    enum category "A|B|C"
    string miif_category
    string province_code
    string province_name
    geometry boundary "MultiPolygon 4326, GiST; null until MDB licence (D-09)"
    string boundary_source
    string source_url
    timestamptz source_retrieved_at
    int version "optimistic concurrency"
  }
  MFA_CUBE { string name PK string label string schema_version "v1|v2" jsonb model_json }
  MFA_SNAPSHOT { uuid id PK string cube FK timestamptz source_last_updated_at timestamptz detected_at }
  MFA_FACT {
    bigint id PK
    string cube FK
    string demarcation_code FK
    int financial_year_end
    string period_length "month|year"
    int financial_period
    string amount_type "AUDA, ORGB, ..."
    string item_code
    string function_code
    string extra_dim_code
    string measure
    decimal value "NUMERIC(20,2)"
    string return_form_structure "line_item|subtotal"
    uuid lineage_batch_id FK
    timestamptz superseded_at
  }
  RESEARCH_INDICATOR_VALUE { bigint id PK string demarcation_code int financial_year_end uuid indicator_version_id decimal value string value_basis jsonb inputs_ref }
```

`MFA_FACT` natural key (unique where `superseded_at IS NULL`): `(cube, demarcation_code, item_code, function_code, extra_dim_code, financial_year_end, period_length, financial_period, amount_type, measure)`; list-partitioned by `cube`. The `line_item` vs `subtotal` rule is mandatory ([MUNICIPAL_FINANCE_API §6](MUNICIPAL_FINANCE_API.md)).

## 5. Logical model: tenant database, core

Every entity below also has `municipality_id`, `created_at`, `updated_at` (omitted from the diagram for readability).

```mermaid
erDiagram
  ORG_UNIT ||--o{ ORG_UNIT : parent
  USER_PROFILE ||--o{ ROLE_ASSIGNMENT : holds
  ROLE ||--o{ ROLE_ASSIGNMENT : granted
  ROLE_ASSIGNMENT ||--o{ ASSIGNMENT_SCOPE : "limited to"
  GEO_AREA ||--o{ GEO_AREA : parent
  CONFIG_ITEM ||--o{ CONFIG_VERSION : versions
  CONFIG_VERSION ||--o{ CONFIG_APPROVAL : "approved by"
  AUDIT_EVENT ||--|| AUDIT_EVENT : "prev_hash chain"
  BREAK_GLASS_GRANT }o--|| USER_PROFILE : "approved by tenant admin"
  ORG_UNIT { uuid id PK string kind "municipal_entity|department|directorate|depot" string code string name date valid_from date valid_to }
  USER_PROFILE { uuid id PK string oidc_subject UK string display_name string email_hash bool is_service_account }
  ROLE { string code PK string name jsonb permissions }
  ROLE_ASSIGNMENT { uuid id PK uuid user_id FK string role_code FK date valid_from date valid_to }
  ASSIGNMENT_SCOPE { uuid id PK uuid assignment_id FK string scope_type "org_unit|geo_area|module|source_system" uuid ref_id }
  GEO_AREA { uuid id PK string kind "region|ward|service_area|dma|zone" string code string official_code "MDB ward id" geometry geom date valid_from date valid_to }
  CONFIG_ITEM { uuid id PK string domain string key }
  CONFIG_VERSION { uuid id PK int version jsonb body string schema_ref date effective_from date effective_to string status "draft|in_review|approved|retired" string body_sha256 }
  CONFIG_APPROVAL { uuid id PK uuid config_version_id FK uuid approver_id string decision timestamptz at }
  AUDIT_EVENT { bigint seq PK timestamptz at string actor string action string object_type string object_id jsonb diff string correlation_id string prev_hash string hash }
  BREAK_GLASS_GRANT { uuid id PK string platform_operator string reason timestamptz starts_at timestamptz expires_at string access "read" }
  OUTBOX_EVENT { uuid id PK string topic jsonb payload string correlation_id timestamptz created_at timestamptz published_at int attempts }
  INBOX { string consumer PK uuid event_id PK timestamptz processed_at }
  IDEMPOTENCY_KEY { string key PK string request_hash int status jsonb response timestamptz expires_at }
```

## 6. Logical model: tenant database, data platform (Bronze manifests and Silver)

```mermaid
erDiagram
  SOURCE_SYSTEM ||--o{ CONNECTOR : "read by"
  CONNECTOR ||--o{ CONNECTOR_RUN : executes
  CONNECTOR_RUN ||--o{ INGEST_BATCH : produces
  INGEST_BATCH ||--o{ RAW_OBJECT : stores
  INGEST_BATCH ||--o{ DQ_RESULT : "validated by"
  INGEST_BATCH ||--o{ QUARANTINE_ROW : rejects
  SLV_PROPERTY ||--o{ SLV_ACCOUNT : "billed via"
  SLV_PROPERTY ||--o{ SLV_SERVICE_POINT : has
  SLV_SERVICE_POINT ||--o{ SLV_METER_INSTALL : "metered by"
  SLV_METER ||--o{ SLV_METER_INSTALL : installed
  SLV_METER ||--o{ SLV_READING : produces
  SLV_ACCOUNT ||--o{ SLV_BILL : receives
  SLV_BILL ||--o{ SLV_BILL_LINE : itemises
  SLV_ACCOUNT ||--o{ SLV_PAYMENT : pays
  SLV_METER ||--o{ SLV_VEND : "prepaid vends"
  SLV_SERVICE_REQUEST ||--o{ SLV_WORK_ORDER : "results in"
  SLV_WORK_ORDER ||--o{ SLV_WORK_ORDER_STATUS : history
  SLV_WORK_ORDER }o--o| SLV_ASSET : on
  SOURCE_SYSTEM { uuid id PK string code string vendor string category uuid owner_org_unit_id }
  CONNECTOR { uuid id PK string adapter_type uuid config_version_id string secret_ref string schedule string status "simulated|authorised|disabled" }
  CONNECTOR_RUN { uuid id PK timestamptz started_at timestamptz finished_at string status int rows_in int rows_rejected }
  INGEST_BATCH { uuid id PK string dataset string idempotency_key UK string status "landed|loaded|failed|superseded" }
  RAW_OBJECT { uuid id PK string uri string sha256 bigint bytes int record_count }
  QUARANTINE_ROW { bigint id PK uuid batch_id string reason_code jsonb row_ref }
  SLV_PROPERTY { uuid id PK string source_record_ref string erf_ref string land_use geometry location uuid ward_id }
  SLV_ACCOUNT { uuid id PK string source_record_ref string status string customer_category string tariff_code string holder_token "keyed hash, never a name" }
  SLV_METER { uuid id PK string serial_token string meter_type "conventional|prepaid|smart|bulk" string service string status }
  SLV_READING { bigint id PK date read_date decimal reading decimal consumption string unit string reading_type "actual|estimate|customer|interim" string estimate_reason }
  SLV_BILL { uuid id PK string bill_period date bill_date decimal total_amount }
  SLV_BILL_LINE { uuid id PK string service string tariff_code decimal quantity string unit decimal rate decimal amount string mscoa_item_code }
  SLV_PAYMENT { uuid id PK date paid_on decimal amount string channel string allocation_status }
  SLV_VEND { bigint id PK timestamptz vended_at decimal amount decimal units }
  SLV_SERVICE_REQUEST { uuid id PK string source_record_ref string category timestamptz logged_at geometry location }
  SLV_WORK_ORDER { uuid id PK string source_record_ref string category timestamptz created_at timestamptz completed_at string status string crew_ref }
  SLV_WORK_ORDER_STATUS { bigint id PK string status timestamptz at string source }
  SLV_ASSET { uuid id PK string asset_class string condition_grade decimal replacement_cost date install_date geometry geom }
```

Every `SLV_*` row also carries `source_system_id`, `source_record_ref`, `lineage_batch_id`, `is_synthetic`, `valid_from`, `valid_to`. Module-specific Silver tables are designed in the phase that enables the module: Water (`slv_bulk_measurement`, `slv_reservoir_observation`, `slv_pressure_observation`, `slv_water_quality_sample`, `slv_leak_incident`, `slv_repair_intervention`, `slv_tanker_delivery`, `slv_dma`); Energy (`slv_feeder`, `slv_transformer`, `slv_outage`); Fleet (`slv_vehicle`, `slv_trip`, `slv_telemetry_point`, `slv_fuel_transaction`); Waste (`slv_collection_route`, `slv_collection_event`); Projects (`slv_project`, `slv_contract`, `slv_milestone`, `slv_payment_certificate`).

## 7. Logical model: tenant database, assurance (Gold)

```mermaid
erDiagram
  RULE_DEFINITION ||--o{ RULE_VERSION : versions
  RULE_VERSION ||--o{ RULE_RUN : executes
  RULE_RUN ||--o{ FINDING : produces
  FINDING }o--o| EXCEPTION_CASE : "grouped into"
  EXCEPTION_CASE ||--o{ CASE_TRANSITION : history
  EXCEPTION_CASE ||--o{ EVIDENCE : "supported by"
  EXCEPTION_CASE }o--|| WORKFLOW_VERSION : follows
  RECON_DEFINITION ||--o{ RECON_RUN : executes
  RECON_RUN ||--o{ RECON_RESULT : produces
  RECON_RESULT }o--o| FINDING : raises
  INDICATOR_DEFINITION ||--o{ INDICATOR_VERSION : versions
  INDICATOR_VERSION ||--o{ INDICATOR_VALUE : computes
  INDICATOR_VALUE ||--o{ INDICATOR_INPUT_REF : "derived from"
  INDICATOR_VALUE ||--o{ INDICATOR_APPROVAL : "reviewed by"
  REFORM_PROGRAMME ||--o{ ACTION_PLAN : has
  ACTION_PLAN ||--o{ ACTION_ITEM : contains
  ACTION_ITEM ||--o{ CORRECTIVE_ACTION : "remediated by"
  RISK ||--o{ CORRECTIVE_ACTION : "mitigated by"
  RULE_VERSION { uuid id PK string template_code jsonb parameters jsonb condition "declarative JSON (ADR-0020)" string severity date effective_from string body_sha256 }
  FINDING {
    uuid id PK
    uuid rule_version_id FK
    string subject_type
    uuid subject_id
    string severity
    decimal estimated_exposure "indicative, unverified"
    string exposure_basis
    decimal confirmed_recoverable_amount "set only in the verification step (C5)"
    jsonb evidence_refs
    string status "open|suppressed|in_case|closed"
    string fingerprint "dedup key"
  }
  EXCEPTION_CASE { uuid id PK string reference string module string state uuid assignee_id uuid org_unit_id timestamptz due_at string resolution_code bool false_positive int version }
  CASE_TRANSITION { bigint id PK string from_state string to_state string action uuid actor_id text note timestamptz at }
  EVIDENCE { uuid id PK string uri string sha256 string mime string classification uuid uploaded_by timestamptz uploaded_at }
  INDICATOR_DEFINITION { uuid id PK string code string origin "national|municipal|m360" string source_citation }
  INDICATOR_VERSION { uuid id PK text methodology jsonb formula string unit string direction date effective_from }
  INDICATOR_VALUE { uuid id PK string period decimal value decimal baseline decimal target string status "calculated|reviewed|verified|approved" }
  RISK { uuid id PK string title int likelihood int impact string owner string status }
```

A CHECK constraint and a column-level privilege ensure `confirmed_recoverable_amount` can be set only through the verification workflow function (AGENTS.md C5).

## 8. Personal information minimisation

| Data | Treatment |
|---|---|
| Names, ID numbers, contact details of account holders | **Not ingested** by default. Where identity matching is genuinely needed, a keyed hash (HMAC-SHA256 with a tenant key) is stored as `holder_token` |
| Account and meter numbers | Stored as source references; masked in the API unless the principal may `unmask`; every unmask audited |
| Street addresses | Property level only when field verification needs it; otherwise ward + centroid |
| CRM free text | Not ingested unless mapped; scanned and redacted for ID numbers and phone numbers |
| Employee names | Crew/team references only, unless a DPIA approves more |

## 9. Partitioning, indexing, materialised views and retention

- Declarative partitioning (hand-written SQL): `slv_reading`, `slv_vend`, `slv_telemetry_point` by month; `mfa_fact` by cube. Partitions are created ahead by a scheduled job.
- Indexes: B-tree on natural keys (with `municipality_id` first); BRIN on time columns of append-only tables; GiST on geometry; partial indexes on open findings and cases.
- Materialised views for dashboard aggregates, refreshed `CONCURRENTLY` by the `analytics` queue, each with a unique index and a `refreshed_at` timestamp shown in the UI.
- Retention by dataset (configuration `retention_policy`): detach old partitions, archive to object storage as Parquet, then drop. Audit events are archived with their hash chain intact, never deleted within retention.

## 10. Migrations

- Prisma migrations, generated by `prisma migrate diff` and extended by hand below a marker (ADR-0016). Reviewed in pull requests; destructive changes need a rollback note and are never applied automatically.
- CI applies all migrations to a fresh PostGIS container as the migrator role, then runs `prisma migrate diff --from-config-datasource --to-schema --exit-code` (no drift).
- Tenant databases: one migration set applied to the pooled database and each dedicated database by the migrator job, recording per-database status in the control plane; resumable and safe to re-run.
- Expand/contract pattern for breaking changes (add column → backfill → switch reads → remove old column in a later release).

## 11. Implemented now (Phase 0)

| Object | Where | Verified by |
|---|---|---|
| Roles `m360_migrator`, `m360_app` (no superuser, no BYPASSRLS), databases `m360_platform`, `m360_tenant_pool`, extensions PostGIS 3.6, pgcrypto, btree_gist, default privileges | `infrastructure/local/postgres/init/01-databases.sh` (idempotent) | `database.int-spec.ts` (runs the script in a container) |
| `reference.municipality` with CHECK constraints, GiST index, optimistic `version` | Migration `20261212000000_init_reference` | Integration tests; drift check |
| Spatial repository (`findCoveringPoint`, `setBoundaryFromGeoJson`), parameterised | `packages/database/src/repositories` | Point-in-polygon, invalid geometry and SQL-injection tests |
| Reference seed: 8 metros from the live Municipal Finance API | `packages/database/src/reference-data.ts` | Idempotency test |
