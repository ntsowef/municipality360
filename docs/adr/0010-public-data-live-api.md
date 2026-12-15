# ADR-0010: Public municipal finance data via the live API

- **Status:** Proposed · **Date:** 2026-12-12

## Context
National Treasury publishes municipal finance data through an open API and bulk files. On 2026-12-12 the bulk index showed files mostly dated 2023-09, while the v2 cube models were updated 2026-12-08. The API caps pages at 10 000 rows and has no documented rate limit.

## Decision
Use the live API (`/model` for change detection, `/facts` for extraction) as the primary source, with polite concurrency and back-off. Store every page in Bronze. Use bulk files only for v1 historic backfill or as a fallback. Exclude the `officials` cube (personal data). Apply the mandatory rules in MUNICIPAL_FINANCE_API §6 (line items vs subtotals, non-aggregatable dimensions, value precedence, supersession).

## Consequences
- Current data and full lineage; nightly backfills fit within politeness limits.
- Dependence on API availability, mitigated by Bronze retention and drift detection.
