# M360 Revenue — Product Requirements Document (Phase 4A)

**Version:** 2.0 (Phase 4A Complete — Sprints 1–3 Verified)  
**Product Code:** `revenue`  
**Owner:** Splitz Smart Solutions  
**Related:** [PHASE_4_IMPLEMENTATION_PLAN](PHASE_4_IMPLEMENTATION_PLAN.md), [REVENUE_DATA_MODEL](REVENUE_DATA_MODEL.md), [TARIFF_ENGINE](TARIFF_ENGINE.md), [FINANCIAL_RECONCILIATION](FINANCIAL_RECONCILIATION.md), [REVENUE_ASSURANCE_RULES](REVENUE_ASSURANCE_RULES.md), [PRODUCT_CATALOGUE](PRODUCT_CATALOGUE.md)

---

## 1. Purpose & Non-Negotiable Guardrails

M360 Revenue is a **read-only municipal revenue assurance product** operating on the Municipal360 Core Platform and M360 Connect. It identifies discrepancies across municipal customer accounts, valuation rolls/properties, water and electricity meters, historical tariff schedules, billing runs, prepaid vending, payments, and subsidies — and routes evidence-backed **indicators for review** to municipal revenue teams.

Non-negotiable operational constraints (`AGENTS.md` C1–C13):
- **Read-only assurance (C3, C4):** M360 Revenue NEVER amends customer accounts, alters ERP balances, imposes penalties, or triggers service disconnections.
- **Exposure ≠ Recovery (C5):** Potential financial exposure (`estimatedExposure`) is tracked separately from investigated discrepancies, confirmed billing errors, authorised adjustments, and independently verified `confirmedRecoverableAmount` / actual recovery. Overlapping anomalies on the same account/period are deduplicated to prevent double-counting.
- **Configuration, not customisation (C1):** All tariff schedules, customer categories, block thresholds, and revenue rules are versioned, effective-dated municipal configuration — zero municipality-specific `if` branches in code.
- **POPIA minimisation (C8):** Account holder displays are masked by default; unmasking requires explicit `revenue:unmask` permission and writes an immutable audit & security event.
- **Exact financial precision:** All ZAR monetary calculations use `Decimal(18,2)` (`decimal.js` + PostgreSQL `NUMERIC`); unit tariff rates use `Decimal(18,6)`. Zero floating-point arithmetic.

---

## 2. Functional Scope by Sprint

| Sprint | Scope Delivered | Key Capabilities |
|---|---|---|
| **Sprint 1 (Implemented)** | Master Revenue Canonical Data, Tariff Engine & Synthetic Sources | Product entitlement (`revenue` + `revenue.tariff_assurance`, `revenue.billing_reconciliation`, `revenue.meter_gap_detection`, `revenue.exposure_recovery`), `CustomerAccount`, `PropertyReference`, `AccountPropertyLink`, `Meter`, `Tariff`, `TariffVersion` (`btree_gist` non-overlap), `TariffComponent`, exact stepped inclined-block + VAT historical tariff calculator (`@m360/revenue-engine`), `SimulatedBillingConnector` & `SimulatedMeteringConnector`, 12 GraphQL operations, Control Tower `RevenueWorkspacePanel` (Overview, Accounts, Properties, Meters, Tariffs & Calculator). |
| **Sprint 2 (Implemented)** | Transactional Billing, Metering, Consumption, Payments & Vending Reconciliation | 7 forced-RLS transactional tables (`BillingPeriod`, `MeterReading`, `ConsumptionRecord`, `BillingRecord`, `Payment`, `PaymentAllocation`, `VendingTransaction` → 91/91 forced-RLS tables), pure `Decimal.js` reconciliation engine across 8 discrepancy categories (100.0% precision/recall/F1 across all 8 SA metros; missing ≠ zero; `indicatorOnly = true`; `estimatedVarianceZar` ≠ recovery), 9 GraphQL operations (`RevenueSprint2Resolver`), BullMQ `revenue-reconciliation` processor + transactional outbox, Control Tower `RevenueTransactionsPanel` (Billing Assurance, Readings & Consumption, Payments & Vending, Reconciliation), and live `pnpm revenue:sprint2-demo`. |
| **Sprint 3 (Implemented)** | Revenue Rules, Investigation Workflows, Exposure Deduplication & Control Tower | All 12 configurable revenue rule classes (`M360-REV-001`..`012` seeded onto Phase 3 `tenant.business_rule`), 3 forced-RLS tables (`RevenueAssessment`, overlap-deduplicated `FinancialExposure` linked to shared `Exception`, strictly separated `RevenueRecovery` with PostgreSQL `rev_rec_sod_chk` SoD → **94/94 forced-RLS tables**), `revenue:verify` permission, 10 GraphQL operations (**31 total Revenue ops**), non-coercive `GET /api/v1/revenue/reports/:id/download`, worker 5-sheet OWASP-safe Executive XLSX exporter, Control Tower 13-tab workspace, `revenue-sprint3.int-spec.ts`, and live `pnpm revenue:sprint3-demo`. |

---

## 3. Target User Roles & Permissions (`@m360/permissions`)

| Permission Code | Action / Subject | Default Built-In Roles |
|---|---|---|
| `revenue:read` | `read` on `CustomerAccount`, `PropertyReference`, `Meter`, `Tariff` | `tenant_admin`, `analyst`, `investigator`, `verifier`, `executive_viewer`, `auditor`, `integration_operator` |
| `revenue:manage` | `manage` on `CustomerAccount`, `PropertyReference`, `Meter`, `Tariff` | `tenant_admin` *(plus `analyst` granted `create`/`update` on `Tariff`)* |
| `revenue:unmask` | `unmask` on `CustomerAccount` | `tenant_admin` *(explicit opt-in only; audited)* |
| `revenue:verify` | `verify` on `CustomerAccount` | `tenant_admin`, `verifier` *(strictly subject to maker ≠ checker SoD + DB `rev_rec_sod_chk`)* |

`research_viewer` and `platform_admin` receive **zero** access to M360 Revenue tenant data (enforced in `tests/security/authorisation-matrix.yaml`).
