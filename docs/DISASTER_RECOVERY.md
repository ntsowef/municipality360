# Backup and Disaster Recovery

**Version:** 0.2 (Phase 0) · Related: [INFRASTRUCTURE](INFRASTRUCTURE.md), [DEPLOYMENT §4](DEPLOYMENT.md), [SECURITY](SECURITY.md)

## 1. Objectives by profile

| Profile | Availability | RTO | RPO | Recovery approach |
|---|---|---|---|---|
| 1 Local | n/a | n/a | n/a | Recreate from migrations and seeds |
| 2 Demonstration | 99.0 % (business hours) | 1 business day | 24 h | Rebuild from IaC + nightly dump |
| 3 Pilot | 99.5 % | 8 h | 15 min | Restore to second zone/region from pgBackRest + replicated object storage |
| 4 Dedicated metro | 99.9 % | 4 h | 15 min (5 min within site) | Patroni failover in-site; warm standby in second SA location |
| 5 Multi-municipality | 99.9 % | 4 h | 15 min | As metro, per cluster; per-tenant restore capability |

Targets are proposals for contracts; they are confirmed only after a measured restore test on the profile.

## 2. What is backed up

| Component | Method | Frequency | Retention | Notes |
|---|---|---|---|---|
| PostgreSQL (platform, pooled and dedicated tenant DBs) | pgBackRest full (weekly) + differential (daily) + continuous WAL archiving | Continuous | 35 days + monthly for 12 months (pilot); per municipal policy for metros (default 7 years for audit evidence) | Encrypted; written to object-locked storage with separate credentials |
| Per-tenant logical export | `pg_dump` of the tenant's rows/database + Bronze manifest | Monthly (profile 5) and at offboarding | 12 months | Portability and per-tenant restore from pooled DB |
| Object storage (Bronze, evidence, exports) | Bucket versioning + replication to second location; object lock on evidence and backups | Continuous | Per dataset retention | Bronze lets Silver/Gold be rebuilt |
| Valkey | AOF persistence + daily RDB snapshot | Daily | 7 days | Queues are recoverable state: the outbox can re-publish unacknowledged events, so Valkey loss loses no committed work |
| Keycloak | Database (in PostgreSQL backups) + realm export | Daily | 35 days | |
| Secrets (OpenBao) | Raft snapshots, encrypted | Daily | 35 days | Unseal keys held by two named custodians |
| Configuration and code | Git (GitHub) + registry images | Continuous | Indefinite | IaC rebuilds infrastructure |

## 3. Recovery procedures

### 3.1 Database primary failure (metro/shared)
Patroni promotes the synchronous standby automatically (target < 60 s). PgBouncer follows the leader. Applications reconnect. Workers retry interrupted jobs (idempotent). Verify replication is re-established on a replacement node within 24 h.

### 3.2 Logical corruption or bad release
Stop workers → point-in-time restore to a new instance at T−1 minute before the event → verify with checksums and audit-chain verification → switch PgBouncer → replay Bronze batches landed after T (idempotent) → resume workers → incident review.

### 3.3 Loss of a site or region
Declare disaster (incident lead + Splitz executive + municipal ICT contact) → start the app tier from IaC in the second location → promote the async replica or restore from backups → switch DNS (TTL 60 s pre-set) → validate (health, cross-tenant smoke, sample reconciliation totals) → communicate to users.

### 3.4 Ransomware
Isolate affected hosts → revoke all credentials (database, S3, Valkey, IdP clients) → rebuild hosts from IaC (never restore binaries from compromised hosts) → restore data from **immutable** backups taken before the compromise → verify the audit hash chain → rotate tenant keys if exposure is suspected → notify municipalities (section 22 support).

### 3.5 Single tenant restore (pooled database)
Restore the cluster backup to an isolated instance → extract the tenant's rows by `municipality_id` → import into the production pooled DB in a maintenance window for that tenant → verify counts and checksums. Tested quarterly on rotation in profile 5.

## 4. Testing

| Test | Frequency | Evidence |
|---|---|---|
| Restore of latest backup into an isolated environment, with row counts and audit-chain verification | Monthly (pilot and above) | Restore report in the ops log |
| Point-in-time recovery to a chosen timestamp | Quarterly | Report with achieved RPO/RTO |
| Patroni failover drill | Quarterly (metro/shared) | Failover time measured |
| Full DR exercise in the second location | Annually (metro/shared) | Exercise report, actions in risk register |
| Per-tenant restore from pooled DB | Quarterly rotation (profile 5) | Report |

A backup that has never been restored is not counted as a backup.

Executable local and staging drill scripts:
- `pnpm db:backup` ([tools/backup-db.ts](../tools/backup-db.ts)): creates custom-format `pg_dump` archives for `m360_platform` and `m360_tenant_pool` with a SHA-256 `manifest.json` under `data/backups/<timestamp>/` (gitignored).
- `pnpm db:restore-verify` ([tools/restore-verify.ts](../tools/restore-verify.ts)): verifies archive SHA-256 digests, restores `m360_tenant_pool` into an isolated temporary verification database, runs `checkTenantRlsCompliance` across every tenant table, and drops the verification database.

## 5. Roles

| Role | Responsibility |
|---|---|
| Incident lead (Splitz SRE on call) | Runs the procedure, keeps the timeline |
| DBA | Database recovery and verification |
| Municipal ICT contact | Approves recovery affecting their tenant, coordinates users and network changes |
| Information officer (municipality) | Decides on breach notification |
