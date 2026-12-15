# Threat Model

**Version:** 0.4 (Phase 3 Sprint 1) · Method: STRIDE per element of the data-flow diagram, plus OWASP API Top 10 (2023) for the API. Reviewed at each phase start and whenever a connector type, module or deployment model is added.
Related: [SECURITY](SECURITY.md), [MULTI_TENANCY](MULTI_TENANCY.md), [ARCHITECTURE](ARCHITECTURE.md)

## 1. Scope and assets

| Asset | Sensitivity |
|---|---|
| Tenant operational data (billing, readings, work orders) | Confidential; contains personal information |
| Pseudonymisation and encryption keys | Secret |
| Connector credentials (SFTP keys, API secrets) | Secret |
| Audit log, evidence files | Integrity-critical |
| Configuration (rules, tariffs, indicators, workflows) | Integrity-critical |
| Findings and exposure figures | Confidential, reputationally sensitive (can be misread as accusations) |
| Public reference data | Public, integrity-relevant |
| Source code, dependencies, CI/CD, images | Integrity-critical |

## 2. Data-flow diagram

```mermaid
flowchart LR
  U(("Municipal user")) -->|"1 HTTPS GraphQL"| API
  EXT(("Source system")) -->|"2 webhook / SFTP / push"| API
  API -->|"3 SQL (tenant tx)"| DB[("Tenant DB")]
  API -->|"4 outbox"| DB
  RELAY["outbox-relay"] -->|"5 jobs"| VK[("Valkey")]
  VK -->|"6 jobs"| WK["workers"]
  WK -->|"7 pull, read-only"| EXT
  WK -->|"8 raw payloads"| S3[("Object storage")]
  WK -->|"9 SQL"| DB
  API -->|"10 JWKS"| IDP(("IdP"))
  OPS(("Splitz operator")) -->|"11 admin, break-glass"| API
  DEV(("Developer")) -->|"12 code, deps"| CI["CI/CD"] -->|"13 images"| REG[("Registry")]
```

## 3. STRIDE analysis

| # | Threat | Element | Mitigations | Residual |
|---|---|---|---|---|
| S1 | Stolen password / phished user | 1, 10 | OIDC + mandatory MFA verified from claims; brute-force protection at IdP; 5-minute access tokens; WebAuthn for admins | Low |
| S2 | Forged or replayed webhook | 2 | ✔ HMAC-SHA256 verified over exact raw request bytes (`crypto.timingSafeEqual`), ±300 s timestamp tolerance, unique `(municipality_id, connector_id, external_delivery_id)` deduplication, Bronze S3 write before `202` ack, `tenant.security_event` logged on invalid signatures | Low |
| S3 | **Tenant spoofing** via header, variable or body | 1, 3 | Tenant only from token ∩ control plane ∩ selected header; IDs in arguments never select tenant; RLS fails closed | Low |
| S4 | Forged job injected into Valkey | 5, 6 | Valkey password, private network only, TLS in production; envelope validation; jobs carry ids only and re-read state under RLS | Low |
| T1 | Tampering with evidence or audit | 3, 8 | Hash chain + daily anchors in object-locked storage; DB role without UPDATE/DELETE on audit; evidence SHA-256 | Low |
| T2 | **Malicious configuration** (e.g. threshold raised to hide findings) | 1 | Maker-checker, diff audit, dry-run comparison, alert to auditors when a change reduces finding counts | Medium |
| T3 | Poisoned source file (formula injection, zip bomb, XXE, billion laughs, huge rows) | 2, 7, 9 | Streaming parsers with size and row limits, XML entity expansion disabled, decompression ratio limit, CSV formula escaping on export, malware scan, schema validation | Low |
| T4 | **Supply-chain compromise** (hijacked npm release, moved Action tag, poisoned image) | 12, 13 | Exact pins + lockfile; pnpm `minimumReleaseAge` (3 days); install scripts denied by default; SHA-pinned Actions; Trivy; SBOM + signing (Sprint 3); Renovate with review | Medium |
| T5 | Prisma/ORM bypass via raw SQL injection | 3, 9 | Tagged templates only; ESLint bans unsafe variants; integration test proves hostile input is data | Low |
| R1 | User denies approving an indicator or closing a case | 1 | Audit with user, time, IP, correlation id, before/after; segregation of duties | Low |
| I1 | **Cross-tenant leak** via missing filter | 3, 9 | Forced RLS, fail-closed context, composite FKs, cross-tenant suite in CI | Low |
| I2 | **Context leak across pooled connections** | 3, 9 | `set_config(..., true)` (transaction-local); pool-leak test under PgBouncer transaction mode | Low |
| I3 | Personal information in logs, exports, screenshots | all | Pino redaction; masked fields by default; export watermarking and audit; synthetic data in non-production | Medium |
| I4 | Excessive access by Splitz staff | 11 | No tenant roles for platform staff; tenant-approved, time-boxed, audited break-glass | Low |
| I5 | BOLA / IDOR | 1 | CASL object checks in services; `accessibleBy` in repositories; `NOT_FOUND` for invisible objects (no existence oracle) | Medium |
| I6 | GraphQL schema reconnaissance | 1 | Introspection off in production; field suggestions disabled in production | Low |
| I7 | Secrets in the repository | 12 | gitleaks in CI; `.env` ignored; secrets manager | Low |
| I8 | Public data mistaken for live operational truth | 1 | Source, period, amount type and import date on every value; `isRealTime: false` | Low |
| I9 | Findings misread as accusations | 1 | "Indicator for review" labels; exposure ≠ confirmed; no customer-facing outputs | Medium |
| D1 | **Expensive GraphQL queries** (depth, aliases, large pages) | 1 | Depth 8, cost 2 000, page ≤ 100, rate limits, 1 MB bodies, statement timeouts | Low |
| D2 | Queue flooding / poison jobs | 5, 6 | Per-queue concurrency and rate limiters; unrecoverable on invalid envelope; dead-letter visibility; Valkey `noeviction` with memory alerts | Low |
| D3 | Ransomware / destructive compromise | 3, 8 | Immutable off-site backups with separate credentials; tested restores; least privilege | Medium |
| E1 | Privilege escalation via admin functions | 11 | Separate admin client/realm, step-up MFA, IP allow-list for platform admin | Low |
| E2 | Container escape / host compromise | all | Non-root, read-only FS, dropped capabilities, `no-new-privileges`, patched hosts (Ansible) | Low |
| E3 | Platform used to act on municipal systems | 7 | Read-only connectors by design; read-only credentials requested; no write-back adapters (C3) | Low |
| E4 | `m360_app` gains bypass (misconfigured role) | 3 | Init script sets `NOBYPASSRLS NOSUPERUSER`; integration test asserts role attributes and table ownership | Low |

