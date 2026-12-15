# Product Strategy

**Version:** 0.1 (Phase 0) · **Owner:** Splitz Smart Solutions product lead

## 1. Problem

South African metros run large, fragmented system landscapes: ERP/finance, billing and metering, prepaid vending, CRM/call centres, field service, GIS, fleet and project systems, often from different vendors and with weak integration. The consequences are well documented in public sources such as Auditor-General local government audit outcomes and National Treasury publications: revenue leakage, high non-revenue water, ageing infrastructure with low maintenance spending, unresolved service requests, weak audit evidence and limited visibility of reform progress. Specific claims about individual metros must be cited from [RESEARCH_SOURCES](RESEARCH_SOURCES.md) before they are used in sales material.

## 2. Positioning

**Municipal360 is an assurance and intelligence layer that sits across existing municipal systems.** It finds where data, processes and systems disagree, quantifies what that might mean, routes exceptions to the people who fix them, and keeps the evidence.

It is **not** an ERP, billing system, CRM, SCADA or official verification authority.

| Alternative | Gap M360 fills |
|---|---|
| ERP/billing vendor modules | Single-system view; no cross-system reconciliation; expensive change requests |
| Consultancy revenue-enhancement projects | One-off, often contingency-fee based, little lasting capability; M360 makes the controls continuous |
| Generic BI tools | Dashboards without workflow, lineage, rule versioning or audit evidence |
| In-house data teams | Scarce skills; M360 provides the platform and the patterns |

## 3. Target customers and buyers

| Segment | Buyer | Users | Entry module |
|---|---|---|---|
| 8 metros (initial) | CFO, City Manager's office, Chief Information Officer, reform programme office | Revenue, water, electricity, service delivery, internal audit, performance management | Research (free/low-cost), Connect, Revenue or Service |
| Secondary cities and large local municipalities (later) | CFO, Municipal Manager | Same, smaller teams | Research, Revenue |
| Districts (later) | Municipal Manager | Shared services | Research, Governance |
| National/provincial departments, development finance institutions, research bodies | Programme managers | Analysts | Research (public data only) |

## 4. Product portfolio and packaging

Shared core (tenant, identity, configuration, connectors, data quality, rules, exceptions, audit, reporting) + separately licensed modules:

| Module | Value proposition | Primary metric for customer value |
|---|---|---|
| M360 Research | Comparable, source-cited view of public municipal finance data | Analyst hours saved; used in budget/benchmark discussions |
| M360 Connect | Know when integrations fail before the business does | Mean time to detect interface failures; data freshness |
| M360 Revenue | Find billing and metering gaps; size the exposure | Exposure identified vs. confirmed vs. recovered (separately) |
| M360 Service | Hold work orders and SLAs to account across CRM and field systems | % of stale/duplicate work orders resolved; SLA compliance |
| M360 Governance | Track reform indicators and evidence with approval history | Evidence completeness; on-time reporting |
| M360 Water / Energy | Water balance and loss intelligence; distribution losses | NRW components tracked; interventions logged |
| M360 Fleet / Waste | Utilisation, coverage, missed collections, tanker operations | Utilisation; coverage |
| M360 Assets / Projects | Maintenance backlog, capital project and contractor exceptions | Overdue maintenance on critical assets; contractor milestone slippage |

## 5. Commercial model (hypotheses to test)

- **Annual subscription per module per tenant**, priced in bands by municipal category (metro / secondary city / local) and data volume, plus a one-off onboarding fee per connector.
- **No contingency fees on recovered revenue.** They create a perverse incentive to over-state findings and conflict with C4/C5.
- **Pilot:** 3–6 month fixed-fee pilot on one module with synthetic data first, then authorised data.
- **Research** available at low or no cost as a door-opener and public-good contribution (subject to attribution terms).
- Procurement: the design must accommodate MFMA supply chain management (competitive bidding, or transversal contracts where available). This is an outstanding dependency (D-08): legal advice on procurement routes.

Price points are **not** set in Phase 0. The cost model ([COST_MODEL](COST_MODEL.md)) gives the floor.

## 6. Differentiators

1. **Configuration, not customisation:** one codebase, eight metros.
2. **Evidence-grade lineage:** every number traces back to a source file, rule version and approver.
3. **Honest quantification:** exposure ≠ recovery; findings are indicators for review.
4. **Sovereign deployment options:** South African hosting, dedicated databases, municipal private cloud.
5. **Low running cost:** PostgreSQL-centred, no data-warehouse bill.

## 7. Go-to-market sequence

1. Publish M360 Research on public data (Phase 2) as a credibility demonstrator.
2. Demonstrate each metro's hypothesis scenario on synthetic data (Phases 3–4).
3. Convert 1–2 metros to a paid pilot under a data-sharing agreement.
4. Expand modules within pilots; replicate to other metros through configuration packs.

## 8. Principles

- Complement, don't replace. Read-only first.
- Never claim endorsement or certification.
- Treat municipal staff as the decision-makers; M360 provides evidence.
- Public data shown as published, periodic data.
- Privacy by design (POPIA).

## 9. Strategic risks

See [RISK_REGISTER](RISK_REGISTER.md): long procurement cycles, data access delays, political turnover, vendor resistance, data quality, and the reputational risk of over-stated findings.
