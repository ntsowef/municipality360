# Software Requirements Specification (SRS)

**Version:** 0.2 (Phase 0, TypeScript re-baseline) · Follows the structure of ISO/IEC/IEEE 29148 (simplified)
Related: [PRD](PRD.md), [ARCHITECTURE](ARCHITECTURE.md), [DATA_DICTIONARY](DATA_DICTIONARY.md), [TEST_PLAN](TEST_PLAN.md)

Keywords: **shall** = mandatory, **should** = recommended. Each requirement has an ID that tests reference.

## 1. Introduction

### 1.1 Purpose
This SRS defines functional and non-functional requirements for the Municipal360 core platform and for the modules scheduled in Phases 1–5. Phases 6–7 are outlined in §5.6–5.8 and are refined before those phases start. **§3–5 form the functional requirements specification**; §6 holds the non-functional requirements.

### 1.2 Definitions
See [DATA_DICTIONARY §6](DATA_DICTIONARY.md).

### 1.3 Constraints
- AGENTS.md constraints C1–C12 apply to every requirement.
- Hosting in South Africa for tenant data (SEC-NF-1).
- Read-only towards municipal systems in initial deployments.

## 2. Overall description

Users access a web application (Next.js/React) that calls a GraphQL API (NestJS + Apollo). Machines use versioned REST endpoints (`/api/v1`). Data arrives through connectors into Bronze (object storage), is normalised to Silver and evaluated into Gold (findings, reconciliations, indicators) by BullMQ workers. Exceptions are managed in a configurable workflow. All custom code is TypeScript (ADR-0013). See [ARCHITECTURE](ARCHITECTURE.md).

## 3. Functional requirements — core platform

### 3.1 Identity and access

| ID | Requirement |
|---|---|
| IAM-1 | The system shall authenticate users through OpenID Connect (authorisation code flow with PKCE) against Keycloak or a tenant-configured municipal IdP. |
| IAM-2 | The system shall require multi-factor authentication for all users. Where the municipal IdP performs MFA, the system shall verify the `amr`/`acr` claim and deny access if MFA is not asserted. |
| IAM-3 | The system shall authorise every request by role (permission set) **and** scope (tenant, module, org unit, geography, source system). |
| IAM-4 | The system shall enforce configured segregation-of-duties constraints (e.g. investigator ≠ verifier for the same case). |
| IAM-5 | The system shall mask personal information fields unless the user holds `pii.view` for that scope, and shall audit every unmasked view. |
| IAM-6 | Platform operators (Splitz staff) shall have no access to tenant operational data unless granted time-limited, tenant-approved break-glass access, which is audited. |
| IAM-7 | Sessions shall expire after 30 minutes idle and 10 hours absolute (configurable per tenant within limits). |

### 3.2 Tenancy

| ID | Requirement |
|---|---|
| TEN-1 | Every tenant-owned record shall carry `municipality_id` and be protected by forced PostgreSQL row-level security. A tenant shall be placed either in the pooled tenant database or in a dedicated database, cluster or deployment (T1–T3), without code changes (ADR-0015). |
| TEN-2 | Every request, subscription and asynchronous job shall carry a validated tenant context, set transaction-locally on the database connection. Access without context shall return no rows (fail closed), and context shall never persist across pooled connections. |
| TEN-3 | A user shall only access tenants listed in their token claim **and** registered in the control plane. |
| TEN-4 | Tenant provisioning and offboarding shall be scripted, idempotent and audited (DATABASE_DESIGN §10). |
| TEN-5 | Object storage paths and encryption keys shall be tenant-specific. |

### 3.3 Configuration engine

| ID | Requirement |
|---|---|
| CFG-1 | The system shall store configuration items as versioned JSON documents validated by JSON Schema. |
| CFG-2 | Versions shall have effective periods that do not overlap for the same item. |
| CFG-3 | Approval shall follow maker-checker; the author cannot approve their own version. |
| CFG-4 | Calculations shall resolve configuration as of the business date of the data, and record the version id and body hash used. |
| CFG-5 | Users shall be able to dry-run a draft rule/indicator version and compare results to the approved version. |
| CFG-6 | The system shall import and export configuration packs; imports create drafts only. |
| CFG-7 | Every configuration domain in [MUNICIPAL_CONFIGURATION §3](MUNICIPAL_CONFIGURATION.md) shall be supported by end of Phase 3; Phase 1 delivers profile, organisation, geography, modules, source systems, roles/scopes, retention. |

### 3.4 Audit

