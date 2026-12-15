# Security Architecture

**Version:** 0.4 (Phase 3 Sprint 1) · Threats and mitigations: [THREAT_MODEL](THREAT_MODEL.md) · Tenancy: [MULTI_TENANCY](MULTI_TENANCY.md) · Gateway: [INTEGRATION_GATEWAY](INTEGRATION_GATEWAY.md)
Baselines: OWASP ASVS 4.0.3 Level 2, OWASP API Security Top 10 (2023), CIS Benchmarks (Linux, Docker, PostgreSQL), POPIA. Alignment targets, **not certifications**: ISO/IEC 27001 controls and each municipality's ICT governance requirements.

## 1. Security objectives

1. No tenant can access another tenant's data.
2. Personal information is minimised, protected and processed lawfully (POPIA).
3. Evidence and audit records cannot be altered without detection.
4. The platform cannot change municipal systems or control infrastructure.
5. Credentials to municipal systems are never exposed.
6. The service can be restored after failure or ransomware.
7. Software supply-chain compromise is prevented or detected before deployment.

## 2. Trust boundaries

```mermaid
flowchart LR
  U["Browsers / mobile"] -->|TLS 1.2+| EDGE
  subgraph DMZ
    EDGE["Nginx + WAF (ModSecurity CRS), edge rate limits"]
  end
  subgraph AppZone["Application zone"]
    API["api"]; WK["workers, relay, scheduler"]
  end
  subgraph DataZone["Data zone (no internet egress)"]
    PG[("PostgreSQL")]; S3[("Object storage")]; VK[("Valkey")]; SEC[("Secrets manager")]
  end
  subgraph Muni["Municipal network"]
    SRC["Source systems, SFTP, middleware"]
  end
  IDP["OIDC IdP (Keycloak / municipal)"]
  EDGE --> API
  API & WK --> PG & S3 & VK & SEC
  WK -->|"egress allow-list, mTLS/VPN, read-only credentials"| SRC
  SRC -->|"signed webhooks / SFTP"| EDGE
  API -. JWKS .-> IDP
```

## 3. Security controls by layer

| Layer | Controls (implemented now marked ✔) |
|---|---|
| Edge | TLS termination, HSTS, WAF (OWASP CRS), request size limits, edge rate limiting, IP allow-lists for admin and webhooks |
| HTTP | ✔ Helmet security headers (CSP, HSTS, no `X-Powered-By`) · ✔ JSON body ≤ 5 MB with raw-byte capture for HMAC webhook verification · ✔ CORS closed unless origins are configured · ✔ correlation IDs validated before use |
| GraphQL | ✔ depth ≤ 8 · ✔ cost ≤ 2 000 · ✔ bounded pagination (≤ 100) · ✔ Valkey distributed rate limiting · ✔ strict input validation (unknown fields rejected) · ✔ CSRF prevention · ✔ no stack traces, internal messages hidden in production · ✔ introspection off in production · persisted operations for production clients (Phase 3) |
| Identity | ✔ OIDC (PKCE for browsers, client credentials for machines), ✔ MFA verified from `acr`/`amr` (ADR-0008), ✔ JWKS rotation, short access tokens (5 min), refresh rotation, session revocation via IdP, WebAuthn for administrators |
| Authorisation | ✔ Guards (`ModuleEntitlementGuard`, `PoliciesGuard`) + CASL at resolver, service and repository (ADR-0021) · ✔ blocking 750-check YAML authorisation matrix (125 ops × 6 roles) · ✔ Layer-3 `org_unit`, `geo_area` & `source_system` scoping · ✔ field masking & audited unmasking · ✔ segregation of duties |
| Tenancy | ✔ Forced RLS across all 29 tenant tables (`db:check-rls`), ✔ transaction-local tenant context (`set_config(..., true)`), ✔ `m360_app` without BYPASSRLS (verified by test), ✔ 1 000-tx PgBouncer pool-leak verified, break-glass only (ADR-0015) |
| Integrations (M360 Connect) | ✔ `SsrfSafeHttpClient` (HTTPS-only, explicit `allowedHosts`, DNS-rebinding A/AAAA IP check blocking RFC 1918/loopback/link-local/IMDS, safe redirect re-validation) · ✔ HMAC-SHA256 webhook verification over raw bytes (`timingSafeEqual`, ±5 min window, unique delivery-ID replay guard, Bronze write before 202 ack) · ✔ DB CHECK constraints enforcing `read_only = true` & secret-ref-only credentials (no raw tokens/URIs/PEMs) · ✔ per-connector circuit breaker & rate limiter |
| Data | ✔ parameterised SQL only (ESLint bans `$queryRawUnsafe`) · ✔ geometry and coordinate validation · encryption at rest (volume + per-tenant object keys), pgcrypto for DPIA-designated columns, PII tokenisation |
| Workers | ✔ envelope validation, unrecoverable on malformed jobs · ✔ idempotency keys · per-queue resource limits |
| Files | Pre-signed uploads to quarantine, magic-byte checks, ClamAV, SHA-256, short-lived download URLs, macros never executed |
| Containers | ✔ non-root user · ✔ read-only root filesystem · ✔ all capabilities dropped · ✔ `no-new-privileges` · ✔ production dependencies only · no Docker socket mounts |
| Logging | ✔ Pino redaction of auth headers, cookies, secrets, ID numbers, phone and e-mail fields · tenant and correlation ids on every line |
| Audit | Hash-chained, append-only events (`hash = SHA-256(prev_hash ‖ canonical_event)`), DB role without UPDATE/DELETE, daily anchor to object-locked storage |

