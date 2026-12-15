# Phase 4 Implementation Plan — M360 Revenue, M360 Service & M360 Indigent

**Status:** Active (**Phase 4A COMPLETE [Sprints 1–3]**; **Phase 4B COMPLETE [Sprints 4–6]**; **Phase 4C Sprints 7–9 COMPLETE**; Phase 4C Sprints 10–13 pending phased sign-off)  
**Owner:** Splitz Smart Solutions Architecture & Engineering  
**Decision Record:** [ADR-0024](adr/0024-phase4-revenue-service-indigent-architecture.md)  
**Related:** [PRODUCT_CATALOGUE](PRODUCT_CATALOGUE.md), [M360_REVENUE_PRD](M360_REVENUE_PRD.md), [REVENUE_DATA_MODEL](REVENUE_DATA_MODEL.md), [TARIFF_ENGINE](TARIFF_ENGINE.md), [FINANCIAL_RECONCILIATION](FINANCIAL_RECONCILIATION.md), [REVENUE_ASSURANCE_RULES](REVENUE_ASSURANCE_RULES.md), [M360_SERVICE_PRD](M360_SERVICE_PRD.md), [SERVICE_DELIVERY_MODEL](SERVICE_DELIVERY_MODEL.md), [SERVICE_DELIVERY_INDICATORS](SERVICE_DELIVERY_INDICATORS.md), [CANONICAL_DATA_MODEL](CANONICAL_DATA_MODEL.md), [RECONCILIATION_ENGINE](RECONCILIATION_ENGINE.md), [RULES_ENGINE](RULES_ENGINE.md), [WORKFLOW_ENGINE](WORKFLOW_ENGINE.md), [SLA_ENGINE](SLA_ENGINE.md), [SECURITY](SECURITY.md), [COST_MODEL](COST_MODEL.md)

---

## 1. Existing Functionality Assessment (Phases 1, 2 & 3 Verification)

An automated inspection of the live repository (`c:\Development\Municipal360`) verified the exact state of Phases 1–3 prior to starting Phase 4:

| Phase / Track | Verified Status | Verified Evidence in Repository |
|---|---|---|
| **Phase 1 — Core Platform** | **100% Complete** | Control-plane multi-tenancy (`m360_platform`), forced-RLS tenant pool (`m360_tenant_pool`), OIDC + MFA (`@m360/auth`), 3-layer CASL RBAC/ABAC (`@m360/permissions`), versioned `btree_gist` Configuration Engine (`@m360/validation`), PostGIS `GeoArea`, hash-chained `AuditEvent`, `SecurityEvent`, `Notification`, S3 `Document` storage (`@m360/storage`), Transactional Outbox + BullMQ + Idempotency + Job history, OpenTelemetry/Prometheus/Grafana (`@m360/telemetry`), `pnpm db:backup` / `db:restore-verify`, Next.js 16 Control Tower. |
| **Phase 2 — M360 Research (Sprints 1–6)** | **100% Complete** (`18/18` ACs) | 9 authorised public data sources, declaratively partitioned `reference.mfa_fact` (993,060 live Silver rows across 8 metros reconciled to R0.00), 9 Silver analytical views, 4 Gold materialized views, 10 versioned indicators, Stats SA Census 2022 demographics, OCDS procurement/supplier intelligence, Research Documents/Findings/Technology Landscape, control-plane isolated Internal Business Opportunities, 7-sheet Executive Dossier XLSX export, live benchmarks (`p95 = 670.5 ms`, `288 MB` Peak RSS on 100k streaming CSV), 10-panel Grafana dashboard. |
| **Phase 3 — M360 Connect (Sprints 1–5)** | **Sprints 1–5 Built** (`77` forced-RLS tenant tables before Phase 4) | `@m360/integration-sdk` (9 connectors: REST, Webhook, CSV, JSON, GraphQL, zero-CVE OOXML Excel, chrooted SFTP, Simulated CRM/FSM), `@m360/canonical-models`, `@m360/data-validation` (8-dimension DQ), `@m360/reconciliation` (100% precision/recall; 100k records in 637 ms), `@m360/rules-engine` (closed-grammar JSON AST + 12 baseline rules + SHA-256 exception fingerprinting + DB-enforced SoD), `@m360/workflow-engine` (state-machine workflow engine, 3-category SA working-day/holiday SLA clocks, multi-level escalations with outage-flood suppression). |
| **Phase 3 — Sprint 6 (Connect Closeout & Load/Perf Sign-Off)** | **100% Complete (`34/34` ACs)** | `IntegrationGatewayAgent`, CTE-optimised Control Tower (`p95 = 653.6 ms < 750 ms`), 3 CSV/XLSX Connect reports, authenticated SSE stream, 12-panel Grafana dashboard, live `pnpm benchmark:connect`, and `pnpm db:backup && pnpm db:restore-verify` all completed and verified. |
| **Phase 3 — Indigent Management Foundation Amendment** | **NOT Incorporated (Gap Identified)** | Confirmed directly from code: `seed-control.ts` contained only 11 products (`indigent` was missing); `docs/PRODUCT_CATALOGUE.md`, `docs/M360_INDIGENT_PRD.md`, and `docs/INDIGENT_POLICY_RESEARCH.md` did not exist; `CanonicalEntityType` lacked Indigent & full Revenue entity slots (`property_reference`, `meter`, `tariff`, `billing_record`, `vending_transaction`, `household`, `indigent_application`, `indigent_beneficiary`, `subsidy_transaction`). |

