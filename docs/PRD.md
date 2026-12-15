# Product Requirements Document (PRD)

**Product:** Municipal360 · **Version:** 0.2 (Phase 0, TypeScript re-baseline) · **Status:** Draft for approval
Related: [PRODUCT_STRATEGY](PRODUCT_STRATEGY.md), [SRS](SRS.md), [ROADMAP](ROADMAP.md), [BACKLOG](BACKLOG.md)

## 1. Vision

Every South African municipality can see, with evidence, where its systems and services are failing, and act on it.

## 2. Goals (12 months)

| # | Goal | Measure |
|---|---|---|
| G1 | Publish a credible public-data product | M360 Research live on public data for all 257 municipalities; Gold totals reconcile to Municipal Money within tolerance for the 8 metros |
| G2 | Demonstrate the assurance engine | All eight metro hypothesis scenarios demonstrable on synthetic data |
| G3 | Win a pilot | ≥ 1 signed pilot with a data-sharing agreement |
| G4 | Prove the platform is safe | Independent penetration test passed with no open critical/high findings; cross-tenant tests in CI |
| G5 | Keep costs low | Demo environment ≤ budget in [COST_MODEL](COST_MODEL.md) |

## 3. Non-goals

- Replacing ERP, billing, CRM, field service, SCADA or GIS systems.
- Controlling infrastructure (valves, switches, pumps) or sending commands to devices.
- Amending customer accounts, issuing bills, disconnecting services, or making findings about individual misconduct.
- Acting as an official verification, audit or certification authority.
- Real-time operational dashboards built from public financial data.

## 4. Personas

| Persona | Needs | Key screens |
|---|---|---|
| **CFO / Revenue manager** | Size and prioritise revenue exposure; evidence for audit committee | Revenue overview, exposure vs. confirmed, exception ageing |
| **Service delivery manager** | See stale, duplicate and breached work orders by area and team | Service map, SLA dashboard, exception queue |
| **Water/electricity engineer** | Water balance, DMA performance, loss components, interventions | Water balance, DMA map |
| **Performance/reform office** | Indicator tracking, PIAP progress, evidence, sign-off | Governance dashboard, indicator detail with lineage |
| **Internal auditor** | Read-only evidence, rule versions, approval trail | Evidence explorer, audit log |
| **ICT integration lead** | Connector health, failed transfers, data quality | Connect dashboard, dead letters |
| **Analyst / investigator** | Work exceptions efficiently | Case workspace |
| **Researcher / external analyst** | Compare municipalities on public data | Research explorer |
| **Splitz platform operator** | Onboard tenants, monitor platform; no casual access to tenant data | Admin console |

## 5. Scope by module

Priority: **M** must (MVP of that phase), **S** should, **C** could.

### 5.1 Core platform (Phase 1)

| ID | Requirement | Pri |
|---|---|---|
| CORE-1 | OIDC sign-in with MFA; Keycloak or municipal IdP | M |
| CORE-2 | Tenants with municipality ownership, forced row-level security, pooled or dedicated placement; fail-closed tenant context | M |
| CORE-3 | Roles and scopes (department, region/ward, module) | M |
| CORE-4 | Module licensing and feature flags | M |
| CORE-5 | Configuration engine: versioned, effective-dated, maker-checker approval | M |
| CORE-6 | Geography: regions, wards, service areas; MDB ward import | M |
| CORE-7 | Hash-chained audit log, viewer and export | M |
| CORE-8 | Transactional outbox, BullMQ jobs with idempotent consumers, dead letters with replay | M |
| CORE-11 | GraphQL API with generated client types; REST for integrations | M |
| CORE-9 | Secure file upload with scanning and evidence storage | S |
| CORE-10 | Notifications (in-app, e-mail digests) | S |

### 5.2 M360 Research (Phase 2)

| ID | Requirement | Pri |
|---|---|---|
| RES-1 | Ingest all P1 cubes of the Municipal Finance API with change detection | M |
| RES-2 | Municipality profile pages with source, publication date and quality notices | M |
| RES-3 | Compare municipalities and financial years on consistent, versioned indicator definitions | M |
| RES-4 | Budget vs. actual (ORGB/ADJB vs ACT/AUDA) per function | M |
| RES-5 | Aged debtors and creditors analysis | M |
| RES-6 | Repairs and maintenance, capital spend, grants, UIFW trends | M |
| RES-7 | Data validation report per municipality/year | M |
| RES-8 | CSV/XLSX export with attribution | S |
| RES-9 | Peer groups (metros, secondary cities by MIIF category) | S |
| RES-10 | Audit opinions overlay | C |

### 5.3 Data quality, rules and exceptions (Phase 3)

