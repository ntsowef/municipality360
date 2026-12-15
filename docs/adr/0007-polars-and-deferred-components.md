# ADR-0007: Polars for transformations; defer specialised components

- **Status:** Superseded by ADR-0018 (Node.js streams and SQL; DuckDB and Arrow only on benchmark evidence). · **Date:** 2026-12-12

## Context
Transformations range from thousands of public-finance rows to tens of millions of meter readings. Specialised components each add operating cost.

## Decision
- Use **Polars** (lazy API, streaming where possible) in workers for Bronze→Silver and rule evaluation; load with PostgreSQL `COPY`. Use Pandas only where a library requires it.
- **Defer** until a licensed module justifies them: TimescaleDB (telemetry in Water/Energy), MQTT broker (IoT), dbt (when Gold models exceed what migrations manage well), React Native (field verification app).
- Each deferred component requires its own ADR when introduced.

## Consequences
- Fast, memory-efficient transformations with a small footprint.
- Team needs Polars skills; some ecosystem tools expect Pandas.
