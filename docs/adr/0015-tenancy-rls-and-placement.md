# ADR-0015: Tenancy by municipality ownership, row-level security and database placement

- **Status:** Proposed · **Date:** 2026-12-12 · **Supersedes:** ADR-0003

## Context

ADR-0003 put every tenant in its own database. The revised brief asks for four deployment models (shared SaaS, dedicated databases, dedicated cloud, municipal private cloud), municipality ownership on records, PostgreSQL row-level security (RLS), and a guarantee that pooled connections cannot leak tenant context between transactions. Prisma 7 needs one client (with its own connection pool) per database. One database per tenant for 257 municipalities would mean hundreds of pools per process.

## Decision

1. **One tenant schema, many placements.** Every tenant-owned table has `municipality_id UUID NOT NULL`, is covered by an RLS policy, and has `FORCE ROW LEVEL SECURITY`. The schema is identical wherever it is deployed.
2. **Placement is configuration** (control plane `tenant_placement`): a tenant lives either in a **pooled tenant database** shared with other tenants (default for local municipalities and demos), or in a **dedicated tenant database** (default for metros: tier T2 dedicated cluster or T3 dedicated deployment). Moving a tenant from pooled to dedicated is a data migration, not a code change.
3. **Tenant context is transaction-local.** Every tenant query runs inside a transaction that first executes `SELECT set_config('m360.tenant_id', $1, true)`. The `true` makes it `SET LOCAL`: it ends with the transaction, so a pooled connection (including PgBouncer in transaction mode) never carries it into the next request. RLS policies compare `municipality_id` with `current_setting('m360.tenant_id', true)::uuid`. A missing setting yields NULL, which matches no rows: **fail closed**.
4. **Roles.** The application connects as `m360_app`: `NOSUPERUSER NOBYPASSRLS`, not the table owner, DML only. Migrations run as `m360_migrator`. Platform operators have no tenant role. Break-glass access is a time-boxed grant approved by the municipality and audited.
5. **Platform database** (`m360_platform`) holds the control plane (tenants, placements, entitlements) and public reference data. It never holds tenant operational data.
6. **Tenant resolution:** from the signed token claim (`m360_tenants`), checked against the control plane and the request's selected tenant. A client-supplied municipality identifier is never trusted on its own (brief §13).
7. **Async propagation:** every job envelope carries `tenantId`. The worker sets the same transaction-local context before touching data.

## Consequences

- One migration set and one Prisma schema for every deployment model. Dedicated metros keep the isolation they expect (separate database or cluster, separate keys), while small municipalities share infrastructure affordably.
- Two layers of defence in pooled databases: application scoping and RLS. A missing `WHERE` cannot leak data.
- Every tenant query pays for a transaction and a `set_config` call (sub-millisecond). Long-running analytics must run inside the same pattern.
- RLS must be written by hand in SQL migrations, because Prisma does not model policies. CI checks that every table with `municipality_id` has RLS enabled and forced (Sprint 1, E2-4).
- Cross-tenant tests are mandatory for every resolver and endpoint (AGENTS.md C2).

## Alternatives considered

- *Database per tenant everywhere (ADR-0003):* strongest isolation, but costly connection fan-out with Prisma and expensive for 257 municipalities. Kept as a placement option for metros.
- *Schema per tenant:* Prisma handles dynamic schemas poorly. Migrations multiply without the isolation benefits of a separate database.
- *Application-level filtering only:* one missing filter leaks data. Rejected.
- *Session-level `SET` (not `SET LOCAL`):* leaks context across pooled connections. Rejected.
