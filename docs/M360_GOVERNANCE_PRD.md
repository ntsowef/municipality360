# M360 Governance — Product Requirements Document (PRD)

**Product:** M360 Governance — Municipal Performance, Reform, Risk and Audit Assurance  
**Module Code:** `governance`  
**Owner:** Splitz Smart Solutions  
**Version:** 0.3 (Phase 5 — Sprints 1–3 Complete)  
**Date:** 2026-12-15

---

## 1. Product Purpose & Positioning

**M360 Governance** is an independently licensable Municipal360 product operating on the Municipal360 Core Platform. It connects:
- Municipal strategic planning (Integrated Development Plans, multi-year strategic objectives, Key Performance Areas, programmes, and initiatives),
- Annual operational planning and performance measurement (SDBIPs, versioned performance indicators, deterministic calculations, and organisational scorecards),
- Financial and service delivery alignment (consuming authorised data from M360 Research, M360 Connect, M360 Revenue, M360 Service, and future M360 Indigent/Utility products),
- Municipal reform commitments (Metro Trading Services Reform programmes and Performance Improvement Action Plans), and
- Verifiable assurance (Portfolios of Evidence, performance verification, audit findings & corrective action plans, enterprise risk registers, compliance obligations, and executive/oversight reporting).

### Governance Guardrails (`AGENTS.md` C1–C13)
- **Complements, never replaces** official municipal ERP, budgeting, or statutory national reporting systems.
- **No endorsement or statutory authority claims (`C10`):** Municipal360 does not claim National Treasury certification, Auditor-General endorsement, or independent external verification authority.
- **Verify before calculating (`C9`):** Unverified regulatory rules (Circular 88 indicators, MTSR incentive eligibility formulas, statutory calendars) are never hardcoded as official calculations. All templates are municipality-configurable and demonstration data is explicitly labelled (`isSynthetic = true`, `isDemonstrationPlan = true`).
- **No automated adverse action (`C4`):** Unsupported performance results generate *review indicators / exceptions* for authorised human investigation — never automatic fraud or misconduct classifications.
- **Independently licensable:** Licensing `governance` requires **zero** commercial prerequisites on `connect`, `research`, `revenue`, `service`, or `indigent`.

---

## 2. Granular Feature Entitlements (`control.module_feature`)

| Feature Code | Sprint Introduced | Description |
|---|---|---|
| `governance.strategic_planning` | **Phase 5 Sprint 1** | Multi-year strategic plans, IDP versioning with maker-checker approval, KPAs, objectives, programmes, initiatives, and departmental ownership. |
| `governance.indicator_tracking` | **Implemented Sprints 2–3** | SDBIP performance plans, versioned indicator definitions, prior-year baselines, annual/quarterly/monthly targets, organisational scorecards, deterministic declarative calculation engine, submissions/approvals/restatements & budget performance alignment. |
| `governance.audit_evidence_pack` | Seeded Phase 1 · Implemented Sprints 4 & 6 | Portfolios of Evidence, performance verification reconciliation, audit findings, corrective action plans, and follow-up verification. |
| `governance.reform_management` | **Seeded Sprint 1** · Implemented Sprint 5 | Metro Trading Services Reform (MTSR) programmes, sector strategies, PIAP commitments, and reform milestones. |
| `governance.risk_compliance` | **Seeded Sprint 1** · Implemented Sprints 7–8 | Enterprise risk registers with configurable scoring matrices, compliance obligations calendar, and executive oversight reporting packs. |

---

## 3. Eighteen-Module Functional Scope

1. **Strategic Planning** *(Sprint 1)* — Multi-year municipal/departmental strategic plans and versioned planning cycles.
2. **IDP Management** *(Sprint 1)* — Integrated Development Plan vision, mission, priorities, council resolution tracking, document attachment links, and amendment history.
3. **SDBIP Management** *(Sprint 2)* — Annual Service Delivery and Budget Implementation Plans (1 July – 30 June municipal FY).
4. **Performance Indicator Management** *(Sprint 2)* — Configurable indicator taxonomy (count, percentage, ZAR amount, ratio, duration, milestone, binary, cumulative, point-in-time, qualitative) with explicit target direction.
5. **Performance Calculation Engine** *(Sprint 3)* — Safe declarative calculation engine (`decimal.js`, explicit `null`/`not_applicable` for zero denominators or missing source data — never zero).
6. **Departmental Performance** *(Sprints 2–3)* — `OrgUnit`-scoped ownership, submissions, and departmental review workflows.
7. **Organisational Scorecards** *(Sprints 2–3)* — Municipal, departmental, entity, regional, ward, and programme scorecards without arbitrary composite scores.
8. **Budget Performance** *(Sprint 3)* — Original vs adjusted budget, capex/opex/grants/repairs/maintenance actuals linked to approved programmes via M360 Research/Revenue.
9. **Reform Programme Management** *(Sprint 5)* — MTSR programmes, sector strategies, institutional roadmaps, and investment plans.
10. **PIAP Management** *(Sprint 5)* — Performance Improvement Action Plan commitments, milestones, readiness, and authorised evidence exports.
11. **Portfolio of Evidence** *(Sprint 4)* — Versioned evidence portfolios backed by SeaweedFS S3 `Document` records with SHA-256 checksums.
12. **Performance Verification** *(Sprint 4)* — Reconciliation between reported results, calculated results, operational records, and evidence completeness.
13. **Audit Findings Management** *(Sprint 6)* — Internal/external audit engagements and findings separated strictly from system-generated review anomalies.
14. **Corrective Action Plans** *(Sprint 6)* — Audit action plan lifecycle reusing Phase 3 Workflow, SLA, and Escalation engines.
15. **Risk Management** *(Sprint 7)* — Configurable likelihood × impact risk matrices, inherent/residual assessments, controls, and mitigation plans.
16. **Compliance Management** *(Sprint 7)* — Configurable legislative and policy obligation register with reporting calendar reminders.
17. **Oversight Reporting** *(Sprint 8)* — Reporting packs, committee resolutions, and versioned snapshots for executive, Audit Committee, and MPAC oversight.
18. **Executive Governance Control Tower** *(Sprint 8)* — Consolidated executive assurance view with explicit source provenance (public vs operational vs synthetic).

