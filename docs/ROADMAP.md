# Twelve-Month Product Roadmap

**Version:** 1.4 (Phase 1–3 Complete; Phase 4A & 4B Complete; Phase 4C Sprints 7–9 Complete; Phase 5 Sprints 1–4 Complete) · **Horizon:** January – December 2027 · **Cadence:** two-week sprints (24 sprints)
Assumes the core team in [COST_MODEL §6](COST_MODEL.md) and Sprint 1 starting on **Monday 11 January 2027**, after the municipal year-end shutdown. Dates move with the approval date.

## 1. Timeline

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %b
  section Phase 1 Core
  Core platform (S1–S4)                 :p1, 2027-01-11, 8w
  section Phase 2 Research
  Public data pipeline + Research (S5–S8) :p2, after p1, 8w
  Research public beta                  :milestone, m2, 2027-05-03, 0d
  section Phase 3 Assurance engine
  Connectors, DQ, rules, exceptions (S9–S12) :p3, after p2, 8w
  Synthetic scenarios TSH, BUF          :p3b, after p2, 8w
  section Phase 4 Revenue & Service
  Revenue + Service (S13–S18)           :p4, after p3, 12w
  Pen test + pilot readiness            :crit, p4s, 2027-09-06, 3w
  First pilot go-live (target)          :milestone, m4, 2027-10-04, 0d
  section Phase 5 Governance
  Governance + MTSR assurance (S19–S22) :p5, after p4, 8w
  section Phase 6 Water/Energy
  Water balance foundations (S23–S24)   :p6, after p5, 4w
