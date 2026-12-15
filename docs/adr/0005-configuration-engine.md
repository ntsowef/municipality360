# ADR-0005: Configuration engine with versions and effective dates

- **Status:** Proposed · **Date:** 2026-12-12
- **Amended by:** ADR-0020 (rule templates are TypeScript, compiled to parameterised SQL; simple conditions use a closed declarative JSON grammar).

## Context
Municipalities differ in tariffs, SLAs, rules, workflows, indicators and organisation. These change over time, and past results must be explainable with the configuration in force at the time. Hardcoding municipality rules or branching per municipality is forbidden.

## Decision
All municipality-specific behaviour is configuration: JSON documents validated by versioned JSON Schemas, stored as `ConfigItem`/`ConfigVersion` with non-overlapping effective periods and maker-checker approval. Code provides generic, parameterised templates. Results store the configuration version and body hash they used. Configuration packs allow seeding and transfer between deployments.

## Consequences
- One codebase for all municipalities; explainable historic results; safe change through dry runs.
- Requires disciplined schema design and good configuration UX; some flexibility is deliberately limited to what templates support.

## Alternatives considered
- *Per-municipality code modules or branches:* explicitly prohibited by the brief; unmaintainable.
- *General-purpose rules language (e.g. DSL or embedded scripting):* powerful but hard to validate, secure and audit; templates with parameters first, revisit later.