---

## 4. Phase 5 Acceptance Criteria Status Tracker (26 Criteria)

| # | Acceptance Criterion | Target Sprint | Status |
|---|---|---|---|
| 1 | M360 Governance can be independently enabled and licensed | Sprint 1 | **Implemented & Verified (Sprint 1)** |
| 2 | Municipal strategic plans can be configured | Sprint 1 | **Implemented & Verified (Sprint 1)** |
| 3 | Strategic objectives can be linked to programmes | Sprint 1 | **Implemented & Verified (Sprint 1)** |
| 4 | SDBIP performance plans can be managed | Sprint 2 | **Implemented & Verified (Sprint 2)** |
| 5 | Indicator definitions and targets are versioned | Sprint 2 | **Implemented & Verified (Sprint 2)** |
| 6 | Performance indicators can be calculated | Sprint 3 | **Implemented & Verified (Sprint 3 — 8 Declarative Formula Kinds + BullMQ Queue)** |
| 7 | Missing values and zero denominators are handled correctly | Sprint 2–3 | **Implemented & Verified (Sprint 3 — `not_applicable` & `insufficient_data`, never 0)** |
| 8 | Operational source lineage is preserved | Sprint 3–4 | **Implemented & Verified (Sprint 3 Execution Ledger + Sprint 4 `EvidenceReference` Lineage)** |
| 9 | Performance submissions can be reviewed and approved | Sprint 3–4 | **Implemented & Verified (Sprint 3 Multi-Stage Review + Dual-Layer SoD + Authorised Restatements)** |
| 10 | Approved results remain historically reproducible | Sprint 1–4 | **Implemented & Verified (Sprints 1–4: IDP, SDBIP, Locked Indicator Results, `PerformanceAdjustment` & Immutable `GovernanceReportSnapshot`)** |
| 11 | Evidence portfolios can be securely maintained | Sprint 4 | **Implemented & Verified (Sprint 4 — `EvidencePortfolio`/`EvidenceItem`/`EvidenceReference` over Phase 1 `tenant.document` S3, Missing vs Inadequate Distinction, DB SoD)** |
| 12 | Unsupported performance results can generate review exceptions | Sprint 4 | **Implemented & Verified (Sprint 4 — 9 Reconciliation Checks Raising Deduplicated Non-Punitive Review Exceptions in Phase 3 `tenant.exception`, `indicatorOnly = true`)** |
| 13 | MTSR programmes and PIAP commitments can be monitored | Sprint 5 | Planned |
| 14 | Audit findings and corrective actions can be managed | Sprint 6 | Planned |
| 15 | Closure verification is operational | Sprint 6 | Planned |
| 16 | Risk registers can be maintained | Sprint 7 | Planned |
| 17 | Compliance obligations can be monitored | Sprint 7 | Planned |
| 18 | Phase 4 performance information can be consumed where available | Sprint 3 / 8 | **Implemented & Verified (Sprint 3 Optional Read-Only Consumption of Research, Connect, Revenue & Service)** |
| 19 | Executive dashboards are operational | Sprint 8 | Planned |
| 20 | Reports can be exported | Sprint 8 | Planned |
| 21 | OpenTelemetry instrumentation is operational | Sprint 1–8 | **Sprints 1–4 Verified (`recordGovernanceOperation`, `recordGovernanceCalculation`, `recordGovernanceEvidenceVerification`, 100% lines on `metrics.ts`)** |
| 22 | Tenant isolation and product entitlement tests pass | Sprint 1–8 | **Sprints 1–4 Verified (`146/146` RLS + `2 256`-Check Matrix + `governance.audit_evidence_pack` Feature Gating)** |
| 23 | Automated tests pass | Sprint 1–8 | **Sprints 1–4 Verified** |
| 24 | Performance benchmarks are documented | Sprint 8 | Planned |
| 25 | A complete synthetic governance demonstration is available | Sprint 1–8 | **Sprints 1–4 8-Metro Baselines & Live Demo CLIs (`governance:sprint1-demo`..`sprint4-demo`) Verified** |
| 26 | Technical documentation reflects actual implementation status | Sprint 1–8 | **Updated Sprint 4** |
