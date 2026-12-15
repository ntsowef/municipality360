# ADR-0020: Declarative JSON rules and workflows; no user-supplied code

- **Status:** Proposed · **Date:** 2026-12-12 · **Amends:** ADR-0005

## Context

ADR-0005 put municipality-specific behaviour into versioned configuration over parameterised rule templates. The brief adds a safe declarative JSON rule format (conditions, comparison and logical operators, severity, schedules, effective dates, applicability, versions, classifications, escalation) and configurable workflows. It forbids arbitrary JavaScript and unrestricted SQL entered by users.

## Decision

- **Two rule layers.**
  1. **Detection templates** (TypeScript, reviewed code, unit-tested) handle what needs joins across datasets, time series or spatial logic: for example "consecutive estimated readings", "missing downstream work order" or "duplicate within *m* metres and *t* hours". Each template declares a parameter schema (Zod → JSON Schema) and compiles to parameterised SQL.
  2. **Declarative conditions** (JSON) filter and classify template output, or express simple record-level rules. They use a closed grammar: `all`/`any`/`not`, comparison operators (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `between`, `isNull`, `matches` with a length-limited and timeout-guarded pattern), field references restricted to the dataset contract's allow-list, and typed literals. There is no function call, no property access outside the allow-list, and no code.
- Rule definitions are configuration items (ADR-0005): versioned, effective-dated, maker-checker approved, with a dry run before activation. Results record the rule version and its body hash.
- Conditions compile to **parameterised SQL** (for set-based evaluation) or to an **interpreter** (for single records). Both implementations must agree on a shared test corpus.
- **Workflows** are declarative state machines (states, transitions, guards, required fields, roles, SLA timers, approvals), validated on the backend. The default exception lifecycle is `Detected → Assigned → Under Investigation → Action Required → Resolved → Verified → Closed`, plus reassignment, reopening and false-positive closure. See [WORKFLOW_ENGINE](../WORKFLOW_ENGINE.md).
- Limits per rule: nesting depth ≤ 6, ≤ 50 conditions, ≤ 500 `in` values, regex ≤ 200 characters with a match-time budget.

## Consequences

- Municipalities tune rules safely without code changes or code-injection risk. The rule format is auditable and diffable.
- Anything the grammar cannot express needs a new template (a code change with review), which is deliberate.

## Alternatives considered

- *JSONLogic or json-rules-engine as-is:* their operator sets include features (for example arbitrary custom operators and path traversal) that must be restricted anyway. The grammar is small enough to own. An existing library may be wrapped if its operator set can be locked down.
- *Embedded scripting (JS sandboxes, Lua):* rejected by the brief and too risky.
