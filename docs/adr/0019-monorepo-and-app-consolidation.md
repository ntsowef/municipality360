# ADR-0019: pnpm/Turborepo monorepo; combine logical applications until load justifies splitting

- **Status:** Proposed · **Date:** 2026-12-12

## Context

The brief lists a target layout of six apps and fourteen packages, but also says: "Initially combine logical applications where this reduces deployment complexity" and "Avoid creating empty business modules solely to satisfy the folder structure."

## Decision

One pnpm workspace orchestrated by Turborepo. Packages are created when the first code needs them.

| Target (brief §8) | Now (Phase 0) | Created when |
|---|---|---|
| `apps/api` | **Exists.** NestJS GraphQL + REST. Also hosts the integration gateway's REST endpoints (webhooks, uploads) | — |
| `apps/worker` | **Exists.** BullMQ processors. The outbox relay and scheduler run here as separate processes of the same image | — |
| `apps/integration-gateway` | Folded into `apps/api` (`/api/v1/connect/...`) and `apps/worker` (outbound adapters) | A municipal deployment needs the gateway inside its own network (private cloud) or inbound traffic needs isolating from user traffic |
| `apps/control-tower` + `apps/admin-web` | One Next.js app `apps/control-tower` with an `/admin` area | Sprint 1 (E1-3). Split when admin needs a separate network exposure |
| `apps/field-mobile` | Not created | Phase 8, or the first module needing field verification |
| `packages/database` | **Exists** | — |
| `packages/shared-types` | **Exists** (queue names, job envelope) | — |
| `packages/logger` | **Exists** (Pino options, redaction) | — |
| `packages/graphql` | Not yet. Operations and generated types need a client | Sprint 1 with the web shell (codegen from `apps/api/schema.gql`) |
| `packages/auth`, `packages/permissions` | Not yet | Sprint 1 (OIDC validation, CASL policies) |
| `packages/validation`, `rules-engine`, `workflow-engine`, `reconciliation`, `integration-sdk`, `gis`, `ui`, `telemetry` | Not yet | The sprint that delivers their first feature (see [BACKLOG](../BACKLOG.md)) |

Rules:
- Packages compile to `dist/` (CommonJS, declarations). Apps depend on them with `workspace:*`. Turborepo builds dependencies first.
- Dependency direction: apps → packages. Packages never import apps. Business modules in `apps/api/src/modules/*` use each other only through exported application services. ESLint import boundaries are enforced from Sprint 1 (E1-11).
- Conventional Commits, checked by commitlint in CI.

## Consequences

- Two deployables (api, worker) plus a migrator job keep operations simple for demo and pilot environments.
- The target structure is reachable without rewrites, because boundaries are kept as modules and packages from the start.