```

## 2. Phases and outcomes

| Phase | Sprints | Dates (indicative) | Outcome | Exit criteria |
|---|---|---|---|---|
| **1 Core platform** | S1–S4 | 11 Jan – 5 Mar | Tenant-aware GraphQL API (RLS, placement) and Next.js shell, OIDC+MFA, CASL roles/scopes, configuration engine, audit, outbox relay, geography, observability, demo environment (if approved) | Cross-tenant and pool-leak suites green; config versioning with effective dates; audit chain verified |
| **2 Research** | S5–S8 | 8 Mar – 30 Apr | Municipal Finance API pipeline (Bronze/Silver/Gold), validation reports, Research explorer for 257 municipalities, metro comparisons | Gold reconciles to Municipal Money for sample of 8 metros; attribution on every view |
| **3 Assurance engine (M360 Connect)** | **6 Sprints — COMPLETE (34/34 ACs verified)** | 3 May – 24 Jul | **S1–S6 ALL COMPLETE:** Source System Registry, `@m360/integration-sdk` (11 connectors + `IntegrationGatewayAgent`), Schema Registry & Declarative Mapping (`@m360/canonical-models`), 8-Dimension Data Quality (`@m360/data-validation`), Enterprise Reconciliation (`@m360/reconciliation`), Declarative Business Rules & Exceptions (`@m360/rules-engine`), Version-Pinned Workflows, 3-Category SA SLA & Escalations (`@m360/workflow-engine`), Unified §25 Integration Control Tower (SQL CTE `p95 = 653.6 ms < 750 ms`), Operational Reports (OWASP-safe XLSX/CSV), Authenticated SSE Event Stream, 12-Panel Grafana Dashboard, k6 Load Suite & Live Benchmarks (`100.00%` 8-metro Precision/Recall, `0` replay duplicates, `pnpm db:backup && pnpm db:restore-verify` PASSED) ([M360_CONNECT_PRD](M360_CONNECT_PRD.md)) | **34/34 Phase 3 acceptance criteria verified (2026-12-14)** |
| **4 Revenue, Service & Indigent** | 13 Sprints (4A S1–3, 4B S4–6, 4C S7–12, Integration S13; **4A Sprint 1 complete**) | 28 Jun – 17 Sep | **4A S1 (Done):** 12-product catalogue (`indigent` added), `@m360/revenue-engine` historical stepped tariff calculator, 7 forced-RLS master/tariff tables (`btree_gist` non-overlap), synthetic billing/metering connectors, 12 GraphQL ops, Control Tower Revenue workspace. **4A S2–3:** Transactional billing/metering/payments/vending reconciliation, revenue rules, exposure vs recovery & Control Tower. **4B S4–6:** Service Delivery assurance over Connect SLA/Workflow. **4C S7–12:** Indigent Management & Free Basic Services assurance. **S13:** Integrated 16-scenario verification, security/perf review & pilot prep ([PHASE_4_IMPLEMENTATION_PLAN](PHASE_4_IMPLEMENTATION_PLAN.md)) | All 20 Phase 4 acceptance criteria verified on 8-metro synthetic scenarios; zero duplicate replay; zero cross-tenant leakage; pilot DPIA & cost model signed off |
| **5 Governance (M360 Governance)** | 8 Sprints (**Sprints 1–4 complete**; Sprints 5–8 gated on approval) | 20 Sep – 12 Nov | **S1–S4 (Done):** Independently licensable `governance` module (incl. granular `governance.audit_evidence_pack`), `@m360/governance-engine` (IDP, SDBIP/Indicators/Scorecards, closed-grammar declarative Calculation Engine & Portfolio of Evidence / 9-check Performance Verification Engine — **27/27 tests, 99.41% lines**), **25 forced-RLS Governance tables** (`btree_gist` non-overlap + DB SoD `strat_plan_ver_sod_chk`/`perf_plan_ver_sod_chk`/`perf_sub_sod_chk`/`perf_adj_sod_chk`/`ev_item_sod_chk`/`ev_ver_sod_chk`/`gov_rep_snap_sod_chk` → **146/146 RLS**), **59 Governance GraphQL ops** (**2 256-check blocking matrix**), BullMQ `governance-calculation` worker queue, Phase 1 `Document` checksum inheritance + Phase 3 shared `Exception` deduplication, immutable locked historical `GovernanceReportSnapshot` v1→v2 versioning, **15-tab Control Tower Governance workspace**, 8-metro synthetic IDP/SDBIP/Calculation/PoE fixtures, MFMA Circular 13/88 pre-check (`REG-05`/`REG-06`, C9 compliant). **S5–S8:** MTSR & PIAPs (subject to D-01 source retrieval), audit findings & CAPs, enterprise risk & compliance, executive control tower & exports | All 26 Phase 5 acceptance criteria verified; indicator lineage & evidence audit passes; verified statutory sets loaded or explicitly deferred per C9 |
| **6 Water (start)** | S23–S24 | 15 Nov – 10 Dec | Water balance data model and calculator, DMA geography, NMA scenario | Water balance reproduces worked example from verified methodology |
| Phase 7 | — | 2028 | Fleet, Waste (ETH tanker scenario), Assets, Projects, Energy | — |

## 3. Technical milestones

| When | Milestone |
|---|---|
| Sprint 1 | Tenancy, identity and CI gates complete (walking skeleton) |
| Sprint 4 (Mar 2027) | Load test baseline on the demo profile (k6) |
| **By May 2027** | **Apollo Server 5 → 6 upgrade** (Apollo 5 end of life 2027-06-10; R23), once `@nestjs/apollo` supports it |
| After Prisma 8.0 GA + 3 days | Prisma 7 → 8 upgrade evaluation (R24) |
| Month 9 | Penetration test |

## 4. Commercial milestones

| When | Milestone |
|---|---|
| Month 2 | Demo environment live (subject to approval of ~R7 000/month) |
| Month 4 | M360 Research public beta; used in first metro conversations |
| Month 6 | Scenario demonstrations for TSH and BUF on synthetic data |
| Month 7–8 | Pilot proposal and data-sharing agreement with first metro |
| Month 9 | Independent penetration test complete |
| Month 10 | First pilot go-live (target, read-only assurance) |
| Month 12 | Pilot review; Governance module available; Water preview |

## 5. Dependencies that can move the roadmap

| Dependency | Affects | Latest needed |
|---|---|---|
| D-01 MTSR/PIAP official documents | Phase 5 national templates | Month 8 |
| D-02 Pilot municipality and data-sharing agreement | Phase 4 pilot | Month 7 |
| D-04 Hosting provider decision and quotes | Demo (Month 2), pilot (Month 8) | Month 1 |
| D-05 Water balance methodology sources | Phase 6 | Month 10 |
| D-06 Municipal source-system interface documentation | Pilot connectors | Month 8 |

## 6. Not in the next 12 months

Mobile field app (Expo/React Native, Phase 8), MQTT/IoT telemetry, TimescaleDB, DuckDB/Arrow (unless a benchmark requires them), Kubernetes, Kafka, microservices, write-back to municipal systems, district/local municipality packaging beyond Research.
