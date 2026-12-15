# M360 Connect — Declarative Data Mapping Engine Specification

**Version:** 1.0 (Phase 3 — Sprint 2) · **Date:** 2026-12-14 · **Package:** `@m360/canonical-models` · **Related:** [SCHEMA_REGISTRY](SCHEMA_REGISTRY.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [ADR-0020](adr/0020-declarative-rules-and-workflows.md)

## 1. Safety & Architectural Principles

Municipal source systems use inconsistent field names, date formats, local SAST timestamps, department codes, and status labels. The **Data Mapping Engine** standardises source payloads into Municipal360 canonical models using a **strictly bounded, declarative JSON format**:

1. **Zero arbitrary code execution:** Never evaluates user-supplied JavaScript (`eval`, `new Function`, `vm`) or unrestricted SQL (`AGENTS.md` §4, ADR-0020).
2. **Closed operator catalogue:** Every transform step must use an allow-listed declarative operator validated by Zod before persistence or execution.
3. **Explicit defaults only:** Default values are applied **only** when `allowDefault: true` is explicitly configured; otherwise missing mandatory fields fail validation rather than silently fabricating values.
4. **Timezone integrity (`AGENTS.md` §4):** Local source timestamps (default `Africa/Johannesburg`, UTC+2) are parsed with `luxon` and normalised to UTC ISO-8601 `timestamptz`.
5. **Versioned, previewable, and auditable:** Every mapping definition carries immutable numbered versions (`draft → active → retired`), SHA-256 configuration fingerprints, dry-run sample previews (`mappingPreview` / `testMapping`), schema compatibility verification prior to activation, and lineage stamping (`mappingVersionId`) on every Silver canonical record.

## 2. Declarative Mapping Schema

```json
{
  "sourceSystemCode": "synth-crm",
  "targetEntity": "service_request",
  "version": 1,
  "fields": [
    {
      "sourcePath": "ticket_no",
      "targetField": "externalReference",
      "targetType": "string",
      "required": true,
      "transforms": [{ "op": "trim" }]
    },
    {
      "sourcePath": "created_on",
      "targetField": "reportedAt",
      "targetType": "datetime",
      "required": true,
      "sourceTimezone": "Africa/Johannesburg"
    },
    {
      "sourcePath": "source_status",
      "targetField": "normalisedStatus",
      "targetType": "string",
      "required": true,
      "valueMapField": "status"
    }
  ],
  "valueMaps": {
    "status": [
      { "sourceValue": "OPEN", "targetValue": "open" },
      { "sourceValue": "IN_PROGRESS", "targetValue": "in_progress" },
      { "sourceValue": "RESOLVED", "targetValue": "resolved" },
      { "sourceValue": "CLOSED", "targetValue": "closed" },
      { "sourceValue": "REOPENED", "targetValue": "reopened" }
    ]
  }
}
```

## 3. Supported Capabilities

| Capability | Declarative Mechanism |
|---|---|
| Field-to-field & nested path extraction | Safe dot-path traversal (`location.lat`, `address.ward`), rejecting prototype keys (`__proto__`, `constructor`, `prototype`) |
| Type conversions | `string`, `integer`, `decimal` (`decimal.js`, never floats for money), `boolean`, `date`, `datetime`, `string_array`, `json` |
| Date & timezone conversion | `luxon` `DateTime.fromISO` / `fromFormat` using `sourceTimezone` (e.g. `Africa/Johannesburg`) converted to UTC ISO-8601 |
| Enumeration & status mapping | `ValueMapping` lookup tables (`caseInsensitive` option + optional explicit `isDefault` fallback); preserves `originalSourceStatus` |
| Safe conditional transforms | Closed ops: `trim`, `upper`, `lower`, `prefix`, `suffix`, `replace_literal`, `coalesce_fields`, `concat_fields`, `split`, `if_equals`, `if_in`, `if_present`, `if_missing` (max 10 steps per field, max 100 fields per mapping) |
| Reference lookups | `lookupDomain`: `org_unit` (resolves `orgUnitId` by tenant OrgUnit `code`/`name`), `geo_area` (resolves `geoAreaId`/`ward`/`region` by tenant GeoArea `code`/`name`), `external_reference` (links work orders to canonical service requests or assets) |
| Required field validation | Collects structured field-level `MappingIssue` diagnostics (`MISSING_REQUIRED`, `TYPE_CONVERSION_FAILED`, `INVALID_DATETIME`, `UNMAPPED_ENUM_VALUE`, `LOOKUP_NOT_FOUND`) without throwing crashes on partial batches |

## 4. Database Persistence (`tenant.*` with Forced RLS)

- `MappingDefinition` (`tenant.mapping_definition`)
- `MappingVersion` (`tenant.mapping_version`)
- `FieldMapping` (`tenant.field_mapping`)
- `ValueMapping` (`tenant.value_mapping`)

## 5. Preview, Activation & Lineage

- **Preview / Sample Testing:** `mappingPreview` (Query) and `testMapping` (Mutation) evaluate either a saved `mappingVersionId` or an unsaved draft mapping JSON against up to 25 sample records in memory with zero database writes, returning mapped canonical outputs, warnings, errors, and field coverage statistics.
- **Activation Gate:** `activateMappingVersion` verifies (a) valid declarative grammar, (b) every required canonical target field is mapped or allowed default, and (c) if bound to a `SourceSchemaVersion`, every referenced `sourcePath` root exists in the schema version (or records explicit warning).
- **Execution Lineage:** Every Silver record carries `mappingVersionId` and `lineageBatchId`.