| ID | Requirement | Pri |
|---|---|---|
| DQ-1 | File-drop and REST connectors with dataset contracts, Bronze/Silver, quarantine | M |
| DQ-2 | Data quality checks and scores per dataset and batch | M |
| DQ-3 | Rule templates + configured rule instances; dry run | M |
| DQ-4 | Reconciliation definitions (source A vs B, keys, tolerances) | M |
| DQ-5 | Findings with fingerprint de-duplication and suppression with reason | M |
| DQ-6 | Exception workflow (assign, investigate, resolve, verify) with SLA timers and evidence | M |
| DQ-7 | Connector health dashboard and integration exceptions | M |
| DQ-8 | Synthetic data generator for all eight scenarios | M |

### 5.4 M360 Revenue (Phase 4)

| ID | Requirement | Pri |
|---|---|---|
| REV-1 | Prolonged estimated readings | M |
| REV-2 | Missing meter readings | M |
| REV-3 | Missing billing records (active service point/account not billed) | M |
| REV-4 | Duplicate bills | M |
| REV-5 | Invalid tariff application (tariff vs. customer category/effective tariff) | M |
| REV-6 | Disconnected account/property references (orphans, mismatches) | M |
| REV-7 | Abnormal consumption changes (configurable statistical thresholds) | M |
| REV-8 | Missing vending transactions (prepaid meters with no vends) | S |
| REV-9 | Unreconciled payments | S |
| REV-10 | Exposure vs. confirmed recoverable reporting, kept separate | M |

### 5.5 M360 Service (Phase 4)

| ID | Requirement | Pri |
|---|---|---|
| SRV-1 | CRM ↔ FSM reconciliation: missing work orders, duplicates, status mismatches | M |
| SRV-2 | Stale transactions and failed acknowledgements | M |
| SRV-3 | SLA breach calculation with calendars and pause states | M |
| SRV-4 | Missing completion evidence | M |
| SRV-5 | Repeated failures at the same asset/location (spatial-temporal clustering) | S |
| SRV-6 | Map view by ward/service area | M |

### 5.6 M360 Governance (Phase 5)

| ID | Requirement | Pri |
|---|---|---|
| GOV-1 | Reform programmes, action plans (PIAPs), action items, owners, due dates | M |
| GOV-2 | Indicator definitions (national/municipal/M360) with methodology and citation | M |
| GOV-3 | Baselines, targets, actuals, calculations with input lineage | M |
| GOV-4 | Evidence attachment and review → verify → approve workflow | M |
| GOV-5 | Corrective actions and risk register | M |
| GOV-6 | Management dashboards and report packs | M |
| GOV-7 | Pre-loaded MTSR/PIAP templates (**only after source verification, D-01**) | S |

### 5.7 Phases 6–7 (summary)

Water: water balance (IWA framework), DMAs, bulk supply, reservoirs, leaks, interventions, quality observations. Energy: feeder/transformer energy balance, losses, outages. Fleet: utilisation, trips, fuel. Waste: route coverage, missed collections. Assets: maintenance backlog, critical asset condition. Projects: milestones, payment certificates, contractor performance. Detailed PRD sections are written at the start of each phase.

## 6. Metro proof-of-concept scenarios (hypotheses)

These are **research-based hypotheses** for demonstration on synthetic data. They are not confirmed municipal requirements and must be validated with each metro.

| Metro | Scenario | Modules | Demonstrated by |
|---|---|---|---|
| JHB | Stale and duplicate work orders between CRM and field service | Service, Connect | Phase 4 |
| EKU | Prolonged estimated readings and billing exposure | Revenue | Phase 4 |
| TSH | System availability, missing transactions, service recovery | Connect | Phase 3 |
| BUF | Critical infrastructure maintenance and capital project exceptions | Assets, Projects (+Research R&M) | Phase 3 (public data) / 7 |
| NMA | Water balance; physical vs. commercial losses | Water | Phase 6 (preview in Phase 4) |
| CPT | High-volume smart meter validation and reconciliation | Revenue, Energy/Water | Phase 4 (volume test) |
| ETH | Water tanker operations, coverage, fleet utilisation | Fleet, Water | Phase 7 (preview earlier) |
| MAN | Unsupported estimated billing and incomplete revenue records | Revenue | Phase 4 |

## 7. User experience principles

- Every number shows where it came from (hover/drawer: source, period, rule/calculation version).
- Synthetic data always carries a visible banner. Public data always shows publication date.
- Exposure figures carry the label "estimated, unverified".
- Works on government-issue laptops and modest bandwidth; WCAG 2.2 AA.
- English first; interface strings externalised for later translation.

## 8. Release criteria (any phase)

- Acceptance tests for all M requirements pass; no open critical/high security findings.
- Documentation and PROJECT_CONTEXT updated; ADRs recorded.
- For public-data features: reconciliation to Municipal Money within tolerance.
- For regulatory calculations: sources verified in RESEARCH_SOURCES.

## 9. Open product questions

See [ASSUMPTIONS_AND_DEPENDENCIES](ASSUMPTIONS_AND_DEPENDENCIES.md): pricing, procurement route, MTSR indicator set, pilot metro selection, hosting provider, municipal IdP integration.
