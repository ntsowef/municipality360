# ADR-0002: PostgreSQL + PostGIS as the primary data store

- **Status:** Proposed · **Date:** 2026-12-12

## Context
The platform needs transactional data, spatial data, analytical queries over tens to hundreds of millions of rows, and must run on-premises as well as in the cloud at low cost.

## Decision
Use PostgreSQL 17 with PostGIS 3.6 for Silver, Gold, configuration and audit; S3-compatible object storage for Bronze and files. Use partitioning, BRIN indexes and materialised views for analytical workloads. Add TimescaleDB only when telemetry modules are licensed (ADR-0007). No cloud data warehouse.

## Consequences
- One database technology to operate, back up and secure; portable to every deployment model.
- Analytical performance relies on good modelling and partitioning; very large interval data may need TimescaleDB or Parquet in object storage queried with DuckDB (ADR-0018).

## Alternatives considered
- *Cloud data warehouse (BigQuery, Snowflake, Redshift):* cost, lock-in, residency questions, unusable on-premises.
- *ClickHouse:* excellent for analytics, but a second database to run; revisit if Gold queries outgrow PostgreSQL.