## 4. OWASP API Security Top 10 (2023) mapping

| Risk | Main mitigation |
|---|---|
| API1 Broken object-level authorisation | CASL object checks + RLS + cross-tenant suite |
| API2 Broken authentication | OIDC, MFA, short tokens, JWKS validation |
| API3 Broken object property-level authorisation | Explicit output types (no Prisma models), field masking, input whitelisting |
| API4 Unrestricted resource consumption | Depth/cost limits, bounded pagination, rate limits, body limits, queue limits |
| API5 Broken function-level authorisation | Policy decorator required on every resolver/controller (CI check) |
| API6 Unrestricted access to sensitive business flows | Workflow guards, segregation of duties, maker-checker |
| API7 Server-side request forgery | ✔ `SsrfSafeHttpClient` enforces HTTPS-only, per-connector `allowedHosts`, DNS-rebinding A/AAAA IP checks blocking RFC 1918 / loopback / link-local / IMDS (`169.254.169.254`), and safe redirect re-validation (unit + integration tested) |
| API8 Security misconfiguration | Hardened containers, Helmet, introspection off in production, CIS baselines |
| API9 Improper inventory management | Committed `schema.gql`, OpenAPI document, versioned `/api/v1` |
| API10 Unsafe consumption of APIs | Contract validation of every external payload; Bronze quarantine; timeouts and circuit breakers |

## 5. Open threat items

| ID | Item | Plan |
|---|---|---|
| TM-1 | Valkey compromise could alter queued jobs | TLS + ACL users per process in pilot/metro profiles; jobs carry references, not authority |
| TM-2 | Insider at a municipality exporting data | Export audit, watermarking, per-role export permission, anomaly alert on volume |
| TM-3 | Municipal IdP with weak MFA claims | Per-tenant claim mapping tests; fall back to Keycloak MFA where claims are absent |
| TM-4 | Private-network gateway SSRF / write-back / WAN outage data loss (Phase 3 §9) | **Mitigated (Sprint 6):** `IntegrationGatewayAgent` enforces `readOnlyMode: true`, HTTPS-only allowlisted destinations, source host allowlists, secret-ref-only HMAC signing, and SHA-256 verified bounded FIFO spool replay (`gateway-agent.spec.ts`) |
| TM-5 | Cross-tenant leakage via live event streaming or report downloads (Phase 3 §23 & §27) | **Mitigated (Sprint 6):** `GET /api/v1/connect/events/stream` and `GET /api/v1/connect/reports/:id/download` enforce OIDC + MFA + `@RequireModule('connect')` + CASL + `TenantTx` forced RLS + SHA-256 verification (verified in `connect-sprint6.int-spec.ts`) |