## 4. Data protection (POPIA)

- **Roles:** the municipality is the *responsible party*; Splitz is the *operator* under a written operator agreement (POPIA section 21) with security measures (section 19).
- **DPIA** per tenant before any personal information is ingested; the information officer signs off.
- **Minimisation** by default: no names, ID numbers or contact details ([DATABASE_DESIGN §8](DATABASE_DESIGN.md)).
- **Purpose limitation:** data used only for the contracted assurance purposes; no cross-tenant pooling of personal information.
- **Data subject requests:** supported by tenant administrators (search by token or source reference).
- **Breach notification:** incident runbook notifies the municipality without undue delay so it can meet its section 22 obligations.
- **Residency:** tenant data is stored and processed in South Africa unless the municipality approves otherwise in writing.
- **Cross-border processing and third parties** (to be confirmed per deployment and listed in the tenant's DPIA):

| Dependency | Data it could see | Default handling |
|---|---|---|
| Hosting provider (SA region / SA data centre) | All tenant data (encrypted at rest) | South African location only (D-04) |
| GitHub (source code, CI) | Code and synthetic test data only | **No tenant data or secrets**; CI uses synthetic data only (C7, C8) |
| npm registry, Docker Hub, Quay | None (downloads only) | Pinned versions, release-age policy, image scanning |
| E-mail relay | Notification metadata | SA-hosted relay or municipal SMTP; no personal information in subjects |
| Error tracking / APM | Would see stack traces | Self-hosted (Grafana stack); no third-party SaaS with tenant data |
| National Treasury API | None (public data download) | Anonymous requests, no personal data |

## 5. Identity and access

- Keycloak realm per deployment; municipal IdP federation (OIDC/SAML). MFA mandatory (TOTP baseline, WebAuthn for administrators).
- Roles: `platform_admin`, `platform_support`, `tenant_admin`, `analyst`, `investigator`, `verifier`, `executive_viewer`, `auditor`, `integration_operator`, `research_viewer`, plus tenant-defined roles composed from platform permissions.
- Scopes: tenant, municipal entity, department, geography, module, source system, `unmask`.
- Service accounts: client-credentials, bound to one tenant and purpose, least privilege, rotated secrets; no shared human accounts.
- Quarterly access reviews exported to tenant administrators.

## 6. Secrets and keys

- **Never in Git.** `.env` is local-only and gitignored (✔ verified). CI runs gitleaks on every push.
- Secrets manager: OpenBao for self-managed and private-cloud deployments; the cloud provider's secrets manager/KMS where a South African region offers it. Applications read secrets at start-up through environment injection by the orchestrator, or through the secrets manager API.
- Connector credentials are stored as **secret references** in configuration, never as values.
- Per-tenant data keys for object storage (SSE) and pseudonymisation (HMAC). Rotation yearly or on incident; pseudonymisation key rotation includes a re-tokenisation job.
- TLS 1.2+ externally and between zones; mTLS or VPN for municipal links.

## 7. Secure development lifecycle

| Stage | Control | Status |
|---|---|---|
| Design | Threat model update per epic that adds data flows | Process |
| Code | TypeScript strict, `typescript-eslint` strict type-checked rules, ban on unsafe raw SQL, code review with security checklist; Semgrep (Sprint 2) | ✔ lint rules active |
| Dependencies | Exact pins + lockfile; **pnpm `minimumReleaseAge` 3 days**; **install scripts denied except an allow-list**; `pnpm audit --prod` (high/critical blocks); Renovate with grouped, reviewed updates (Sprint 2) | ✔ policy enforced locally and in CI |
| CI | Actions pinned to commit SHAs; least-privilege `GITHUB_TOKEN` (`contents: read`); no secrets in CI for PR jobs | ✔ |
| Build | Multi-stage images, production deps only; Trivy scan (critical/high fixable blocks); SBOM (CycloneDX) and cosign signatures (Sprint 3, before any deployment) | ✔ scan in CI |
| Test | Cross-tenant suite, authorisation matrix, GraphQL limit tests, PII log tests, OWASP ZAP baseline nightly against demo; independent penetration test before the first pilot with real data and annually | ✔ GraphQL limits tested |
| Release | Signed tags, change log, migration review, approval gate for production | Process ([DEPLOYMENT](DEPLOYMENT.md)) |
| Operate | Critical patches within 72 h; `security.txt` and disclosure policy; incident runbooks | Process |

## 8. Backup and recovery

See [DISASTER_RECOVERY](DISASTER_RECOVERY.md). Backups are encrypted, written with separate credentials, and immutable (object lock) for production profiles. Restores are tested on a schedule.

## 9. Security incident procedure (summary)

1. **Detect and triage** (alert, report, or `security.txt`): assign an incident lead, open a private incident record, preserve logs.
2. **Contain:** revoke tokens/keys, block at WAF, disable the affected connector or tenant access, and snapshot evidence.
3. **Notify** the affected municipality's information officer without undue delay (they own the section 22 notification), and Splitz leadership.
4. **Eradicate and recover:** patch, rotate secrets, restore from known-good backups if needed; verify integrity with the audit hash chain.
5. **Review** within 10 working days: root cause, regression test, threat-model update, risk register entry.

## 10. Open security items

| ID | Item |
|---|---|
| SEC-O1 | Select hosting provider(s); confirm SA residency, certifications and contract terms (D-04) |
| SEC-O2 | Obtain each pilot municipality's ICT security policy and data classification standard |
| SEC-O3 | Operator agreement and DPIA template with legal counsel (D-07) |
| SEC-O4 | Decide on hardware security keys (WebAuthn) for administrators |
| SEC-O5 | Choose image signing and SBOM tooling and the registry (GHCR vs South African registry for private deployments) |

## Phase 3 (M360 Connect) Hardening & Verification Summary (2026-12-14)

- **Authorisation & Product Entitlements:** Blocking YAML CASL authorisation matrix verified live across **240+ protected GraphQL operations × 6 roles = 1 440+ live checks** (`cross-tenant.int-spec.ts`), plus non-coercive `@RequireModule('connect')` enforcement on `GET /api/v1/connect/reports/:id/download` and `GET /api/v1/connect/events/stream` (`connect-sprint6.int-spec.ts`).
- **Tenant & Storage Isolation:** Forced PostgreSQL RLS verified on all tenant tables (`tenant-rls.int-spec.ts`, 1 000 interleaved transactions behind PgBouncer pool of 2, zero leakage); per-tenant S3 prefix validation (`tenants/<tenantId>/...`) and SHA-256 integrity checks on every Bronze payload and downloaded report artifact; zero cross-tenant SSE event leakage verified.
- **Private-Network Integration Gateway & Anti-SSRF:** `IntegrationGatewayAgent` enforces HTTPS-only mTLS/VPN, strict `readOnlyMode: true`, source/destination host allowlists (blocking `169.254.169.254` and unallowlisted internal hosts), secret-ref-only HMAC-SHA256 signing, and SHA-256 verified offline spool replay; `SsrfSafeHttpClient` blocks DNS rebinding.
- **Zero Unsafe Code / SQL / High CVEs:** Closed-grammar declarative JSON mappings (`@m360/canonical-models`) and business rules (`@m360/rules-engine`) forbid user JS/SQL; `0` `$queryRawUnsafe`/`$executeRawUnsafe` usages; `0` high/critical production vulnerabilities (`pnpm audit --prod --audit-level high`); OWASP CSV/XLSX formula-injection escaping verified across all Connect & Research exports.
- **Governance Disclaimer:** Designed to support POPIA and municipal ICT governance controls; formal legal compliance or municipal security accreditation requires independent assessment and signed DPIA/operator agreement prior to any production municipal connection (`AGENTS.md` C10, C12).

## Phase 5 Sprint 1 (M360 Governance) Security & Assurance Controls (2026-12-14)

- **Independent Entitlement & Expanded Blocking Matrix:** `governance` carries zero commercial prerequisites and gates all 16 Sprint 1 operations with `@RequireTenant()`, `@RequireModule('governance')`, `@RequireFeature('governance.strategic_planning')`, and CASL `@CheckPolicies(...)`. The live blocking YAML authorisation matrix now verifies **273 protected GraphQL operations × 6 roles = 1 638 live checks** (`cross-tenant.int-spec.ts`), alongside dedicated `governance-sprint1.int-spec.ts`.
- **Dual-Layer Maker-Checker SoD & Historical Immutability:** `approveStrategicPlanVersion` enforces `approvedBy !== submittedBy` at both the application layer (`assertSegregatedActors`) and PostgreSQL `CHECK` constraint `strat_plan_ver_sod_chk`, blocks mutation of `approved`/`amended`/`superseded` versions, and enforces non-overlapping active effective dates via PostgreSQL `btree_gist` (`strat_plan_ver_active_no_overlap`).
- **Tenant & Departmental Isolation:** Forced PostgreSQL RLS verified across **105/105 tenant tables** (`db:check-rls` and 1 000 interleaved PgBouncer pool-of-2 transactions in `tenant-rls.int-spec.ts`, zero leakage), paired with Layer-3 `org_unit` scope filtering and tamper-evident SHA-256 audit hash-chain verification.

## Phase 5 Sprint 2 (M360 Governance SDBIP & Indicators) Security & Assurance Controls (2026-12-15)

- **Granular Feature Gating & 1 824-Check Blocking Matrix:** All 16 Sprint 2 operations are independently gated by `@RequireTenant()`, `@RequireModule('governance')`, `@RequireFeature('governance.indicator_tracking')`, and CASL `@CheckPolicies(...)` (verified that disabling `governance.indicator_tracking` blocks Sprint 2 while leaving Sprint 1 Strategic Planning accessible). The live blocking YAML authorisation matrix verifies **304 protected GraphQL operations × 6 roles = 1 824 live checks** (`cross-tenant.int-spec.ts` `6/6`) alongside dedicated `governance-sprint2.int-spec.ts` (`3/3`).
- **Dual-Layer SoD, Immutability & Dual `btree_gist` Guards:** `approvePerformancePlanVersion` enforces `approvedBy !== submittedBy` at both application (`assertSegregatedActors`) and PostgreSQL `CHECK` (`perf_plan_ver_sod_chk`), rejects target edits on non-`draft` SDBIP versions (`GovernanceVersionImmutableError`), enforces non-overlapping active effective periods via two PostgreSQL `btree_gist` exclusions (`perf_plan_ver_active_no_overlap`, `ind_ver_active_no_overlap`), and enforces `sc_composite_ref_chk` (prohibiting arbitrary composite scorecards without an approved methodology reference).
- **117/117 Forced-RLS Tenant Tables:** Verified by `pnpm db:check-rls` and `tenant-rls.int-spec.ts` (`5/5`, 1 000 interleaved PgBouncer pool-of-2 transactions, zero leakage), with zero cross-tenant leakage proven between `demo-a` and `demo-b` and an unbroken SHA-256 audit hash chain.

## Phase 5 Sprint 3 (M360 Governance Calculation Engine, Submissions, Restatements & Scorecards) Security & Assurance Controls (2026-12-15)

- **1 998-Check Live Blocking Matrix & Independent Feature Gating:** All 14 Sprint 3 Governance operations are independently gated by `@RequireTenant()`, `@RequireModule('governance')`, `@RequireFeature('governance.indicator_tracking')`, and CASL `@CheckPolicies(...)`. The live blocking YAML authorisation matrix verifies **333 protected GraphQL operations × 6 roles = 1 998 live checks** (`cross-tenant.int-spec.ts` `6/6`) alongside dedicated `governance-sprint3.int-spec.ts` (`3/3`).
- **Closed-Grammar Declarative Calculations (Zero Arbitrary Code / Zero Unsafe Raw SQL):** `CalculationMethodology` restricts formulas to a finite Zod-validated closed grammar (`direct_value`, `ratio_percentage`, `ratio_decimal`, `sum`, `difference`, `average`, `weighted_sum`, `threshold_pass_count`, `milestone_binary`) executed with exact `decimal.js`. No user-supplied JavaScript, `eval`, `Function`, or dynamic/unsafe SQL is accepted or executed.
- **Dual-Layer Maker-Checker SoD & Immutable Approved Results:** `approvePerformanceResult` enforces `approvedBy !== submittedBy` at both application (`assertSegregatedActors`) and PostgreSQL `CHECK` (`perf_sub_sod_chk`); `restatePerformanceResult` enforces `approvedBy !== requestedBy` at both application and PostgreSQL `CHECK` (`perf_adj_sod_chk`). Approved `IndicatorResult` rows reject silent overwrites (`GovernanceVersionImmutableError`) and preserve original `resultValue` verbatim across restatements with SHA-256 tamper-evident adjustment records (`adjustmentSha256`) and unbroken audit hash-chain entries.
- **129/129 Forced-RLS Tenant Tables & Zero-PII Worker Telemetry:** Verified by `pnpm db:check-rls` (**129/129 forced-RLS tables**) and `tenant-rls.int-spec.ts` (`5/5`, 1 000 interleaved PgBouncer pool-of-2 transactions, zero leakage); async BullMQ `governance-calculation` jobs carry only UUIDs and low-cardinality labels (`status`, `formula_kind`, `source_kind`) with zero PII in Prometheus/OTel metrics (`m360_governance_calculations_total`, `m360_governance_calculation_duration_ms`).

## Phase 5 Sprint 4 (M360 Governance Portfolio of Evidence, Verification & Report Snapshots) Security & Assurance Controls (2026-12-15)

- **Granular `governance.audit_evidence_pack` Feature Gating & 2 256-Check Blocking Matrix:** All 13 Sprint 4 Governance operations are independently gated by `@RequireTenant()`, `@RequireModule('governance')`, `@RequireFeature('governance.audit_evidence_pack')`, and CASL `@CheckPolicies(...)` (proven in `governance-sprint4.int-spec.ts` that disabling `governance.audit_evidence_pack` blocks Sprint 4 while leaving Sprint 1 Strategic Planning operational). The live blocking YAML authorisation matrix verifies **376 protected GraphQL operations × 6 roles = 2 256 live checks** (`cross-tenant.int-spec.ts` `6/6`).
- **Triple DB-Enforced Maker-Checker SoD & Security Event Auditing:** PostgreSQL `CHECK` constraints enforce `ev_item_sod_chk` (`verified_by <> uploaded_by`), `ev_ver_sod_chk` (`verified_by <> submitted_by_ref`), and `gov_rep_snap_sod_chk` (`approved_by <> generated_by`) alongside application-layer guards that append `SecurityEvent` records (`governance.evidence_item.sod_violation`, `governance.verification.sod_violation`, `governance.report_snapshot.sod_violation`) on every blocked self-review or self-approval attempt.
- **Zero Binary Duplication, Non-Punitive Findings & Immutable Snapshots:** Evidence items link directly to Phase 1 per-tenant S3 `tenant.document` metadata and inherit authoritative SHA-256 checksums. Reconciliation findings are strictly tagged `indicatorOnly = true` (`AGENTS.md` C4) with explicit `non_endorsement_notice` (`AGENTS.md` C10) and deduplicate into Phase 3 `tenant.exception`. Approved `GovernanceReportSnapshot` rows are immutable (`CONFLICT` on re-approval; superseded history retained on v2).
- **146/146 Forced-RLS Tenant Tables & Zero-PII Verification Telemetry:** Verified by `pnpm db:check-rls` (**146/146 forced-RLS tables**) and `tenant-rls.int-spec.ts` (`5/5`, 1 000 interleaved PgBouncer pool-of-2 transactions, zero leakage), with low-cardinality zero-PII Prometheus/OTel metrics (`m360_governance_evidence_verifications_total`, `m360_governance_verification_findings_total`).
