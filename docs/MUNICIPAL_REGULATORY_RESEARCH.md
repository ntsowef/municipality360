# Municipal Regulatory & Policy Research Plan (Phase 5 — M360 Governance)

**Date:** 2026-12-14  
**Policy:** Strict adherence to `AGENTS.md` C9 (*Verify before you calculate*) and C10 (*No endorsement claims*).  
**Linked Ledger:** [docs/RESEARCH_SOURCES.md](RESEARCH_SOURCES.md)

---

## 1. Purpose & Compliance Guardrails

M360 Governance supports South African municipalities in managing strategic plans (IDPs), annual performance plans (SDBIPs), performance indicators, reform programmes (MTSR/PIAPs), audit action plans, risk registers, and compliance calendars.

Under `AGENTS.md` C9 and C10:
1. **No unverified statutory rules in code:** No statutory reporting deadline, mandatory MFMA Circular 88 indicator formula, MTSR grant threshold, or official national reporting template may be hardcoded or labelled "official" until the authoritative primary document is retrieved, inspected, and moved to `Verified` status below.
2. **Configurable engine first:** All municipal financial years, reporting calendars, KPAs, indicator formulas, risk matrices, and compliance obligations are stored as municipality-scoped, versioned configuration records with source citations and effective dates.
3. **Explicit demonstration labelling:** Synthetic demonstration configurations for the 8 metros carry `isSynthetic = true` and `isDemonstrationPlan = true` (or `isDemonstrationTarget = true`) and display a persistent synthetic banner in the UI.
4. **No endorsement or statutory authority claims:** Municipal360 never claims National Treasury certification, Department of Cooperative Governance (CoGTA) accreditation, Auditor-General endorsement, or independent external verification authority.

---

## 2. Authoritative Regulatory & Policy Source Register

