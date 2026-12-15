# ADR-0022: Phase 2 M360 Research Data Source Registry, SSRF Controls, Partitioned Silver Storage & Streaming Ingestion

**Status:** Accepted (Phase 2 Sprint 1)  
**Date:** 2026-12-13  
**Deciders:** Municipal360 Architecture & Engineering  
**Related:** [ADR-0013](0013-typescript-platform-baseline.md), [ADR-0016](0016-prisma-and-raw-sql-boundaries.md), [ADR-0018](0018-data-processing-streams-and-sql.md), [DATA_SOURCE_REGISTRY](../DATA_SOURCE_REGISTRY.md), [TREASURY_INTEGRATION](../TREASURY_INTEGRATION.md)

---

## Context

Phase 2 introduces **M360 Research** starting with the National Treasury Municipal Finance API and expanding across additional public South African municipal intelligence sources (procurement, audit, demographics, demarcation, documents, and internal opportunities). We needed to resolve four concrete architectural decisions before scaling beyond Sprint 1:

1. **Outbound SSRF & Secret Safety:** Configurable external data sources introduce SSRF and credential-leakage risks if arbitrary URLs or inline tokens are stored or fetched by background workers.
2. **Partitioned Financial Fact Table with Zero Prisma 7 Drift:** `reference.mfa_fact` already holds ~1 million rows for just 8 metros × 3 years and will grow to tens of millions across 257 municipalities. Declarative PostgreSQL list partitioning is required, yet Prisma 7's `migrate diff --exit-code` flags unmanaged child partition tables if placed in a Prisma-managed schema.
3. **Dual Transport Ingestion (Paginated JSON + Bulk CSV):** National Treasury supports both paginated JSON (`/facts?pagesize=10000`) and streaming filtered CSV (`/facts?format=csv`). We must ingest both within bounded worker RSS memory without row-by-row ORM inserts.
4. **XLSX Export Library Supply-Chain Security:** The Phase 2 brief mentions `ExcelJS`, but `exceljs@4.4.0` pulls legacy transitive dependencies (`unzipper`, `tmp`, `archiver@5`) that trigger high-severity vulnerability alerts and fail our blocking `pnpm audit --prod --audit-level high` CI gate.

---

## Decision

1. **Registry-Enforced SSRF Allowlist & Secret References:**
   - Added `reference.data_source`, `reference.dataset`, `reference.dataset_version`, `reference.ingestion_job`, and `reference.rejected_record`.
   - Every `DataSource` requires a non-empty `allowed_hosts TEXT[]` (DB CHECK constraint) and rejects raw credentials in `secret_ref` (`data_source_secret_ref_no_inline_creds_chk`).
   - Shared `validateApprovedDataSourceUrl` in `@m360/shared-types` enforces HTTPS-only, blocks private/loopback/metadata IP ranges and internal TLDs, and verifies host membership in `allowedHosts` at both registration time (`DataSourceRepository`) and outbound fetch time (`MunicipalFinanceApiClient`).
   - POPIA-excluded cubes (`officials`) are persisted with `is_blocked = true` and hard-rejected in client, worker, and API layers.
2. **Declarative List Partitioning in Separate `reference_part` Schema:**
   - `reference.mfa_fact` is declaratively partitioned `PARTITION BY LIST ("cube")` with PK `(cube, id)`.
   - All 10 cube child partitions live in a dedicated PostgreSQL schema `reference_part` (outside Prisma's `schemas = ["control", "reference"]`), keeping native PostgreSQL partition pruning while maintaining **zero Prisma migration drift** (`prisma migrate diff --exit-code`).
3. **Node Streams + `csv-parse@7.0.3` + PostgreSQL `COPY FROM STDIN` (`pg-copy-streams@7.0.0`):**
   - Installed `csv-parse@7.0.3` (zero runtime dependencies, release age > 3 days, 0 audit findings) to stream `/facts?format=csv` responses in bounded 2 500-row chunks into immutable Bronze S3 gzip archives and then stream into a `TEMP` staging table via `COPY FROM STDIN` in 5 000-row chunks (`MfaCopyLoader`).
   - Verified 100 000 rows loaded in 6.59 s with minimal RSS growth, and 993 084 live National Treasury rows loaded cleanly with R0.00 reconciliation variance across all 8 metros.
   - Apache Arrow and DuckDB remain deferred per ADR-0018 until measured benchmarks justify them.
4. **Use `write-excel-file@4.1.10` Instead of `exceljs@4.4.0` for XLSX Generation:**
   - Adopted `write-excel-file@4.1.10` (`write-excel-file/node`, dual ESM/CJS, multi-sheet buffers, 0 high/critical audit vulnerabilities) to keep `pnpm audit --prod --audit-level high` strictly green. Revisit only if a future `exceljs` release resolves its vulnerable transitive dependency tree.

---

## Consequences

- **Positive:** Zero SSRF exposure on configurable data sources; zero Prisma drift with true PostgreSQL list partitioning; cross-transport idempotency between `paginated_json` and `bulk_csv`; clean supply-chain audit (0 high/critical prod vulnerabilities, 0 new `allowBuilds`).
- **Trade-off:** Any new cube added to `reference.mfa_fact` requires adding a corresponding child partition in `reference_part` via a controlled SQL migration (with a default partition catching unexpected cubes safely if desired).
- **Deviation noted:** `write-excel-file@4.1.10` is used in place of `exceljs@4.4.0` strictly to uphold the non-negotiable zero-high-CVE production audit policy.
