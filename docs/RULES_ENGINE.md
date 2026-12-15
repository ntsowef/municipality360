# M360 Connect — Declarative Business Rules Engine

**Phase:** Phase 3 — Sprint 4  
**Package:** `@m360/rules-engine` (`packages/rules-engine`)  
**Related ADRs:** ADR-0015 (Forced RLS Tenancy), ADR-0017 (Transactional Outbox & BullMQ), ADR-0020 (Declarative Rules — Closed Grammar, No User Code), ADR-0023 (M360 Connect)

---

## 1. Purpose & Governance Constraints

The M360 Connect Business Rules Engine evaluates operational assurance facts (reconciliation results, canonical service requests, work orders, connector health checks, and quarantined data quality records) using **versioned, municipality-scoped declarative JSON rules** to surface **indicators for review** (never automated adverse action).

Mandatory constraints enforced in code:

- **Closed Declarative Grammar (ADR-0020, Phase 3 §16):** Zero arbitrary JavaScript (`eval`, `new Function`), zero arbitrary SQL, and zero template execution. Every rule condition AST is strictly validated against Zod schemas before saving, simulating, or publishing.
- **Bounded Complexity & Prototype-Pollution Defence:** Maximum condition tree depth = `6`, maximum leaf predicates = `40`, maximum `IN`/`NOT_IN` list size = `100`. Field path segments block `__proto__`, `prototype`, and `constructor`.
- **Generic Parameterised Templates (AGENTS.md C1):** Zero municipality-specific branches in code. Thresholds, effective dates, department scoping, severity levels, and suppression windows live in versioned tenant records (`tenant.rule_version`).
- **Indicators for Review Only (AGENTS.md C3, C4):** Rule actions only create or update deduplicated Municipal360 exceptions and notifications — never mutate municipal source systems, disconnect services, or assert misconduct.

---

## 2. Declarative Rule Grammar

```json
{
  "code": "M360-R002",
  "name": "Missing Destination Work Order",
  "targetFactType": "reconciliation_result",
  "severity": "high",
  "priority": 20,
  "departmentScope": null,
  "suppressionWindowMinutes": 1440,
  "conditions": {
    "all": [
      { "field": "classification", "operator": "EQUALS", "value": "unmatched" },
      { "field": "destinationCount", "operator": "EQUALS", "value": 0 },
      { "field": "destinationSyncComplete", "operator": "EQUALS", "value": true }
    ]
  },
  "action": {
    "type": "create_exception",
    "category": "reconciliation_gap",
    "assignmentGroup": "SERVICE_ASSURANCE",
    "investigationDeadlineHours": 48,
    "requireIndependentVerification": true
  }
}
```

### Supported Logical Combinators & Leaf Operators

| Combinator / Operator | Semantics |
|---|---|
| `all` | Logical AND — every child node must evaluate true (short-circuiting). |
| `any` | Logical OR — at least one child node must evaluate true. |
| `not` | Logical negation of a single child condition group or predicate. |
| `EQUALS` / `NOT_EQUALS` | Strict equality (numeric values compared via exact `Decimal` when both parse as numbers; booleans/strings exact). |
| `GT` / `GTE` / `LT` / `LTE` | Exact `Decimal` numeric comparison (never floating-point drift). |
| `IN` / `NOT_IN` | Membership check against a bounded literal array (`≤ 100` items). |
| `EXISTS` / `NOT_EXISTS` | Checks whether a referenced field is present and non-null / non-empty string. |
| `CONTAINS` | Case-insensitive substring or array-element containment check. |
| `DATE_BEFORE` / `DATE_AFTER` | UTC ISO-8601 timestamp comparison. |
| `AGE_HOURS_GT` | Evaluates `(evaluationTime - fieldTimestamp) / 3_600_000 > thresholdHours` in UTC. |

---

## 3. Initial Rules Catalogue (`M360-R001` – `M360-R012`)

Seeded idempotently into demo tenants as active Version 1 rules (`is_synthetic = true` in demo tenants):

| Code | Name | Target Fact Type | Default Severity | Category |
|---|---|---|---|---|
| `M360-R001` | Duplicate Source / Work Order Transaction | `reconciliation_result` | `high` | `duplicate_transaction` |
| `M360-R002` | Missing Destination Work Order | `reconciliation_result` | `high` | `reconciliation_gap` |
| `M360-R003` | Stale Work Order | `reconciliation_result` | `medium` | `stale_transaction` |
| `M360-R004` | Conflicting Transaction Statuses | `reconciliation_result` | `high` | `status_conflict` |
| `M360-R005` | Mandatory Field Missing | `rejected_record` | `medium` | `data_quality` |
| `M360-R006` | Invalid External Reference | `rejected_record` | `medium` | `referential_integrity` |
| `M360-R007` | Integration Endpoint Unavailable | `connector_health` | `critical` | `integration_availability` |
| `M360-R008` | Delayed Data Synchronisation | `connector_health` | `high` | `synchronisation_delay` |
| `M360-R009` | SLA Deadline Breached | `service_request` | `high` | `sla_breach_indicator` |
| `M360-R010` | Missing Completion Evidence | `work_order` | `medium` | `evidence_gap` |
| `M360-R011` | Invalid Geographic Information | `rejected_record` | `low` | `geographic_validity` |
| `M360-R012` | Missing Integration Acknowledgement | `service_request` | `medium` | `acknowledgement_gap` |

---

## 4. Rule Lifecycle, Simulation & Suppression

1. **Draft & Validation:** `createBusinessRule` validates the AST via `businessRuleConfigSchema`, computes canonical SHA-256 `ruleConfigSha256`, and stores Version 1 in `tenant.rule_version`.
2. **Historical Simulation (Side-Effect Free):** `simulateBusinessRule` evaluates a candidate or active rule version against current tenant operational facts (`reconciliation_result`, `canonical_service_request`, `canonical_work_order`, `integration_health_check`, `rejected_record`), persisting immutable `tenant.rule_simulation` and `tenant.rule_simulation_result` rows **without creating any exceptions**.
3. **Publish & Deactivate:** `publishBusinessRule` activates a rule version with an explicit `effectiveFrom` timestamp and retires prior active versions of that rule; `deactivateBusinessRule` suspends evaluation cleanly while preserving full historical version lineage.
4. **Suppression & Deduplication:** Every triggered rule computes a deterministic SHA-256 exception fingerprint (`computeExceptionFingerprint`). Repeated evaluations of the same unresolved anomaly or occurrences within `suppressionWindowMinutes` increment `recurrence_count` and update `last_detected_at` rather than creating duplicate exceptions.

---

## 5. Observability & Queue Architecture

- **BullMQ Queue:** `QueueName.ConnectRulesEvaluation` (`connect-rules-evaluation`, concurrency 2), triggered automatically via `OutboxRelayService` on `DomainEvent.RECONCILIATION_COMPLETED` and `DomainEvent.RULES_EVALUATION_REQUESTED`.
- **OpenTelemetry & Prometheus:** Span `connect.rules.evaluate` plus low-cardinality metrics `m360_connect_rule_evaluations_total`, `m360_connect_rule_evaluation_duration_ms`, and `m360_connect_exceptions_total` (zero PII, zero unbounded labels).
