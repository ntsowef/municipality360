# Multi-Tenancy Design

**Version:** 0.2 (Phase 0) · **Decision:** [ADR-0015](adr/0015-tenancy-rls-and-placement.md) · Related: [DATABASE_DESIGN](DATABASE_DESIGN.md), [SECURITY](SECURITY.md), [THREAT_MODEL](THREAT_MODEL.md)

## 1. Definitions

| Term | Meaning |
|---|---|
| **Tenant** | One municipality (or a municipality with its municipal entities) under one contract. Identified by `tenant.id` (UUID) and its MDB demarcation code. |
| **Municipal entity** | A legally separate entity owned by a municipality (for example a water utility). Modelled as an org unit with `kind = municipal_entity` inside the tenant. |
| **Scope** | A restriction within a tenant: municipal entity, department, region/ward/service area, module, source system. |
| **Placement** | Where a tenant's operational data lives: the pooled tenant database or a dedicated one. |
| **Platform data** | Control plane and public reference data in `m360_platform`. Never tenant operational data. |

## 2. Requirements (brief §11) and how each is met

| Requirement | Mechanism |
|---|---|
| Shared SaaS, dedicated databases, dedicated cloud, municipal private cloud | Placement per tenant (§3); same images and schema everywhere |
| Municipality, entity, department and geographic access scopes | Principal scopes + CASL conditions (ADR-0021), RLS for municipality |
| Tenant-aware repositories and services | `TenantTransaction` helper (§4) is the only way repositories reach tenant data |
| Row-level security | Forced RLS on every tenant table (§5) |
| Validate tenant context in GraphQL, REST, jobs, subscriptions | §6 |
| Pooled connections cannot leak context | Transaction-local `set_config(..., true)` (§4) |
| Automated cross-tenant tests | §8, blocking in CI |
| Administrators cannot see operational records unless authorised | Platform roles have no tenant grants; break-glass (§7) |
| No centralisation of confidential data across municipalities without approval | Cross-tenant analytics only on public data or approved aggregates (§9) |

## 3. Placement model

```mermaid
flowchart LR
  subgraph Platform["m360_platform (one per deployment)"]
    T["tenant"] --> TP["tenant_placement"]
    REF["reference.* (public data)"]
  end
  TP -->|pooled| POOL[("m360_tenant_pool<br/>many tenants · RLS")]
  TP -->|dedicated| D1[("m360_tenant_nma<br/>one tenant · RLS still on")]
  TP -->|dedicated cluster T2| D2[("cluster-jhb / m360_tenant_jhb")]
```

| Tier | Placement | Typical use | Keys |
|---|---|---|---|
| T0 | none (public data only) | M360 Research users without operational modules | — |
| T1 | Pooled tenant database | Local municipalities, demos, small pilots | Per-tenant object-storage keys |
| T2 | Dedicated database on a dedicated cluster | Metros in shared SaaS | Per-tenant keys, dedicated DB credentials |
| T3 | Dedicated deployment (cloud account or municipal private cloud) | Metros requiring sovereignty | Everything dedicated |

`tenant_placement` stores the **secret reference** of the connection (never the credentials), the database name, the tier and an effective date. Changing placement is a scripted, audited data move (export → import → verify counts and checksums → switch → retain the source read-only for 30 days).

The application keeps one Prisma client (with a bounded pool) **per database**, not per tenant: one for the pooled database and one per dedicated database present in that deployment.

## 4. Tenant context: transaction-local, fail-closed

```ts
// packages/database (Sprint 1, E2-3). Sketch of the only path to tenant data.
export async function withTenant<T>(db: TenantClient, tenantId: string, work: (tx: TenantTx) => Promise<T>): Promise<T> {
  assertUuid(tenantId);
  return db.$transaction(async (tx) => {
    // is_local = true → behaves like SET LOCAL: cleared at COMMIT/ROLLBACK, never leaks to the next pooled request.
    await tx.$executeRaw`SELECT set_config('m360.tenant_id', ${tenantId}, true)`;
    return work(tx);
  });
}
```

- Repositories receive a `TenantTx`, never a raw client. Lint rules forbid importing the tenant Prisma client outside `packages/database` and repositories.
- With no context set, `current_setting('m360.tenant_id', true)` returns NULL, the policy evaluates to NULL, and **no rows** are visible or writable.
- The same pattern works behind PgBouncer in **transaction** pooling mode. Session pooling is not required.
- Long analytical statements run inside the same pattern. Statement timeouts are set per queue.

