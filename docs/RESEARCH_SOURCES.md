# Research Sources

**Version:** 0.1 (Phase 0) · Status legend:
- **Verified**: read or queried on the date shown; facts used in the docs are taken from it.
- **Partly verified**: some facts confirmed; others listed as open items.
- **To retrieve**: known authoritative source, **not yet read in this project**. Nothing from it may be implemented as an official calculation until it is retrieved and reviewed (AGENTS.md C9).
- **Failed**: retrieval attempted and failed; retry needed.

## 1. Public municipal data

| Source | URL | Status | Used for |
|---|---|---|---|
| National Treasury Municipal Finance Data API — documentation | https://municipaldata.treasury.gov.za/docs | Verified 2026-12-12 | [MUNICIPAL_FINANCE_API](MUNICIPAL_FINANCE_API.md) |
| Municipal Finance Data API — live endpoints (`/api/cubes`, `/model`, `/facts`, `/aggregate`, `/members`) | https://municipaldata.treasury.gov.za/api | Verified 2026-12-12 & 2026-12-13 (live v2 model/item inspection) | Cube list, dimensions, amount types, v2 item codes (`incexp_v2`, `capital_v2` `capital_type`, `repmaint_v2`, `financial_position_v2`, `cflow_v2`, `aged_debtor_v2` `customer_group`, `aged_creditor_v2` `0100..0950` vs `TP01..TP10`, `grants_v2`, `uifwexp`, `audit_opinions`), JHB FY2023 regression fixture |
| Municipal Money — terms of use v1.0 | https://municipalmoney.gov.za/terms | Verified 2026-12-12 | Licence and attribution |
| Municipal Money — portal | https://municipalmoney.gov.za/ | Verified 2026-12-12 | Coverage statements, metro codes |
| Municipal Money — FAQ (limitations) | https://municipalmoney.gov.za/faq#limitations | Partly verified 2026-12-13 (secondary Help Centre summary) | Limitations wording (municipal CFO responsibility, as-is warranty, context nuances) |
| Bulk downloads index | https://munimoney-media.openup.org.za/media/bulk_downloads/index.json | Verified 2026-12-12 | Bulk files (mostly dated 2023-09) |
| OpenUp municipal-data repository | https://github.com/OpenUpSA/municipal-data | Verified 2026-12-12 | Code licence (MIT), implementation reference |
| Municipal Demarcation Board — boundaries | https://www.demarcation.org.za/ | To retrieve | Ward and municipal boundaries; licence check |
| Statistics South Africa | https://www.statssa.gov.za/ | To retrieve | Population and household reference data |

## 2. Legislation and regulation

| Source | Status | Used for |
|---|---|---|
| Local Government: Municipal Finance Management Act 56 of 2003 (MFMA) | To retrieve | Budgeting, SDBIP (s.53), in-year reporting (s.71, s.72), annual reports, supply chain management |
| Local Government: Municipal Systems Act 32 of 2000 | To retrieve | IDPs, performance management, municipal services |
| Protection of Personal Information Act 4 of 2013 (POPIA) | To retrieve | Lawful processing conditions, operator obligations (ss.19–21), breach notification (s.22) |
| Municipal Regulations on a Standard Chart of Accounts (mSCOA), 2014 | To retrieve | mSCOA segments and versions |
| mSCOA chart and classification framework (current version) | To retrieve (mfma.treasury.gov.za) | Item/function mappings |
| MFMA Circular No. 71 (financial ratios and norms) | Partly verified 2026-12-13 (secondary summaries; primary Treasury PDF still to retrieve) | Research indicator formulas (D-03); Phase 2 indicators ship tagged `origin = "m360"` citing verified v2 API cubes without claiming Circular 71 alignment until primary PDF is retrieved (AGENTS.md C9) |
| MFMA Circular No. 88 (rationalised performance indicators for metros) and addenda | Failed 2026-12-12 (site timed out) | Governance indicator sets |
| MFMA circulars on SDBIP and in-year reporting | To retrieve | Governance reporting periods |
| Municipal Planning and Performance Management Regulations (GN R796, 2001) | To retrieve | Performance management (Phase 5 Sprint 2–4; see [MUNICIPAL_REGULATORY_RESEARCH.md](MUNICIPAL_REGULATORY_RESEARCH.md)) |
| Public Audit Act 25 of 2004 (as amended by Act 5 of 2018) | To retrieve | Audit finding & material irregularity taxonomy (Phase 5 Sprint 6; see [MUNICIPAL_REGULATORY_RESEARCH.md](MUNICIPAL_REGULATORY_RESEARCH.md)) |
| National Framework for Municipal Indigent Policies (DPLG / CoGTA, 2005) & Implementation Guidelines | To retrieve | Phase 4C Indigent policy engine templates; seeded policies ship flagged `isDemonstrationPolicy = true` until council-adopted policy text is loaded (see [INDIGENT_POLICY_RESEARCH.md](INDIGENT_POLICY_RESEARCH.md)) |
| Water Services Act 108 of 1997, Electricity Basic Services Support Tariff (EBSST) Policy & Municipal Property Rates Act 6 of 2004 (s. 15) | To retrieve | Phase 4C Free Basic Services & rates rebate configuration parameters (AGENTS.md C9) |

## 3. Reform programmes

