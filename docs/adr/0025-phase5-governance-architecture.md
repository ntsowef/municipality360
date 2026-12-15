# ADR-0025: Phase 5 M360 Governance Product Architecture & Strategic Planning Foundation

- **Status:** Proposed (Phase 5 Sprint 1 implemented)
- **Date:** 2026-12-14
- **Deciders:** Splitz Smart Solutions Architecture & Engineering

## Context

Phase 5 introduces **M360 Governance** (`module_code = 'governance'`) — Municipal Performance, Reform, Risk, and Audit Assurance — as the next independently licensable product on the Municipal360 Core Platform.

Repository inspection established three key constraints before Sprint 1 implementation:
1. **Incomplete upstream Phase 4B/4C surfaces:** M360 Revenue (Phase 4A) is complete and M360 Service Sprints 4–5 are complete, whereas M360 Service Sprint 6 and M360 Indigent (Phase 4C) are not yet built. M360 Governance must never fabricate live integrations or force customers to license unrelated products.
2. **Unverified primary statutory texts (`AGENTS.md` C9):** Primary texts for MSA 32 of 2000, MFMA 56 of 2003, Municipal Planning & Performance Management Regulations (2001), MFMA Circular 88, MTSR Programme Operations Manual, PIAP templates, Public Audit Act 25 of 2004, and POPIA 4 of 2013 remain `To retrieve` or `Failed 2026-12-12` in `docs/RESEARCH_SOURCES.md`. No official statutory deadlines, Circular 88 indicator formulas, or MTSR incentive entitlement rules may be hardcoded before primary verification.
3. **Strict supply-chain security (`ADR-0022`):** While the Phase 5 brief lists `ExcelJS`, `exceljs@4.4.0` introduces high/critical transitive vulnerabilities (`unzipper`, `tmp`, `archiver@5`) that violate our blocking `pnpm audit --prod --audit-level high` gate.

## Decision

1. **Independent Commercial Licensing:** Retain `governance` in `control.module` with **zero** rows in `control.module_dependency`. Expand `control.module_feature` with `governance.strategic_planning`, `governance.reform_management`, and `governance.risk_compliance` alongside existing `governance.indicator_tracking` and `governance.audit_evidence_pack`. Gate all Sprint 1 API resolvers with `@RequireModule('governance')` and `@RequireFeature('governance.strategic_planning')`, and dynamically gate the Control Tower UI on active entitlement + `governance:read`.
2. **Pure-TypeScript Domain Package (`@m360/governance-engine`):** Create a zero-NestJS, zero-Prisma workspace package housing strict Zod 4 schemas, South African municipal financial-year calendar helpers (1 July – 30 June), strategic plan version lifecycle rules, canonical SHA-256 snapshot hashing, and deterministic zero-PII 8-metro synthetic governance datasets (`BUF`, `CPT`, `EKU`, `ETH`, `JHB`, `MAN`, `NMA`, `TSH`).
3. **Forced-RLS Strategic Planning & IDP Schema (7 Tenant Tables → `105/105`):** Add `strategic_plan`, `strategic_plan_version`, `key_performance_area`, `strategic_objective`, `strategic_programme`, `strategic_initiative`, and `objective_programme_link` to schema `tenant` with composite FKs starting with `municipality_id`, `ENABLE`/`FORCE ROW LEVEL SECURITY`, PostgreSQL `btree_gist` non-overlapping active-period exclusion (`strat_plan_ver_active_no_overlap`), and a database-level maker-checker SoD constraint (`approved_by IS NULL OR submitted_by IS NULL OR approved_by <> submitted_by`).
4. **Dual-Layer Maker-Checker Approval & Historical Preservation:** Enforce `approvedBy !== submittedBy` (and `!== createdBy` when author-submitted) in both `GovernanceStrategyService` (`assertSegregatedActors`) and PostgreSQL CHECK constraints. Lock `approved`, `amended`, `superseded`, and `retired` versions against direct child mutation so approved historical IDPs remain immutable and amendments create new versions.
5. **Reuse Shared Engines & Keep Export Stack Secure:** Reuse Phase 1 Auth/OIDC, 3-layer CASL (`governance:read`, `governance:manage`, `governance:approve`, `governance:verify`), `OrgUnit`, `GeoArea`, `Document` (SeaweedFS S3), `AuditRepository`, `OutboxRepository`, `IdempotencyRepository`, and `@m360/telemetry`, plus Phase 3 Workflow, SLA, Escalation, Rules, Reconciliation, and Exception engines in Sprints 3–8. Retain audited `write-excel-file@4.1.10` instead of `exceljs@4.4.0` for XLSX exports and evaluate audited PDF generation (`pdfkit`) in Sprint 8.
6. **Strict C9 / C10 Regulatory Compliance Posture:** Maintain a sprint-gated regulatory retrieval register in `docs/MUNICIPAL_REGULATORY_RESEARCH.md` and `docs/RESEARCH_SOURCES.md`. Tag all synthetic demonstration strategic plans/KPAs with `isSynthetic = true` and `isDemonstrationPlan = true`, and prohibit any endorsement or independent verification authority claims.

## Consequences

- **Positive:** M360 Governance can be deployed standalone or alongside any subset of Municipal360 products; approved strategic plans and IDPs are cryptographically fingerprinted, maker-checker protected, and non-overlapping at the database layer; zero duplicate engines are created; 105/105 tenant tables enforce forced RLS.
- **Trade-offs:** Sprint 1 delivers Strategic Planning & IDP Management only; SDBIPs, Performance Calculations, PoE, MTSR/PIAP, Audit, Risk/Compliance, and Executive Oversight Reports are explicitly staged across Sprints 2–8 behind approval gates.
- **Deferred:** Live municipal ERP/NT reporting connectors, official Circular 88 / MTSR statutory templates (pending `D-01` primary retrieval), and paid cloud infrastructure provisioning remain deferred (`AGENTS.md` C9, C11, C12).
