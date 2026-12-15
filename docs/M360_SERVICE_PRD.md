# M360 Service — Product Requirements Document (Phase 4B)

**Version:** 2.0 (Phase 4B — Complete: Sprints 4–6 Delivered)  
**Product Code:** `service`  
**Owner:** Splitz Smart Solutions  
**Related:** [PHASE_4_IMPLEMENTATION_PLAN](PHASE_4_IMPLEMENTATION_PLAN.md), [SERVICE_DELIVERY_MODEL](SERVICE_DELIVERY_MODEL.md), [SERVICE_DELIVERY_INDICATORS](SERVICE_DELIVERY_INDICATORS.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [RECONCILIATION_ENGINE](RECONCILIATION_ENGINE.md), [WORKFLOW_ENGINE](WORKFLOW_ENGINE.md), [SLA_ENGINE](SLA_ENGINE.md), [PRODUCT_CATALOGUE](PRODUCT_CATALOGUE.md)

---

## 1. Purpose & Non-Negotiable Guardrails

M360 Service is a **read-only municipal service delivery assurance product** operating on the Municipal360 Core Platform and M360 Connect. It reconciles service requests and field work orders from authoritative municipal CRM and FSM applications against configurable municipal service catalogues, council-approved service standards, and departmental/ward routing rules — surfacing evidence-backed **indicators for review** without replacing operational CRM/FSM tools.

Non-negotiable operational constraints (`AGENTS.md` C1–C13):
- **Not a replacement citizen reporting application (Phase 4 §7, C3):** Existing municipal CRM, call centre, and field service management (FSM) systems remain the authoritative systems of record. M360 Service ingests via M360 Connect and never mutates upstream tickets or dispatches crews.
- **Indicators for review only (C4):** Routing mismatches, spatial duplicate clusters, stale requests, overdue incidents, and repeat infrastructure failure signals carry `indicatorOnly = true`. The platform never automatically closes, merges, cancels, or reroutes citizen complaints.
- **Configuration, not customisation (C1):** Service domains, categories, subcategories, municipal service standards, and departmental/ward routing matrices are stored as tenant-scoped, versioned, effective-dated records — zero municipality-specific `if` branches in code.
- **Verify before you calculate (C9):** Unless backed by a cited municipal council resolution or published SDBIP/service charter reference (`councilResolutionRef`), service standard target minutes are explicitly labelled `isDemonstrationTarget = true` (demonstration targets, never misrepresented as official municipal SLA obligations).
- **Legitimate repeat complaints & multi-work-order incidents (Phase 4 §7):** Repeated complaints on the same property/asset after prior resolution or across distinct operational events are explicitly distinguished from open spatial/temporal duplicate clusters, and categories declare `allowsMultipleWorkOrders` where legitimate multi-crew dispatches occur.
- **Reported vs verified resolution:** A source CRM/FSM `resolved` or `closed` status is never equated to an independently verified physical resolution (enforced in Sprint 6 via `ServiceResolution` and `CompletionEvidence`).
- **POPIA minimisation (C8):** Service request intelligence operates on canonical operational references (`externalReference`, category, ward, department, coordinates, timestamps) without storing or exposing complainant PII in operational intelligence tables or telemetry labels.

---

## 2. Functional Scope by Sprint

| Sprint | Scope | Key Capabilities |
|---|---|---|
| **Sprint 4 (Implemented)** | Service Catalogue, Municipal Service Standards, Departmental Routing & Service Request Intelligence | Hierarchical `ServiceCategory` (categories & subcategories across water, electricity, sanitation, roads, waste, streetlights, stormwater, parks/recreation, environmental, other), versioned effective-dated `ServiceStandard` with PostgreSQL `btree_gist` non-overlap constraint (`isDemonstrationTarget` vs `councilResolutionRef`), configurable `ServiceRoutingConfig` (category × geoArea × priority → authoritative `OrgUnit`/department/escalation unit), pure-TS `@m360/service-engine` intelligence evaluator (incorrect routing, spatial/temporal duplicate cluster vs legitimate repeat complaint, stale requests, overdue incidents, reopened incidents, backlog ageing buckets), 10 GraphQL operations, Control Tower `ServiceWorkspacePanel` (5 sub-tabs), live `pnpm service:sprint4-demo`, and real PostGIS/Valkey Testcontainers suites. |
| **Sprint 5 (Implemented)** | Work Order Reconciliation, SLA Monitoring, Backlog Snapshots & Escalations | Cross-system `CanonicalServiceRequest` ↔ `CanonicalWorkOrder` reconciliation (`@m360/service-engine`: missing work orders, duplicate work orders strictly separated from legitimate multi-work-order dispatches, status inconsistencies, stale work orders, orphan work orders, missing completion evidence — 100% precision/recall/F1 across all 8 SA metros, `indicatorOnly = true`), SLA clock evaluation & multi-level escalations with outage flood suppression reusing Phase 3 `@m360/workflow-engine`, `SLAClock`, `SLAEvent`, `Escalation`, and `NotificationRepository`, forced-RLS `ServiceBacklogSnapshot` (**98/98 tables**), BullMQ `service-assurance` processor + transactional outbox, 10 Sprint 5 GraphQL operations (**20 M360 Service ops**), Control Tower *Work Orders & Reconciliation*, *Backlog Snapshots*, *SLA Monitoring*, and *Escalations* tabs, `service-sprint5.int-spec.ts`, and live `pnpm service:sprint5-demo`. |
| **Sprint 6 (Implemented)** | Ward/Regional/Departmental/Contractor Intelligence, Resolution Verification & Service Delivery Control Tower | 5 forced-RLS tenant tables (`ServiceResolution` with PostgreSQL Segregation of Duties `svc_res_sod_chk` distinguishing reported vs independently verified resolution, `CompletionEvidence` optionally referencing Phase 1 S3 `Document`, `RepeatFailure` clustering separating recurring infrastructure failures from open duplicate tickets, `ServicePerformance` multi-dimensional rollups with `decimal.js` NULL-preserving KPIs, and zero-PII `CitizenFeedback`), `docs/SERVICE_DELIVERY_INDICATORS.md`, small-count (`n < 5`) suppressed GIS intelligence, 12 Sprint 6 GraphQL ops (**32 total M360 Service ops**), non-coercive `GET /api/v1/service/reports/:id/download` + OWASP-safe 5-sheet XLSX/CSV `ServiceReportService`, MapLibre GL JS Service Map + Service Delivery Control Tower UI (13-tab workspace), `service-sprint6.int-spec.ts`, and live `pnpm service:sprint6-demo`. |

---

## 3. Product Entitlements & Target Roles

### Licensed Features (`control.module_feature`, product `service`)
- `service.catalogue_routing`: Hierarchical municipal service catalogue and departmental/geographic routing configurations.
- `service.sla_assurance`: Versioned municipal service standards, SLA target evaluation, and service request assurance queries.
- `service.duplicate_detection`: Spatial/temporal duplicate clustering, legitimate repeat complaint classification, and service request intelligence indicators.

### Permissions (`@m360/permissions`)

| Permission Code | Action / Subject | Default Built-In Roles |
|---|---|---|
| `service:read` | `read` on `ServiceCategory`, `ServiceStandard`, `ServiceRequest` | `tenant_admin`, `analyst`, `investigator`, `verifier`, `executive_viewer`, `auditor`, `integration_operator` |
| `service:manage` | `manage` on `ServiceCategory`, `ServiceStandard` | `tenant_admin` *(plus `analyst` granted `create`/`update` on `ServiceCategory` and `ServiceStandard`)* |
| `service:verify` | `verify` on `ServiceRequest` | `tenant_admin`, `verifier` *(reserved for independent resolution verification with maker ≠ checker SoD)* |

`research_viewer` and `platform_admin` receive **zero** access to M360 Service tenant data (enforced in `tests/security/authorisation-matrix.yaml`).
