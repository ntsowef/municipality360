# ADR-0001: API-first modular monolith

- **Status:** Proposed · **Date:** 2026-12-12
- **Amended by:** ADR-0013. The decision stands (modular monolith, independently scaled process types, no Kubernetes yet). The implementation is NestJS/TypeScript, not Django. Read "Django/DRF codebase" as "NestJS codebase" and "import-linter" as "ESLint import boundaries".

## Context
Eleven products share most of their capabilities (tenancy, identity, configuration, ingestion, rules, exceptions, audit). The team is small, budgets are constrained, and some customers will run the platform in their own data centres with limited operations staff.

## Decision
Build one Django/DRF codebase organised as domain apps with enforced boundaries (`services`/`selectors`/events; import-linter contracts). Deploy it as several process types (api, queue-specific workers, scheduler, outbox relay) that scale independently. Run on VMs with Docker Compose under systemd; no Kubernetes until operational load justifies it.

## Consequences
- One deployable, one migration set, simple local development, cheap hosting.
- Independent scaling by queue and process type, not by service.
- Boundaries must be policed in code review and CI, or the monolith will tangle.
- A domain can later be extracted by moving its queue consumers to a separate deployable.

## Alternatives considered
- *Microservices:* high operational cost, distributed transactions, premature for current scale.
- *Kubernetes from day one:* adds a platform to operate and is a poor fit for municipal private-cloud skills.