| Source | Status | Used for |
|---|---|---|
| National Treasury — Metro Trading Services Reform (MTSR) programme documents | **Failed 2026-12-12** (Cities Support Programme page rendered no content; treasury.gov.za timed out) | Phase 5 Governance templates (D-01) |
| National Treasury Budget Review chapters on local government (2024–2026) | Failed 2026-12-12 | MTSR context, grant mechanisms |
| Division of Revenue Act / Bill explanatory memoranda | To retrieve | Grant conditions linked to reforms |
| Performance Improvement Action Plan (PIAP) templates/guidance | To retrieve | PIAP data model validation |

**Consequence:** the Governance module is designed as a generic programme/indicator/evidence engine. No MTSR-specific indicators, thresholds or grant rules are encoded until these sources are retrieved.

## 4. Technical and methodological

| Source | Status | Used for |
|---|---|---|
| IWA standard water balance and performance indicators (Alegre et al., IWA Publishing) | To retrieve | Water balance (D-05) |
| AWWA Manual M36, *Water Audits and Loss Control Programs* | To retrieve | Water balance cross-check |
| Water Research Commission (WRC) reports on non-revenue water in South Africa | To retrieve | South African NRW benchmarking practice |
| Department of Water and Sanitation — No Drop / Blue Drop / Green Drop reports | To retrieve | Water services indicators |
| Auditor-General — MFMA general reports on local government audit outcomes | To retrieve | Problem statement evidence; audit evidence expectations |
| OWASP ASVS 4.0.3; OWASP API Security Top 10 2023 | Known standard; to cite version-exact | Security requirements |
| Node.js release schedule (Node 26 "Lithium" Active LTS; Node 24 "Krypton" maintenance) | Verified 2026-12-12 via nodejs.org/dist/index.json (26.15.0, 24.24.0 latest) | ADR-0013 |
| npm package versions, dist-tags, peer-dependency ranges and release dates (NestJS 12.6.3, `@nestjs/graphql`/`apollo` 14.2.2, Apollo Server 5.5.4/6.0.0, graphql 16.15/17.1, Prisma 7.10.1 vs 8.0.0-rc.43, TypeScript 6.0.3 vs 7.0.2, BullMQ 6.7.13/14, pnpm 12.29.0, …) | Verified 2026-12-12 via `npm view` | ADR-0013, all `package.json` files |
| Apollo Server 5 end-of-life date (2027-06-10) | Verified 2026-12-12 from the npm deprecation notice on `@apollo/server@5.5.4` | R23, DEPLOYMENT §6 |
| `node` Docker image tags (`26.15.0-trixie-slim`) | Verified 2026-12-12 via Docker Hub API | Dockerfile |
| GitHub Action releases and commit SHAs (checkout v7.0.1, setup-node v7.2.0, pnpm/action-setup v6.1.1, gitleaks v3.0.0, trivy-action v0.36.0, buildx v4.4.1, build-push v7.4.0) | Verified 2026-12-12 via GitHub API | `.github/workflows/ci.yml` |
| Prisma drift behaviour with unmodelled GiST index (proposes `DROP INDEX`) | Verified 2026-12-12 by experiment | ADR-0016 |
| Container image tags (PostGIS, Valkey, SeaweedFS, Keycloak, Prometheus, Grafana, Mailpit) | Verified 2026-12-12 via Docker Hub / Quay APIs | `docker-compose.yml` |
| Sprint 1 npm and Docker pins (`jose` 6.3.1, `next` 16.5.1, `react`/`react-dom` 19.3.1, `tailwindcss`/`@tailwindcss/postcss` 4.3.5, `lucide-react` 1.89.0, `@testing-library/react` 16.3.3, `jsdom` 31.0.1, `edoburu/pgbouncer:v1.26.1-p0`) | Verified 2026-12-13 via npm registry & Docker Hub API (all >3 days old) | `packages/auth`, `apps/control-tower`, `packages/database/src/testing` |
| Sprint 2 npm pins (`@casl/ability` 7.1.4, `@casl/prisma` 2.2.1, `@graphql-codegen/cli` 8.0.0, `@graphql-codegen/typescript` 7.0.1, `@graphql-codegen/typescript-operations` 7.0.4, `@graphql-codegen/typed-document-node` 8.0.0, `madge` 8.0.0) | Verified 2026-12-13 via npm registry (all >3 days old) | `packages/permissions`, `packages/graphql`, `tools/check-circular.ts` |
| Phase 2 npm pins (`pg-copy-streams` 7.0.0, `@types/pg-copy-streams` 1.2.5, `write-excel-file` 4.1.10, `echarts` 6.1.0, `@tanstack/react-table` 8.21.3) | Verified 2026-12-13 via npm registry (all >3 days old, 0 `allowBuilds` additions) | `packages/database`, `apps/worker`, `apps/control-tower` |
| Django/PyPI versions (Python-era baseline) | Verified 2026-12-12; **no longer used** after ADR-0013 | ADR-0011 (superseded) |
| MinIO community image availability | Verified 2026-12-12 (`minio/minio:latest` returns 404 on Docker Hub) | ADR-0011 |

## 5. Retrieval plan

| When | Sources |
|---|---|
| Before Sprint 5 (Phase 2) | MFMA Circular 71; mSCOA chart; MDB boundary licence; Municipal Money FAQ |
| Before Sprint 9 (Phase 3) | POPIA text (operator duties), DPIA template inputs |
| Before Sprint 13 (Phase 4) | Credit control and tariff policy examples (public council documents) for synthetic realism |
| Before Sprint 19 (Phase 5) | MTSR documents, Circular 88 + addenda, PIAP guidance, SDBIP circulars |
| Before Sprint 23 (Phase 6) | IWA/AWWA water balance, WRC NRW guidance, DWS reports |
