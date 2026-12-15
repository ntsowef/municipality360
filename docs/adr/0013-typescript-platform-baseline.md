# ADR-0013: TypeScript platform baseline (re-baselines Phase 0)

- **Status:** Proposed · **Date:** 2026-12-12
- **Supersedes:** ADR-0011 (local stack and versions). **Amends:** ADR-0001 (implementation stack only).

## Context

The first Phase 0 package (ADRs 0001–0012) chose Python 3.13, Django 5.2, DRF, Celery, RabbitMQ and Polars. No application code was written on that stack. The revised master brief (received 2026-12-12) mandates a TypeScript stack and prohibits Python, Django, DRF, GeoDjango, Celery and Python application services. It requires TypeScript for every custom backend service, adapter, analytical worker and business rule. SQL, shell and infrastructure languages remain allowed.

Versions were checked against the npm registry, Docker Hub and nodejs.org on 2026-12-12. Several "latest" releases were **not** compatible with each other, so "latest" was not the selection rule.

## Decision

Adopt the following baseline. Pins live in `package.json` files and `pnpm-lock.yaml`.

| Concern | Choice | Version | Why this version |
|---|---|---|---|
| Runtime | Node.js LTS | **26.15** (containers, CI); 24.13+ supported for local development | Node 26 "Lithium" has been Active LTS since Oct 2026; Node 24 is in maintenance until Apr 2028 |
| Language | TypeScript, strict | **6.0.3** | TS 7.0 (native compiler) is `latest`, but `@nestjs/graphql` 14 and `typescript-eslint` 8 accept only `<6.1` / `^5.5 \|\| ^6` |
| Framework | NestJS | **12.6** | Current major |
| GraphQL | `@nestjs/graphql` + `@nestjs/apollo` | **14.2** | Current |
| GraphQL server | Apollo Server | **5.5.4** | `@nestjs/apollo` 14 requires `^5`. Apollo 6.0 (released 2026-12-10) is not yet supported by Nest. **Apollo 5 reaches end of life on 2027-06-10**: see R23 |
| graphql-js | graphql | **16.15** | Apollo 5 requires `^16.11` (graphql 17 needs Apollo 6) |
| ORM | Prisma | **7.10.1** | Prisma's `latest` dist-tag points to **8.0.0-rc.43**, a release candidate. 7.10.1 is the newest stable. Prisma 7 uses driver adapters (`@prisma/adapter-pg`) and `prisma.config.ts` |
| Queue | BullMQ on Valkey | **6.7.13** on Valkey **9.0** | 6.7.14 was 0 days old on the check date (see supply-chain policy below) |
| Validation | Zod (config, envelopes), class-validator (GraphQL inputs) | 4.6 / 0.15 | Current |
| Logging | Pino via nestjs-pino | 10.4 / 5.3 | Current |
| Monorepo | pnpm workspaces + Turborepo | **pnpm 12.29**, turbo 2.11 | pnpm 12 replaces `onlyBuiltDependencies` with `allowBuilds` and supports `minimumReleaseAge` |
| Tests | Jest + ts-jest, Supertest, Testcontainers | 30.5 / 29.4 / 7.3 / 12.2 | ts-jest 29.4 supports Jest 30 and TS < 7 |
| Lint/format | ESLint flat config + typescript-eslint (strict, type-checked), Prettier | 10.16 / 8.75 / 3.10 | ESLint 10.17 was < 3 days old |
| Database | PostgreSQL 17 + PostGIS 3.6 | `postgis/postgis:17-3.6` | Unchanged (ADR-0002) |
| Object storage (local) | SeaweedFS S3 | 4.57 | Unchanged (MinIO community images discontinued) |
| Identity | Keycloak | 26.8.2 | Unchanged (ADR-0008) |
| Container base | `node:26.15.0-trixie-slim` | Debian 13 | Corepack is no longer bundled from Node 25, so images install the pinned pnpm with npm |

**Supply-chain policy** (enforced by pnpm, `pnpm-workspace.yaml`):
- `minimumReleaseAge: 4320`: no package version younger than 3 days is installed. This is a cooling-off period against hijacked releases.
- `allowBuilds`: only `prisma`, `@prisma/engines` and `msgpackr-extract` may run install scripts. All others are denied.

**Removed from the stack:** Python, Django, DRF, Celery, RabbitMQ, Polars, `uv`, `tools/cost_model.py` (ported to `tools/cost-model.ts`).

## Consequences

- One language end to end. Shared contracts (`packages/shared-types`) are compiled once and used by the API, workers and later the web and mobile clients.
- Two known workarounds, both recorded in code comments and tested:
  1. Prisma 7's client loads its query compiler with a dynamic `import()`. Jest runs with `--experimental-vm-modules` to allow this.
  2. `@nestjs/apollo` types reference Apollo's ESM declarations while the CommonJS build sees the CJS ones. One cast at the plugin boundary (`graphql.options.ts`).
- Upgrade work is scheduled, not optional: Apollo 5 → 6 before 2027-06-10 (R23), Prisma 7 → 8 after 8.0 is stable and has been through the cooling-off period (R24), and TypeScript 6 → 7 when Nest and typescript-eslint support it (R25).
- Upgrade procedure: [DEPLOYMENT §6](../DEPLOYMENT.md).

## Alternatives considered

- *Take every package's `latest`:* would have installed an RC ORM and an Apollo major that Nest does not support, and failed to compile under TS 7.
- *Fastify adapter instead of Express:* faster, but the Express integration is the path Nest and Apollo test most. Revisit with a benchmark (backlog E1-10).
- *Node 24 for containers:* works (local development uses it), but it is already in maintenance.