| ID | Requirement |
|---|---|
| AUD-1 | The system shall record audit events for authentication, authorisation failures, configuration changes, workflow transitions, PII views, exports, connector changes and admin actions. |
| AUD-2 | Audit events shall be append-only and hash-chained (`hash = SHA-256(prev_hash ‖ canonical_event)`), with a daily anchor hash written to WORM object storage. |
| AUD-3 | The system shall provide a verification command that detects any break in the chain. |
| AUD-4 | Auditors shall be able to search and export audit events for their tenant. |

### 3.5 Messaging and jobs

| ID | Requirement |
|---|---|
| MSG-1 | Domain events shall be written to a transactional outbox in the same transaction as the state change. |
| MSG-2 | Consumers shall be idempotent using an inbox table keyed by consumer and event id. |
| MSG-3 | Mutating API endpoints shall accept an `Idempotency-Key` and return the original response for repeats within 24 h. |
| MSG-4 | Failed jobs shall be retried with exponential back-off and jitter and then kept in a dead-letter store (BullMQ failed set) visible in the UI with audited replay. Jobs with an invalid envelope shall not be retried. |
| MSG-5 | Every job shall carry an envelope with idempotency key, correlation id, tenant id and request time; the idempotency key shall be the job id. |

## 4. Functional requirements — data platform (Connect, data quality, rules, exceptions)

### 4.1 Ingestion

| ID | Requirement |
|---|---|
| ING-1 | Connectors shall be defined by adapter type, dataset contract, mapping, schedule and secret reference (INTEGRATION_SPECIFICATION §2). |
| ING-2 | Every received payload shall be stored unmodified in Bronze with SHA-256, size, record count and manifest. |
| ING-3 | Re-running an extraction with the same idempotency key shall not create duplicate Silver records. |
| ING-4 | Records failing schema or mapping validation shall be quarantined with reason codes, not dropped. |
| ING-5 | Every Silver row shall reference its batch and source record. |
| ING-6 | Connector health shall be computed and exposed (states per INTEGRATION_SPECIFICATION §5). |
| ING-7 | Control totals shall be reconciled between source manifest, Bronze and Silver; mismatches raise an integration exception. |

### 4.2 Data quality

| ID | Requirement |
|---|---|
| DQ-R1 | The system shall evaluate completeness, validity, uniqueness, timeliness, consistency and referential integrity checks per dataset contract. |
| DQ-R2 | Quality scores shall be stored per batch and per dataset over time, and shown with trends. |
| DQ-R3 | Quality thresholds shall be configurable; breaches raise integration exceptions. |

### 4.3 Rules and reconciliation

| ID | Requirement |
|---|---|
| RUL-1 | Detection templates shall be TypeScript modules with a declared parameter schema that compile to parameterised SQL; rule definitions are versioned JSON configuration using the closed condition grammar in [RULES_ENGINE §4](RULES_ENGINE.md). User-supplied code or SQL shall not be accepted. |
| RUL-2 | Each rule run shall record rule instance version, data window, input batches, counts and duration. |
| RUL-3 | Findings shall carry a deterministic fingerprint; re-runs update existing open findings instead of duplicating them. |
| RUL-4 | Findings may be suppressed only with a reason and expiry, by an authorised role. |
| RUL-5 | Reconciliation definitions shall specify sources, join keys (exact, normalised, fuzzy with threshold, spatial-temporal), tolerances and outcome categories (matched, unmatched-left, unmatched-right, mismatched-attributes, duplicate). |
| RUL-6 | Financial effects shall be stored as `estimated_exposure` with `exposure_basis`; `confirmed_recoverable_amount` is editable only in the verification step. |
| RUL-7 | No rule shall trigger any write to a municipal system or any customer-facing action. |

### 4.4 Exception management

| ID | Requirement |
|---|---|
| EXC-1 | Findings shall be grouped into exception cases by configurable grouping keys (e.g. account, work order, area). |
| EXC-2 | Cases shall follow a configured workflow (MUNICIPAL_CONFIGURATION §4.4): assignment, investigation, resolution, verification, closure, with required fields per transition. |
| EXC-3 | Case SLA timers per state shall use tenant calendars; overdue cases escalate. |
| EXC-4 | Evidence files shall be attached with hash, classification and uploader; evidence is immutable once a case is closed. |
| EXC-5 | Full case history (state changes, notes, assignments) shall be retained and auditable. |
| EXC-6 | Bulk actions (assign, triage) shall be supported with per-item audit. |

## 5. Functional requirements — modules

### 5.1 M360 Research

