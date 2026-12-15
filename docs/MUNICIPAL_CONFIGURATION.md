# Municipal Configuration Specification

**Version:** 0.1 (Phase 0) · Related: [ADR-0005](adr/0005-configuration-engine.md), [DATABASE_DESIGN §5](DATABASE_DESIGN.md)

## 1. Principle

Everything that differs between municipalities is **data**, not code. Code provides generic capabilities (rule templates, workflow engine, indicator calculator, connector adapters). Each tenant's configuration decides which are used, with which parameters, from which date.

There are **no per-municipality branches, modules, or `if tenant == …` statements**. A pull request that introduces one is rejected (AGENTS.md C1).

## 2. Configuration model

Every configuration object is a `CONFIG_ITEM` (domain + key) with one or more `CONFIG_VERSION`s:

| Field | Meaning |
|---|---|
| `domain` | One of the domains in §3 |
| `key` | Stable identifier within the domain, e.g. `revenue.rule.prolonged_estimates.water` |
| `version` | Monotonic integer |
| `body` | JSON document validated against a JSON Schema (`schema_ref`, versioned in the repository under `packages/validation/schemas/`) |
| `effective_from` / `effective_to` | Business validity (date). Non-overlapping per item. |
| `status` | `draft` → `submitted` → `approved` → `retired` |
| `body_sha256` | Hash of the canonical JSON, stored on every result produced with it |
| Approval | Maker-checker: the approver must differ from the author. Approval is recorded in `CONFIG_APPROVAL` and the audit log. |

**Resolution:** `resolve(domain, key, as_of_date)` returns the approved version whose period contains `as_of_date`. Calculations for a past period use the configuration effective **for that period** (for example the tariff in force at the bill date), never "today's" version. Results store the `config_version_id` used.

**Packs:** a *configuration pack* is a versioned bundle (YAML in the repository or uploaded) that can seed a tenant: `baseline` (national defaults with sources), `metro-default`, and tenant-specific packs exported from the UI. Packs are imported as drafts and then approved; they are never auto-activated.

## 3. Configuration domains

| Domain | Purpose | Example keys |
|---|---|---|
| `profile` | Municipality profile: name, MDB demarcation code, category, province, financial year start month, time zone, languages, logo (tenant-supplied) | `profile.main` |
| `organisation` | Departments, directorates, municipal entities (e.g. a water utility entity), depots | `org.units` |
| `geography` | Regions, wards, service areas, DMAs, zones; source (MDB / municipal GIS) and refresh rules | `geo.wards.2021` |
| `modules` | Enabled modules and feature flags (within licence) | `modules.enabled` |
| `source_systems` | Inventory of source systems: category, vendor, owner, environment, data steward | `source.crm`, `source.billing` |
| `connectors` | Adapter type, schedule, mapping version, secret reference, quality thresholds | `connector.billing.monthly_extract` |
| `mappings` | Source-to-canonical field mappings and code translations (status codes, tariff codes, mSCOA items) | `mapping.fsm.status_codes` |
| `service_standards` | Service categories and their published standards | `standard.water.burst_main` |
| `sla_policies` | Response and resolution targets per category/priority, calendars, pause conditions | `sla.service_requests` |
| `calendars` | Working hours, public holidays (SA), municipal shutdowns | `calendar.default` |
| `indicators` | Indicator definitions (national, municipal, M360), baselines, targets per period | `indicator.nrw_pct` |
| `financial_classifications` | mSCOA segment versions in use, item/function mappings, local GL mappings | `mscoa.chart.v6.x` |
| `tariffs` | Approved tariff schedules by service, customer category, block steps, effective dates, council resolution reference | `tariff.water.domestic` |
| `rules` | Rule instances: template, parameters, scope, severity, exposure method | `revenue.rule.prolonged_estimates.water` |
| `workflows` | Exception workflow definitions: states, transitions, roles, SLA per state, verification requirement | `workflow.revenue_exception` |
| `retention` | Retention period and archive/destroy action per dataset class | `retention.bronze.billing` |
| `roles_scopes` | Custom roles (built on platform permissions), default scopes, segregation-of-duties constraints | `roles.custom` |
| `notifications` | Digest frequency, escalation recipients (by role, not by name) | `notify.escalation` |
| `reporting` | Report packs, periods, sign-off chain | `report.monthly_assurance` |

