# REST API Design

**Version:** 1.2 (Phase 4B Complete) · **Decision:** [ADR-0014](adr/0014-graphql-first-api.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md), [ADR-0024](adr/0024-phase4-revenue-service-indigent-architecture.md) · Implementation: `apps/api`

REST complements GraphQL for **machines and files**: health checks, webhooks, file uploads, bulk exports and integration endpoints for systems that cannot use GraphQL. User-facing features use GraphQL.

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1/...` (health probes at `/health/...`) |
| Versioning | Major version in the path. Breaking changes need `/api/v2`. Deprecation via `Deprecation` and `Sunset` headers with ≥ 6 months' notice |
| Format | JSON (`application/json`); exports may be CSV, XLSX or PDF |
| Errors | RFC 9457 problem details (`application/problem+json`) with `type`, `title`, `status`, `detail`, `correlationId`, and `code` (same codes as GraphQL §6) |
| Auth | OAuth 2.0 bearer tokens: user tokens (OIDC) or client-credentials tokens for service accounts bound to one tenant and connector |
| Tenant | From the token (service account) or validated `x-m360-tenant` header (user); never from the path or body alone |
| Correlation | `x-correlation-id` echoed or generated |
| Pagination | `?limit=` (max 1 000 for machine clients) and opaque `?cursor=`; `Link: <...>; rel="next"` |
| Rate limits | Per client and tenant; `429` with `Retry-After` |
| OpenAPI | 3.1 document generated from controller decorators (`@nestjs/swagger`, Sprint 2) at `/api/v1/openapi.json` (authenticated outside local) |

## 2. Endpoint catalogue

| Method and path | Purpose | Auth | Phase | Status |
|---|---|---|---|---|
| `GET /health/live` | Process is running (no dependency checks) | None | 0 | **Implemented** |
| `GET /health/ready` | Database and queue reachable (2 s timeout each); `503` otherwise | None | 0 | **Implemented** |
| `GET /api/v1/openapi.json` | OpenAPI document | Bearer (non-local) | 1 | Planned |
| `POST /api/v1/connect/hooks/{tenantSlug}/{connectorCode}` | Inbound HMAC-SHA256 signed webhook receiver (raw-body verified, timestamp tolerance, delivery-ID replay deduplication, Bronze S3 write before `202` ack; `200` on duplicate) | HMAC-SHA256 (`X-M360-Signature`, `X-M360-Timestamp`, `X-M360-Delivery-Id`) | 3 (S1) | **Implemented** |
| `POST /api/v1/connect/ingest/file` | Authenticated CSV / JSON / NDJSON file ingestion into tenant Bronze S3 with SHA-256 idempotency, streaming `csv-parse`, and schema-drift detection | Bearer + `x-m360-tenant` + `connect:sync` + `connect.ingestion_pipelines` | 3 (S1) | **Implemented** |
| `GET /api/v1/connect/reports/{id}/download` | Authenticated M360 Connect operational assurance report download (OWASP-safe CSV/XLSX) with SHA-256 verification — non-coercive `connect`-only entitlement (never requires `research`) | Bearer + `x-m360-tenant` + `read IntegrationHealth` + `connect.connector_health` | 3 (S6) | **Implemented** |
| `GET /api/v1/revenue/reports/{id}/download` | Authenticated M360 Revenue assurance report pack download (OWASP-safe 5-sheet Executive Funnel / Exposure Register CSV/XLSX) with SHA-256 verification — non-coercive `revenue`-only entitlement | Bearer + `x-m360-tenant` + `revenue:read` + `revenue.exposure_recovery` | 4A (S3) | **Implemented** |
| `GET /api/v1/service/reports/{id}/download` | Authenticated M360 Service Delivery Assurance report pack download (OWASP-safe 5-sheet Control Tower Executive / Ward Performance / Verification Audit CSV/XLSX) with SHA-256 verification — non-coercive `service`-only entitlement | Bearer + `x-m360-tenant` + `service:read` + `service.sla_assurance` | 4B (S6) | **Implemented** |
| `GET /api/v1/connect/events/stream` | Authenticated tenant-scoped real-time Server-Sent Events (`text/event-stream`) stream for integration status changes, import progress, exceptions, and SLA/escalation events (zero PII; `?once=true` snapshot mode supported) | Bearer + `x-m360-tenant` + `read IntegrationHealth` + `connect.connector_health` | 3 (S6) | **Implemented** |
| `POST /api/v1/documents` / `GET /api/v1/documents/{id}/download` | Authenticated tenant-scoped S3 document upload & SHA-256 verified download | Bearer + `x-m360-tenant` | 1 | **Implemented** |
| `POST /api/v1/exports` / `GET /api/v1/exports/{id}/download` | Authenticated asynchronous Research CSV/XLSX exports with `Idempotency-Key` | Bearer + `x-m360-tenant` | 2 | **Implemented** |
| `GET /metrics` | Prometheus OpenMetrics exposition (GraphQL, queues, Research, `m360_connect_*`) | Internal / Ops network | 1–3 | **Implemented** |
| `POST /api/v1/connect/batches` | Push a data batch (for systems that push rather than expose an API) | Service account | 3 (S2+) | Planned |
| `GET /api/v1/connect/batches/{id}` | Batch status, counts, rejects | Service account | 3 (S2+) | Planned |
| `GET /api/v1/bi/{dataset}` | Governed, paginated read views for Power BI (no personal information) | Service account | 4 | Planned |

## 3. Health probes (implemented)

```http
GET /health/live   → 200 {"status":"ok"}
GET /health/ready  → 200 {"status":"ok","checks":{"database":"up","queue":"up"}}
                   → 503 {"status":"unavailable","checks":{"database":"down","queue":"up"}}