| ID | Requirement |
|---|---|
| RES-R1 | The system shall ingest the P1 cubes in [MUNICIPAL_FINANCE_API §4](MUNICIPAL_FINANCE_API.md) following its ingestion requirements §8. |
| RES-R2 | Totals shall use `line_item` rows only, unless a named subtotal is requested. |
| RES-R3 | Each indicator value shall record `value_basis` (amount type used) and the snapshot date. |
| RES-R4 | All views and exports shall display the attribution string and "published periodic data — not real-time". |
| RES-R5 | Comparisons shall not join v1 and v2 data without an approved mapping version. |
| RES-R6 | Gold totals for the 8 metros shall reconcile with Municipal Money published figures for a sample of items within a configured tolerance before release. |

### 5.2 M360 Revenue — rule templates

| ID | Template | Logic (parameters in italics) | Exposure method |
|---|---|---|---|
| REV-R1 | `consecutive_reading_type` | Meter with ≥ *n* consecutive periods of reading type in *types* | Billed estimated consumption vs. trailing median of actual reads × tariff in force; label "estimated" |
| REV-R2 | `missing_reading` | Active meter with no reading in a period where one is expected per *read cycle* | None (count only) or prior-average × tariff |
| REV-R3 | `missing_bill` | Active account/service point with no bill in the period | Average of prior *k* bills |
| REV-R4 | `duplicate_bill` | Same account, period and service billed more than once (key and amount tolerance) | Duplicate amount (potential over-billing, not revenue) |
| REV-R5 | `tariff_mismatch` | Bill-line tariff ≠ tariff expected for customer category and date (tariff configuration) | Recalculated amount difference (either direction) |
| REV-R6 | `orphan_reference` | Account without valid property, property without account where service is supplied, meter without service point | None |
| REV-R7 | `consumption_anomaly` | Change vs. own history beyond *z*-score / *percentage* / seasonal baseline; zero consumption on active supply | None by default |
| REV-R8 | `missing_vends` | Prepaid meter on active supply with no vend for *d* days | None |
| REV-R9 | `unreconciled_payment` | Payment not allocated to an account within *d* days, or allocation ≠ receipt | Unallocated amount |

All Revenue findings are labelled **"indicator for review — no conclusion about the customer is implied"**. The system shall never generate customer communications.

### 5.3 M360 Service — rule templates

| ID | Template | Logic |
|---|---|---|
| SRV-R1 | `missing_downstream` | CRM request in categories requiring a work order, without a linked FSM work order after *t* |
| SRV-R2 | `duplicate_records` | Work orders with same category, location within *m* metres and time within *t*, or same CRM reference |
| SRV-R3 | `stale_record` | No status change within *t* while not in a terminal state |
| SRV-R4 | `ack_missing` | Outbound message (e.g. CRM→FSM) without acknowledgement within *t* |
| SRV-R5 | `status_mismatch` | Terminal in one system, open in the other, for longer than *t* |
| SRV-R6 | `sla_breach` | Elapsed business time > target (SLA policy, calendar, pause states) |
| SRV-R7 | `missing_evidence` | Completed without required completion evidence fields |
| SRV-R8 | `repeat_failure` | ≥ *k* completed work orders on same asset or within *m* metres in *window* |

### 5.4 M360 Governance

| ID | Requirement |
|---|---|
| GOV-R1 | Indicator definitions shall store origin (national prescribed / municipal / M360), source citation, methodology text, formula, unit, direction, and data sources. |
| GOV-R2 | Each calculated value shall retain calculation version, reporting period, input record references and approval history (calculated → reviewed → verified → approved). |
| GOV-R3 | Manual actuals shall require evidence and a second-person review. |
| GOV-R4 | Programmes, action plans (PIAP), action items, corrective actions and risks shall be maintained with owners, dates and status. |
| GOV-R5 | The UI and reports shall state that verification is an internal municipal workflow and that M360 is not an independent verification authority. |
| GOV-R6 | National indicator sets (e.g. MTSR, MFMA Circular 88) shall be loaded only from verified sources (RESEARCH_SOURCES). |

### 5.5 M360 Water (Phase 6) — water balance

The water balance shall follow the IWA standard water balance (method to be verified against the IWA/AWWA M36 publication and South African guidance before release, D-05):

| Component | Definition |
|---|---|
| System Input Volume (SIV) | Volume entering the system (own sources + imported), corrected for known meter errors |
| Authorised consumption | Billed metered + billed unmetered + unbilled metered + unbilled unmetered |
| Revenue water | Billed authorised consumption |
| Non-revenue water (NRW) | SIV − billed authorised consumption = unbilled authorised + apparent losses + real losses |
| Water losses | SIV − authorised consumption |
| Apparent (commercial) losses | Unauthorised consumption + customer metering inaccuracies + systematic data handling errors |
| Real (physical) losses | Water losses − apparent losses (leakage and bursts on mains and service connections, reservoir overflows) |

