# ADR-0004: Bronze/Silver/Gold data layers

- **Status:** Proposed · **Date:** 2026-12-12

## Context
Audit evidence needs the original data. Rules need clean canonical data. Reports need stable derived data. All must be traceable.

## Decision
- **Bronze:** raw payloads, immutable, in object storage with manifests (hash, size, count) in the tenant DB.
- **Silver:** canonical, validated, typed tables in PostgreSQL with `lineage_batch_id` and `source_record_ref`; rejected rows go to quarantine.
- **Gold:** findings, reconciliations, indicators and report marts that reference rule/calculation versions and their Silver inputs.

## Consequences
- Any figure can be traced to its source file and rule version; reprocessing is possible from Bronze.
- Storage duplication (raw + canonical), controlled by retention policies.

## Alternatives considered
- *Direct load to canonical tables:* loses evidence and reprocessing ability.
- *Lakehouse (Delta/Iceberg + Spark):* operationally heavy for the volumes and team size.
