# Synthetic Demonstration Datasets

**Version:** 0.1 (Phase 0) · Specifications: [data/synthetic/scenarios/](../data/synthetic/scenarios/) · Policy: [ADR-0012](adr/0012-synthetic-data-policy.md)

## 1. Purpose

Show each metro hypothesis scenario working end to end without any real municipal or personal data, and give the rules engine **ground truth** so detection accuracy can be measured (TEST_PLAN §4).

## 2. Policy

1. **Clearly labelled.** Every synthetic record has `is_synthetic = true` and `data_origin = 'synthetic'`. Synthetic tenants are named `demo-<metro>` (e.g. `demo-nma`), never the metro's real name alone. The UI shows a persistent banner: *"Synthetic demonstration data — not real municipal data."*
2. **No real people.** No names, ID numbers, phone numbers or e-mail addresses are generated at all; the canonical model does not need them (DATABASE_DESIGN §8).
3. **Real geography is allowed, real addresses are not.** Points are sampled at random inside public ward polygons (subject to D-09 licence check) or on a synthetic grid. No real erf numbers or street addresses.
4. **Plausible, not calibrated to a metro.** Distributions are generic and parameterised. They must not be presented as estimates of any metro's actual performance.
5. **Public data stays public data.** Where a scenario uses Municipal Finance API figures (e.g. BUF repairs and maintenance), those are shown as the real published figures, separately from synthetic operational data.
6. **Never in production tenants.** The seeding command refuses to run against a tenant not flagged `is_demo`.

## 3. Generator design (built in Phase 3, epic E13)

- TypeScript package `packages/synthetic` (Phase 3), run as a worker job and a CLI; deterministic: `seed` + scenario YAML → identical output (seeded PRNG and Faker.js with a fixed seed; no wall-clock or random sources). Large profiles stream output and load via `COPY`.
- Pipeline: **base population** (properties, accounts, meters, service points, assets, vehicles) → **normal behaviour** (readings, bills, payments, vends, requests, work orders, trips) → **anomaly injection** (per scenario, at configured rates) → **ground-truth labels** (`synthetic_label` table: subject, anomaly type, injected parameters) → **export** in *source-system shapes* (CSV/XLSX/JSON as a fictional CRM/FSM/billing system would emit) so the connectors and mappings are exercised too.
- Volume profiles: `small` (CI, ~10 k accounts), `medium` (demo, ~100 k), `large` (performance, metro-scale e.g. 1.5 M accounts / 100 M interval reads).
- Fictional source systems: `SynthCRM`, `SynthFSM`, `SynthBilling`, `SynthMDM`, `SynthTelematics`, `SynthAssetReg`. Their export formats are documented in the scenario files and deliberately include realistic defects (encoding issues, late files, duplicated rows) for the data quality engine.

## 4. Scenario summary

| Tenant | Hypothesis scenario | Key synthetic datasets | Injected anomalies (examples) | Modules shown |
|---|---|---|---|---|
| `demo-jhb` | Stale and duplicate work orders between CRM and field service | SynthCRM requests, SynthFSM work orders + status history, interface message log | Duplicate WOs (2 %), missing WOs (1.5 %), stale (3 %), status mismatch (2 %), missing acks (1 %), missing completion evidence (4 %) | Service, Connect |
| `demo-eku` | Prolonged estimated readings and billing exposure | Meters, readings (actual/estimate), bills, tariffs (synthetic) | Runs of ≥ 3 estimates (4 %), estimates far above/below later actual (1 %) | Revenue |
| `demo-tsh` | System availability, missing transactions, service recovery | Interface heartbeat log, transaction counts per interface, incident tickets | Outage windows, silent drops (counts fall without errors), delayed recovery | Connect |
| `demo-buf` | Critical infrastructure maintenance and capital project exceptions | Asset register, maintenance WOs, capital project milestones and spend; **real** public R&M and capital figures | Overdue maintenance on critical assets, projects with spend but no milestone progress, end-of-year spend spikes | Assets, Projects, Research |
| `demo-nma` | Water balance; physical vs. commercial losses | Bulk meters, DMA definitions, billed metered/unmetered consumption, leak repairs | Meter under-registration, unbilled authorised use, unauthorised connections, burst events | Water |
| `demo-cpt` | High-volume smart meter validation and reconciliation | AMI interval reads (15-min), MDM daily registers, billing determinants | Gaps, spikes, reverse flow, register/interval mismatch, clock drift, duplicate intervals | Revenue, Energy/Water |
| `demo-eth` | Water tanker operations, coverage, fleet utilisation | Tanker fleet, telematics trips, delivery logs, service points (communal tanks) | Deliveries logged without trip, idle vehicles, unserved points, route over-runs | Fleet, Water |
| `demo-man` | Unsupported estimated billing and incomplete revenue records | Accounts, readings, bills, payments | Estimated bills without estimate reason, accounts with service but no bill, unallocated payments | Revenue |

## 5. Ground truth and accuracy

Each scenario declares `expected_findings` per rule. Tests compute precision and recall per rule (target ≥ 0.95 each on injected anomalies, TEST_PLAN §4). Normal-behaviour noise is tuned so that rules must use their parameters correctly to reach the target.

## 6. Disclosure text for demonstrations

> "This demonstration uses synthetic data generated by Municipal360. It does not represent [metro]'s systems, customers or performance. Scenarios are research-based hypotheses for discussion. Figures labelled *National Treasury* are published public data, shown with their source and publication date."
