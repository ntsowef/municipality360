# ADR-0012: Synthetic demonstration data policy

- **Status:** Proposed · **Date:** 2026-12-12

## Context
The eight metro scenarios must be demonstrated before any municipal data is available, without misrepresenting any municipality or exposing personal information.

## Decision
Demonstrations use deterministic, seeded synthetic data generated from versioned scenario specifications (`data/synthetic/scenarios/`). Records carry `is_synthetic`; tenants are named `demo-<metro>`; the UI always shows a synthetic-data banner; no personal attributes are generated; real public data (Municipal Finance API) is shown separately and attributed. Seeding is refused for non-demo tenants. Scenarios are labelled as research-based hypotheses.

## Consequences
- Safe, repeatable demos and measurable rule accuracy (ground-truth labels).
- Synthetic distributions must not be presented as estimates of real performance; this requires care in demo scripts and sales material.
