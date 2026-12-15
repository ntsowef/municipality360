# Municipal360 Integration SDK (`@m360/integration-sdk`)

**Version:** 1.0 (Phase 3 Sprint 1) · **Package:** `packages/integration-sdk` · **Related:** [INTEGRATION_ARCHITECTURE](INTEGRATION_ARCHITECTURE.md), [SOURCE_SYSTEM_REGISTRY](SOURCE_SYSTEM_REGISTRY.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md)

## 1. Purpose

`@m360/integration-sdk` is a pure TypeScript connector framework with zero NestJS or Prisma coupling. It provides a uniform `MunicipalConnector` contract, hardened HTTP/SSRF/circuit-breaker/rate-limiting primitives, webhook HMAC verification, streaming CSV/JSON parsers, deterministic simulated municipal connectors (all 8 metros), and typed extension contracts for future enterprise protocols.

## 2. Core Contract (`MunicipalConnector`)

```ts
export interface MunicipalConnector<TConfig = Record<string, unknown>> {
  readonly connectorType: ConnectorType;
  readonly supportedFormats: readonly DataFormat[];
  readonly capabilities: ConnectorCapabilities;

  validateConfiguration(context: ConnectorContext<TConfig>): Promise<ValidationResult>;
  testConnection(context: ConnectorContext<TConfig>): Promise<ConnectionResult>;
  discoverSchema(context: ConnectorContext<TConfig>): Promise<SourceSchema>;
  fetchRecords(
    context: ConnectorContext<TConfig>,
    checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch>;
}
```

Every `ConnectorContext<TConfig>` supplies:
- `tenantId`, `connectorId`, `sourceSystemCode`, `correlationId`
- `config` (validated against the connector's Zod schema)
- `secrets: SecretResolver` (resolves `secretRef` on demand; never exposes or logs raw secrets)
- `http: ConnectorHttpClient` (implemented by `SsrfSafeHttpClient`: SSRF + DNS-rebinding guard, timeouts, retries with jitter, rate limiting, circuit breaker)
- `signal?: AbortSignal` (graceful shutdown / timeout cancellation)

## 3. Implemented Sprint 1 Connectors

| Connector Type | Class | Capabilities | Security & Reliability Controls |
|---|---|---|---|
| `rest_api` | `RestApiConnector` | Pagination (`page`, `offset`, `cursor`, `link_header`, `none`), incremental `updatedSince` watermark, ETag conditional GET, auth (`none`, `api_key`, `bearer_token`, `basic`, `oauth2_client_credentials`, `custom_header`), schema inference | HTTPS-only, `allowedHosts`, DNS-rebinding IP check, no cross-host redirects, timeout, retry + jitter, rate limiter, circuit breaker |
| `webhook` | `WebhookReceiverConnector` | HMAC-SHA256 verification over raw bytes, replay window (`±300s`), delivery-ID extraction, JSON batch normalisation, schema inference | `crypto.timingSafeEqual`, max payload size, strict header presence checks, zero secret logging |
| `csv_file` | `CsvFileConnector` | Streaming `csv-parse@7.0.3` reader (`AsyncIterable<SourceRecordBatch>`), configurable delimiter/quote/header/encoding, chunked backpressure, schema inference | Bounded row/cell checks, deterministic SHA-256 batch checksums |
| `json_file` | `JsonFileConnector` | JSON array, nested `recordsPath`, and streaming NDJSON (`application/x-ndjson`), chunked `AsyncIterable<SourceRecordBatch>`, schema inference | Depth & payload size guards, deterministic SHA-256 batch checksums |
| `simulated_crm` | `SimulatedCrmConnector` | Deterministic synthetic municipal CRM Service Requests across all 8 SA metros (`BUF`, `CPT`, `EKU`, `ETH`, `JHB`, `MAN`, `NMA`, `TSH`) with configurable anomaly injection, outage simulation, and schema-drift toggle | Always stamps `is_synthetic: true` and `data_origin: 'synthetic'`; zero real PII (`AGENTS.md C7, C8`) |
| `simulated_fsm` | `SimulatedFsmConnector` | Deterministic synthetic municipal Field Service Management Work Orders & status events aligned to `SimulatedCrmConnector` (1:1, 1:N, missing, duplicate, stale, status mismatch, out-of-order, missing evidence/ack) | Always stamps `is_synthetic: true` and `data_origin: 'synthetic'`; emits ground-truth anomaly manifest for precision/recall benchmarks |

## 4. Typed Extension Interfaces (Sprint 2+ / Future Protocols)

Exported from `@m360/integration-sdk` so upcoming protocols plug into `ConnectorRegistry` without modifying core orchestration:

- `GraphQlConnectorInterface` (`graphql`) — persisted/allow-listed queries, cursor pagination, cost-aware page sizing.
- `ExcelConnectorInterface` (`excel_file`) — worksheet & range extraction using zero-CVE reader (ADR-0022).
- `SftpConnectorInterface` (`sftp`) — key-based auth via `ssh2-sftp-client`, chrooted path allowlist, post-ingest move/acknowledge.
- `SoapConnectorInterface` (`soap`) — WSDL-bound read-only SOAP 1.1/1.2 operations.
- `XmlConnectorInterface` (`xml_file`) — hardened XML parsing with external entities (XXE) disabled.
- `SapOdataConnectorInterface` (`sap_odata`) — read-only SAP OData v2/v4 via authorised middleware (`$skiptoken`, `$filter`).
- `ArcGisRestConnectorInterface` (`arcgis_rest`) — ArcGIS FeatureServer query pagination + CRS validation.
- `OgcServiceConnectorInterface` (`ogc_wfs`) — OGC WFS/WMS feature extraction with geometry validation.
- `MqttConnectorInterface` (`mqtt`) — read-only IoT topic subscription bridging to BullMQ.
- `EnterpriseMessagingConnectorInterface` (`enterprise_messaging`) — vendor ESB / AMQP / JMS read-only consumer bridge.

## 5. Reliability & Security Components

- **`SsrfSafeHttpClient`**: Validates every URL (and redirect target) against `@m360/shared-types` `validateApprovedDataSourceUrl`, then executes `dns.lookup(hostname, { all: true })` and rejects any resolved private, loopback, link-local, cloud-metadata (`169.254.169.254`), CGNAT, or IPv6 ULA/link-local address before sending the request.
- **`CircuitBreaker`**: Transitions `closed → open` after `failureThreshold` consecutive retryable failures; rejects calls immediately with `ConnectorError(code='CIRCUIT_OPEN', retryable=true)` during `cooldownMs`; permits a single `half_open` probe after cooldown and returns to `closed` on success.
- **`TokenBucketRateLimiter`**: Smooths outbound requests per connector (`rateLimitPerMinute`) to protect municipal source systems from load spikes.
- **`classifyConnectorError`**: Deterministic error taxonomy (`SSRF_BLOCKED`, `AUTH_FAILED`, `CONFIG_INVALID`, `TIMEOUT`, `RATE_LIMITED`, `UPSTREAM_UNAVAILABLE`, `CIRCUIT_OPEN`, `SCHEMA_INVALID`, `PAYLOAD_TOO_LARGE`, `PARSE_ERROR`) distinguishing `retryable` from `unrecoverable` failures.
