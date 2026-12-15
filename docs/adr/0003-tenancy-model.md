# ADR-0003: Tenancy model

- **Status:** Superseded by ADR-0015 (tenancy by municipality ownership, RLS and placement). Database-per-tenant remains available as a *placement* for metros. · **Date:** 2026-12-12

## Context
Municipalities are independent responsible parties under POPIA. Data must not be centralised across customers without authorisation. Some metros will demand dedicated infrastructure; smaller municipalities need affordable shared hosting.

## Decision
- A **control plane** database (`m360_control`) holds tenants, licences and routing, with no operational or personal data.
- A shared **reference** database holds public data only.
- Each tenant's operational data lives in **its own database** with its own login role (tier T1), optionally on a dedicated cluster (T2) or in a fully dedicated deployment (T3).
- Tenant context comes from the signed token claim and must match the host; the Django router fails closed without context.
- Object storage is separated by tenant prefix or bucket, with per-tenant keys.

## Consequences
- Strong isolation that is easy to explain to municipal ICT and auditors; simple per-tenant backup, restore, export and deletion.
- Migrations must run per tenant DB (tooling required); connection count grows with tenants (PgBouncer).
- Cross-tenant analytics are only possible on public data or authorised aggregates, by design.

## Alternatives considered
- *Shared tables with `tenant_id` + row-level security:* cheapest, but one bug away from a cross-tenant leak and harder to justify to metros.
- *Schema per tenant (django-tenants):* good middle ground, but per-tenant backup/restore and dedicated keys are harder; database-per-tenant maps more directly to T2/T3.
