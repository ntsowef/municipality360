# Sprint 1 Proposal: for approval

**Status:** Awaiting approval · **Proposed dates:** Mon 11 Jan – Fri 22 Jan 2027 (10 working days) · **Phase:** 1 (Core platform)
**Supersedes:** the Django-based Sprint 1 proposal of 2026-12-12 (v0.1)

## 1. Sprint goal

> A municipal user signs in with MFA through Keycloak, lands in a tenant-scoped Next.js shell, and calls a tenant-aware GraphQL API that **cannot** return another tenant's data, enforced by row-level security and proven by CI on every pull request.

This is a walking skeleton: thin, but every layer works end to end (browser → OIDC → GraphQL guards → transaction-local tenant context → RLS → CI). Phase 0 already delivered the API/worker skeleton, Prisma/PostGIS, BullMQ and the CI pipeline, so Sprint 1 starts directly on tenancy and identity.

## 2. Scope (44 points)

| # | Story | Pts | Acceptance criteria |
|---|---|---|---|
| 1 | **E2-1** Control-plane schema | 5 | `control.tenant`, `tenant_placement` (secret reference, never credentials), `module`, `module_entitlement` with effective dates; migration passes the drift check; demo tenants `demo-a`, `demo-b` seeded (synthetic) |
| 2 | **E2-2** Tenant Prisma schema and client registry | 5 | Separate `TenantClient`; one client per database listed in the control plane; first tenant table `tenant.org_unit` with `municipality_id` |
| 3 | **E2-3** `withTenant` transaction-local context | 5 | Context set with `set_config('m360.tenant_id', $1, true)` inside a transaction; repositories receive `TenantTx` only; lint rule blocks raw tenant client imports |
| 4 | **E2-4** RLS pattern + CI check | 5 | `org_unit` has ENABLE + FORCE RLS and policy; CI query fails if any `municipality_id` table lacks them; with no context, queries return zero rows |
| 5 | **E2-6** Cross-tenant and pool-leak harness | 8 | Two tenants in the pooled DB; generated tests for every GraphQL operation (A cannot read/write B by id, filter, cursor); 1 000 interleaved transactions on a pool of 2 behind PgBouncer (transaction mode) show no crossover; blocking in CI |
| 6 | **E3-1** OIDC bearer validation | 5 | `jose` validation against Keycloak JWKS (cached, rotation tested); issuer, audience, expiry checks; `UNAUTHENTICATED` on failure; no passwords stored |
| 7 | **E3-2** MFA assertion | 3 | Tokens without the configured `amr`/`acr` → `UNAUTHENTICATED`; claim names configurable per tenant; tested with Keycloak TOTP |
| 8 | **E2-5** Tenant resolution guard | 5 | Tenant = token `m360_tenants` ∩ active control-plane tenant ∩ `x-m360-tenant`; mismatch → `FORBIDDEN`; IDs in arguments never select the tenant |
| 9 | **E1-1 (part)** Control-tower shell | 3 | Next.js + Tailwind + shadcn/ui; OIDC PKCE login; synthetic-data banner; `me` query shows tenant and licensed modules |

**Stretch (if capacity allows):** E1-2 GraphQL codegen package (3); E4-1 audit event table with hash chain (5).

## 3. Out of scope for Sprint 1

Configuration engine, outbox relay, geography import, any data ingestion, the CASL policy layer beyond tenant checks (Sprint 2), any paid infrastructure, any municipal data.

## 4. Definition of done

- Merged to `main` through a reviewed pull request with all CI jobs green (policy, quality, integration, audit, containers).
- Unit and integration tests for every story; cross-tenant tests cover every GraphQL operation that exists.
- `apps/api/schema.gql` updated; migrations reviewed; no Prisma drift.
- No secrets in the repository; `.env.example` updated.
- `README.md`, `docs/PROJECT_CONTEXT.md`, `docs/CHANGELOG.md` and affected ADRs updated.
- Demo recorded on the local environment.

## 5. Sprint demo script

1. `docker compose up -d` and `docker compose --profile app up -d --build`; all services healthy.
2. Sign in to the control tower as a synthetic user of `demo-a`; Keycloak forces TOTP enrolment.
3. Show the shell: tenant name, synthetic-data banner, licensed modules.
4. Run `me` and an `orgUnits` query: only `demo-a` rows.
5. Replay the token with `x-m360-tenant: demo-b`: `FORBIDDEN`.
6. Show `psql` as `m360_app` without tenant context: zero rows.
7. Show the CI run with the cross-tenant and pool-leak suites.

## 6. Risks for this sprint

| Risk | Mitigation |
|---|---|
| Prisma interactive transactions + `set_config` under PgBouncer behave unexpectedly | Day-1 spike with the pool-leak test before building on it; fallback is a thin `pg` wrapper for tenant transactions with Prisma TypedSQL |
| Keycloak MFA claims differ from municipal IdPs | Claim mapping configurable now (story 7) |
| Next.js + Apollo Client SSR auth complexity | Client-side data fetching for the shell; SSR only for public pages |
| Team not yet fully staffed | Stories 6–7 and 9 can run in parallel with 1–5; stretch items drop first |

## 7. Decisions needed before Sprint 1 starts

| # | Decision | Recommendation |
|---|---|---|
| 1 | Approve the re-baselined Phase 0 (ADRs 0013–0021; 0003, 0006, 0007, 0011 superseded) | Approve |
| 2 | Accept Apollo Server 5 now with a scheduled upgrade to 6 before 2027-06-10 | Accept (no Nest-supported alternative today) |
| 3 | Accept Prisma 7.10 (stable) rather than the 8.0 release candidate | Accept |
| 4 | Team and cadence | Core team per COST_MODEL §6 (TypeScript skills); two-week sprints |
| 5 | Source hosting | Private GitHub repository under the Splitz organisation; enable branch protection with the CI jobs as required checks |
| 6 | Start date | 11 January 2027 (or earlier with a reduced team) |
| 7 | Demo environment budget (≈ R7 000/month, from Sprint 3) | Approve in principle; provider after quotes (D-04) |
| 8 | First metro for hypothesis validation | One of NMA (water balance), EKU (estimated readings) or TSH (system monitoring), based on existing relationships |
