# Assumptions and Outstanding Dependencies

**Version:** 0.2 (Phase 0, TypeScript re-baseline) · Every assumption has an owner and a date by which it must be confirmed. When confirmed or disproved, record the outcome here and in [PROJECT_CONTEXT](PROJECT_CONTEXT.md).

## 1. Assumptions

| ID | Assumption | Impact if wrong | Validate by | Owner |
|---|---|---|---|---|
| A-01 | Metros will accept read-only extracts (CSV/XLSX via SFTP) as a first integration path | Connector strategy and pilot timeline | First metro conversation | Sales lead |
| A-02 | Tenant data must be hosted in South Africa | Hosting options | Pilot contract | Architect |
| A-03 | Pooled database with forced RLS is acceptable for local municipalities and demos; metros accept a dedicated database (T2) or require a dedicated deployment (T3) | Cost model, ADR-0015 | First metro ICT meeting | Architect |
| A-04 | Municipal IdPs can supply MFA assertions via OIDC/SAML, or users accept Keycloak with TOTP | Identity design | Pilot ICT meeting | Architect |
| A-05 | The Municipal Finance API remains open, free and stable in shape | Research module | Monitor (model drift detection) | Data lead |
| A-06 | Monthly `financial_period` 1 = July (MFA-6) | Monthly Research views | Sprint 5 test against published figure | Data lead |
| A-07 | Eight metro scenarios in the brief reflect plausible priorities, not confirmed requirements | Product scope | Discovery interviews | Business analyst |
| A-08 | Subscription pricing (no contingency fees) is commercially viable | Business model | Pilot negotiations | CEO |
| A-09 | Core team of ~7.5 FTE is available from January 2027 | Roadmap dates | Before Sprint 1 | CEO |
| A-10 | Volume assumptions in INFRASTRUCTURE §6 (e.g. 1.5 M accounts per large metro) | Sizing and cost | Pilot discovery | Architect |
| A-11 | Node.js 26 LTS / TypeScript / NestJS / PostgreSQL 17 + PostGIS / Valkey are acceptable to municipal ICT standards, including for private-cloud deployment | Stack | Pilot ICT meeting | Architect |
| A-12 | Synthetic data built on public ward boundaries is acceptable for demos as long as it is clearly labelled | Demo realism | Legal review | Product lead |
| A-13 | Splitz acts as an *operator* (not responsible party) under POPIA | Contracts, liability | Legal review (D-07) | Information officer |
| A-14 | Open-source stack has no licence cost for commercial SaaS use (AGPL components avoided in distributed artefacts) | Cost, legal | Licence review per component | Architect |
| A-15 | `@nestjs/apollo` adds Apollo Server 6 support before Apollo 5 end of life (2027-06-10) | R23, upgrade plan | Monthly check of Nest releases | Tech lead |
| A-16 | The master brief of 2026-12-12 (TypeScript stack) supersedes the earlier Python-based brief for all future work | Entire codebase | Confirmed by approval of this Phase 0 package | Product owner |
| A-17 | Prisma interactive transactions with `set_config(..., true)` work reliably behind PgBouncer in transaction mode | ADR-0015 | **Confirmed 2026-12-13** (1 000 interleaved transactions behind `edoburu/pgbouncer:v1.26.1-p0` pool of 2, zero leakage; `tenant-rls.int-spec.ts`) | Tech lead |

## 2. Outstanding dependencies

| ID | Dependency | Needed for | Needed by | Status |
|---|---|---|---|---|
| D-01 | Official MTSR, PIAP and MFMA Circular 88 documents | Governance national templates (GOV-7) | Sprint 19 | Retrieval failed 2026-12-12; retry |
| D-02 | Pilot municipality, sponsor and data-sharing agreement | Phase 4 pilot | Month 7 | Not started |
| D-03 | MFMA Circular 71 ratio definitions | Research indicators claiming Circular 71 alignment | Sprint 6 | Primary PDF still to retrieve; Phase 2 ships `origin = "m360"` indicators citing verified v2 API cubes (AGENTS.md C9) |
| D-04 | Hosting provider quotes (≥ 2 hyperscalers in SA regions, ≥ 2 SA providers) | Demo, pilot | Month 1 / Month 8 | Not started |
| D-05 | Verified water balance methodology (IWA/AWWA, WRC/DWS guidance) | Water module | Sprint 23 | To retrieve |
| D-06 | Source-system interface documentation and Integration Authorisation Records | Municipal connectors | Month 8 | Not started |
| D-07 | Legal: operator agreement, DPIA template, terms of service, disclaimer wording | Any real data | Month 7 | Not started |
| D-08 | Legal: procurement routes for municipalities (MFMA SCM) | Sales | Month 3 | Not started |
| D-09 | MDB boundary data licence confirmation | Geography import (E6-2) | Sprint 3 | To retrieve |
| D-10 | GitHub organisation and repository, CI runners; branch protection with CI jobs required | Sprint 1 | Before Sprint 1 | Pending approval |
| D-13 | Decision on container registry (GHCR vs South African registry) and image signing (SEC-O5) | First deployment | Sprint 3 | Open |
| D-11 | Answers to MFA-1..MFA-6 (ITY1/ITY2 meaning, rate limits, population measure, nulls, v1/v2 mapping, period numbering) | Research accuracy | Sprint 6 | Open |
| D-12 | Brand and naming clearance for "Municipal360" and product names | Marketing | Month 3 | Not started |

## 3. Explicit exclusions confirmed in Phase 0

- No paid services were provisioned.
- No private municipal systems were accessed.
- No production infrastructure was deployed.
- Only anonymous, read-only requests were made to the public Municipal Finance API (including the 2026-12-12 re-check of metro identifiers) and to public package, image and GitHub registries.
- The local Docker environment was modified (new `m360_platform` and `m360_tenant_pool` databases and roles, RabbitMQ removed); the earlier empty databases `m360_control`, `m360_reference`, `m360_t_demo` were left in place.
