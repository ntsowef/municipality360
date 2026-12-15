# Municipal360 Product Catalogue

**Version:** 1.1 (Phase 5 Sprint 1)  
**Owner:** Splitz Smart Solutions  
**Related:** [PRODUCT_STRATEGY](PRODUCT_STRATEGY.md), [PHASE_4_IMPLEMENTATION_PLAN](PHASE_4_IMPLEMENTATION_PLAN.md), [PHASE_5_IMPLEMENTATION_PLAN](PHASE_5_IMPLEMENTATION_PLAN.md), [DATABASE_DESIGN](DATABASE_DESIGN.md)

---

## 1. Independent Licensing Principles

1. **Separately licensable modules:** Each of the 12 Municipal360 products is an independently licensed module in `control.module` with effective-dated `control.module_entitlement` records (`trial | active | suspended | expired | revoked`) and granular `control.feature_entitlement` toggles.
2. **Backend-enforced entitlements:** Every product GraphQL resolver and REST endpoint enforces `@RequireModule(<code>)` and `@RequireFeature(<feature>)` via `ModuleEntitlementGuard` (fail-closed; blocked accesses are recorded in `tenant.security_event`).
3. **Non-coercive technical dependencies (§5):** Shared platform capabilities (identity, tenancy, workflow, SLA, rules, exceptions, documents, notifications, audit, GIS) are provided by the Core Platform and **never** force a municipality to license unrelated domain products. In particular:
   - Licensing **M360 Indigent** does **not** require licensing **M360 Revenue** or **M360 Service** (nor **M360 Connect** when deployed in Mode 1 standalone registration & beneficiary management).
   - Licensing **M360 Revenue** does **not** require licensing **M360 Service** or **M360 Indigent**.
   - Operational connectors via **M360 Connect** remain an explicit prerequisite only where live/file external system ingestion pipelines are enabled for data-consuming assurance modules (`revenue`, `service`, `water`, `energy`, `waste`, `fleet`, `assets`, `projects`).
4. **No unfinished products exposed operationally:** Modules not yet implemented remain visible in the platform catalogue for commercial planning and licence readiness, but are **not** exposed as interactive operational workspaces in the Control Tower until their implementation phase ships.

---

## 2. Official 12-Product Catalogue

| # | Code | Product Name | Delivery Phase | Operational Readiness | Seeded Feature Codes | Commercial Prerequisite |
|---|---|---|---|---|---|---|
| 1 | `research` | **M360 Research** | Phase 2 | **Operational (Complete)** | `research.finance_benchmarks`, `research.peer_comparisons` | None |
| 2 | `connect` | **M360 Connect** | Phase 3 | **Operational (Complete — 34/34 ACs)** | `connect.ingestion_pipelines`, `connect.connector_health` | None |
| 3 | `revenue` | **M360 Revenue** | Phase 4A | **Operational (Complete — Sprints 1–3)** | `revenue.billing_reconciliation`, `revenue.meter_gap_detection`, `revenue.tariff_assurance`, `revenue.exposure_recovery` | `connect` |
| 4 | `service` | **M360 Service** | Phase 4B | **In Delivery (Sprints 4–5 Complete)** | `service.catalogue_routing`, `service.sla_assurance`, `service.duplicate_detection` | `connect` |
| 5 | `indigent` | **M360 Indigent** | Phase 4C | Planned (Sprints 7–12) | `indigent.application_workflow`, `indigent.fbs_reconciliation`, `indigent.policy_engine` | None *(Mode 1 standalone; optional Connect in Mode 2)* |
| 6 | `governance` | **M360 Governance** | Phase 5 | **In Delivery (Sprint 1 Complete — Strategic Planning & IDP)** | `governance.strategic_planning`, `governance.indicator_tracking`, `governance.audit_evidence_pack`, `governance.reform_management`, `governance.risk_compliance` | None *(independently licensable)* |
| 7 | `water` | **M360 Water** | Phase 5 | Planned | `water.water_balance` | `connect` |
| 8 | `energy` | **M360 Energy** | Phase 5 | Planned | `energy.distribution_losses` | `connect` |
| 9 | `waste` | **M360 Waste** | Phase 6 | Planned | `waste.route_assurance` | `connect` |
| 10 | `fleet` | **M360 Fleet** | Phase 6 | Planned | `fleet.trip_utilisation` | `connect` |
| 11 | `assets` | **M360 Assets** | Phase 6 | Planned | `assets.register_assurance` | `connect` |
| 12 | `projects` | **M360 Projects** | Phase 6 | Planned | `projects.milestone_tracking` | `connect` |

---

## 3. Demo Tenant Entitlement Matrix (Non-Production Only, `AGENTS.md` C7)

| Demo Tenant | Metro | Active Modules | Purpose in Automated Verification |
|---|---|---|---|
| `demo-a` | NMA (Nelson Mandela Bay) | `connect`, `research`, `revenue`, `service`, `governance` | Full licensed operational testing for M360 Research, Connect, Revenue, Service, and Governance. |
| `demo-b` | EKU (Ekurhuleni) | `connect`, `research` | Negative product-entitlement & cross-tenant isolation testing (`revenue`, `service`, `governance` calls MUST return `FORBIDDEN`). |