## 4. Examples

### 4.1 Rule instance: prolonged estimated readings (Revenue)

```yaml
domain: rules
key: revenue.rule.prolonged_estimates.water
effective_from: 2026-07-01
body:
  template: consecutive_reading_type          # generic template implemented in code
  template_version: 1
  params:
    service: water
    reading_types: [estimate]
    min_consecutive_periods: 3                 # e.g. a municipality's metering policy threshold
    exclude_customer_categories: [indigent_unmetered]
  scope:
    geo_areas: all
  severity_bands:
    - {min_periods: 3, severity: medium}
    - {min_periods: 6, severity: high}
  exposure:
    method: estimate_vs_trailing_actual_median # generic exposure calculator
    tariff_ref: tariff.water.domestic          # resolved as of each bill date
    label: "Estimated billing exposure (unverified)"
  policy_reference: "Municipal credit control and debt collection policy, s.X (to be supplied by municipality)"
```

### 4.2 SLA policy (Service)

```yaml
domain: sla_policies
key: sla.service_requests
effective_from: 2026-07-01
body:
  calendar: calendar.default
  clock_start: logged_at
  pause_states: [awaiting_customer, awaiting_access]
  targets:
    - {category: water.burst_main, priority: P1, acknowledge: PT2H, resolve: PT24H}
    - {category: electricity.outage_area, priority: P1, acknowledge: PT1H, resolve: PT12H}
    - {category: refuse.missed_collection, priority: P3, acknowledge: P1D, resolve: P3D}
  stale_after:
    no_status_change: P5D
  source_note: "Targets illustrative until the municipality's approved service standards are loaded."
```

### 4.3 Tariff schedule

```yaml
domain: tariffs
key: tariff.water.domestic
effective_from: 2026-07-01
effective_to: 2027-06-30
body:
  service: water
  customer_category: domestic
  unit: kl
  vat_inclusive: false
  council_resolution_ref: "to be supplied"
  blocks:
    - {from: 0, to: 6, rate: 0.00}
    - {from: 6, to: 15, rate: null}     # values loaded only from the approved, published tariff book
    - {from: 15, to: null, rate: null}
  fixed_charges: []
```

Tariff values are **never invented**. Demo tenants use clearly labelled synthetic tariffs (see [SYNTHETIC_DATA](SYNTHETIC_DATA.md)).

### 4.4 Workflow definition

```yaml
domain: workflows
key: workflow.assurance_exception
effective_from: 2026-07-01
body:
  states: [new, triaged, assigned, investigating, resolved, verifying, closed, rejected]
  transitions:
    - {from: new, to: triaged, roles: [analyst]}
    - {from: triaged, to: assigned, roles: [analyst, tenant_admin]}
    - {from: assigned, to: investigating, roles: [investigator]}
    - {from: investigating, to: resolved, roles: [investigator], require: [resolution_code, evidence]}
    - {from: resolved, to: verifying, roles: [verifier]}
    - {from: verifying, to: closed, roles: [verifier], require: [verification_note]}
    - {from: verifying, to: investigating, roles: [verifier]}
    - {from: triaged, to: rejected, roles: [analyst], require: [rejection_reason]}
  segregation_of_duties:
    - {not_same_user: [investigating->resolved, verifying->closed]}
  state_sla: {triaged: P2D, investigating: P10D, verifying: P5D}
  confirmed_recoverable_amount_editable_in: [verifying]
```

## 5. Validation and safety

- JSON Schema validation on save; semantic validation (references resolve, no overlapping periods, tariff blocks contiguous, SLA durations ISO 8601).
- **Dry run:** a rule or indicator version can be run against historical data in a sandbox before approval; the UI shows the difference in findings against the current version.
- **Impact preview:** changing an effective-dated item shows which periods and results would be recalculated. Recalculation of approved Governance results needs a separate approval.
- Configuration changes are audit events with full before/after bodies.
- Export/import of a tenant's configuration as a signed pack for dedicated or private-cloud deployments.

## 6. Defaults and provenance

Every default in the `baseline` pack states its provenance (`source_citation`) and whether it is **national prescribed**, **municipal policy**, or **M360 suggested**. M360-suggested defaults are labelled as such in the UI and are never presented as regulation.
