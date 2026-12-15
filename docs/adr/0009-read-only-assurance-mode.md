# ADR-0009: Read-only assurance mode; no automated adverse action

- **Status:** Proposed · **Date:** 2026-12-12

## Context
Errors in automated actions against customers (account changes, disconnections, accusations) cause real harm and legal exposure. Initial deployments must earn trust.

## Decision
- Connectors are read-only. No write-back adapters exist in initial deployments.
- Findings are "indicators for review". The platform never amends accounts, disconnects services, contacts customers, or labels customers as committing misconduct.
- Financial effects are stored as `estimated_exposure` separately from `confirmed_recoverable_amount`, which can only be set by a verifier in the workflow.
- The platform never controls infrastructure.

## Consequences
- Lower risk and faster approval by municipal ICT and legal.
- Value depends on municipal staff acting on exceptions; the workflow and reporting must make that easy.
- Any future write-back needs a new ADR, written authorisation and a disabled-by-default feature flag.
