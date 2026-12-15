# Municipal360 — Reconciliation Engine Specification (Phase 3 Sprint 3)

**Status:** Implemented (Phase 3 — Sprint 3) · **Package:** `packages/reconciliation` (`@m360/reconciliation`) · **Persistence:** `packages/database` (`ReconciliationRepository`, 7 forced-RLS tables) · **Worker Queue:** `connect-reconciliation` · **Related:** [PHASE_3_IMPLEMENTATION_PLAN.md](PHASE_3_IMPLEMENTATION_PLAN.md), [CANONICAL_DATA_MODEL.md](CANONICAL_DATA_MODEL.md), [DATA_QUALITY_ENGINE.md](DATA_QUALITY_ENGINE.md), [ADR-0023](adr/0023-phase3-connect-architecture-and-sdk.md)

---

## 1. Purpose and Governance Guarantees

The M360 Connect **Reconciliation Engine** compares validated Silver canonical operational records across independent municipal information systems (for example, Citizen CRM Service Requests ↔ Field Service Management Work Orders, Billing Accounts ↔ Meter Readings, or Assets ↔ Work Orders) to surface missing, duplicate, stale, mismatched, or delayed transactions as **indicators for review** (`AGENTS.md` C4).

Non-negotiable operational safeguards:

1. **No premature missing-transaction flags:** A source record is **never** classified as `unmatched` before the configured `syncGracePeriodMinutes` has elapsed **and** destination synchronisation completeness is verified (`requireDestCompleteness`). Records still inside the grace period classify as `pending_synchronisation`; runs executed while destination synchronisation is incomplete classify unresolved records as `insufficient_data`.
2. **Legitimate 1:N work orders are preserved:** When `cardinality = one_to_many` (or `many_to_many`), multiple work orders linked to a single service request are classified as `matched` whenever their configured discriminator fields (such as `workCategory` / trade) differ (e.g., `ISOLATION_VALVE` + `MAIN_EXCAVATION`), and classified as `potential_duplicate` only when redundant work orders duplicate the same trade/scope.
3. **Repeat citizen complaints are never auto-merged:** Multiple service requests describing the same geographic incident within the repeat-complaint spatial/temporal window produce non-destructive `MatchCandidate` records (`candidateType = repeat_complaint`) for authorised review.
4. **Fuzzy matching never auto-merges:** Geographic proximity, timestamp-window, or composite fuzzy matches always generate `MatchCandidate` rows with calibrated confidence scores (`0.0000–1.0000`) and match evidence for explicit human approval (`reviewMatchCandidate`), preserving full audit trails.
5. **Read-only assurance (`AGENTS.md` C3, C4):** Reconciliation never modifies external municipal systems or automatically alters source accounts; it records versioned Gold reconciliation outcomes inside the tenant's forced-RLS PostgreSQL schema.
6. **Exact monetary arithmetic (`AGENTS.md` §4):** Amount reconciliation strictly uses `decimal.js` (`Decimal(18,2)`), never IEEE-754 floating-point numbers.
7. **Zero municipality-specific code (`AGENTS.md` C1):** All matching rules, tolerances, status equivalence maps, grace periods, and schedules are tenant-scoped configuration records (`ReconciliationDefinition` + versioned `MatchingRuleVersion`).

---

## 2. Supported Cardinalities & Matching Strategies

### Cardinalities (`ReconciliationCardinality`)

| Mode | Municipal Operational Use Case |
|---|---|
| `one_to_one` | Strict single-record pairing (e.g., payment receipt ↔ ledger posting); extra destination matches flagged `potential_duplicate` |
| `one_to_many` | One Service Request dispatched as multiple legitimate trade Work Orders (e.g., valve isolation + excavation + reinstatement) |
| `many_to_one` | Multiple citizen complaints / service requests linked to a single consolidated incident work order |
| `many_to_many` | Complex area outages linking multiple tickets across multiple sub-station and line crews |

### Matching Strategies (`MatchingStrategy`)

| Strategy | Mechanism |
|---|---|
| `exact_id` | Case-normalised exact reference join (including array foreign keys such as `WorkOrder.relatedServiceRequestRefs`) |
| `composite_key` | Multi-field deterministic composite key join (`compositeKeyFields`, e.g., `["ward", "serviceCategory", "assetRef"]`) |
| `timestamp_window` | Temporal proximity matching within `timestampWindowMinutes` |
| `status_comparison` | Configurable source-to-destination status equivalence matrix (`statusEquivalenceMap`) detecting conflicting lifecycle states |
| `amount_tolerance` | Exact `decimal.js` comparison (`|sourceAmount - destAmount| <= amountTolerance`) |
| `geographic_proximity` | Haversine distance (`<= geoRadiusMeters`) + category/window generating review-only `MatchCandidate` records |
| `aggregate` | Group-level count and monetary sum reconciliation (`aggregateGroupByFields`, `aggregateTolerancePct`) |

