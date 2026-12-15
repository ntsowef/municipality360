# Workflow Engine

**Version:** 1.0 (Phase 3 — Sprint 5) · **Decision:** [ADR-0020](adr/0020-declarative-rules-and-workflows.md) · **Package:** `packages/workflow-engine` (`@m360/workflow-engine`)  
Related: [RULES_ENGINE](RULES_ENGINE.md), [EXCEPTION_MANAGEMENT](EXCEPTION_MANAGEMENT.md), [SLA_ENGINE](SLA_ENGINE.md), [MUNICIPAL_CONFIGURATION §4.4](MUNICIPAL_CONFIGURATION.md), [SRS §4.4](SRS.md)

---

## 1. Purpose and Architectural Principles

The Municipal360 Workflow Engine is a **lightweight, deterministic, versioned state-machine engine** purpose-built for operational exception investigation, corrective action tracking, and governance approvals (Phase 3 §18). It deliberately avoids general-purpose BPMN complexity and never executes arbitrary user-supplied scripts (ADR-0020).

Key invariants:
- **Municipality-configurable, zero municipality code (`AGENTS.md` C1):** Every municipality maintains its own tenant-scoped `WorkflowDefinition` and immutable `WorkflowVersion` rows in PostgreSQL protected by forced RLS.
- **Version pinning:** Every `WorkflowInstance` records the exact `workflowVersionId` active when it started. Publishing a new workflow version applies only to newly created instances and never silently alters in-flight transitions.
- **Backend authority:** Every state transition is validated on the backend via `@m360/workflow-engine` inside a single `TenantTx` transaction with optimistic concurrency (`expectedVersion`). Illegal transitions fail loudly with `CONFLICT` and list the currently permitted actions.
- **Separation of duties (SoD):** Transitions flagged `enforceSegregationOfDuties = true` reject actors present in `priorActors` (e.g., the actor who resolved an exception cannot verify/approve it).
- **Read-only toward municipal source systems (`AGENTS.md` C3/C4):** Workflows govern Municipal360 assurance records and corrective action tracking only; they never mutate external municipal ERP/CRM/billing records.

---

## 2. State-Machine Configuration Model

Each `WorkflowVersion` stores normalized `WorkflowState` and `WorkflowTransition` rows plus a canonical SHA-256 hash (`configSha256`) of its validated JSON contract:

- **Structural constraints (validated by Zod 4 in `workflowDefinitionConfigSchema`):**
  - Bounded complexity: max `30` states and max `100` transitions per workflow version.
  - Exactly one initial state (`isInitial = true`) and at least one terminal state (`isTerminal = true`).
  - Every transition's `fromStateCode` and `toStateCode` must reference declared states in the same version.
  - Every state may declare `slaPause = true` (e.g., `action_required` or `awaiting_municipal_response`) so linked SLA clocks automatically pause on entry and resume on exit.
  - Optional `timeoutHours` per non-terminal state for timeout escalation monitoring.

- **Closed guard library (no custom user code):**
  1. `requiredRoles` — Actor must hold at least one listed role (supports built-in roles, custom roles, and dynamic `'assignee'` when actor matches `instance.assignedTo`).
  2. `enforceSegregationOfDuties` — Actor must not appear in `instance.priorActors` (and, when approving, `approvedBy` must differ from `actorSubject`).
  3. `requiresEvidence` — Transition must supply at least one non-empty evidence reference (`evidenceRefs.length >= 1`).
  4. `requiresApproval` — Transition must carry explicit approval confirmation (`approvalConfirmed = true` with an independent `approvedBy` subject).
  5. `requiredFields` — Declared payload fields (e.g., `note`, `correctiveAction`, `resolutionReason`) must be present and non-blank.

---

## 3. Baseline Municipal Workflow Templates

Two synthetic/demonstration baseline templates are seeded per demo tenant (`is_synthetic = true`) and serve as starting points for municipal configuration:

### 3.1 `exception-default` (Operational Exception Lifecycle)

```mermaid
stateDiagram-v2
  [*] --> detected
  detected --> assigned: assign
  assigned --> assigned: reassign
  assigned --> under_investigation: start_investigation
  under_investigation --> action_required: request_action
  action_required --> under_investigation: resume_investigation
  under_investigation --> resolved: resolve
  action_required --> resolved: resolve
  resolved --> verified: verify_resolution
  resolved --> under_investigation: reject_resolution
  verified --> closed: close
  detected --> false_positive: mark_false_positive
  under_investigation --> false_positive: mark_false_positive
  closed --> reopened: reopen
  reopened --> under_investigation: start_investigation
```

- `action_required` sets `slaPause = true` (pauses the investigation SLA clock while waiting for external municipal departmental response, when permitted by the municipality's SLA policy).
- `resolve` requires `resolutionReason`, `correctiveAction`, and at least one evidence reference when configured.
- `verify_resolution` sets `enforceSegregationOfDuties = true` and `requiresApproval = true`.

### 3.2 `corrective-action-default` (Corrective Action Governance)

`draft → submitted → approved → in_progress → evidence_submitted → verified → completed` (plus `returned` for rework and `cancelled` with approval).

---

## 4. Transactional Execution Semantics

`WorkflowService.executeTransition(instanceId, actionCode, input, expectedVersion)` runs inside one tenant-scoped transaction (`withTenant`):

1. Load `WorkflowInstance` and its pinned `WorkflowVersion` (`states` + `transitions`).
2. Verify optimistic concurrency (`instance.version === expectedVersion`, else `CONFLICT`).
3. Evaluate `evaluateWorkflowTransition(...)` from `@m360/workflow-engine`; reject with `CONFLICT` or `FORBIDDEN` (for role/SoD violations) on any guard failure.
4. Update `WorkflowInstance` (`currentStateCode`, `status`, `assignedTo`, `priorActors`, `version + 1`, `completedAt` if terminal).
5. Append immutable `WorkflowExecutionHistory` entry (`fromStateCode`, `toStateCode`, `actionCode`, `actorSubject`, `actorRoles`, `approvedBy`, `evidenceRefs`, `note`).
6. Automatically pause or resume any linked `SLAClock` when transitioning into or out of a state with `slaPause = true`.
7. Append SHA-256 chained `AuditEvent` and publish `DomainEvent.WORKFLOW_TRANSITIONED` to `tenant.outbox_event`.

---

## 5. Multi-Tenancy, Security & Observability

- All 6 workflow tables (`workflow_definition`, `workflow_version`, `workflow_state`, `workflow_transition`, `workflow_instance`, `workflow_execution_history`) carry `municipality_id`, composite tenant-scoped foreign keys, and **ENABLE + FORCE ROW LEVEL SECURITY**.
- Every GraphQL query/mutation enforces `@RequireTenant()`, `@RequireModule('connect')`, `@RequireFeature('connect.connector_health')`, and CASL `@CheckPolicies(...)`.
- Prometheus counter `m360_connect_workflow_transitions_total{entity_type, action_code, outcome}` tracks transition volume without PII or high-cardinality IDs.