| ID | Requirement |
|---|---|
| WAT-R1 | The system shall compute the balance per system, zone and DMA for a period, with a data confidence grade per component. |
| WAT-R2 | Estimated components (e.g. unbilled unmetered, unauthorised consumption) shall be shown as estimates with their configured method. |
| WAT-R3 | NRW and physical losses shall be reported as distinct measures; the UI shall not use them interchangeably. |
| WAT-R4 | Performance indicators (e.g. NRW %, litres/connection/day, ILI) shall be computed only where required inputs exist. |
| WAT-R5 | The module shall not control infrastructure. |

### 5.6–5.8 Energy, Fleet/Waste, Assets/Projects
Outline requirements are in the PRD §5.7 and the backlog epics E14–E17. They will be specified before Phases 6–7.

## 6. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| PERF-1 | Performance | p95 API latency < 800 ms for reads, < 1.5 s for list endpoints with filters, at pilot load (50 concurrent users per tenant). |
| PERF-2 | Throughput | Transform ≥ 1 million meter readings in < 10 minutes on a 4 vCPU / 16 GB worker. |
| PERF-3 | Throughput | CPT smart meter scenario: validate 100 million interval reads/day on the dedicated metro environment (Phase 6 target; architecture to accommodate). |
| PERF-4 | Batch size | Import batches of 100 000 records with bounded memory (memory independent of file size). |
| PERF-5 | Volume | 1 000 000 canonical operational records per tenant with dashboard and rule targets met. |
| PERF-6 | Concurrency | 100 concurrent dashboard users on the pilot profile within PERF-1 latency targets. |
| PERF-7 | Measurement | Capacity is stated only from repeatable k6 and benchmark results; no capacity is guaranteed before measurement. |
| API-1 | API safety | GraphQL operations shall be limited by depth (default 8), cost (default 2 000) and page size (≤ 100), and rate limited; production shall disable introspection. |
| API-2 | API contracts | Financial values shall be exchanged as exact decimals (string-encoded); Prisma models shall not be exposed as API types. |
| AVL-1 | Availability | Pilot: 99.5 % monthly for API/UI; dedicated metro: 99.9 % (with HA DB). |
| DR-1 | Recovery | Pilot RPO ≤ 24 h, RTO ≤ 8 h; metro RPO ≤ 15 min, RTO ≤ 4 h. |
| SCL-1 | Scalability | Worker types scale independently (ARCHITECTURE §3). |
| SEC-NF-1 | Sovereignty | Tenant data stored and processed in South Africa unless the tenant approves otherwise in writing. |
| SEC-NF-2 | Security | OWASP ASVS 4.0.3 Level 2 for the web application and API. |
| SEC-NF-3 | Privacy | POPIA conditions for lawful processing; DPIA per tenant before personal information is processed. |
| MNT-1 | Maintainability | ≥ 80 % line coverage for application services, domain code and rule templates; ESLint import boundaries between modules; no circular module dependencies. |
| MNT-2 | Maintainability | TypeScript strict mode; pinned, mutually compatible dependency versions with a documented upgrade procedure ([DEPLOYMENT §6](DEPLOYMENT.md)). |
| OBS-1 | Observability | Metrics, structured logs, alerts for all process types (ARCHITECTURE §12). |
| ACC-1 | Accessibility | WCAG 2.2 AA. |
| PORT-1 | Portability | Runs on any Linux host with Docker; no proprietary managed service required. |
| I18N-1 | Localisation | All UI strings externalised; dates `YYYY-MM-DD`, currency `R 1 234 567,89`-style formatting configurable. |
| DATA-1 | Retention | Per-dataset retention configurable; defaults set by the municipality's records management policy. |

## 7. External interfaces

- GraphQL API `/graphql` (code-first schema, committed as `apps/api/schema.gql`); subscriptions over `graphql-ws`.
- REST API `/api/v1` (OpenAPI 3.1) for integrations, uploads, webhooks, exports and health.
- OIDC (Keycloak/municipal IdP).
- S3-compatible object storage API.
- Connector transports (INTEGRATION_SPECIFICATION §2.2).
- SMTP for notifications.

## 8. Traceability

Requirement IDs are referenced in backlog stories ([BACKLOG](BACKLOG.md)) and test cases ([TEST_PLAN](TEST_PLAN.md)). The CI job (Phase 1) checks that every *M* requirement of the current phase has at least one linked test.