---

## 3. Result Classifications (All 11 States)

| Classification | Semantics |
|---|---|
| `matched` | Verified link within cardinality, status, timeliness, and amount tolerances |
| `partially_matched` | Linked record where a subset of 1:N / M:N partners or non-critical attributes diverge |
| `unmatched` | Missing destination record confirmed after grace period elapsed and destination sync complete |
| `pending_synchronisation` | No destination match yet, but record is still within `syncGracePeriodMinutes` |
| `potential_duplicate` | Redundant destination record matching the same key + discriminator tuple (candidate emitted for review) |
| `confirmed_duplicate` | Authorised reviewer confirmed duplicate via `reviewMatchCandidate` |
| `status_mismatch` | Linked records hold conflicting lifecycle statuses (e.g., FSM `completed` while CRM remains `open`) |
| `stale_transaction` | Open / in-progress record untouched beyond `staleThresholdHours` |
| `amount_mismatch` | Exact `Decimal` variance exceeds `amountTolerance` |
| `insufficient_data` | Destination synchronisation incomplete or required matching attributes missing |
| `manual_review_required` | Unmatched record has fuzzy/geographic candidate(s) awaiting authorised human review |

---

## 4. Database Schema (7 Forced-RLS Tenant Tables)

All 7 tables live in `tenant.*`, carry `municipality_id`, composite tenant-scoped foreign keys, explicit indexes, CHECK constraints, and forced PostgreSQL RLS (bringing total forced-RLS tenant tables from 46 to **53**):

1. `tenant.reconciliation_definition` — Source/destination systems, domain, entity pair, cardinality, strategy, reconciliation window, grace period, completeness requirement, schedule, and exception policy.
2. `tenant.matching_rule` — Named matching rule attached to a definition with active version pointer.
3. `tenant.matching_rule_version` — Immutable versioned JSON config (`config_sha256` SHA-256 checksum) pinned onto every `ReconciliationRun` and `ReconciliationResult`.
4. `tenant.reconciliation_run` — Execution ledger capturing window bounds, destination sync completeness, counts across all 11 classifications, `match_rate_pct` (`Decimal(5,2)`), `duration_ms`, and aggregate rollups.
5. `tenant.reconciliation_result` — Per-record Gold reconciliation outcome referencing `matching_rule_version_id`, source/destination canonical IDs, confidence score, and discrepancy summary.
6. `tenant.match_candidate` — Review queue for fuzzy matches, potential duplicates, and repeat complaints (`pending_review` → `approved_match` / `rejected_match` / `confirmed_duplicate` / `linked_repeat_incident`).
7. `tenant.reconciliation_evidence` — Structured audit evidence attached to reconciliation runs and results.

---

## 5. Large-Batch Performance Architecture (Set-Based PostgreSQL SQL)

To meet the Phase 3 §31 engineering target (**100 000 records reconciled within 10 minutes** without N+1 Prisma overhead):

- `ReconciliationRepository` loads windowed Silver slices in bulk using indexed set-based PostgreSQL queries and optional transaction-local temporary staging tables (`CREATE TEMP TABLE ... ON COMMIT DROP` with hash/B-tree indexes on `(match_key)`), avoiding per-record ORM lookups.
- The pure-TypeScript `@m360/reconciliation` engine uses $O(N + M)$ hash maps and $0.005^\circ$ spatial grid buckets (~550 m cells) so geographic candidate discovery avoids $O(N \times M)$ quadratic scans.
- `ReconciliationResult`, `MatchCandidate`, and `ReconciliationEvidence` rows are written in bounded chunks (`createMany`, chunk size 2 000) inside a single forced-RLS `TenantTx`.

---

## 6. Precision, Recall & Observability

- `@m360/reconciliation` exports `evaluateReconciliationAccuracy(results, groundTruth)` to measure True Positives, False Positives, False Negatives, **Precision**, **Recall**, **F1**, and **False-Positive Rate** against labelled synthetic ground-truth datasets (`generateSyntheticMunicipalDataset`, target ≥ 95% precision & ≥ 95% recall).
- Worker execution emits OpenTelemetry spans (`connect.run_reconciliation`), low-cardinality Prometheus metrics (`m360_connect_reconciliation_runs_total`, `m360_connect_reconciliation_duration_ms`, `m360_connect_reconciliation_outcomes_total`), and versioned transactional outbox events (`reconciliation.started`, `reconciliation.completed`).
