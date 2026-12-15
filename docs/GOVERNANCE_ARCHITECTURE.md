# M360 Governance — System Architecture

**Date:** 2026-12-14  
**Phase:** Phase 5 (Sprint 1 Foundation Implemented; Sprints 2–8 Architected)  
**ADR Reference:** [ADR-0025](adr/0025-phase5-governance-architecture.md)

---

## 1. Architectural Pattern

M360 Governance extends the existing Municipal360 **GraphQL-first modular monolith** (`pnpm` + Turborepo, NestJS 12, Apollo Server 5, Prisma 7, PostgreSQL 17 + PostGIS, BullMQ 6 on Valkey 9, Next.js 16) without introducing microservices, Python services, or separate BPMN/warehouse platforms (`AGENTS.md` §3, C13).

### Package & Module Decomposition

```text
packages/
  governance-engine/              # Pure TypeScript domain logic (zero NestJS, zero Prisma)
    src/
      types.ts                    # Zod 4 schemas, SA FY (1 Jul–30 Jun) calendar, transition validator, SHA-256 snapshot hasher
      synthetic-governance-data.ts# Deterministic zero-PII 8-metro IDP/KPA/Objective/Programme fixtures
      index.ts

  database/
    prisma/tenant/schema.prisma   # 7 new forced-RLS Sprint 1 tables (104/104 tenant tables)
    src/tenant/
      governance-strategy.repository.ts  # Strictly TenantTx-only repository (forbidden in resolvers)

apps/
  api/src/modules/governance/
    governance.types.ts           # Explicit GraphQL code-first DTOs (Decimal scalar for ZAR, never Prisma models)
    governance-strategy.service.ts# Application service: CASL, Layer-3 org_unit scope, SoD, idempotency, audit, outbox, telemetry
    governance.resolver.ts        # Thin GraphQL resolver (@RequireTenant, @RequireModule('governance'), @RequireFeature, @CheckPolicies)
    governance.module.ts

  worker/src/cli/
    phase5-sprint1-demo.ts        # Executable live Sprint 1 verification & synthetic demonstration CLI

  control-tower/src/components/
    GovernanceWorkspacePanel.tsx  # Next.js 16 M360 Governance Strategic Planning workspace (dynamically entitlement-gated)
```

---

## 2. Layered Dependency Rules (`AGENTS.md` §3)

1. **Presentation Layer (`GovernanceResolver`):** Validates decorators (`@RequireTenant()`, `@RequireModule('governance')`, `@RequireFeature('governance.strategic_planning')`, `@CheckPolicies(...)`), extracts `Idempotency-Key` and `CorrelationId`, and delegates directly to `GovernanceStrategyService`. ESLint blocks direct imports of `GovernanceStrategyRepository` or `TenantClient`.
2. **Application Layer (`GovernanceStrategyService`):**
   - Re-checks CASL abilities (`ability.can(...)`) and applies Layer-3 `org_unit` scoping where a principal has restricted departmental scopes (`ADR-0021`).
   - Enforces `AGENTS.md` C7: refuses `isSynthetic = true` writes when `M360_ENVIRONMENT === 'production'` or `!tenant.isDemo`.
   - Verifies optional `Document` attachments exist within the same tenant before linking to a `StrategicPlanVersion`.
   - Enforces **Segregation of Duties (Maker-Checker)** on `approveStrategicPlanVersion` via `assertSegregatedActors` (`approvedBy !== submittedBy` and `approvedBy !== createdBy` when submitted by creator).
   - Enforces mutation idempotency via `IdempotencyRepository` when `Idempotency-Key` is provided.
   - Appends tamper-evident hash-chained `AuditEvent` entries via `AuditRepository.append` and publishes transactional domain events via `OutboxRepository.publish` inside the exact same `withTenant` transaction.
   - Emits low-cardinality OpenTelemetry metrics via `recordGovernanceOperation` (`@m360/telemetry`) containing zero PII or plan payload text.
3. **Domain Layer (`@m360/governance-engine`):** Pure TypeScript validation, South African municipal financial year arithmetic (1 July – 30 June), plan version lifecycle state machine, and deterministic SHA-256 canonical snapshot hashing.
4. **Persistence Layer (`GovernanceStrategyRepository`):** Accepts `TenantTx` only (never raw `TenantClient`). All 7 tables carry `municipality_id`, composite foreign keys, forced RLS policies, PostgreSQL `btree_gist` active-period non-overlap exclusion, and DB-level SoD `CHECK` constraints.

---

## 3. Authorisation & Multi-Tenancy Model

### Three-Layer Enforcement (`ADR-0021`)
- **Layer 1 (Module & Feature Entitlement):** `EntitlementGuard` verifies active `governance` licence and active `governance.strategic_planning` feature in `control.*` without requiring any other product licence.
- **Layer 2 (CASL Role & Custom Permissions):**
  - `governance:read` (`read`, `StrategicPlan`) — `tenant_admin`, `analyst`, `investigator`, `verifier`, `executive_viewer`, `auditor`, `integration_operator` (denied to `research_viewer` and `platform_admin`).
  - `governance:manage` (`manage`, `StrategicPlan`) — `tenant_admin` (plus `analyst` can `create`/`update` draft plans, KPAs, objectives, programmes, initiatives, links, and `submit` versions for approval).
  - `governance:approve` (`approve`, `StrategicPlan`) — `tenant_admin` (marked `sensitive: true`; always paired with maker-checker SoD so an approver cannot approve their own submission).
  - `governance:verify` (`verify`, `StrategicPlan`) — `tenant_admin`, `verifier` (marked `sensitive: true`; reserved for Sprint 4/6 independent evidence and audit closure verification).
- **Layer 3 (Departmental Scope & Forced RLS):** `StrategicObjective`, `StrategicProgramme`, and `StrategicInitiative` carry optional `ownerOrgUnitId` FK to `tenant.org_unit`, enabling department-scoped visibility filters alongside unconditional PostgreSQL `FORCE ROW LEVEL SECURITY` on `m360.tenant_id`.

---

## 4. Planned Cross-Product Read Interfaces (Sprints 3–8)

To keep M360 Governance independently licensable while seamlessly enriching licensed multi-product deployments:
- **M360 Research (Phase 2):** Read-only budget vs actual expenditure & historical audit opinion summaries via `ResearchService` (when tenant holds `research` licence) or authorised file imports.
- **M360 Connect (Phase 3):** Read-only integration health, data quality scores, and reconciliation rates via existing Connect application services.
- **M360 Revenue (Phase 4A):** Read-only billing accuracy, deduplicated financial exposure, and verified recovery metrics via `RevenueAssuranceService` (when `revenue` is licensed).
- **M360 Service (Phase 4B):** Read-only canonical service request and service standard compliance summaries via `ServiceDeliveryService` (when `service` is licensed); Sprint 5–6 SLA snapshot hooks will attach cleanly once implemented.
- **M360 Indigent (Phase 4C — Future):** Consumed via documented `GovernanceIndicatorDataPort` supporting authorised CSV/XLSX imports or controlled manual submissions until Phase 4C ships.