| Ref | Instrument / Publication | Official Custodian | Target URL | Document Version / Period | Status (2026-12-14) | Phase 5 Usage & Gating Rule |
|---|---|---|---|---|---|---|
| **REG-01** | Local Government: Municipal Systems Act 32 of 2000 (Ch. 5 IDP, Ch. 6 Performance Management) | Parliament of RSA / CoGTA | https://www.gov.za/documents/local-government-municipal-systems-act | Act 32 of 2000 (as amended) | **To retrieve** | Multi-year IDP review cycles & organisational PMS concepts. Sprint 1 stores configurable cycles without hardcoding statutory approval dates. |
| **REG-02** | Local Government: Municipal Finance Management Act 56 of 2003 (s.1 FY 1 Jul–30 Jun, s.53 SDBIP, s.71/s.72/s.121 reporting) | National Treasury | https://mfma.treasury.gov.za/Legislation/lgmfma/Pages/default.aspx | Act 56 of 2003 (as amended) | **Partly verified** (1 Jul–30 Jun municipal FY confirmed via live National Treasury Municipal Finance API; full Act text to retrieve) | Sprint 1–2 financial year framing; Sprint 2/7 SDBIP & reporting deadline templates remain municipality-configurable until full section verification. |
| **REG-03** | Municipal Planning and Performance Management Regulations, 2001 (GN R796) | CoGTA | https://www.gov.za/documents/local-government-municipal-systems-act-regulations-municipal-planning-and-performance | GN R796 (2001) | **To retrieve** | General KPI requirements & internal audit review cadence (Sprints 2, 4, 6). Never hardcode general KPIs before retrieval. |
| **REG-04** | Municipal Regulations on a Standard Chart of Accounts (mSCOA) & latest chart version | National Treasury | https://mfma.treasury.gov.za/RegulationsandGazettes/MunicipalRegulationsOnAStandardChartOfAccountsFinal/Pages/default.aspx | 2014 Regs + current chart version (TBD) | **To retrieve** | Sprint 3 budget-to-programme mapping validation. |
| **REG-05** | MFMA Circular No. 88 (Rationalisation of Planning and Reporting Requirements for Metropolitan Municipalities) & Addenda 1–5+ | National Treasury / CoGTA | https://mfma.treasury.gov.za/Circulars/Pages/default.aspx | Circular 88 (2018/19 MTREF+) + addenda | **Partly verified (2026-12-15)** (structural results-chain & Appendix A Tier 1–4 / Appendix B TID concepts confirmed via public municipal/gov summaries; primary Treasury PDFs & latest addendum TIDs still to retrieve) | Sprint 2–3 indicator catalogue templates. Zero official Circular 88 indicator codes/formulas hardcoded until primary PDFs & Technical Indicator Descriptions (TIDs) are verified (`AGENTS.md` C9). |
| **REG-06** | MFMA Circulars on SDBIP & In-Year Reporting (Circular 13, Circular 71, etc.) | National Treasury | https://mfma.treasury.gov.za/Circulars/Pages/default.aspx | Circular 13 (31 Jan 2005); Circular 71 | **Partly verified (2026-12-15)** (Circular 13 5 top-layer SDBIP components & MFMA s.53 alignment confirmed via Treasury/CoGTA summaries; primary PDFs still to retrieve) | Sprint 2 SDBIP templates & Sprint 3 budget performance ratios; all deadlines & templates remain municipality-configurable. |
| **REG-07** | Metro Trading Services Reform (MTSR) Programme Operations Manual & Cities Support Programme Guidance | National Treasury (CSP) | https://csp.treasury.gov.za/ / https://www.treasury.gov.za/ | Current POM version (TBD) | **Failed 2026-12-12** (timeout; retry queued before Sprint 5) | Sprint 5 MTSR reform programmes (water & sanitation, electricity, solid waste). Engine remains generic & configurable; never auto-computes incentive grant entitlement. |
| **REG-08** | Performance Improvement Action Plan (PIAP) Guidance & Verification Templates | National Treasury (CSP) | https://csp.treasury.gov.za/ | Current template version (TBD) | **To retrieve** (before Sprint 5) | Sprint 5 PIAP commitment schema & authorised export packages. |
| **REG-09** | Public Audit Act 25 of 2004 (as amended by Act 5 of 2018 — Material Irregularities) | Parliament of RSA / AGSA | https://www.agsa.co.za/ / https://www.gov.za/ | Act 25 of 2004 (2018 amendments) | **To retrieve** (before Sprint 6) | Sprint 6 strict separation of official AGSA findings & material irregularities vs internal audit vs system-generated review anomalies. |
| **REG-10** | Protection of Personal Information Act 4 of 2013 (POPIA) & Regulations | Information Regulator SA | https://inforegulator.org.za/ / https://www.gov.za/ | Act 4 of 2013 | **To retrieve** (formal legal review before pilot) | Cross-cutting privacy-by-design: zero PII in telemetry/dashboards, role-gated evidence access, retention policies, tamper-evident audit logs. |

---

## 3. Sprint-Gated Retrieval Schedule

| Gate | Sources Required | Verification Artifact |
|---|---|---|
| **Before Sprint 2 (SDBIP & Indicators)** | `REG-01`, `REG-02`, `REG-03`, `REG-05` (Circular 88 TIDs), `REG-06` (Circular 13) | Update this table + `docs/RESEARCH_SOURCES.md` with exact PDF URLs, publication dates, and version numbers before encoding any non-synthetic reference indicator templates. |
| **Before Sprint 5 (MTSR & PIAP)** | `REG-07` (MTSR POM), `REG-08` (PIAP templates), Division of Revenue Act explanatory memorandum | Record exact participating-metro eligibility nuances & trading service scope before seeding non-synthetic MTSR templates. |
| **Before Sprint 6 (Audit Management)** | `REG-09` (Public Audit Act 25 of 2004 & AGSA MFMA General Report classification taxonomy) | Confirm exact official audit finding classification labels without claiming external audit authority. |
| **Before Sprint 7–8 (Compliance & Pilot)** | `REG-10` (POPIA operator obligations & DPIA checklist) + municipal client-provided compliance calendar | Confirm client-authorised statutory calendar entries before any municipal pilot go-live. |