```

Probes are unauthenticated, are not rate limited, and disclose no versions, hostnames or error details. Liveness never checks dependencies, so a database outage does not cause restart loops.

## 4. Webhooks & File Ingestion (Phase 3 Sprint 1 — Implemented)

### 4.1 Inbound Webhooks (`POST /api/v1/connect/hooks/:tenantSlug/:connectorCode`)
- Signature: `X-M360-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + rawBody)>` verified over exact raw request bytes (`req.rawBody`) using `crypto.timingSafeEqual`; default tolerance 5 minutes (`300 s`).
- Replay protection: `X-M360-Delivery-Id` (or payload SHA-256 fallback) enforced via composite unique constraint `(municipality_id, connector_id, external_delivery_id)` on `tenant.integration_event`. Duplicate deliveries return `200 OK` with `{ duplicate: true, eventId }` and zero duplicate Bronze writes.
- Durability before acknowledgement: raw payload is gzipped and written to per-tenant Bronze object storage (`tenants/<tenantId>/bronze/connect/...`) **before** returning `202 Accepted`. Invalid signatures or stale timestamps record an append-only `tenant.security_event` and return `401 Unauthorized`.
- Body limit: Express raw/JSON body parser cap `5 MB` for Sprint 1 (`10 MB` SFTP/batch streaming path in Sprint 2+).

### 4.2 File Ingestion (`POST /api/v1/connect/ingest/file`)
- Requires authenticated OIDC bearer token, active `x-m360-tenant`, licensed `connect` module + `connect.ingestion_pipelines` feature, and `connect:sync` permission.
- Accepts JSON payload `{ connectorCode, format: "csv" | "json" | "ndjson", filename, content }` and optional `Idempotency-Key` header (defaulting to payload SHA-256). Streams CSV via `csv-parse` and NDJSON line-by-line, persists raw compressed payloads into tenant Bronze S3, detects schema drift against `SyncCheckpoint.lastSchemaHash`, and updates connector health & audit trails.

## 5. Idempotency for mutating requests

All `POST`/`PATCH` endpoints (and GraphQL create mutations) accept `Idempotency-Key` (UUID or ≤ 100 safe characters). The server stores `(tenant, key) → request hash, status, response` for 24 hours:
- same key and same body → original response replayed;
- same key, different body → `409` `CONFLICT`;
- concurrent duplicate → `409` until the first completes.

## 6. File uploads

1. Client requests an upload (`filename`, `size`, `sha256`, `purpose`). The server checks purpose, size and type allow-lists and returns a pre-signed `PUT` URL to the **quarantine** bucket (expires in 10 minutes).
2. Client uploads directly to object storage (the API never streams large files).
3. Client calls `complete`. A `files` job verifies SHA-256, magic bytes, and runs the malware scan (ClamAV). Clean files move to the evidence or ingest bucket; infected or mismatched files are deleted and audited.

## 7. Bulk exports

Asynchronous through the `reports` queue. Exports carry an attribution footer for public data, a synthetic-data marker where relevant, CSV formula-injection escaping, and the requesting user and time. Download links expire after 15 minutes. Every export is audited.
