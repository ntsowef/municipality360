# Infrastructure Topology and Deployment Profiles

**Version:** 0.2 (Phase 0) · Related: [COST_MODEL](COST_MODEL.md), [DEPLOYMENT](DEPLOYMENT.md), [DISASTER_RECOVERY](DISASTER_RECOVERY.md), [MULTI_TENANCY](MULTI_TENANCY.md)

> **No paid infrastructure is provisioned and no production deployment is made without recorded approval** (AGENTS.md C11). OpenTofu code is written so that `tofu plan` can be reviewed before anything is applied.

## 1. Principles

- **Same OCI images everywhere** (`m360-api`, `m360-worker`, `m360-migrator`, later `m360-control-tower`); only configuration differs.
- VMs + Docker Compose under systemd for the demo and pilot profiles; scale out by adding VMs per process type. The municipality's approved container platform is used where one exists. Kubernetes, Kafka and microservices are deferred until load justifies them (ADR-0001), with an ADR recording the justification.
- Self-managed open-source components, so the platform runs in a municipal data centre as well as in a cloud region.
- Network zones: edge (Nginx + WAF) → application → data (no internet egress). Administration through a bastion with MFA.
- South African hosting for tenant data. Candidates (to be evaluated, D-04): AWS `af-south-1` (Cape Town), Microsoft Azure South Africa North (Johannesburg) / South Africa West (Cape Town), Google Cloud `africa-south1` (Johannesburg), South African colocation and VPS providers, and municipal private clouds.

## 2. Reference topology (pilot and above)

```mermaid
flowchart TB
  subgraph Internet
    USERS["Municipal users"]; NT["National Treasury API"]
  end
  subgraph Edge["Edge subnet"]
    LB["Load balancer"] --> NGX["Nginx + ModSecurity CRS"]
  end
  subgraph AppNet["Application subnet"]
    API1["api ×N"]; WEB["control-tower ×N"]
    W1["worker-ingest"]; W2["worker-transform"]; W3["worker-recon/rules"]; W4["worker-reports/notify"]; RLY["outbox-relay + scheduler"]
    KC["Keycloak ×2"]
  end
  subgraph DataNet["Data subnet (no egress)"]
    PGP[("PostgreSQL primary")] --- PGS[("standby (Patroni)")]
    PGB["PgBouncer (transaction mode)"]
    VK[("Valkey primary/replica + Sentinel")]
    S3[("S3 object storage")]
  end
  subgraph Ops["Operations subnet"]
    BAST["Bastion (MFA)"]; OBS["OTel collector, Prometheus, Grafana, Loki, Alertmanager"]; VAULT["OpenBao"]
  end
  subgraph Muni["Municipal network"]
    SFTP["SFTP / middleware / source systems"]
  end
  USERS --> LB
  NGX --> API1 & WEB
  API1 & W1 & W2 & W3 & W4 & RLY --> PGB --> PGP
  API1 & RLY & W1 & W2 & W3 & W4 --> VK
  W1 & W2 & W4 --> S3
  W1 -- "VPN / mTLS, egress allow-list" --> SFTP
  W1 -- "HTTPS egress allow-list" --> NT
  API1 & W1 & W2 & W3 --> VAULT
  PGP -- "WAL archive, base backups" --> BK[("Immutable backup storage, 2nd SA location")]
```

## 3. Deployment profiles

### 3.1 Profile 1: Local development

| Aspect | Specification |
|---|---|
| Application architecture | `docker compose up -d` for backing services; API and worker run on the host (`pnpm dev:api`, `pnpm dev:worker`) or in containers (`--profile app`) |
| Compute / memory | Developer laptop ≥ 4 cores, ≥ 16 GB RAM (Docker allocated ≥ 8 GB) |
| Database | PostGIS 17-3.6 container: `m360_platform`, `m360_tenant_pool`, `keycloak`; roles `m360_migrator`, `m360_app` |
| Storage | ≥ 40 GB free disk; SeaweedFS S3 container |
| Networking | All ports on 127.0.0.1 in the 36xxx range |
| Data transfer | Package and image downloads; anonymous Municipal Finance API calls |
| Security | Synthetic and public data only; `.env` never committed; local Keycloak with TOTP; hardened app containers (read-only, non-root) |
| Monitoring | Optional `observability` profile (Prometheus, Grafana) |
| Backup / DR | None needed: reproducible from migrations and seeds; code in Git |
| Availability / RTO / RPO | Not applicable |
| Cost | ≈ R575/month (GitHub seats and CI); 3-yr ≈ R20 700 |
| Staffing | Development team only |
| Scaling thresholds | n/a |

