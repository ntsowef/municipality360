# M360 Service — Service Delivery Data Model (Phase 4B)

**Version:** 1.2 (Phase 4B — Complete: Sprints 4–6 Implemented — 9 Forced-RLS Service Tables)  
**Schema:** `tenant` (`packages/database/prisma/tenant/schema.prisma`)  
**Related:** [M360_SERVICE_PRD](M360_SERVICE_PRD.md), [SERVICE_DELIVERY_INDICATORS](SERVICE_DELIVERY_INDICATORS.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [DATABASE_DESIGN](DATABASE_DESIGN.md), [MULTI_TENANCY](MULTI_TENANCY.md), [SLA_ENGINE](SLA_ENGINE.md)

---

## 1. Architectural Principle: Reuse Phase 3 Canonical Records

M360 Service **does not duplicate** operational service request or work order tables. It composes directly over the Phase 3 M360 Connect canonical tables already protected by forced RLS:

- `tenant.canonical_service_request` (`CanonicalServiceRequest`): Normalised CRM/call-centre requests with `sourceSystemId`, `orgUnitId`, `department`, `serviceCategory`, `serviceSubcategory`, `priority`, `normalisedStatus`, `reportedAt`, `sourceUpdatedAt`, `resolvedAt`, `lastSourceEventAt`, WGS 84 `latitude`/`longitude`, `ward`, `region`, `geoAreaId`, `assetReferenceId`, and Bronze→Silver `lineageBatchId`/`sourceRecordRef`.
- `tenant.canonical_work_order` (`CanonicalWorkOrder`): Field service work orders linked via `serviceRequestId` and `relatedServiceRequestRefs[]` (supporting multiple work orders per incident).
- `tenant.org_unit` (`OrgUnit`): Authoritative municipal entities, directorates, departments, business units, teams, and depots.
- `tenant.geo_area` (`GeoArea`): PostGIS regions, wards, service areas, DMAs, and operational zones.

---

## 2. Sprint 4 Forced-RLS Configuration & Catalogue Tables

Migration `20261219000000_phase4b_sprint4_service_foundation` introduces three tenant-isolated tables (raising verified forced-RLS coverage from **94/94** to **97/97** tables):

### 2.1 `tenant.service_category` (`ServiceCategory`)
Hierarchical municipal service catalogue supporting parent domains and child subcategories via composite tenant-scoped self-FK `(municipality_id, parent_id) -> (municipality_id, id)`.

| Column | Type | Purpose / Constraint |
|---|---|---|
| `id` | `UUID` (v7) | Primary key; composite `UNIQUE (municipality_id, id)` |
| `municipality_id` | `UUID` | Forced RLS partition key |
| `parent_id` | `UUID?` | Optional parent category (composite FK within tenant; `CHECK (parent_id IS NULL OR parent_id <> id)`) |
| `code` | `VARCHAR(80)` | Unique uppercase catalogue code (`^[A-Z0-9][A-Z0-9._-]{1,79}$`), e.g. `WATER`, `WATER-BURST`, `ELEC-OUTAGE` |
| `name` | `VARCHAR(200)` | Human-readable category or subcategory title |
| `domain` | `ServiceDomain` | Enum: `water \| electricity \| sanitation \| roads \| waste \| streetlights \| stormwater \| parks_recreation \| environmental \| other` |
| `description` | `TEXT?` | Scope and operational classification notes |
| `default_priority` | `CanonicalPriority` | Default intake priority (`low \| medium \| high \| critical`) |
| `default_org_unit_id` | `UUID?` | Optional fallback `OrgUnit` reference |
| `expected_routing_department` | `VARCHAR(160)?` | Canonical department/entity display label for routing validation |
| `requires_completion_evidence` | `BOOLEAN` | Whether independent verification requires completion evidence (default `true`) |
| `allows_multiple_work_orders` | `BOOLEAN` | Explicitly permits legitimate multi-work-order / multi-crew dispatches per incident (default `true`) |
| `duplicate_radius_meters` | `INTEGER` | Spatial proximity radius for potential duplicate cluster detection (`CHECK > 0`, default `50`) |
| `duplicate_window_hours` | `INTEGER` | Temporal window for potential duplicate cluster detection (`CHECK > 0`, default `24`) |
| `is_active` | `BOOLEAN` | Active catalogue flag |
| `is_synthetic` | `BOOLEAN` | Synthetic demonstration marker (`AGENTS.md` C7) |
| `version` | `INTEGER` | Optimistic concurrency version (`CHECK >= 1`) |

### 2.2 `tenant.service_standard` (`ServiceStandard`)
Versioned, effective-dated `[effective_from, effective_to)` municipal service standard per `(municipality_id, service_category_id, priority)`.

- **Non-overlap exclusion constraint (`svc_std_active_no_overlap`):** Uses PostgreSQL `btree_gist` `EXCLUDE USING GIST (municipality_id WITH =, service_category_id WITH =, priority WITH =, daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[)') WITH &&) WHERE (is_active = true)` so adjacent financial years touch cleanly without overlapping active standards!
- **Target integrity CHECKs:** `acknowledgement_target_minutes > 0`, `response_target_minutes > 0`, `resolution_target_minutes >= response_target_minutes`, `stale_threshold_hours > 0`, `effective_to IS NULL OR effective_to > effective_from`, `standard_sha256 ~ '^[0-9a-f]{64}$'`.
- **C9 Regulatory Honesty Flag:** `is_demonstration_target BOOLEAN DEFAULT true` distinguishes illustrative targets from verified council-approved service standards (`council_resolution_ref`).

### 2.3 `tenant.service_routing_config` (`ServiceRoutingConfig`)
Configurable departmental & geographic routing matrix mapping `(service_category_id, geo_area_id?, priority?)` → authoritative `org_unit_id`, `responsible_department`, optional `escalation_org_unit_id`, and `auto_route_group`.

- Evaluated by `@m360/service-engine` using deterministic specificity precedence:
  1. Exact `(category + geoArea + priority)`
  2. `(category + geoArea + wildcard priority)`
  3. `(category + wildcard geoArea + priority)`
  4. `(category + wildcard geoArea + wildcard priority)`
  5. Fallback to `ServiceCategory.defaultOrgUnitId` / `expectedRoutingDepartment`
- Uniqueness enforced via partial unique indexes handling nullable `geo_area_id` and `priority` cleanly without duplicate wildcard routing rules.

---

## 3. Service Request Intelligence Output Model (`@m360/service-engine`)

Evaluated deterministically in memory over bounded tenant `CanonicalServiceRequest` records against active `ServiceCategory`, `ServiceStandard`, and `ServiceRoutingConfig` definitions:

| Indicator Type | Detection Logic | Guardrail |
|---|---|---|
| `incorrect_routing` | Request `orgUnitId` (when set) does not match expected `OrgUnit`, OR normalised `department` diverges from configured `responsibleDepartment` / `expectedRoutingDepartment`. | `indicatorOnly: true`; never auto-reroutes CRM ticket. |
| `potential_duplicate_cluster` | Two or more open/active requests in the same resolved category within `duplicateRadiusMeters` (WGS 84 Haversine) AND within `duplicateWindowHours` of each other. | `indicatorOnly: true`; never auto-merges or auto-closes citizen complaints. |
| `legitimate_repeat_complaint` | Request in the same category and within `duplicateRadiusMeters` (or same `assetReferenceId`) reported **after** a prior resolved/closed incident (or beyond `duplicateWindowHours`), indicating recurring service failure rather than duplicate reporting. | Explicitly separated from duplicate clusters (Phase 4 §7). |
| `stale_request` | Open/active request where hours elapsed since `lastSourceEventAt` (or `sourceUpdatedAt` / `reportedAt`) exceeds effective `ServiceStandard.staleThresholdHours`. | `indicatorOnly: true`. |
| `overdue_incident` | Open/active request where minutes elapsed since `reportedAt` exceeds effective `ServiceStandard.resolutionTargetMinutes`, OR resolved request whose resolution duration exceeded target. | Distinguishes `isDemonstrationTarget` vs council-approved standard (C9). |
| `reopened_incident` | Request in `normalisedStatus = 'reopened'` requiring quality/verification review. | `indicatorOnly: true`. |

---

## 4. Sprint 5 Forced-RLS Backlog Snapshot & Shared SLA/Escalation Reuse

Migration `20261219100000_phase4b_sprint5_service_backlog_snapshot` adds one forced-RLS operational snapshot table (raising verified forced-RLS coverage from **97/97** to **98/98** tables), while **reusing Phase 3's `SLAPolicy`, `SLAClock`, `SLAEvent`, `EscalationPolicy`, `Escalation`, and `Notification` tables directly** (`slaCategory = 'service_delivery'`):

### 4.1 `tenant.service_backlog_snapshot` (`ServiceBacklogSnapshot`)
Point-in-time, idempotent backlog snapshot keyed uniquely by `(municipality_id, snapshot_date, scope_key)` (`scope_key` values: `municipality:all`, `category:<CODE>`, `ward:<WARD>`).

| Column | Type | Purpose / Constraint |
|---|---|---|
| `id` | `UUID` (v7) | Primary key; composite `UNIQUE (municipality_id, id)` |
| `municipality_id` | `UUID` | Forced RLS partition key |
| `snapshot_date` | `DATE` | UTC reporting date (`YYYY-MM-DD`) |
| `scope_type` | `VARCHAR(32)` | `municipality \| service_category \| ward` |
| `scope_key` | `VARCHAR(160)` | Deterministic key preventing duplicates on replay |
| `scope_label` | `VARCHAR(200)` | Human-readable label for dashboards |
| `service_category_id` | `UUID?` | Optional composite FK to `tenant.service_category` |
| `org_unit_id` | `UUID?` | Optional composite FK to `tenant.org_unit` |
| `geo_area_id` | `UUID?` | Optional composite FK to `tenant.geo_area` |
| `total_open_count` | `INTEGER` | Active open backlog count (`CHECK >= 0`) |
| `lt_24h_count` .. `gt_30d_count` | `INTEGER` | Five ageing buckets summing to `total_open_count` (`CHECK >= 0`) |
| `missing_work_order_count` | `INTEGER` | Open SRs with zero linked WOs past grace period (`CHECK >= 0`) |
| `overdue_count` | `INTEGER` | Open SRs exceeding effective `ServiceStandard.resolutionTargetMinutes` |
| `stale_count` | `INTEGER` | Open SRs exceeding `ServiceStandard.staleThresholdHours` |
| `reopened_count` | `INTEGER` | Active reopened incidents |
| `breached_sla_count` / `approaching_sla_count` / `escalated_count` | `INTEGER` | Live counts from Phase 3 `SLAClock` (`service_delivery`) and `Escalation` |
| `is_demonstration_standards` | `BOOLEAN` | C9 honesty flag preserving whether demonstration targets were applied |
| `is_synthetic` | `BOOLEAN` | Synthetic demonstration marker (`AGENTS.md` C7) |

### 4.2 Work Order Reconciliation Classifications (`@m360/service-engine`)
Every classification carries `indicatorOnly: true` (`AGENTS.md` C4) and deterministic SHA-256 `findingFingerprint`:
- `missing_work_order`: Open SR past `syncGracePeriodMinutes` with zero linked work orders.
- `duplicate_work_order`: Multiple open WOs on an SR where `allowsMultipleWorkOrders = false`, OR duplicate open WOs sharing the same `(workCategory, assignedTeamRef)`. Legitimate multi-crew dispatches where `allowsMultipleWorkOrders = true` with distinct work categories/crews are explicitly separated as `legitimateMultiWorkOrderCount` (never flagged as duplicates).
- `status_inconsistency`: SR marked `resolved`/`closed` while linked WO remains active, OR SR remains active while all linked WOs have been `completed`/`verified`/`closed` past grace period.
- `stale_work_order`: Open WO with inactivity exceeding `ServiceStandard.staleThresholdHours`.
- `orphan_work_order`: WO with `serviceRequestId = null` and no matching `CanonicalServiceRequest` in `relatedServiceRequestRefs`.
- `missing_completion_evidence`: Completed/closed WO on a category with `requiresCompletionEvidence = true` and zero `completionEvidenceRefs`.

---

## 5. Sprint 6 Forced-RLS Resolution Verification, Repeat Failures, Performance & Citizen Feedback Tables

Migration `20261220100000_phase4b_sprint6_service_control_tower` adds five tenant-isolated, forced-RLS tables completing Phase 4B M360 Service Delivery Assurance (9 dedicated M360 Service tables composing directly over Phase 3 `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `SLAClock`, `Escalation`, `OrgUnit`, `GeoArea`, and Phase 1 `Document`):

### 5.1 `tenant.service_resolution` (`ServiceResolution`)
Explicitly separates a CRM/FSM **reported resolution** (`reported_resolution_at`, `reported_by`, `reported_summary`) from an **independently verified physical resolution** (`verification_status`, `verified_by`, `verified_at`, `verification_note`, `is_verified_resolution`):
- **DB-enforced Segregation of Duties (`svc_res_sod_chk`):** `verified_by IS NULL OR reported_by IS NULL OR lower(trim(verified_by)) <> lower(trim(reported_by))` — prevents the person or contractor who reported completion from verifying their own work.
- **Contractor assurance linkage:** Optional `contractor_ref` and `contractor_name` enable contractor-level verification rates, missing-evidence tracking, and reopen rates.
- **Optimistic concurrency & evidence gating:** Carries `version` (`CHECK >= 1`) and links to `CanonicalServiceRequest`, optional `CanonicalWorkOrder`, and child `CompletionEvidence` records.

### 5.2 `tenant.completion_evidence` (`CompletionEvidence`)
Stores structured proof of physical completion linked to `ServiceResolution` (and optionally `CanonicalWorkOrder` and Phase 1 S3-backed `tenant.document`):
- `evidence_type`: `photo_before | photo_after | geo_checkin | supervisor_signoff | citizen_confirmation | lab_or_test_cert | contractor_job_card | other`.
- `review_status`: `pending | accepted | rejected`, audited with `reviewed_by`, `reviewed_at`, `review_note`, optional SHA-256 `evidence_sha256`, and WGS 84 capture coordinates.

### 5.3 `tenant.repeat_failure` (`RepeatFailure`)
Persists deterministic recurring infrastructure failure clusters (`indicator_only = true`, unique `(municipality_id, cluster_key)`), strictly separating genuine recurring failures (same `CanonicalAssetReference`, or same category + proximity after a prior resolution / outside open-duplicate window) from open duplicate complaints during a single outage.

### 5.4 `tenant.service_performance` (`ServicePerformance`)
Persists period-scoped KPI rollups (`municipality | region | ward | department | contractor | service_category`, keyed uniquely by `(municipality_id, period_code, scope_type, scope_key)`), storing nullable `NUMERIC` percentages/averages (`NULL` when denominator is `0`, never coerced to `0`), `is_demonstration_standards` (`AGENTS.md` C9), and documented formula references ([SERVICE_DELIVERY_INDICATORS](SERVICE_DELIVERY_INDICATORS.md)).

### 5.5 `tenant.citizen_feedback` (`CitizenFeedback`)
Zero-PII post-resolution citizen feedback (`feedback_ref` unique per tenant, `channel`: `ussd | web_portal | call_centre | walk_in | mobile_app | sms_survey`, `rating` `CHECK (rating BETWEEN 1 AND 5)`, `resolution_confirmed_by_citizen` nullable boolean, `comment_redacted`, `ward`, `region`, `submitted_at`, `is_synthetic`). Never stores complainant names, SA ID numbers, phone numbers, or email addresses (`AGENTS.md` C8).
