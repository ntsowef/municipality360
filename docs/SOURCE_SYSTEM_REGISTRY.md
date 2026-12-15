# Source System Registry Specification

**Version:** 1.0 (Phase 3 Sprint 1) · **Date:** 2026-12-14 · **Related:** [M360_CONNECT_PRD](M360_CONNECT_PRD.md), [INTEGRATION_SPECIFICATION](INTEGRATION_SPECIFICATION.md), [MULTI_TENANCY](MULTI_TENANCY.md)

## 1. Purpose

The Source System Registry (`tenant.source_system`) maintains an authoritative, tenant-isolated inventory of every external municipal information system from which Municipal360 reads operational data.

## 2. Data Model Attributes

| Field | Type | Governance Rule |
|---|---|---|
| `id` | `UUID` (v7) | Unique tenant-scoped identifier |
| `municipalityId` | `UUID` | Forced PostgreSQL RLS owner (`control.tenant.id`) |
| `code` | `VARCHAR(64)` | Unique slug per municipality (e.g. `synth-crm`, `synth-fsm`) |
| `name` | `VARCHAR(200)` | Human-readable system name |
| `orgUnitId` | `UUID?` | Optional composite FK `(municipality_id, org_unit_id)` to `tenant.org_unit` |
| `municipalEntity` | `VARCHAR(160)?` | Municipal entity label (e.g. Water Utility, City Power, Metro Core) |
| `department` | `VARCHAR(160)?` | Responsible municipal department |
| `category` | `SourceSystemCategory` | One of 13 standard categories (§3) |
| `vendor` | `VARCHAR(120)` | Software vendor or `Municipal360 Synthetic` for simulated systems |
| `systemVersion` | `VARCHAR(60)?` | Deployed vendor version |
| `environment` | `SourceSystemEnvironment` | `simulated`, `development`, `staging`, `production` |
| `description` | `TEXT?` | Operational scope and integration notes |
| `businessOwner` | `VARCHAR(160)?` | Business owner role/office (no unnecessary personal PII) |
| `technicalOwner` | `VARCHAR(160)?` | Technical/ICT owner role/team |
| `authoritativeDomains` | `TEXT[]` | Business domains where this system is system of record (§4) |
| `integrationMethods` | `TEXT[]` | Approved transport channels (`rest_api`, `webhook`, `csv_file`, `json_file`, `sftp`, `graphql`, `excel_file`, `simulated_*`, etc.) |
| `dataClassification` | `DataClassification` | `public`, `internal`, `confidential`, `restricted_pii` |
| `operationalStatus` | `SourceSystemStatus` | `simulated`, `onboarding`, `active`, `degraded`, `maintenance`, `retired` |
| `readOnlyMode` | `BOOLEAN` | Enforced `true` by SQL CHECK constraint (`AGENTS.md C3`) |
| `authorisationRef` | `VARCHAR(120)?` | Reference to signed Integration Authorisation Record (`INTEGRATION_SPECIFICATION §9`) |
| `isSynthetic` | `BOOLEAN` | `true` for simulated demonstration systems (`AGENTS.md C7`) |

## 3. Supported Source System Categories (13)

`erp`, `crm`, `billing`, `metering`, `field_service`, `asset_management`, `gis`, `fleet_management`, `document_management`, `procurement`, `financial_management`, `iot`, `external_public_data`.

## 4. Authoritative Business Domain Governance

- A municipal source system declares the operational business domains for which it is the **system of record** (for example: `service_requests`, `work_orders`, `assets`, `billing_accounts`, `meter_readings`, `payments`, `fleet_trips`, `gis_boundaries`).
- **Reserved Municipal360 Domains:** Municipal360 remains solely authoritative for `exceptions`, `reconciliation_results`, `rules`, `workflows`, `sla_clocks`, and `audit_records`. Registration or update requests attempting to claim a reserved Municipal360 domain are rejected with `BAD_USER_INPUT`.
- **Production Safety Guard (C12):** A source system with `environment = 'production'` and `operationalStatus = 'active'` requires a non-empty `authorisationRef` (Integration Authorisation Record reference) and `isSynthetic = false`.

## 5. Layer-3 CASL Scoping

Users whose `tenant.assignment_scope` contains `scope_type = 'source_system'` rows are automatically restricted by `sourceSystemWhereForAbility(ability)` so they can view and operate only on their assigned source systems and associated connectors, sync executions, and health checks.
