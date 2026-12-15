# Municipal360 Integration Gateway — Architecture & Security Specification

**Version:** 2.0 (Phase 3 Sprint 6 — Implemented in `@m360/integration-sdk`) · **Date:** 2026-12-14 · **Related:** [INTEGRATION_ARCHITECTURE](INTEGRATION_ARCHITECTURE.md), [CONNECTOR_SDK](CONNECTOR_SDK.md), [SECURITY](SECURITY.md), [THREAT_MODEL](THREAT_MODEL.md), [ADR-0019](adr/0019-monorepo-and-app-consolidation.md), [ADR-0023](adr/0023-phase3-connect-integration-architecture.md)

## 1. Deployment Role (ADR-0019 Alignment)

Municipal ERP, CRM, billing, metering, and operational technology (OT) systems must **never** be exposed directly to the public internet. Municipal360 supports two deployment modes for integration ingress/egress:

1. **Consolidated Mode (Demo & Cloud Pilots):** Inbound webhook (`/api/v1/connect/hooks/:tenantSlug/:connectorCode`) and authenticated file-ingestion (`/api/v1/connect/ingest/file`) endpoints run inside `apps/api`, while outbound connectors execute inside `apps/worker` (`connect-execution` queue).
2. **Private-Network Integration Gateway Mode (Implemented in `packages/integration-sdk/src/gateway-agent.ts`):** A lightweight, stateless TypeScript agent built directly on `@m360/integration-sdk` (`IntegrationGatewayAgent` + `gatewayConfigSchema`) for deployment inside an approved municipal DMZ / private VLAN. It pulls read-only data from authorised internal source systems and pushes encrypted, HMAC-SHA256-signed, SHA-256-checksummed Bronze batches **outbound-only** to Municipal360 over mutual TLS (`mtls`), `ipsec_vpn`, or `wireguard_vpn` — requiring **zero inbound firewall ports** into the municipal network.

## 2. Implemented Runtime Controls (`IntegrationGatewayAgent`)

Implemented and verified in [gateway-agent.ts](../packages/integration-sdk/src/gateway-agent.ts) and [gateway-agent.spec.ts](../packages/integration-sdk/src/gateway-agent.spec.ts) (`97.67%` statements / `98.78%` lines):

- **Strict Read-Only Enforcement:** `gatewayConfigSchema` enforces `readOnlyMode: z.literal(true)` — any attempt to configure write-back fails validation at startup (`AGENTS.md` C3).
- **Mandatory HTTPS Outbound Transport:** `outboundEndpointUrl` requires `z.url()` with `https://` scheme; plaintext HTTP endpoints are rejected.
- **Explicit Source & Destination Allowlists:** `assertAllowedSourceHost(host)` rejects any unallowlisted municipal source host (blocking cloud IMDS `169.254.169.254`, arbitrary internal IPs, and SSRF pivoting); `outboundEndpointUrl` hostname must exist in `allowedDestinationHosts`.
- **Symbolic Secret References Only:** `signingSecretRef` and optional `clientCertSecretRef` are validated via `validateSecretReference()` (strictly `env:VAR_NAME` or `vault:path/to/secret`); raw Bearer tokens, PEM private keys, and inline URIs fail schema validation. Fail-closed if a signing secret reference cannot be resolved at runtime.
- **HMAC-SHA256 Signing & SHA-256 Integrity:** Every outbound `GatewayEnvelope` computes `payloadSha256` and signs `${timestampIso}.${payloadJson}` using the resolved HMAC secret compatible with `apps/api`'s webhook receiver.
- **Bounded Offline Spool & Deterministic FIFO Replay:** During WAN or load-shedding outages, `forwardOrBufferBatch()` spools signed envelopes into a bounded FIFO buffer (`maxBufferBatches`, `maxBufferBytes`) deduplicated by `deliveryId`. Upon connectivity recovery, `replayBufferedBatches()` verifies every buffered entry's SHA-256 checksum prior to retransmission and stops cleanly on the first transient failure.
- **Health Heartbeat (`getHealth()`):** Reports `gatewayId`, `tenantSlug`, `transportMode`, `readOnlyMode: true`, live `status` (`healthy` / `degraded_buffering` / `recovering`), `bufferedBatches`, `bufferedBytes`, `totalForwardedBatches`, `totalReplayedBatches`, `lastSuccessfulForwardAt`, and `lastErrorMessage` — with zero credential material.

## 3. Security Controls & Threat Protections

| Threat | Mandatory Gateway / API Control |
|---|---|
| **Server-Side Request Forgery (SSRF)** | Every outbound URL validated against explicit per-connector `allowedHosts` and gateway `allowedSourceHosts`/`allowedDestinationHosts`; HTTPS mandatory; embedded credentials rejected; redirects across non-allowlisted hosts blocked |
| **DNS Rebinding** | Every hostname resolved via `dns.lookup(..., { all: true })` immediately prior to connection (`SsrfSafeHttpClient`); private/RFC1918/loopback/link-local/cloud-IMDS (`169.254.169.254`)/IPv6 ULA addresses fail closed before socket open |
| **Unauthorised Internal Network Access** | Least-privilege dedicated service account per municipality; read-only DB views/API scopes; non-root container (`USER node`, read-only rootfs, `cap_drop: ALL`) |
| **Webhook Replay Attacks** | HMAC-SHA256 signature verification over raw request body (`crypto.timingSafeEqual`), mandatory `X-M360-Timestamp` within `±300s`, and unique `(municipality_id, connector_id, external_delivery_id)` deduplication |
| **Credential Exposure** | Credentials stored solely in OpenBao / municipal secrets manager / KMS and referenced by `secretRef`; rotation metadata tracked on `ConnectorCredentialReference`; secrets scrubbed from Pino logs and OTel spans |
| **Unauthorised File Access** | Chrooted SFTP accounts (`SftpConnector` via `ssh2`); strict `tenants/<tenantId>/...` S3 prefix validation (`@m360/storage`); payload size & MIME bounds |
| **Critical Infrastructure Control** | Explicitly prohibited (`AGENTS.md` C3). Read-only mode enforced in DB schema (`CHECK (read_only = true)`), gateway schema (`z.literal(true)`), and authorisation records; zero SCADA/OT write commands |

## 4. Verified Outage Recovery Evidence (2026-12-14)

- **Unit suite (`gateway-agent.spec.ts`):** Verified rejection of HTTP URLs, non-allowlisted hosts (`169.254.169.254`, `evil.example.com`), raw Bearer/PEM secrets, and `readOnlyMode: false`; verified WAN outage buffering, duplicate `deliveryId` suppression, HTTP 503 / network error handling, buffer capacity backpressure, and FIFO replay recovery to `healthy`.
- **Live Benchmark (`pnpm benchmark:connect`):** 20 outage deliveries (10 unique batches sent twice) deduplicated cleanly to `10` buffered batches (`10` dupes dropped), replayed `10/10` with `0` remaining and status returning to `healthy`.