### 3.2 Profile 2: National demonstration

| Aspect | Specification |
|---|---|
| Application architecture | One VM running Compose: api, worker (all queues), relay, scheduler, control-tower, Keycloak, PostgreSQL, Valkey, SeaweedFS, Nginx |
| Compute / memory | 8 vCPU, 32 GB |
| Database | PostgreSQL 17 + PostGIS on the VM (separate volume); `m360_platform` + pooled tenant DB with `demo-<metro>` tenants (synthetic) |
| Storage | 200 GB SSD block; 200 GB object |
| Networking | Public HTTPS via Nginx (Let's Encrypt), WAF rules; SSH only via bastion/VPN or provider console with MFA |
| Data transfer | ≈ 100 GB/month egress (demos, Research pages) |
| Security | **Public and synthetic data only**; MFA for all logins; CIS-hardened host; synthetic banner always on |
| Monitoring | Prometheus, Grafana and Loki on the VM; external uptime check |
| Backup | Nightly `pg_dump` + object sync to another provider or region; 14 days |
| DR | Rebuild from IaC + restore |
| Availability target | 99.0 % (business hours) |
| RTO / RPO | 1 business day / 24 h |
| Cost | R6 992/month; R83 904/yr; 3-yr TCO R601 712 |
| Staffing | 0.1 FTE DevOps |
| Scaling thresholds | Move to profile 3 shape when p95 > 800 ms at expected demo load or any real municipal data is involved |

### 3.3 Profile 3: Single municipal pilot

| Aspect | Specification |
|---|---|
| Application architecture | `app` VM (api, control-tower, Keycloak, relay, scheduler); `workers` VM (queue-specific worker containers); `db` VM; `ops` VM (bastion, monitoring, OpenBao) |
| Compute / memory | app 4 vCPU/16 GB; workers 8 vCPU/32 GB; db 4 vCPU/32 GB; ops 2 vCPU/4 GB (≈ 84 GB total) |
| Database | PostgreSQL 17 + PostGIS, single primary, PgBouncer (transaction mode), pgBackRest with WAL archiving; tenant in a **dedicated** database (T2 shape) or the pooled DB |
| Storage | DB 500 GB SSD; other block 300 GB; object 2 TB |
| Networking | VPC/VLAN with three subnets; LB + WAF; site-to-site VPN or SFTP endpoint for municipal extracts; fixed egress IP for municipal allow-lists |
| Data transfer | ≈ 300 GB/month egress; inbound extracts per connector |
| Security | DPIA signed, operator agreement, OpenBao, per-tenant keys, ClamAV, penetration test before go-live |
| Monitoring | Prometheus, Grafana, Loki, Alertmanager to on-call e-mail/phone; connector freshness alerts |
| Backup | pgBackRest weekly full + daily differential + continuous WAL to object-locked storage; 35 days + monthly for 12 months |
| DR | Restore into a second availability zone or region from backups |
| Availability target | 99.5 % monthly |
| RTO / RPO | 8 h / 15 min (WAL archiving) |
| Cost | R20 976/month; R251 712/yr; 3-yr TCO R3 800 136 |
| Staffing | 0.3 DevOps, 0.2 DBA, 0.5 support analyst |
| Scaling thresholds | Add a worker VM when any queue's oldest waiting job > 15 min for 3 consecutive runs; move DB to memory-optimised 8 vCPU when CPU > 70 % p95 or buffer hit ratio < 98 % |

### 3.4 Profile 4: Dedicated metropolitan deployment

| Aspect | Specification |
|---|---|
| Application architecture | 2 × app VMs behind the LB; worker pool 3 VMs (queue-specific containers); 1 analytics VM; Keycloak ×2; Valkey primary + replica + Sentinel; ops; bastion |
| Compute / memory | 55 general vCPU + 48 memory-optimised vCPU (≈ 400 GB RAM) |
| Database | Patroni (primary + synchronous standby) with etcd, PgBouncer; optional read replica for analytics; TimescaleDB only if telemetry is licensed (ADR-0018) |
| Storage | DB 2 × 2 TB SSD; block 1 TB; object 20 TB (Bronze, evidence, reports) |
| Networking | Multi-AZ; WAF; private link/VPN to municipal network; egress allow-list; optional municipal SOC integration |
| Data transfer | ≈ 1 TB/month egress |
| Security | As pilot + SIEM forwarding (syslog/CEF) to the municipal SOC, quarterly access review, annual pen test |
| Monitoring | Full stack + SLO dashboards, synthetic transactions; 24×7 alerting if contracted |
| Backup | pgBackRest to immutable storage in a second South African location; retention per municipal policy (default 7 years for audit evidence) |
| DR | Warm standby in a second region/data centre: async DB replica, replicated object storage, IaC to start the app tier; annual DR exercise |
| Availability target | 99.9 % monthly |
| RTO / RPO | 4 h / 15 min (5 min with synchronous standby inside the primary site) |
| Cost | R167 739/month; R2 012 868/yr; 3-yr TCO R16 933 604 (R15 972 917 committed) |
| Staffing | 1.0 DevOps/SRE, 0.5 DBA, 1.0 data engineer, 1.0 support analyst, 0.2 security (+≈ 2 FTE for 24×7) |
| Scaling thresholds | API: add replica when CPU > 60 % p95 or p95 latency > 600 ms; workers: queue age > 10 min; DB: CPU > 65 % p95 or replication lag > 30 s; Valkey: memory > 70 % of `maxmemory` |

### 3.5 Profile 5: Multi-municipality (shared SaaS)

| Aspect | Specification |
|---|---|
| Application architecture | App 3 × 8 vCPU; workers 6 × 8 vCPU (queue-specific); analytics 2 × 16 vCPU; Valkey 3 × 4 vCPU; Keycloak 2 × 4 vCPU; ops/logging 8 vCPU; bastion |
| Compute / memory | 101 general + 96 memory-optimised vCPU (≈ 800 GB RAM) |
| Database | Two HA PostgreSQL clusters (Patroni): cluster A hosts `m360_platform` and the **pooled tenant DB** (RLS) for smaller municipalities; cluster B hosts dedicated metro databases. Large metros may get their own cluster (T2, costed separately) |
| Storage | DB 12 TB SSD across clusters; block 2 TB; object 60 TB |
| Networking | As metro; per-tenant VPN/SFTP endpoints; tenant hostnames |
| Data transfer | ≈ 3 TB/month egress |
| Security | Cross-tenant suite gates every release; per-tenant keys; tenant-scoped admin; no platform-staff tenant access without break-glass |
| Monitoring | Per-tenant SLO and resource-attribution dashboards (feeds pricing) |
| Backup | Physical pgBackRest per cluster + monthly per-tenant logical exports (portability, offboarding) |
| DR | Warm standby region; per-tenant restore tested quarterly on rotation |
| Availability target | 99.9 % monthly |
| RTO / RPO | 4 h / 15 min |
| Cost | R373 451/month; R4 481 412/yr; 3-yr TCO R36 744 236 (R34 895 519 committed) |
| Staffing | 2 DevOps/SRE, 1 DBA, 2 data engineers, 3 support analysts, 0.5 security |
| Scaling thresholds | Move a tenant from pooled to dedicated when it exceeds 20 % of pooled DB load or contractually requires it; add a DB cluster when either cluster exceeds 65 % CPU p95 or 70 % storage |

## 4. Infrastructure as code

- `infrastructure/opentofu/modules/`: `network`, `vm_group`, `object_storage`, `dns`, `backup_bucket`, with provider implementations behind common variables (AWS, Azure, and `generic_vm` for manually supplied hosts).
- `infrastructure/opentofu/envs/{demo,pilot-<tenant>,metro-<tenant>,shared}`: encrypted remote state with locking (OpenTofu state encryption).
- `infrastructure/ansible/`: roles `base_hardening` (CIS), `docker`, `postgres_patroni`, `pgbackrest`, `pgbouncer`, `valkey_sentinel`, `nginx_waf`, `observability`, `clamav`, `openbao`, `app_deploy` (Compose bundles + systemd units).
- Private-cloud deployments use the Ansible roles only, against municipal VMs, with signed offline image bundles.
- **Private-Network Municipal Integration Gateway (Phase 3 Sprint 6):** Municipalities with strict private VLANs deploy the stateless `IntegrationGatewayAgent` (`@m360/integration-sdk`) inside their approved DMZ; it runs strictly read-only (`readOnlyMode: true`), communicates outbound-only over HTTPS/mTLS or VPN, spools signed batches during WAN/load-shedding interruptions, and replays deterministically on recovery (zero inbound firewall ports).
- **Backup & Restore Verification (2026-12-14):** Executed `pnpm db:backup && pnpm db:restore-verify` locally against `m360_platform` and `m360_tenant_pool` — SHA-256 archive checksums verified and isolated restoration validated **91 forced-RLS tenant tables** cleanly. No paid cloud infrastructure provisioned (`AGENTS.md` C11).

## 5. Capacity planning assumptions

| Driver | Pilot | Metro |
|---|---|---|
| Accounts / meters | 300 k | 1.5 M |
| Monthly readings | 300 k | 1.5 M (conventional) + smart-meter intervals if licensed |
| Service requests / month | 30 k | 150 k |
| Concurrent users | 50 | 300 |
| Bronze growth / month | 50 GB | 300 GB (excluding interval telemetry) |

Planning assumptions (A-10), to be replaced with each municipality's actual volumes and validated with k6 and synthetic data before capacity is quoted.

---

## 6. Phase 2 (M360 Research) Resource Design, Storage Growth & Benchmarked Thresholds

> **Zero paid provisioning (`AGENTS.md` C11):** Phase 2 M360 Research is benchmarked locally on Docker Compose first. No paid cloud infrastructure is provisioned without written approval and vendor quotes (D-04).

### 6.1 Component Resource Allocation (Starting with 8 Metros → National 257 Expansion)

| Component | Stage A — 8 Metros (FY2019/20+) | Stage B — All 257 Municipalities + OCDS + Docs | Notes |
|---|---|---|---|
| **Application (`m360-api` + `m360-control-tower`)** | 2 vCPU / 4 GB RAM (1 API + 1 Next.js replica) | 4 vCPU / 8 GB RAM (2 API + 2 Next.js replicas behind LB) | Serves 57 M360 Research GraphQL ops, REST `/api/v1/exports`, MapLibre GL JS vector UI |
| **Database (`PostgreSQL 17 + PostGIS 3.6`)** | 2 vCPU / 8 GB RAM, 80 GB SSD | 4 vCPU memory-optimised / 32 GB RAM, 300 GB SSD | List-partitioned `reference.mfa_fact` (`reference_part`), 9 Silver views, 4 concurrently refreshable Gold MVs |
| **Worker (`m360-worker`)** | 2 vCPU / 4 GB RAM (512 MB RSS ceiling enforced per ingestion stream) | 4 vCPU / 8 GB RAM (dedicated `ingest`, `transform`, `analytics`, `reports` workers) | Bounded streaming CSV (`csv-parse`), `COPY FROM STDIN`, pure-Node PDF/OOXML extractor, multi-sheet XLSX dossier builder |
| **Queue (`Valkey 9`)** | 0.5 vCPU / 2 GB RAM (`maxmemory-policy: noeviction`) | 2 vCPU / 4 GB RAM (primary + replica + Sentinel) | BullMQ queues (`ingest`, `transform`, `analytics`, `reports`), GraphQL rate-limit & config cache |
| **Object Storage (S3-compatible)** | 100 GB (Bronze gzip JSON/CSV archives, research PDFs, tenant exports) | 1 TB (full national Bronze history, PDF/IDP archive, multi-year exports) | Immutable `bronze/public/mfa/*`, `bronze/public/research-documents/*`, `tenants/<id>/exports/*` |
| **Backup Storage** | 150 GB immutable off-host backup (`pnpm db:backup` / `pgBackRest`) | 1 TB immutable off-host backup (35-day daily + 12-month archive) | Verified via automated `pnpm db:restore-verify` |
| **Monitoring & Telemetry** | 1.5 vCPU / 4 GB RAM (OTel Collector, Prometheus, Loki, Grafana) | 2 vCPU / 8 GB RAM (dedicated ops VM) | Provisioned dashboards: `m360-platform-overview` & `m360-research-observability` (10 Phase 2 panels) |
| **Data Transfer (Egress)** | ≈ 50–100 GB / month | ≈ 250–300 GB / month | Treasury API/bulk CSV pulls, OCDS syncs, interactive dashboards, XLSX/CSV dossier downloads |

### 6.2 Measured Local Benchmark Baseline (2026-12-14, `pnpm benchmark:research`)

Measured on local Docker PostGIS 17 + Node.js `v24.22.3` against **993,060 live Silver rows** (8 SA metros × FY2022–FY2024, 4 Gold materialized views, 231 Gold indicators, 66 peer benchmarks):

| Benchmark Scenario | Measured Result | Target / Ceiling | Status |
|---|---|---|---|
| 100-concurrent mixed Research dashboard burst (National Overview, Infrastructure, Rev/Exp, Peer Benchmarks) | `p50 = 530.0 ms`, **`p95 = 670.5 ms`**, `p99 = 674.2 ms` | `p95 < 800 ms` | **PASS** |
| 100,000-row streaming CSV parse & validation (`csv-parse@7.0.3`, bounded Node back-pressure) | `1,389.9 ms` (`71,948 rows/s`), **Peak RSS = `288.0 MB`** | `RSS ≤ 512 MB` | **PASS** |
| 100,000-row PostgreSQL `COPY FROM STDIN` (5,000-row chunks, Testcontainers PostGIS) | `4.67 s` – `6.51 s` | Bounded memory, 0 ORM inserts | **PASS** |
| 7-sheet Municipal Intelligence Executive Dossier XLSX (`write-excel-file`, live JHB FY2023) | `520.6 ms`, `9,421 bytes`, Peak RSS `289.0 MB` | `< 5 s` | **PASS** |

*Full HTTP/GraphQL load testing against staging is scripted in [`tests/load/research-dashboards.k6.js`](../tests/load/research-dashboards.k6.js) (100 VUs, `p95 < 800 ms`, error rate `< 0.5%`).*

### 6.3 Storage Growth Assumptions & Scaling Thresholds

- **8 Metros (10 Treasury cubes × 6 FYs):** ~1.0–1.5 M Silver rows (~0.9 GB Postgres with indexes + ~1.5 GB gzip Bronze + ~5 GB municipal IDP/Annual Report PDFs = **~10 GB Year 1**, growing ~8 GB/yr).
- **Full National (257 Municipalities × 10 cubes × 6 FYs + OCDS + PDFs):** ~30–45 M Silver rows (~28–40 GB Postgres with partition pruning + ~45 GB gzip Bronze + ~150 GB research PDFs/OCDS = **~250 GB Year 1**, growing ~120 GB/yr).
- **Scaling Thresholds (benchmark before upgrading):**
  1. **Scale PostgreSQL compute/RAM** when dashboard `p95 > 700 ms`, CPU `> 65%` p95, or buffer cache hit ratio `< 98%`.
  2. **Add API replicas** when `m360_graphql_operation_duration_ms` p95 `> 600 ms` or API CPU `> 60%`.
  3. **Add dedicated worker replicas** when BullMQ `ingest`/`reports` waiting age `> 10 min` or `m360_worker_memory_rss_bytes > 384 MB` sustained.
  4. **Evaluate DuckDB / Apache Arrow (ADR-0018)** only if national ad-hoc analytical queries across > 50 M Silver rows exceed `p95 > 1.5 s` after Gold materialized view indexing.
