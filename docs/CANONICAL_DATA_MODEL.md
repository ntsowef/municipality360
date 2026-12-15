# M360 Connect — Canonical Municipal Data Model (Silver Layer)

**Version:** 1.0 (Phase 3 — Sprint 2) · **Date:** 2026-12-14 · **Package:** `@m360/canonical-models` · **Related:** [DATA_MAPPING_ENGINE](DATA_MAPPING_ENGINE.md), [DATA_QUALITY_ENGINE](DATA_QUALITY_ENGINE.md), [DATABASE_DESIGN](DATABASE_DESIGN.md)

## 1. Purpose

The Canonical Municipal Data Model standardises heterogeneous operational records from municipal CRM, Field Service Management, and Asset Management systems into tenant-isolated Silver tables (`tenant.*`, forced PostgreSQL RLS). It preserves complete Bronze-to-Silver lineage (`lineage_batch_id`, `schema_version_id`, `mapping_version_id`, `source_record_ref`) while remaining extensible for future Billing, Metering, Payment, Fleet, Infrastructure, and Utility products (Phases 4–7).

## 2. Sprint 2 Canonical Entities (All Forced RLS, Composite Tenant FKs)

### 2.1 `CanonicalServiceRequest` (`tenant.canonical_service_request`)
- **Identity & Scope:** `municipalityId`, `sourceSystemId`, `externalReference` (unique per `(municipality_id, source_system_id, external_reference)`), `orgUnitId`, `municipalEntity`, `department`.
- **Classification & Status:** `serviceCategory`, `serviceSubcategory`, `description`, `priority` (`low | medium | high | critical`), `normalisedStatus` (`open | acknowledged | assigned | in_progress | on_hold | resolved | closed | reopened | cancelled`), `originalSourceStatus`.
- **Temporal Fields (UTC `timestamptz`):** `reportedAt`, `sourceUpdatedAt`, `resolvedAt`, `lastSourceEventAt`.
- **Geography & Asset Link:** `latitude`, `longitude`, `ward`, `region`, `geoAreaId`, `assetReferenceId`.
- **Lineage & Versioning:** `lineageBatchId`, `schemaVersionId`, `mappingVersionId`, `sourceRecordRef`, `recordVersion`, `extAttributesJson`, `isSynthetic`.

### 2.2 `CanonicalWorkOrder` (`tenant.canonical_work_order`)
- **Identity & Relationships:** `municipalityId`, `sourceSystemId`, `externalWorkOrderRef` (unique per `(municipality_id, source_system_id, external_work_order_ref)`), `serviceRequestId` (optional composite FK to `CanonicalServiceRequest`), `relatedServiceRequestRefs` (`TEXT[]` supporting legitimate 1:N and N:1 relationships), `assetReferenceId`.
- **Ownership & Status:** `orgUnitId`, `responsibleDepartment`, `assignedTeamRef`, `workCategory`, `priority`, `normalisedStatus` (`created | scheduled | dispatched | in_progress | on_hold | completed | verified | closed | reopened | cancelled`), `originalSourceStatus`.
- **Temporal & Resolution:** `scheduledAt`, `startedAt`, `completedAt`, `resolutionSummary`, `completionEvidenceRefs` (`TEXT[]`), `lastSourceEventAt`.
- **Lineage & Versioning:** `lineageBatchId`, `schemaVersionId`, `mappingVersionId`, `sourceRecordRef`, `recordVersion`, `extAttributesJson`, `isSynthetic`.

### 2.3 `CanonicalAssetReference` (`tenant.canonical_asset_reference`)
- **Identity & Ownership:** `municipalityId`, `sourceSystemId`, `externalAssetRef` (unique per `(municipality_id, source_system_id, external_asset_ref)`), `assetCategory`, `assetName`, `locationDescription`, `latitude`, `longitude`, `ward`, `region`, `geoAreaId`, `orgUnitId`, `responsibleDepartment`, `operationalStatus` (`active | degraded | under_maintenance | decommissioned | unknown`).
- **Relations:** Navigable links to associated `CanonicalServiceRequest[]` and `CanonicalWorkOrder[]`.

### 2.4 `CanonicalServiceEvent` (`tenant.canonical_service_event`)
- **Event Audit:** `municipalityId`, `sourceSystemId`, `canonicalEntityType`, `canonicalEntityId`, `eventType`, `previousStatus`, `newStatus`, `sourceEventAt`, `sourceRecordedAt`, `ingestedAt`, `processedAt`, `sourceReference`, `eventVersion`, `isReopening`, `isStatusReversal`, `approvalRef`, `outOfOrderIgnored`, `lineageBatchId`, `isSynthetic`.

### 2.5 `ExternalReference` (`tenant.external_reference`) & `SourceRecordVersion` (`tenant.source_record_version`)
- `ExternalReference` maps `(municipality_id, source_system_id, source_entity_type, source_record_id)` ↔ `(canonical_entity_type, canonical_entity_id)` with `firstSeenBatchId`, `lastSeenBatchId`, and `lastPayloadSha256`.
- `SourceRecordVersion` retains immutable per-version source history (`versionNumber`, `payloadSha256`, `sourceEventAt`, `ingestedAt`, `lineageBatchId`, `schemaVersionId`, `bronzeStorageKey`, `isSuperseded`, `supersededByVersion`, `supersededReason`).

## 3. Out-of-Order Event Protection & Legitimate Reopening Policy

Evaluated deterministically by `evaluateCanonicalUpdateOrder()` in `@m360/canonical-models`:

1. **Stale / Out-of-Order Guard:** If an incoming record carries `incomingEventAt < existing.lastSourceEventAt` (and no explicit approved reversal is asserted), the canonical entity is **NOT overwritten**. Instead:
   - A `CanonicalServiceEvent` is recorded with `outOfOrderIgnored = true`, preserving forensic visibility.
   - A `SourceRecordVersion` is archived with `isSuperseded = true` and `supersededReason = 'out_of_order_stale_event'`.
2. **Legitimate Reopening:** Transitioning a `CanonicalServiceRequest` or `CanonicalWorkOrder` from `resolved` or `closed` → `reopened` (or `open` / `in_progress` when explicitly flagged `reopen`) with `incomingEventAt >= existing.lastSourceEventAt` is **permitted** and recorded in `CanonicalServiceEvent` with `isReopening = true` (incrementing `recordVersion` and clearing/retaining resolution history transparently).
3. **Approved Status Reversal:** Backward terminal status reversals (e.g., `cancelled` → `open` or `closed` → `in_progress` without reopening) are accepted when `approvalRef` is supplied and recorded with `isStatusReversal = true` and `approvalRef`.

## 4. Future Product Extension Points (Phases 4–7)

- `CanonicalEntityType` includes extension slots (`billing_account`, `meter_reading`, `payment_transaction`, `fleet_vehicle`, `utility_node`) plus optional `extAttributesJson` on Sprint 2 entities. Specialised Revenue, Water, Energy, Fleet, and Waste schemas will be added in their respective phases without breaking Sprint 2 tables.
