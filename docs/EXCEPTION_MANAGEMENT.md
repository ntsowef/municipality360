# M360 Connect — Exception Management & Investigation Workspace

**Phase:** Phase 3 — Sprint 4  
**Related Specs:** [RULES_ENGINE.md](RULES_ENGINE.md), [RECONCILIATION_ENGINE.md](RECONCILIATION_ENGINE.md)  
**Related Constraints:** AGENTS.md C2 (Tenant Isolation), C3 (Read-Only Municipal Systems), C4 (No Automated Adverse Action), C5 (Exposure ≠ Recovery)

---

## 1. Purpose & Governance Model

The Exception Management module captures, deduplicates, assigns, investigates, resolves, and independently verifies operational assurance indicators raised by the Business Rules Engine. Every exception preserves complete end-to-end lineage to the triggering rule version, reconciliation result, canonical entity, and source system references.

- **Zero Source-System Mutation (AGENTS.md C3, C4):** Resolving, verifying, or closing an exception records corrective actions and evidence strictly inside Municipal360. Source ERP, CRM, FSM, and billing records are never modified automatically.
- **Separation of Duties (SoD):** When `require_independent_verification = true`, the user executing `verifyException` MUST NOT be the same principal who executed `resolveException`. Enforced in both `ExceptionManagementService` AND PostgreSQL CHECK constraint `exception_resolution_sod_chk`.

---

## 2. Exception Lifecycle State Machine

All transitions are validated on the backend (`ALLOWED_EXCEPTION_TRANSITIONS`) and recorded as immutable rows in `tenant.exception_status_history` plus `tenant.audit_event`:

```
detected ──► assigned ──► under_investigation ──► action_required ──► resolved ──► verified ──► closed
   │            │                 │                      │               │            ▲
   │            │                 ├──────────────────────┼───────────────┘            │
   │            │                 │                      │                            │
   │            └─────────────────┴──────────────────────┴──► false_positive          │
   │                                                          dismissed               │
   └─────────────────────────────────────────────────────────► closed (via verified)  │
                                                                 │                    │
                                                                 └──► reopened ───────┘
```

### Valid State Transitions

| Current Status | Permitted Next Statuses |
|---|---|
| `detected` | `assigned`, `under_investigation`, `false_positive`, `dismissed` |
| `assigned` | `under_investigation`, `action_required`, `resolved`, `false_positive`, `dismissed` |
| `under_investigation` | `assigned`, `action_required`, `resolved`, `false_positive`, `dismissed` |
| `action_required` | `under_investigation`, `resolved`, `false_positive`, `dismissed` |
| `resolved` | `verified`, `closed` (only when independent verification is not required), `reopened`, `false_positive` |
| `verified` | `closed`, `reopened` |
| `closed` | `reopened` |
| `reopened` | `assigned`, `under_investigation`, `action_required`, `resolved`, `false_positive`, `dismissed` |
| `false_positive` | `reopened` |
| `dismissed` | `reopened` |

---

## 3. Deterministic Fingerprinting & Zero-Duplicate Replay Guarantee

Phase 3 §17 & §31 mandate **zero duplicate exceptions during tested replay**:

1. **Deterministic Fingerprint:** `SHA-256(municipalityId | ruleCode | sourceEntityType | entityExternalRef | category)` (canonical lowercase hex).
2. **Database Partial Unique Index:**
   ```sql
   CREATE UNIQUE INDEX exception_open_fingerprint_uq
     ON tenant.exception (municipality_id, fingerprint_sha256)
     WHERE status NOT IN ('closed', 'false_positive', 'dismissed');
   ```
3. **Recurrence & Suppression Handling:**
   - If an unresolved exception already exists for `(municipality_id, fingerprint_sha256)`, re-evaluation increments `recurrence_count` and updates `last_detected_at` — **zero duplicate rows created**.
   - If the most recent closed/dismissed exception for that fingerprint closed within the rule's `suppressionWindowMinutes`, recurrence is suppressed cleanly and counted as `suppressed` in `tenant.rule_execution`.

---

## 4. Database Architecture (11 New Forced-RLS Tenant Tables → 64/64)

All 11 Sprint 4 tables live in schema `tenant`, carry `municipality_id UUID NOT NULL`, enforce composite `(municipality_id, id)` tenant-scoped foreign keys, and enforce PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY`:

| Domain | Tables |
|---|---|
| Business Rules | `business_rule`, `rule_version`, `rule_execution`, `rule_simulation`, `rule_simulation_result` |
| Exception Management | `exception`, `exception_assignment`, `exception_comment`, `exception_resolution`, `exception_evidence`, `exception_status_history` |

---

## 5. Domain Events Published via Transactional Outbox

- `rule.triggered` — emitted when a rule fires on an operational fact.
- `exception.detected` — emitted on net-new exception creation (not on suppressed duplicates).
- `exception.assigned` — emitted on manual or automatic assignment / reassignment.
- `exception.resolved` — emitted when corrective action and resolution reason are recorded.
- `exception.verified` — emitted when an independent verifier approves or rejects a resolution.