---

## 2. Phase 4 Architecture Gap Analysis

| Domain | Existing Capability | Gap for Phase 4 (4A / 4B / 4C) | Resolution Strategy |
|---|---|---|---|
| **Product Catalogue & Commercial Independence (§5)** | 11 modules seeded in `control.module`; hard `moduleDependency` from operational products to `connect`. | Missing 12th product `indigent` (`M360 Indigent`), missing granular Phase 4A/4B/4C feature codes, and risk of coercive commercial bundling across Revenue/Service/Indigent. | Add `indigent` + granular features in `seed-control.ts` and document in `docs/PRODUCT_CATALOGUE.md`. Keep `indigent` commercially independent (Mode 1 standalone needs no `revenue`/`service`/`connect` licence; Mode 2 optionally consumes `connect`). Hide unfinished products from operational Control Tower tabs until implemented. |
| **Revenue Master & Tariff Precision (§6, §13)** | Canonical slots only (`billing_account`, `meter_reading`, `payment_transaction`); no forced-RLS Revenue tables, no stepped tariff calculator, no synthetic billing/metering connectors. | Need forced-RLS tenant tables (`customer_account`, `property_reference`, `account_property_link`, `meter`, `tariff`, `tariff_version`, `tariff_component`), non-overlapping effective dates (`btree_gist`), exact `decimal.js` stepped inclined-block/VAT tariff engine, POPIA-masked account display, and simulated billing/metering connectors. | **Delivered in Phase 4A Sprint 1** (`@m360/revenue-engine`, `20261218000000_phase4a_sprint1_revenue_foundation`, `SimulatedBillingConnector`, `SimulatedMeteringConnector`, `apps/api/src/modules/revenue`, `RevenueWorkspacePanel`). |
| **Revenue Transactional Reconciliation & Exposure (§6, Sprints 2–3)** | `@m360/reconciliation`, `@m360/rules-engine`, `Exception`, `WorkflowInstance` already exist. | Need `billing_period`, `meter_reading`, `consumption_record`, `billing_record`, `payment`, `payment_allocation`, `vending_transaction`, `revenue_assessment`, `financial_exposure` (with overlap deduplication), and `revenue_recovery` (strictly distinct from exposure per `AGENTS.md` C5). | Scheduled for **Phase 4A Sprints 2–3**, reusing Connect's Reconciliation, Rules, Exception, and Workflow engines without duplicating engine code. |
| **Service Delivery Assurance (§7, Sprints 4–6)** | `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `SLAClock`, `Escalation`, `GeoArea` already exist! | Need `service_category`, `service_standard`, `service_resolution`, `completion_evidence`, `service_backlog_snapshot`, `repeat_failure`, `service_performance`, `citizen_feedback`, and Service Control Tower / MapLibre ward heatmaps. | Scheduled for **Phase 4B Sprints 4–6**, directly composing Phase 3 `CanonicalServiceRequest`, `CanonicalWorkOrder`, `WorkflowEngine`, and `SLAEngine`. |
| **Indigent Management & FBS Assurance (§8–11, Sprints 7–12)** | `ConfigItem`/`ConfigVersion`, `WorkflowDefinition`, `Document`, `AuditEvent`, `GeoArea`, `ReconciliationRun` exist. | Missing Phase 3 Indigent amendment (`docs/M360_INDIGENT_PRD.md`, `docs/INDIGENT_POLICY_RESEARCH.md`), 25 Indigent domain tables (Households, Policy Versions, Applications, Verification Requests, Beneficiaries, Benefit Packages/Allocations, Subsidies, Debt Relief, Renewals, Appeals), POPIA sensitive-field encryption/suppression, and non-auto-reject degraded-verification workflow. | Catalogue slot & entity contracts added in Sprint 1; Indigent PRD & policy research authored before Sprint 7; full Indigent delivery across **Phase 4C Sprints 7–12**. |
| **POPIA Privacy & Small-Cell Suppression (§16–17)** | `UserProfile` identifier masking + `pii:unmask` audited permission; `SecurityEvent` logging; zero PII in telemetry. | Need `revenue:unmask` field-level protection for `CustomerAccount`, zero-PII metric labels, household-level location restriction, and small-cell (`n < 5`) geographic suppression for public/executive maps. | `revenue:unmask` & masked `accountHolderDisplay` shipped in Sprint 1; field-level encryption for SA ID hashes & small-cell map suppression scheduled for Sprint 7 / Sprint 12. |

---

## 3. Missing Prerequisites (Tracked Explicitly)

1. **Phase 3 Indigent Foundation Amendment (Partially resolved in Sprint 1):**
   - *Resolved now:* `indigent` added as the 12th product in `control.module` with initial feature flags (`indigent.application_workflow`, `indigent.fbs_reconciliation`, `indigent.policy_engine`) and non-coercive dependency rules; `docs/PRODUCT_CATALOGUE.md` created; canonical entity slots documented.
   - *Remaining before Sprint 7:* Author `docs/M360_INDIGENT_PRD.md`, `docs/INDIGENT_POLICY_RESEARCH.md`, `docs/INDIGENT_DATA_MODEL.md`, `docs/INDIGENT_POLICY_ENGINE.md`, and `docs/FREE_BASIC_SERVICES_ASSURANCE.md` citing verified municipal indigent policies (`AGENTS.md` C9).
2. **Phase 3 Sprint 6 Connect Closeout:**
   - Complete Connect 100k–1M record k6/worker performance benchmark and Connect Grafana dashboard before customer pilots.
3. **External Interface & Legal Prerequisites (`docs/ASSUMPTIONS_AND_DEPENDENCIES.md`):**
   - No live connection to municipal ERP/SAP/CRM/billing/vending systems or Home Affairs/SARS/SASSA/Eskom (`AGENTS.md` C3, C12). All Phase 4 development uses synthetic connectors and approved deterministic fixtures (`is_synthetic = true`, C7).
   - No paid infrastructure provisioned without written approval (`AGENTS.md` C11).

---

## 4. Shared Service Dependency Analysis

Phase 4 strictly reuses Phase 1–3 shared services (zero duplicate engine implementations, §4):

| Shared Platform Capability | Source Package / Module | Reused by M360 Revenue (4A) | Reused by M360 Service (4B) | Reused by M360 Indigent (4C) |
|---|---|---|---|---|
| **AuthN, MFA & Tenant RLS** | `@m360/auth`, `TenancyModule`, `withTenant` | Mandatory on all resolvers & repos | Mandatory | Mandatory |
| **CASL 3-Layer AuthZ + Entitlements** | `@m360/permissions`, `ModuleEntitlementGuard` | `@RequireModule('revenue')`, `revenue:*` perms | `@RequireModule('service')`, `service:*` perms | `@RequireModule('indigent')`, `indigent:*` perms |
| **Org Hierarchy & PostGIS Geography** | `OrgUnitModule`, `GeoModule` (`tenant.geo_area`) | Ward/region & billing org links | Ward/regional/departmental SLA views | Coverage maps (aggregated & suppressed) |
| **Connector SDK & Source Registry** | `@m360/integration-sdk`, `ConnectModule` | `SimulatedBillingConnector`, `SimulatedMeteringConnector` | `SimulatedCrmConnector`, `SimulatedFsmConnector` | Existing indigent register / optional verification adapters |
| **Schema, Mapping, DQ & Reconciliation** | `@m360/canonical-models`, `@m360/data-validation`, `@m360/reconciliation` | Account↔Property, Consumption↔Billing, Payment↔Account | ServiceRequest↔WorkOrder reconciliation | Beneficiary↔Account↔Meter↔Subsidy reconciliation |
| **Business Rules & Exceptions** | `@m360/rules-engine`, `ExceptionRepository` | 12+ Revenue assurance rules & deduplicated exceptions | Stale/duplicate/reopened/missing-evidence exceptions | Duplicate beneficiary, expired registration, missing FBS exceptions |
| **Workflow & SLA Engines** | `@m360/workflow-engine`, `WorkflowRepository`, `SlaEscalationRepository` | Investigation → Verification → Recovery confirmation | Incident escalation, SLA clocks & verification | Application → Assessment → Review → Approval / Appeals |
| **Documents, Notifications & Audit** | `DocumentModule`, `NotificationModule`, `AuditRepository`, `SecurityEventRepository` | Tariff council resolution PDFs, recovery proof, unmask audits | Completion photos/sign-offs, SLA breach alerts | Supporting docs, field verification proof, decision trail |
| **Observability & Jobs** | `@m360/telemetry`, `OutboxRepository`, BullMQ | `m360_revenue_*` low-cardinality metrics, OTel spans | `m360_service_*` metrics | `m360_indigent_*` metrics (zero PII in labels) |

---

## 5. Updated Prisma Model Proposal (Tenant Schema — All Forced RLS)

All Phase 4 models live in `packages/database/prisma/tenant/schema.prisma` (`@@schema("tenant")`), carry `municipalityId @db.Uuid`, composite `@@unique([municipalityId, id])`, composite tenant-scoped FKs, `isSynthetic Boolean @default(false)`, `Decimal(18,2)` (money) / `Decimal(18,6)` (unit rates), UTC `Timestamptz(6)`, and forced PostgreSQL RLS + `m360_app` grants.

### Phase 4A — M360 Revenue
- **Sprint 1 (Implemented Now — 7 forced-RLS tables):**
  1. `CustomerAccount` (`tenant.customer_account`): masked holder display, account number, holder type, status, ward/GeoArea/OrgUnit references, credit control status, indigent flag, effective dates, Bronze→Silver source lineage (`sourceSystemId`, `lineageBatchId`, `sourceRecordRef`), `dataClassification = restricted_pii`.
  2. `PropertyReference` (`tenant.property_reference`): SG21/erf property key, erf/portion, suburb, ward/GeoArea link, property category, `marketValuationZar Decimal(18,2)`, valuation date, `extentSqm Decimal(14,2)`, WGS 84 lat/lng, effective dates, source lineage.
  3. `AccountPropertyLink` (`tenant.account_property_link`): effective-dated M:N linkage (`owner | tenant | managing_agent | body_corporate | informal_occupant`), `isPrimary`.
  4. `Meter` (`tenant.meter`): meter number, `serviceType` (`water | electricity | bulk_water | bulk_electricity`), `meterKind` (`conventional | prepaid | smart_ami | bulk_check`), status, links to `CustomerAccount`, `PropertyReference`, and `Tariff`, `unitOfMeasure`, `multiplier Decimal(12,4)`, install/decommission timestamps, source lineage.
  5. `Tariff` (`tenant.tariff`): municipality-scoped tariff header (code, name, service type, customer category, unit of measure, active flag).
  6. `TariffVersion` (`tenant.tariff_version`): effective-dated `[effective_from, effective_to)` schedule with PostgreSQL `EXCLUDE USING gist` preventing overlapping `approved`/`active` schedules, `vatRatePct Decimal(5,2)`, council resolution reference, `scheduleSha256`, approval metadata.
  7. `TariffComponent` (`tenant.tariff_component`): ordered charge components (`fixed_basic | stepped_tier | flat_unit | demand_charge | free_basic_allowance`), `tierMinUnits`, `tierMaxUnits`, `rateZar Decimal(18,6)`, `isVatExempt`, optional `seasonCode`.
- **Sprint 2 (Implemented — 7 forced-RLS tables):** `BillingPeriod`, `MeterReading`, `ConsumptionRecord`, `BillingRecord`, `Payment`, `PaymentAllocation`, `VendingTransaction` (migration `20261218100000_phase4a_sprint2_revenue_transactions`, **91/91 forced-RLS tables verified**).
- **Sprint 3 (Implemented — 3 forced-RLS tables):** `RevenueAssessment`, `FinancialExposure` (with deterministic overlap-group deduplication and FK to shared `tenant.exception`), `RevenueRecovery` (strictly gated by dual-layer SoD & PostgreSQL `rev_rec_sod_chk`, `AGENTS.md` C5; migration `20261218200000_phase4a_sprint3_exposure_recovery`, **94/94 forced-RLS tables verified**).

### Phase 4B — M360 Service (COMPLETE — Sprints 4–6)
- Reuses `CanonicalServiceRequest`, `CanonicalWorkOrder`, `CanonicalAssetReference`, `OrgUnit`, `GeoArea`, `SLAClock`, `SLAEvent`, `Escalation`.
- **Sprint 4 (Implemented — 3 forced-RLS tables → 97/97 verified):** `ServiceCategory` (hierarchical self-FK), `ServiceStandard` (`btree_gist` `svc_std_active_no_overlap`, `isDemonstrationTarget` C9 flag), `ServiceRoutingConfig` (`btree_gist` `svc_rte_active_scope_excl`; migration `20261219000000_phase4b_sprint4_service_foundation`).
- **Sprint 5 (Implemented — 1 forced-RLS table, 105/105 total verified):** `ServiceBacklogSnapshot` (ageing-bucket-sum CHECK constraint, composite FKs, unique `(municipalityId, snapshotDate, scopeKey)`; migration `20261219100000_phase4b_sprint5_service_backlog_snapshot`), directly reusing Phase 3 `CanonicalWorkOrder`, `SLAClock`, `SLAEvent`, and `Escalation` (adding `ESC-SVC-SLA-001` service-delivery escalation ladder).
- **Sprint 6 (Implemented — 5 forced-RLS tables → 110/110 total verified):** `ServiceResolution` (DB-enforced SoD `svc_res_sod_chk` & `svc_res_ver_flag_chk`), `CompletionEvidence`, `RepeatFailure` (`rep_fail_ind_chk`), `ServicePerformance` (`svc_perf_scope_chk`/`svc_perf_pct_chk`), zero-PII `CitizenFeedback` (`cit_fb_rating_chk`; migration `20261220100000_phase4b_sprint6_service_control_tower`).

### Phase 4C — M360 Indigent (Sprints 7–9 Implemented; Sprints 10–12 Proposed)
- **Sprint 7 (Implemented — 6 forced-RLS tables → 123/123 total verified):** `IndigentPolicy`, `IndigentPolicyVersion` (`btree_gist` `ind_pol_ver_active_no_overlap`, DB SoD `ind_pol_ver_sod_chk`, C9 `ind_pol_ver_c9_chk`), `EligibilityCriteria`, `Household` (explicitly supporting accountless & informal households), `HouseholdMember` (tenant-salted SHA-256 ID hashing & NULL-preserving declared monthly income), `IndigentApplication` (multi-channel, pinned to immutable policy snapshots; migration `20261221000000_phase4c_sprint7_indigent_foundation`).
- **Sprint 8 (Implemented — 6 forced-RLS tables → 135/135 total verified):** `IncomeDeclaration` (reusing Phase 1 `Document`, preserving `NULL ≠ 0`), `SocioeconomicAssessment` (transparent non-composite profile), `EligibilityAssessment` (policy-pinned, DB SoD `elig_assess_sod_chk`, `elig_assess_human_review_chk`, `elig_assess_ind_only_chk`), `VerificationRequest`, `VerificationResult` (strictly simulated adapters, `ver_res_no_autoreject_chk` for Scenario #16), `FieldVerification` (reusing Phase 1 `Document`; migration `20261221200000_phase4c_sprint8_indigent_assessment_verification`).
- **Sprint 9 (Implemented — 6 forced-RLS tables → 146/146 total verified):** `Beneficiary` (POPIA-masked, supporting accountless & informal households), `IndigentRegistration` (DB SoD `ind_reg_sod_chk`, `ind_reg_date_window_chk`, `ind_reg_services_prot_chk` C4 non-disconnection guard, mandatory suspend/deregister reasons), `RenewalApplication` (`ren_app_sod_chk`, Scenario #14), `Reassessment` (`NULL ≠ 0`, `reass_sod_chk`, `reass_human_rev_chk`), `Appeal` (policy appeal-window deadline, Scenario #15), `AppealDecision` (dual DB SoD `app_dec_sod_orig_chk` & `app_dec_sod_lodge_chk`; migration `20261221300000_phase4c_sprint9_indigent_beneficiaries_renewals_appeals`).
- **Sprints 10–12 (Proposed):** `BenefitType`, `BenefitPackage`, `BenefitAllocation`, `SubsidyTransaction`, `SubsidyBudget`, `SubsidyReconciliation`, `DebtReliefApplication`.

---

## 6. Phase 4 Implementation Backlog (13 Sprints)

| Sprint | Product | Scope Summary |
|---|---|---|
| **Sprint 1** *(Complete)* | 4A Revenue | Product catalogue (`indigent` + `revenue` features), `@m360/revenue-engine` (canonical schemas + exact `decimal.js` stepped historical tariff engine + 8-metro synthetic dataset), 7 forced-RLS master/tariff tables + `btree_gist` non-overlap, `RevenueMasterRepository`, `SimulatedBillingConnector` & `SimulatedMeteringConnector`, 12 GraphQL operations + blocking auth matrix, Control Tower `RevenueWorkspacePanel`, unit/Testcontainers suites, live `pnpm revenue:sprint1-demo`. |
| **Sprint 2** *(Complete)* | 4A Revenue | `BillingPeriod`, `MeterReading`, `ConsumptionRecord`, `BillingRecord`, `Payment`, `PaymentAllocation`, `VendingTransaction` (7 forced-RLS tables → 91/91 verified); pure `Decimal.js` reconciliation engine across 8 discrepancy classes (100% precision/recall/F1 across all 8 SA metros); 9 GraphQL ops + BullMQ `revenue-reconciliation` processor + transactional outbox; Control Tower `RevenueTransactionsPanel` (Billing Assurance, Readings & Consumption, Payments & Vending, Reconciliation); live `pnpm revenue:sprint2-demo` & `revenue-sprint2.int-spec.ts`. |
| **Sprint 3** *(Complete)* | 4A Revenue | All 12 configurable revenue rules (`M360-REV-001`..`012` on shared `BusinessRule`), 3 forced-RLS tables (`RevenueAssessment`, overlap-deduplicated `FinancialExposure` linked to shared `Exception`, `RevenueRecovery` with DB `rev_rec_sod_chk` SoD → **94/94 verified**), `revenue:verify`, 10 GraphQL ops (**31 Revenue ops**), non-coercive `/api/v1/revenue/reports/:id/download`, 5-sheet OWASP-safe XLSX pack, 13-tab Revenue Control Tower UI, `revenue-sprint3.int-spec.ts` & live `pnpm revenue:sprint3-demo`. |
| **Sprint 4** *(Complete)* | 4B Service | `ServiceCategory`, `ServiceStandard` (`btree_gist` non-overlap), `ServiceRoutingConfig` (3 forced-RLS tables → **97/97 verified**); pure-TS `@m360/service-engine` (17/17 tests, 100% lines); `service:read`/`manage`/`verify`; 10 GraphQL ops (**247 ops × 6 roles = 1 482 live matrix checks**); Control Tower `ServiceWorkspacePanel` (5 sub-tabs); `service-sprint4.int-spec.ts` & live `pnpm service:sprint4-demo`. |
| **Sprint 5** *(Complete)* | 4B Service | `ServiceBacklogSnapshot` (1 forced-RLS table with ageing-bucket-sum CHECK → **105/105 verified**); SR↔WO reconciliation across 6 indicator-only classes separating legitimate multi-WO dispatches from duplicates (`@m360/service-engine` 26/26 tests, 99.17% lines, 100% precision/recall/F1); shared Phase 3 SLA monitoring & flood-suppressed escalations (`ESC-SVC-SLA-001`); 10 Sprint 5 GraphQL ops (**20 Service ops**, **273 ops × 6 roles = 1 638 live matrix checks**); BullMQ `service-assurance` worker & transactional outbox; Control Tower 9-tab `ServiceWorkspacePanel`; `service-sprint5.int-spec.ts` & live `pnpm service:sprint5-demo`. |
| **Sprint 6** *(Complete)* | 4B Service | `ServiceResolution` (DB SoD `svc_res_sod_chk`), `CompletionEvidence`, `RepeatFailure`, `ServicePerformance`, zero-PII `CitizenFeedback` (5 forced-RLS tables → **110/110 verified**); `@m360/service-engine` 29/29 tests (99.04% lines), `docs/SERVICE_DELIVERY_INDICATORS.md` (8 documented formulas `SVC-IND-01`..`08`), 15 Sprint 6 GraphQL ops (**35 Service ops**, **304 ops × 6 roles = 1 824 live matrix checks**), non-coercive `/api/v1/service/reports/:id/download`, OWASP-safe 5-sheet XLSX `ServiceReportService`, offline MapLibre `ServiceSpatialMap` (POPIA `< 5` suppression) + 13-tab `ServiceWorkspacePanel`, `service-sprint6.int-spec.ts` (4/4) & live `pnpm service:sprint6-demo`. |
| **Sprint 7** *(Complete)* | 4C Indigent | Pre-Sprint-7 docs (`M360_INDIGENT_PRD.md`, `INDIGENT_POLICY_RESEARCH.md`, `INDIGENT_DATA_MODEL.md`, `INDIGENT_POLICY_ENGINE.md`); `@m360/indigent-engine` (6/6 tests, 100% lines); `@m360/permissions` (`indigent:read`/`manage`/`approve`/`verify`/`unmask`); 6 forced-RLS tables (`indigent_policy`, `indigent_policy_version` with `btree_gist`/SoD/C9, `eligibility_criteria`, `household`, `household_member`, `indigent_application` → **123/123 verified**); 15 Sprint 7 GraphQL ops (**319 ops × 6 roles = 1 914 live matrix checks**); Control Tower `IndigentWorkspacePanel` (4 sub-tabs, POPIA masking & audited unmask); `indigent-sprint7.int-spec.ts` (5/5) & live `pnpm indigent:sprint7-demo`. |
| **Sprint 8** *(Complete)* | 4C Indigent | `IncomeDeclaration` (Phase 1 `Document` reuse, `NULL ≠ 0`), `SocioeconomicAssessment` (non-composite `Decimal.js`), `EligibilityAssessment` (policy-pinned, DB SoD `elig_assess_sod_chk`, `elig_assess_human_review_chk`, `elig_assess_ind_only_chk`), `VerificationRequest`, `VerificationResult` (strictly simulated adapters, `ver_res_no_autoreject_chk` for Scenario #16), `FieldVerification` (6 forced-RLS tables → **135/135 verified**); `@m360/indigent-engine` (11/11 tests, 97.53% lines); zero-PII `recordIndigentAssessment` telemetry (`metrics.ts` 100% lines); 15 Sprint 8 GraphQL ops (**30 Indigent ops**, **348 ops × 6 roles = 2 088 live matrix checks**); Control Tower `IndigentAssessmentPanel` extending `IndigentWorkspacePanel` to **7 sub-tabs**; `indigent-sprint8.int-spec.ts` (4/4) & live `pnpm indigent:sprint8-demo`. |
| **Sprint 9** *(Complete)* | 4C Indigent | `Beneficiary` (POPIA-masked, accountless support), `IndigentRegistration` (DB SoD `ind_reg_sod_chk`, C4 non-disconnection `ind_reg_services_prot_chk`), `RenewalApplication` (`ren_app_sod_chk`, Scenario #14), `Reassessment` (`NULL ≠ 0`, `reass_sod_chk`), `Appeal` & `AppealDecision` (dual DB SoD `app_dec_sod_orig_chk`/`app_dec_sod_lodge_chk`, Scenario #15; 6 forced-RLS tables → **146/146 verified**); `@m360/indigent-engine` (**17/17 tests, 96.19% lines**); zero-PII `recordIndigentLifecycle` telemetry (`metrics.ts` 100% lines); 15 Sprint 9 GraphQL ops (**45 Indigent ops**, **376 ops × 6 roles = 2 256 live matrix checks**); Control Tower `IndigentLifecyclePanel` extending `IndigentWorkspacePanel` to **10 sub-tabs** (**4/4 Indigent + Shell Jest suites, 9/9 tests**, Next.js 16.5.1 build); `indigent-sprint9.int-spec.ts` (4/4) & live `pnpm indigent:sprint9-demo` (ALL 6 checks). |
| **Sprint 10** *(Next)* | 4C Indigent | `BenefitType`, `BenefitPackage`, `BenefitAllocation`, municipal account & meter associations (including shared/communal/informal meters per policy), `DebtReliefApplication`. |
| **Sprint 11** | 4C Indigent | `SubsidyTransaction`, `SubsidyBudget`, `SubsidyReconciliation` (approved vs allocated vs billed vs redeemed vs delivered), duplicate beneficiary & missing-FBS exception management. |
| **Sprint 12** | 4C Indigent | Subsidy expenditure dashboards, PostGIS/MapLibre aggregated & small-cell-suppressed Coverage Map, AGSA/MFMA audit reports & Indigent Control Tower. |
| **Sprint 13** | All Phase 4 | Integrated 16-scenario 8-metro synthetic demonstration, POPIA/OWASP security review, 1M-record / 100-user k6 performance verification, backup/restore DR test, complete documentation & pilot readiness sign-off. |

---

## 7. Phase 4A — Sprint 1 Checklist & Acceptance Criteria

### Checklist
- [x] Product catalogue extended to all 12 products (`indigent` added without coercive cross-product dependencies; `revenue` features updated).
- [x] `@m360/revenue-engine` pure-TS package created with strict Zod canonical schemas, exact `decimal.js` stepped historical tariff engine, and deterministic 8-metro synthetic dataset generator (`is_synthetic = true`, zero real PII).
- [x] 7 forced-RLS tenant tables (`customer_account`, `property_reference`, `account_property_link`, `meter`, `tariff`, `tariff_version` with `btree_gist` non-overlap, `tariff_component`) deployed via migration `20261218000000_phase4a_sprint1_revenue_foundation` with zero Prisma drift & 100% `db:check-rls` compliance.
- [x] `RevenueMasterRepository` (`TenantTx`-only) + `seedDemoTenantRevenueSprint1` implemented.
- [x] `SimulatedBillingConnector` & `SimulatedMeteringConnector` added to `@m360/integration-sdk`.
- [x] 12 Revenue GraphQL operations gated by `@RequireTenant()`, `@RequireModule('revenue')`, `@RequireFeature(...)`, and CASL `@CheckPolicies(...)`; blocking YAML authorisation matrix updated and verified live.
- [x] Control Tower `RevenueWorkspacePanel` dynamically gated by `revenue` product entitlement & `revenue:read` permission (Overview, Customer Accounts with POPIA masking, Properties, Meters, Tariffs & Historical Calculator).
- [x] Automated unit tests (`@m360/revenue-engine`, `@m360/permissions`, `@m360/integration-sdk`), Testcontainers PostGIS/Valkey integration tests (`revenue-sprint1.int-spec.ts`, `cross-tenant.int-spec.ts`, `tenant-rls.int-spec.ts`), Control Tower component tests & Playwright WCAG 2.2 AA, and live `pnpm revenue:sprint1-demo`.

### Acceptance Criteria
1. `demo-a` (licensed for `revenue`) can read/manage accounts, properties, meters, tariffs, run historical tariff calculations, and import synthetic billing/metering baselines; `demo-b` (unlicensed for `revenue`) receives `FORBIDDEN` on every Revenue operation.
2. Tenant A cannot read or mutate Tenant B Revenue records via API or SQL (forced RLS verified).
3. Overlapping active/approved `TariffVersion` effective dates for the same tariff are rejected deterministically both in domain validation and by PostgreSQL `btree_gist` exclusion constraint.
4. Historical tariff calculations use `decimal.js` (zero floats) and match expected stepped inclined-block + basic charge + 15% VAT totals to the cent across historical financial years (FY2025/26 vs FY2026/27).
5. Re-running synthetic import produces zero duplicate accounts, properties, meters, or tariffs.
6. Customer account holder names are masked by default unless the caller holds `revenue:unmask`.

---

## 8. Security, Privacy & Infrastructure Considerations

### Security & POPIA (§17)
- **Data minimisation & classification:** `CustomerAccount` is tagged `restricted_pii`; no SA ID numbers, bank details, phone numbers, or real citizen names are stored in Sprint 1 or synthetic fixtures (`AGENTS.md` C8).
- **Field-level access control:** `accountHolderDisplay` is masked by default (e.g., `SYNTH***0001`) unless the principal has `revenue:unmask`.
- **Zero PII in telemetry/logs:** `m360_revenue_*` Prometheus counters/histograms record only `operation` and `outcome` labels — never account numbers, meter numbers, or holder names.
- **No automated adverse action (`AGENTS.md` C3–C4):** Revenue modules are strictly read-only assurance; no account amendment, disconnection, or credit-control action is executed.

### Infrastructure & Cost Allowance (§21)
- Phase 4 reuses the existing PostgreSQL 17 + PostGIS 3.6, Valkey 9, SeaweedFS S3, Keycloak, NestJS API, BullMQ Worker, and Next.js Control Tower footprint without adding new managed services or infrastructure tiers.
- **Provisional shared demonstration & limited pilot allowance:** **R9,000 – R15,000 / month** (excl. VAT, ZAR planning allowance, scaling the existing Profile 2 baseline of R6,992/mo to a 12–16 vCPU / 48–64 GB RAM single-region SA deployment with expanded NVMe/SSD + encrypted backups for Revenue, Service, and Indigent workloads). Full monthly, annual, and 3-year TCO updates will be finalised in `docs/COST_MODEL.md` as Sprint 2–13 benchmarks complete.
- **Zero paid infrastructure is provisioned in Sprint 1** (`AGENTS.md` C11).
