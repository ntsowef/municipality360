# ADR-0024: Phase 4 Product Architecture (M360 Revenue, M360 Service & M360 Indigent)

- **Status:** Proposed (Phase 4A Sprint 1 implemented)
- **Date:** 2026-12-14
- **Deciders:** Splitz Smart Solutions Architecture & Engineering

## Context

Phase 4 introduces three separately licensable domain assurance products on top of Municipal360 Core Platform (Phase 1), M360 Research (Phase 2), and M360 Connect (Phase 3):
- **Phase 4A — M360 Revenue** (Revenue & billing assurance)
- **Phase 4B — M360 Service** (Service delivery & SLA assurance)
- **Phase 4C — M360 Indigent** (Indigent management & Free Basic Services assurance)

Repository inspection confirmed two architectural gaps prior to Sprint 1:
1. The control-plane product catalogue contained 11 products and omitted the 12th product, `M360 Indigent` (`indigent`), from the Phase 3 Indigent Management foundation amendment.
2. Financial tariff calculations, revenue master entities (accounts, properties, meters, versioned tariffs), and synthetic billing/metering connectors needed a pure-TypeScript domain package and forced-RLS tenant schema that reuse — rather than duplicate — Phase 1–3 engines.

## Decision

1. **Expand the product catalogue to 12 independently licensable products** (`control.module`), adding `indigent` (`M360 Indigent`) with feature flags (`indigent.application_workflow`, `indigent.fbs_reconciliation`, `indigent.policy_engine`) and expanding `revenue` with `revenue.tariff_assurance` and `revenue.exposure_recovery`.
2. **Enforce non-coercive commercial dependencies:** Shared platform capabilities (Auth, Tenancy, Workflow, SLA, Rules, Exceptions, Documents, Notifications, Audit, GIS) are inherited without cross-product licensing requirements. `indigent` carries **no** mandatory dependency on `revenue`, `service`, or `connect` so Mode 1 standalone indigent deployments remain commercially independent.
3. **Pure-TypeScript domain calculation package (`@m360/revenue-engine`):** House canonical Revenue Zod schemas, the exact `decimal.js` stepped inclined-block + VAT historical tariff calculator, and deterministic 8-metro synthetic billing/metering fixtures in a zero-NestJS, zero-Prisma workspace package consumable by `apps/api`, `apps/worker`, and `@m360/integration-sdk`.
4. **Forced-RLS tenant domain tables with PostgreSQL `btree_gist` schedule protection:** Extend `packages/database/prisma/tenant/schema.prisma` with composite-FK, forced-RLS tables (`customer_account`, `property_reference`, `account_property_link`, `meter`, `tariff`, `tariff_version`, `tariff_component`). Enforce non-overlapping `approved`/`active` tariff effective dates in PostgreSQL via `EXCLUDE USING gist` (matching `config_version` zero-drift pattern).
5. **POPIA privacy-by-default:** Mask `CustomerAccount` holder display values unless the caller holds `revenue:unmask` (with mandatory audit & security event logging), forbid PII in OpenTelemetry/Prometheus metric labels, and preserve strict read-only assurance (`AGENTS.md` C3–C5, C8).
6. **Phased Sprint Delivery:** Implement Phase 4A Sprint 1 first, prove end-to-end synthetic import, historical tariff precision, entitlement enforcement, and cross-tenant isolation, and gate Sprint 2+ on explicit approval.

## Consequences

- **Positive:** Zero engine duplication across Revenue, Service, and Indigent; deterministic exact-cent ZAR tariff arithmetic verifiable in milliseconds; strict commercial independence of M360 Indigent; unfinished Phase 4B/4C products remain safely unexposed in the Control Tower UI until their sprints ship.
- **Trade-offs:** Adding a 12th module updates baseline module-count assertions in Phase 1 commercial tests (`11 → 12`), and `@m360/integration-sdk` gains two simulated revenue connectors (`SimulatedBillingConnector`, `SimulatedMeteringConnector`) referencing deterministic synthetic revenue data.
- **Deferred:** Live ERP/SAP/vending/Home Affairs/SARS/SASSA/Eskom adapters remain explicitly excluded until written authorisation and verified technical documentation exist (`AGENTS.md` C12).
