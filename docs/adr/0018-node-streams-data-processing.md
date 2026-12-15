# ADR-0018: Data processing in Node.js streams and SQL; DuckDB and Arrow only on evidence

- **Status:** Proposed · **Date:** 2026-12-12 · **Supersedes:** ADR-0007

## Context

ADR-0007 chose Polars (Python). The brief requires TypeScript analytical workers: Node.js streams and worker threads, Apache Arrow, PostgreSQL analytical queries, and DuckDB only "when justified". The engineering targets are 100 000 records per import batch, 1 000 000 canonical records and bounded-memory imports. Payloads range from National Treasury JSON pages to multi-gigabyte meter exports.

## Decision

- **Parsing and validation** stream through Node.js streams with back-pressure: `csv-parse` (CSV), ExcelJS streaming reader (XLSX), a streaming JSON parser for large arrays, and a hardened XML parser with entity expansion disabled. Records are validated against the dataset contract with Zod in chunks (default 5 000 rows).
- **Loading** writes validated chunks to PostgreSQL staging tables with `COPY` (ADR-0016), then a set-based merge into Silver. Memory use is bounded by chunk size, not file size.
- **Transformations and rules** run as **SQL in PostgreSQL** where they are set-based (joins, aggregates, window functions, PostGIS), orchestrated by TypeScript workers. TypeScript computes only what SQL cannot express well (for example fuzzy matching inside candidate blocks).
- **CPU-bound steps** (hashing, fuzzy matching, geometry simplification with Turf.js) run in `worker_threads` pools sized to the container's CPU limit.
- **Money and quantities** use `decimal.js` in TypeScript and `NUMERIC` in SQL. Never binary floats.
- **Dates** use Luxon with explicit zones (source zone in, UTC stored).
- **DuckDB (`@duckdb/node-api`) and Apache Arrow** are introduced only when a benchmark on representative synthetic volumes shows PostgreSQL missing a target. Candidates are Parquet archives of Bronze, or CPT-scale interval data. Introduction needs a benchmark report and an ADR.
- Deferred until a licensed module needs them, each with its own ADR: TimescaleDB (telemetry), an MQTT broker (IoT gateways), dbt-style model tooling.

## Consequences

- One language and runtime. Throughput depends on good SQL and `COPY`, which PostgreSQL does well.
- Node is single-threaded per process, so worker threads and horizontal worker scaling carry CPU-heavy work.
- Performance targets in [TEST_PLAN §6](../TEST_PLAN.md) must be measured with k6 and the synthetic generator before any capacity claim (brief §27).
