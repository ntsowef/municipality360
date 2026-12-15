# ADR-0014: GraphQL-first API, REST for integrations

- **Status:** Proposed · **Date:** 2026-12-12

## Context

The brief requires an API-first, GraphQL-first platform with code-first schema generation, generated frontend types, and REST/OpenAPI for external integrations, file uploads, webhooks, health checks and bulk exports. Municipal dashboards need flexible reads across related data. Municipal systems and vendors integrate most easily over plain HTTP.

## Decision

- **GraphQL (Apollo Server via `@nestjs/apollo`, code-first)** is the API for the Municipal360 web and mobile clients. The schema is generated from TypeScript classes. A printed copy is committed (`apps/api/schema.gql`) and CI fails if it drifts.
- **REST (`/api/v1/...`, OpenAPI 3.1)** serves machine and file traffic: health probes, connector webhooks, file uploads (pre-signed URL handshake), bulk exports, and integration endpoints for systems that cannot speak GraphQL.
- Resolvers are thin. They call application services. Prisma models are never exposed as GraphQL types: every type is an explicit output contract.
- Mandatory protections from the first release: depth limit (8), cost-based complexity limit (2 000) with list cost = children × page size, bounded cursor pagination (max 100), rate limiting, introspection off in production, CSRF prevention, standard error codes, no stack traces.
- Precision-safe scalars: `Decimal` and `BigInt` serialise as strings. `DateTime` is ISO-8601 UTC. `JSON` is used only for opaque payloads (`graphql-scalars`). Coordinates are an explicit `GeoPointInput` type.
- Subscriptions use `graphql-ws` over WebSocket with the same authentication and tenant validation. They are introduced with the first feature that needs them (exception queue updates, Phase 3).
- Federation is not used. One graph, one service.

## Consequences

- Clients ask for exactly the fields they render. Codegen gives typed operations.
- GraphQL needs its own protections (cost, depth, batching abuse) and field-level authorisation. These are built in now and tested.
- HTTP caching is weaker than REST. Dashboards rely on server-side caching and materialised views instead.

## Alternatives considered

- *REST only (OpenAPI):* simpler caching, but the brief mandates GraphQL-first, and dashboards would need many bespoke endpoints.
- *Schema-first SDL:* duplicates types between SDL and TypeScript. Code-first keeps one source of truth.
