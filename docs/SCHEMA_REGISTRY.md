# M360 Connect — Schema Registry Specification

**Version:** 1.0 (Phase 3 — Sprint 2) · **Date:** 2026-12-14 · **Related:** [PHASE_3_IMPLEMENTATION_PLAN](PHASE_3_IMPLEMENTATION_PLAN.md), [DATA_MAPPING_ENGINE](DATA_MAPPING_ENGINE.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md)

## 1. Purpose

The lightweight **Schema Registry** (`tenant.source_schema`, `tenant.schema_version`) governs the structure of records received from external municipal source systems. Every imported Bronze batch records its discovered `schemaHash` and references the active `schemaVersionId` so schema changes are detected early, evaluated for compatibility before activating mappings or connectors, and preserved in audit lineage.

## 2. Tenant-Scoped Data Model (Forced RLS)

| Model | Table | Key Columns |
|---|---|---|
| `SourceSchema` | `tenant.source_schema` | `municipalityId`, `sourceSystemId`, `code` (unique per tenant/source), `entityName`, `description`, `activeVersionId`, `status`, `isSynthetic`, `version` |
| `SchemaVersion` | `tenant.schema_version` | `municipalityId`, `sourceSchemaId`, `versionNumber`, `schemaHash` (SHA-256 hex), `fieldsJson` (typed field definitions), `compatibilityMode` (`backward \| forward \| full \| none`), `compatibilityReportJson`, `status` (`draft \| active \| deprecated \| retired`), `effectiveFrom`, `effectiveTo`, `createdBy`, `activatedBy`, `activatedAt` |

### Field Definition Structure (`fieldsJson`)

```json
[
  {
    "name": "ticket_no",
    "dataType": "string",
    "required": true,
    "nullable": false,
    "pattern": "^[A-Z0-9-]+$",
    "description": "External CRM service request identifier"
  },
  {
    "name": "source_status",
    "dataType": "enum",
    "required": true,
    "nullable": false,
    "enumValues": ["OPEN", "ASSIGNED", "IN_PROGRESS", "RESOLVED", "CLOSED", "REOPENED"]
  }
]
```

## 3. Automated Compatibility Verification

Before activating a new `SchemaVersion` or a `MappingVersion` targeting a `SchemaVersion`, `@m360/data-validation` runs `evaluateSchemaCompatibility(previousFields, nextFields, mode)`:

| Change Detected | Backward Compatible? | Forward Compatible? | Classification |
|---|---|---|---|
| Added optional/nullable field (or required field with default) | Yes | Yes | Non-breaking |
| Added new `required: true` field without default | **No** | Yes | Breaking (backward/full) |
| Removed existing field | **No** | **No** | Breaking |
| Changed field `dataType` (except widening `integer → number/decimal` or `date → datetime`) | **No** | **No** | Breaking |
| Tightened `nullable: true → false` or `required: false → true` | **No** | Yes | Breaking |
| Removed an allowed enumeration value | **No** | Yes | Breaking |
| Added a new enumeration value | Yes | **No** | Non-breaking (backward) / Breaking (forward/full) |

- Activation fails closed with `BAD_USER_INPUT` if breaking incompatibilities violate `compatibilityMode` unless an operator explicitly records an override rationale (audited in `tenant.audit_event`).
- During Bronze→Silver ingestion, incoming payloads are validated against the active `SchemaVersion` (missing required fields, undeclared extra fields, invalid enum values, type mismatches) and unexpected schema changes are flagged on `SyncExecution.schemaDriftDetected` and `IntegrationEvent`.

## 4. Lineage Retention

- `SyncExecution.schemaVersionId` and `IntegrationEvent.schemaVersionId` retain the exact `SchemaVersion` active when the batch was ingested.
- Every Silver canonical record (`CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`) and `SourceRecordVersion` retains `schemaVersionId` alongside `lineageBatchId`.
