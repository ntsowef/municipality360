# M360 Indigent — Product Requirements Document (PRD)

**Version:** 1.0 (Phase 4C — Sprint 7 Baseline)  
**Product Code:** `indigent` (`M360 Indigent`)  
**Owner:** Splitz Smart Solutions  
**Related:** [PRODUCT_CATALOGUE](PRODUCT_CATALOGUE.md), [PHASE_4_IMPLEMENTATION_PLAN](PHASE_4_IMPLEMENTATION_PLAN.md), [INDIGENT_POLICY_RESEARCH](INDIGENT_POLICY_RESEARCH.md), [INDIGENT_DATA_MODEL](INDIGENT_DATA_MODEL.md), [INDIGENT_POLICY_ENGINE](INDIGENT_POLICY_ENGINE.md), [SECURITY](SECURITY.md), [ADR-0024](adr/0024-phase4-revenue-service-indigent-architecture.md)

---

## 1. Product Purpose & Commercial Independence

**M360 Indigent** is an independently licensable South African municipal Indigent Management and Free Basic Services (FBS) Assurance product operating on the shared Municipal360 Core Platform.

Per [PRODUCT_CATALOGUE](PRODUCT_CATALOGUE.md) and Phase 4 §5, `M360 Indigent` has **zero mandatory commercial prerequisite dependencies** in `control.module_dependency` and supports **two deployment modes**:

| Deployment Mode | Code | Description | Prerequisite Products |
|---|---|---|---|
| **Mode 1 — Full Indigent Management** | `full_management` | Standalone municipal indigent policy configuration, household & member registration, online/walk-in/assisted applications, verification workflows, beneficiary register, benefit allocations, renewals, appeals, and audit reporting. | Municipal360 Core Platform only (`indigent` licence). |
| **Mode 2 — Assurance Overlay** | `assurance_overlay` | Connects read-only above an existing municipal indigent register, ERP billing system, electricity vending platform, and CRM via M360 Connect to reconcile approved benefits against allocated, billed, vended, and delivered Free Basic Services. | Optional `M360 Connect` for external system sync; `M360 Revenue` not commercially forced. |

Feature entitlements seeded in `control.module_feature`:
- `indigent.policy_engine` — Versioned municipality-specific indigent policies, eligibility criteria, benefit rules, and maker-checker approvals.
- `indigent.application_workflow` — Household management, multi-channel applications, document/field verification, beneficiary registration, renewals, and appeals.
- `indigent.fbs_reconciliation` — Free Basic Services subsidy allocation, billing/vending reconciliation, duplicate/missing-benefit review indicators, and expenditure assurance.

---

## 2. Non-Negotiable Constitutional, Fairness, POPIA & Engineering Guardrails

Every capability across Phase 4C Sprints 7–12 strictly enforces:

1. **Zero municipality-specific code branches (`AGENTS.md` C1):** Differences between municipalities (income thresholds, property valuation caps, household vulnerability pathways, documentation/affidavit rules, benefit quantities, registration validity, appeal windows) are stored strictly in effective-dated, versioned `IndigentPolicy` / `IndigentPolicyVersion` / `EligibilityCriteria` records — never hardcoded `if (municipality === ...)`.
2. **Inclusive access for residents without individual municipal accounts (Phase 4 §8):** Online, walk-in, assisted ward-office, and mobile outreach applications MUST support informal settlement residents, backyard dwellers, tenants on landlord accounts, child-headed households, and communal/shared-meter households where authorised by the municipality's active policy version (`allowAccountlessHouseholds = true`, `accountAssociationMode`).
3. **No automated adverse decisions (`AGENTS.md` C4; Phase 4 §9–10):**
   - Decline, suspension, and deregistration decisions require authorised human review and Separation of Duties.
   - An unavailable external verification service (e.g., Home Affairs, SARS, SASSA, Eskom) MUST **never** cause automatic rejection; missing external information is NEVER interpreted as confirmed ineligibility (`AGENTS.md` C12).
   - Anomaly detection (potential duplicate beneficiary, expired registration, consumption anomaly) MUST **never** automatically terminate essential water, electricity, sanitation, or refuse services.
