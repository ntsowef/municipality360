# ADR-0016: Prisma for standard access, hand-written SQL for PostGIS, RLS and bulk work

- **Status:** Proposed · **Date:** 2026-12-12

## Context

The brief mandates Prisma ORM and PostGIS, row-level security, partitioning, materialised views and bulk loading. Prisma does not model PostGIS types, RLS policies, partitions, CHECK constraints or materialised views. Prisma's migration diff also proposes dropping objects it does not know about.

## Decision

- **Prisma 7** (`prisma-client` generator, CommonJS output, `@prisma/adapter-pg` driver adapter, `prisma.config.ts`) for CRUD, relations, transactions and type-safe queries.
- **Spatial columns** are declared `Unsupported("geometry(...)")`. They are read and written only through **repositories** that use Prisma tagged templates (`$queryRaw` / `$executeRaw`), so values are always bind parameters. `$queryRawUnsafe` and `$executeRawUnsafe` are banned by an ESLint rule.
- **Migrations** are generated with `prisma migrate diff` and then extended by hand below a marker for RLS, CHECK constraints, spatial indexes, partitions, functions and materialised views. Migrations are reviewed (AGENTS.md).
- Every index Prisma can name (including GiST indexes on `Unsupported` columns) is **also declared in `schema.prisma`** so Prisma never proposes dropping it. Verified on 2026-12-12: without the declaration, `migrate diff` emitted `DROP INDEX municipality_boundary_gist`. CI runs `prisma migrate diff --from-config-datasource --to-schema --exit-code` after applying migrations, so drift fails the build.
- **Bulk loads** use PostgreSQL `COPY` into staging tables (via `pg-copy-streams` on a raw `pg` connection), then a set-based `INSERT … ON CONFLICT`. Never millions of ORM inserts.
- The migration role (`m360_migrator`) owns the schema. The application role (`m360_app`) gets DML through default privileges. PostGIS is installed by the database administrator, because it is not a trusted extension. Migrations use `CREATE EXTENSION IF NOT EXISTS` (a no-op when present, verified as the non-superuser migrator).

## Consequences

- Type safety for most code, full SQL power where needed, and no string-built SQL.
- Two places define structure (the Prisma schema and hand-written SQL). The drift check in CI and the "declare every index" rule keep them aligned.
- `prisma migrate dev` needs a database where the developer may create the shadow database and PostGIS. Locally that is the superuser. Deployed environments only run `migrate deploy`.

## Alternatives considered

- *Drizzle or Kysely:* better raw-SQL ergonomics, but the brief mandates Prisma.
- *TypeORM:* weaker type safety, and not the mandated ORM.
