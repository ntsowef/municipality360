# M360 Revenue — Canonical Data Model (Phase 4A)

**Version:** 1.2 (Phase 4A Sprints 1–3 Complete)  
**Schema:** `packages/database/prisma/tenant/schema.prisma` (`@@schema("tenant")`)  
**Migrations:** `20261218000000_phase4a_sprint1_revenue_foundation`, `20261218100000_phase4a_sprint2_revenue_transactions`, `20261218200000_phase4a_sprint3_exposure_recovery`

---

## 1. Design Invariants

Every Revenue table obeys Municipal360 tenant isolation and data-engineering invariants:
1. **Forced Row-Level Security (ADR-0015):** `municipality_id UUID NOT NULL` on every table; `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and `tenant_isolation` policy using `NULLIF(current_setting('m360.tenant_id', true), '')::uuid`.
2. **Composite Tenant-Scoped Foreign Keys:** Every parent/child relationship references `(municipality_id, id)` so cross-tenant FK links are structurally impossible.
3. **Bronze → Silver Lineage (`AGENTS.md` §3):** Master operational tables carry `source_system_id`, `lineage_batch_id`, and `source_record_ref` tracing every row back to its originating municipal source system or synthetic batch.
4. **Effective Dating:** Accounts, properties, account-property links, and tariff versions carry half-open `[effective_from, effective_to)` date bounds enforced by `CHECK (effective_to IS NULL OR effective_to > effective_from)`.
5. **Exact Numeric Precision:** Monetary amounts use `NUMERIC(18,2)`; tariff unit rates use `NUMERIC(18,6)`; meter multipliers and tier boundaries use `NUMERIC(12,4)` / `NUMERIC(14,4)`.
6. **Synthetic Data Labelling (`AGENTS.md` C7):** Every table carries `is_synthetic BOOLEAN NOT NULL DEFAULT false`.

---

## 2. Sprint 1 Entity-Relationship Overview

```mermaid
erDiagram
    CustomerAccount ||--o{ AccountPropertyLink : "linked_to"
    PropertyReference ||--o{ AccountPropertyLink : "occupied_or_owned_by"
    CustomerAccount ||--o{ Meter : "billed_for"
    PropertyReference ||--o{ Meter : "installed_at"
    Tariff ||--o{ Meter : "assigned_schedule"
    Tariff ||--o{ TariffVersion : "effective_dated_versions"
    TariffVersion ||--o{ TariffComponent : "ordered_charge_components"
```

---

## 3. Sprint 1 Tables (`tenant.*`)

| Table | Purpose | Natural Uniqueness (Tenant-Scoped) | Key Constraints |
|---|---|---|---|
| `tenant.customer_account` | Municipal customer billing account reference (POPIA `restricted_pii`, masked holder display) | `(municipality_id, account_number)` | `effective_to > effective_from`, `version >= 1`, `data_classification = 'restricted_pii'` |
| `tenant.property_reference` | Valuation roll / cadastral parcel reference (`property_key`, erf/portion, valuation ZAR, ward/GeoArea) | `(municipality_id, property_key)` | `market_valuation_zar >= 0`, `extent_sqm >= 0`, WGS 84 lat/lng range checks, `effective_to > effective_from` |
| `tenant.account_property_link` | Effective-dated M:N link between customer accounts and properties (`owner`, `tenant`, etc.) | `(municipality_id, customer_account_id, property_reference_id, effective_from)` | `effective_to > effective_from`, composite FKs to both parents |
| `tenant.meter` | Physical/prepaid/smart/bulk utility meter linked to account, property, and tariff | `(municipality_id, meter_number)` | `multiplier > 0`, `decommissioned_at > installed_at` |
| `tenant.tariff` | Tariff header per municipality, service type, and customer category | `(municipality_id, code)` | `code` format `^[A-Z0-9][A-Z0-9._-]{1,79}$` |
| `tenant.tariff_version` | Versioned effective-dated tariff schedule with VAT %, council resolution ref, and SHA-256 fingerprint | `(municipality_id, tariff_id, version_number)` | PostgreSQL `EXCLUDE USING gist` preventing overlapping `approved`/`active` `[effective_from, effective_to)` windows; `vat_rate_pct BETWEEN 0 AND 100` |
| `tenant.tariff_component` | Ordered charge components (fixed basic, stepped inclined-block tiers, flat rate, demand, free basic allowance) | `(municipality_id, tariff_version_id, sort_order)` | `rate_zar >= 0`, `tier_min_units >= 0`, `tier_max_units > tier_min_units` |

---

## 4. Sprint 2 Transactional Tables (`tenant.*`, Migration `20261218100000_phase4a_sprint2_revenue_transactions`)

All 7 transactional tables enforce `municipality_id`, composite tenant-scoped FKs, forced RLS (`91/91` tenant tables verified by `db:check-rls`), exact `NUMERIC` precision, and deterministic SHA-256 fingerprints:

| Table | Purpose | Natural Uniqueness (Tenant-Scoped) | Key Constraints |
|---|---|---|---|
| `tenant.billing_period` | Municipal billing cycle header (`YYYY-MM`, FY end, start/end dates, lifecycle status) | `(municipality_id, period_code)` | `end_date >= start_date`, `financial_year_end BETWEEN 2015 AND 2100` |
| `tenant.meter_reading` | Meter reading events (actual, estimated, smart AMI, initial/final) with consecutive-estimate counter | `(municipality_id, meter_id, reading_date, reading_fingerprint)` | `current_value >= 0`, `consecutive_estimated_count >= 0`, `reading_fingerprint ~ '^[0-9a-f]{64}$'` |
| `tenant.consumption_record` | Derived/validated period consumption (`kL`/`kWh`/`kVA`) linked to meter, account, and period | `(municipality_id, meter_id, billing_period_id, basis)` | `consumption_units >= 0`, `reading_end_date >= reading_start_date` |
| `tenant.billing_record` | Line-level customer billing charges (consumption, basic, rates, subsidies, adjustments) | `(municipality_id, billing_ref)` | `record_fingerprint ~ '^[0-9a-f]{64}$'`, exact `NUMERIC(18,2)` excl/VAT/incl |
| `tenant.payment` | Municipal customer payment receipts across EFT, EasyPay, cashier, debit order, grant offsets | `(municipality_id, payment_ref)` | `amount_zar >= 0`, `unallocated_amount_zar >= 0`, `unallocated_amount_zar <= amount_zar` |
| `tenant.payment_allocation` | Allocation of payments to customer accounts and billing records | `(municipality_id, id)` | `allocated_amount_zar > 0`, composite FKs to `payment`, `customer_account`, `billing_record?` |
| `tenant.vending_transaction` | Prepaid electricity/water vending tokens with arrears deduction & free basic units | `(municipality_id, token_ref)` | `units_vended >= 0`, `amount_paid_zar >= 0`, `arrears_deduction_zar >= 0`, `free_basic_units >= 0` |

## 5. Sprint 3 Exposure, Assessment & Recovery Verification Tables (`tenant.*`, Migration `20261218200000_phase4a_sprint3_exposure_recovery`)

All 3 Sprint 3 tables enforce `municipality_id`, composite tenant-scoped FKs (including linkage to Phase 3's shared `tenant.exception`), forced PostgreSQL RLS (`94/94` tenant tables verified by `db:check-rls`), exact `NUMERIC(18,2)` precision, and database-enforced Segregation of Duties:

| Table | Purpose | Natural Uniqueness (Tenant-Scoped) | Key Constraints |
|---|---|---|---|
| `tenant.revenue_assessment` | Versioned per-period reconciliation & assurance run summary tracking gross, overlap-suppressed, and net deduplicated exposure | `(municipality_id, assessment_ref)` | `gross_exposure_zar >= 0`, `net_deduplicated_exposure_zar >= 0`, `overlap_suppressed_zar >= 0`, `gross_exposure_zar = net_deduplicated_exposure_zar + overlap_suppressed_zar` |
| `tenant.financial_exposure` | Individual read-only revenue discrepancy indicator with deterministic `overlap_group_key`, primary/suppressed flag, 6-stage lifecycle, and optional FK to shared `tenant.exception` | `(municipality_id, billing_period_id, finding_fingerprint)` | `gross_exposure_zar >= 0`, `deduplicated_exposure_zar >= 0`, `deduplicated_exposure_zar <= gross_exposure_zar`, `indicator_only = true`, `finding_fingerprint ~ '^[0-9a-f]{64}$'`, `overlap_group_key ~ '^[0-9a-f]{64}$'` |
| `tenant.revenue_recovery` | Strictly separated recovery verification ledger distinguishing confirmed billing errors, authorised corrections, verified adjustments, `confirmed_recoverable_amount_zar`, and `actual_recovered_amount_zar` (`AGENTS.md` C5) | `(municipality_id, recovery_ref)` | All ZAR amounts `>= 0`, **DB Segregation of Duties `rev_rec_sod_chk`: `CHECK (verified_by IS NULL OR verified_by <> recorded_by)`** |