4. **Regulatory honesty (`AGENTS.md` C9–C10):** Seeded synthetic policy parameters carry `isDemonstrationPolicy = true` and are explicitly distinguished from council-adopted municipal indigent policies (`isDemonstrationPolicy = false` requires a cited `councilResolutionRef`). Municipal360 makes zero claim of government endorsement or statutory certification.
5. **POPIA privacy & data minimisation (`AGENTS.md` C8; Phase 4 §17):**
   - Strict per-municipality isolation via forced PostgreSQL RLS (`municipality_id`); sensitive household records are NEVER centralised across independent municipalities.
   - Plaintext South African ID numbers are never logged, emitted in telemetry, or stored in plaintext display fields (`idNumberHash` salted SHA-256 + `idLastFour` display mask).
   - Household addresses and member names resolve **masked by default**; unmasking requires `indigent:unmask` and appends both an immutable hash-chained `AuditEvent` and a `SecurityEvent`.
   - Missing income declarations remain `NULL` — never coerced to `R 0.00`.
   - Public/executive maps aggregate to ward level with small-count (`n < 5`) suppression (individual household coordinates restricted strictly to authorised operational staff).

---

## 3. Phased Delivery Plan (Sprints 7–12)

| Sprint | Scope | Status |
|---|---|---|
| **Sprint 7** | Pre-sprint Indigent PRD, policy research register, data model & policy engine docs; `@m360/indigent-engine`; `indigent:*` CASL permissions & telemetry; 6 forced-RLS tables (`indigent_policy`, `indigent_policy_version` with `btree_gist` non-overlap + DB SoD + C9 constraint, `eligibility_criteria`, `household`, `household_member`, `indigent_application`); 15 GraphQL ops; Control Tower `IndigentWorkspacePanel` (4 tabs); `indigent-sprint7.int-spec.ts` & live `pnpm indigent:sprint7-demo`. | **In Progress (Current Sprint)** |
| **Sprint 8** | `IncomeDeclaration`, `SocioeconomicAssessment`, `EligibilityAssessment` (policy-version-pinned evaluation), `VerificationRequest`/`VerificationResult` (degraded-mode non-auto-reject adapters), `FieldVerification`, and document verification reusing Phase 1 `DocumentModule`. | Planned |
| **Sprint 9** | `Beneficiary`, `IndigentRegistration`, SoD approval/decline/suspension/deregistration workflows reusing Phase 3 `WorkflowEngine`, `RenewalApplication`, `Reassessment`, `Appeal`, and `AppealDecision`. | Planned |
| **Sprint 10** | `BenefitType`, `BenefitPackage`, `BenefitAllocation`, municipal account & meter associations (including shared/communal/informal meters), and `DebtReliefApplication`. | Planned |
| **Sprint 11** | `SubsidyTransaction`, `SubsidyBudget`, `SubsidyReconciliation` (approved → allocated → billed → redeemed → delivered), duplicate beneficiary & missing-FBS exception management reusing Phase 3 `ExceptionRepository`. | Planned |
| **Sprint 12** | Subsidy expenditure analytics, PostGIS/MapLibre aggregated & small-count-suppressed Coverage Map, OWASP-safe AGSA/MFMA audit report packs, and full Indigent Control Tower. | Planned |

---

## 4. Sprint 7 Acceptance Criteria

1. `M360 Indigent` (`indigent`) can be licensed independently on a municipal tenant without requiring `revenue`, `service`, or `connect` licences; unlicensed tenants receive `FORBIDDEN` on every Indigent operation.
2. Overlapping approved `IndigentPolicyVersion` effective-date windows for the same policy are rejected deterministically both in `@m360/indigent-engine` and by PostgreSQL `btree_gist` exclusion constraint (`ind_pol_ver_active_no_overlap`).
3. Policy version approval enforces dual-layer Segregation of Duties (`approvedBy !== submittedBy`, backed by PostgreSQL `ind_pol_ver_sod_chk` and `SecurityEvent` logging) and C9 governance (`isDemonstrationPolicy = false` requires `councilResolutionRef`).
4. Households and household members support both municipal-account holders and **residents without individual municipal accounts** (`informal_no_account`, `shared_or_communal_meter`, `tenant_or_backyard`) with POPIA-masked default display and audited `indigent:unmask`.
5. Applications pin the exact active `IndigentPolicyVersion` and `policySnapshotJson` at intake/submission, preserve `NULL` undeclared member incomes (never coerced to zero), and support `online`, `walk_in`, `assisted_ward_office`, and `mobile_outreach` channels.
6. Repeated synthetic imports create zero duplicate records, forced PostgreSQL RLS yields zero cross-tenant visibility, and the hash-chained `AuditEvent` trail verifies cleanly.