## 5. Row-level security

Every tenant-owned table:

```sql
ALTER TABLE tenant.exception_case ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant.exception_case FORCE ROW LEVEL SECURITY;   -- applies even to the table owner

CREATE POLICY tenant_isolation ON tenant.exception_case
  USING      (municipality_id = current_setting('m360.tenant_id', true)::uuid)
  WITH CHECK (municipality_id = current_setting('m360.tenant_id', true)::uuid);
```

- `m360_app` is `NOSUPERUSER NOBYPASSRLS` and owns nothing (verified by the integration test `database.int-spec.ts`).
- Child tables carry their own `municipality_id` (denormalised) so every policy is a simple equality on an indexed column. Composite foreign keys `(municipality_id, parent_id)` make cross-tenant references impossible.
- RLS enforces **municipality**. Finer scopes (department, ward) are enforced by CASL in services and repositories (ADR-0021), because they depend on role assignments that change often. For direct SQL access by BI tools, an additional scope policy may be added per tenant.
- CI check (Sprint 1, E2-4): a SQL query over `pg_class` and `pg_policy` fails the build if any table in the tenant schema with a `municipality_id` column lacks enabled and forced RLS and a policy.

## 6. Where tenant context is established

| Entry point | Source of tenant | Validation |
|---|---|---|
| GraphQL query/mutation | `x-m360-tenant` header (selected tenant), else the user's single tenant | Must be in the token's `m360_tenants` claim **and** active in the control plane **and** the module must be licensed |
| GraphQL subscription | `connection_init` payload | Same checks at connect; re-checked on token refresh; connection closed on revocation |
| REST (integration) | Connector credentials (service account) mapped to one tenant | Service account bound to exactly one tenant and connector |
| BullMQ job | `envelope.tenantId` | Written only by server code (outbox relay, scheduler) from validated context; worker re-checks tenant is active |
| Scheduled job | Scheduler iterates active tenants from the control plane | One job per tenant, never multi-tenant jobs on tenant data |

A municipality identifier inside a request body or variables is **never** used to choose the tenant. It is treated as data and must match the context.

## 7. Platform operators and break-glass

- Splitz platform roles (`platform_admin`, `platform_support`) operate the control plane and infrastructure. They have **no** tenant role and cannot open tenant transactions.
- **Break-glass:** a time-boxed (≤ 8 h) grant, requested with a reason, approved by a `tenant_admin` of that municipality, recorded in the tenant's audit log, with read-only scope by default. It expires automatically and the tenant receives a summary of what was accessed.
- Database superuser credentials are held in the secrets manager and used only for maintenance under change control.

## 8. Testing tenant isolation

| Test | When |
|---|---|
| RLS unit tests: two tenants in one pooled DB, every repository method run as A must not see or modify B's rows; no context → zero rows | Every PR |
| Cross-tenant API suite: generated from the GraphQL schema and REST routes; tenant A's principal targets B's IDs by id, filter, cursor, export and subscription; expects `FORBIDDEN`/`NOT_FOUND` and no data | Every PR (blocking) |
| Pool-leak test: 1 000 interleaved transactions for A and B on a pool of size 2 behind PgBouncer (transaction mode), asserting no read crosses | Every PR |
| Job isolation: a job for A cannot read B even if its payload names B's IDs | Every PR |
| Placement move rehearsal: pooled → dedicated with checksum verification | Before first T2 move |

## 9. Cross-tenant analytics

Allowed only on (a) public reference data, or (b) aggregated, de-identified outputs that each contributing municipality has authorised in writing. Aggregates are computed into the platform database by a dedicated job running per tenant and writing only the approved aggregate.

## 10. Provisioning and offboarding

- **Provision (scripted, idempotent, audited):** create tenant in control plane → choose placement → for dedicated, create database and roles from the template and run migrations → seed the baseline configuration pack → create the Keycloak organisation and groups or federate the municipal IdP → create the object-storage prefix or bucket and keys → smoke test with the cross-tenant suite.
- **Offboard:** export everything (Bronze, Silver, Gold, audit with hash chain) to the municipality → verify receipt → cryptographic erasure (destroy tenant keys) → delete rows (pooled) or drop the database (dedicated) → destruction certificate.
