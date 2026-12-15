# SLA & Escalation Engine

**Version:** 1.0 (Phase 3 — Sprint 5) · **Package:** `packages/workflow-engine` (`@m360/workflow-engine`)  
Related: [WORKFLOW_ENGINE](WORKFLOW_ENGINE.md), [EXCEPTION_MANAGEMENT](EXCEPTION_MANAGEMENT.md), [EVENT_DRIVEN_ARCHITECTURE](EVENT_DRIVEN_ARCHITECTURE.md), [OBSERVABILITY](OBSERVABILITY.md), [AGENTS.md](../AGENTS.md)

---

## 1. Three Independent SLA Categories (Phase 3 §19)

Municipal360 models and tracks **three strictly independent SLA categories** so operational integration latency, internal exception investigation turnaround, and citizen service delivery indicators are never conflated:

| Category (`SlaCategory`) | Governed Entity | Purpose |
|---|---|---|
| `integration_processing` | `connector` / `sync_execution` | Tracks connector availability, data freshness, and Bronze-to-Silver ingestion turnaround after configurable synchronisation grace periods. |
| `exception_resolution` | `exception` / `workflow_instance` | Tracks acknowledgement (response) and verified resolution turnaround for operational exceptions raised by the Business Rules Engine. |
| `service_delivery` | `canonical_service_request` / `canonical_work_order` | Tracks municipal service request response and completion times strictly against municipality-configured targets (or explicitly labelled demonstration targets). |

> [!IMPORTANT]
> **No Invented Official Standards (`AGENTS.md` C9 & Phase 3 §19):** Municipal360 never fabricates official South African municipal service delivery standards. Every seeded default SLA policy carries `isDemonstrationTarget = true` (and `isSynthetic = true` in demo tenants) and is clearly labelled as a **Demonstration Target** in API responses and the Control Tower UI until replaced by a municipality's approved configuration.

---

## 2. Calendar & Business-Hour Clock Calculation

Every `SLAPolicyVersion` configures its clock calculation explicitly in `calendarConfigJson`:

- **Clock Modes (`SlaClockMode`):**
  - `calendar_hours`: Continuous 24×7 UTC/SAST wall-clock time (typical for `integration_processing` and P1 critical outage alerts).
  - `business_hours`: Counts elapsed minutes strictly inside configured local working days and working hours in `Africa/Johannesburg` (`luxon`), automatically excluding weekends, South African public holidays, and recorded pause intervals.
- **Working Days & Hours:** Configurable per policy (default: Monday–Friday `08:00`–`16:30` SAST, `510` working minutes/day).
- **South African Public Holidays (Public Holidays Act 36 of 1994):**
  - Deterministic built-in calendar generator (`getSouthAfricanPublicHolidays(year)`) computes all 12 statutory national public holidays (including Easter Good Friday & Family Day via the Gregorian Computus algorithm) and applies Section 2(1) Sunday-to-Monday observance rollovers automatically.
  - Municipalities may override or extend the holiday list via `customHolidays` in `calendarConfigJson` (e.g., gazetted election days or municipal closure notices) with zero code changes (`AGENTS.md` C1).
- **Pause Conditions:**
  - Approved pause states (e.g., `action_required`, `awaiting_external_info`) append `{ pausedAt, resumedAt, reason }` intervals to `SLAClock.pauseIntervalsJson`.
  - Paused minutes are excluded from elapsed SLA time and shift due dates forward deterministically when resumed.
- **Synchronisation Grace Periods:**
  - `syncGracePeriodMinutes` prevents premature breach flags while upstream municipal batch sync windows are still in flight.

---

## 3. SLA Lifecycle Events & Domain Publications

Each `SLAClock` records an append-only `SLAEvent` ledger (`clock_started`, `clock_paused`, `clock_resumed`, `approaching_threshold`, `response_breached`, `resolution_breached`, `clock_met`, `escalation_triggered`) and emits versioned transactional outbox events:

- `DomainEvent.SLA_APPROACHING` (`sla.approaching`) — emitted once when elapsed time crosses `warningThresholdPercent` (default `80%`) prior to breach.
- `DomainEvent.SLA_BREACHED` (`sla.breached`) — emitted once when response or resolution target elapses beyond grace period.
- Both notifications are idempotent: `approachingNotifiedAt` and `breachNotifiedAt` timestamps on `SLAClock` guarantee repeated SLA evaluation runs never emit duplicate alerts.

---

## 4. Escalation Policies & Outage-Flood Suppression (Phase 3 §20)

Escalations reuse the **Phase 1 Notification Infrastructure** (`NotificationRepository` + `OutboxRepository` topic `notification.dispatch` → `QueueName.Notifications` → `NotificationProcessor` → in-app & Mailpit/SMTP email; SMS and WhatsApp remain disabled unless separately authorised).

- **Multi-Level Escalation Ladders:** Each `EscalationPolicy` defines ordered levels (`1..5`) specifying trigger thresholds (`triggerAtPercent` or `minutesAfterBreach`), target role/assignment group, channels (`in_app`, `email`), and cooldown windows.
- **Deterministic Deduplication:** Every `Escalation` row carries a tenant-unique `dedupeKey = sha256(municipalityId|clockOrEntityId|escalationPolicyId|level)` (`@@unique([municipalityId, dedupeKey])`), guaranteeing zero duplicate escalations on worker replay.
- **Outage-Flood Suppression:** During a major municipal source system outage, many connectors/exceptions can breach simultaneously. When the number of matching escalation candidates sharing the same `outageGroupKey` inside `outageSuppressionWindowMinutes` (default `15` min) meets or exceeds `outageClusterThreshold` (default `5`), individual alerts are recorded with status `suppressed_outage_flood` and consolidated into a single aggregated outage notification—preventing inbox flooding while preserving full auditability.

---

## 5. Multi-Tenancy, Security & Observability

- All 7 SLA & Escalation tables (`sla_policy`, `sla_policy_version`, `sla_target`, `sla_clock`, `sla_event`, `escalation_policy`, `escalation`) enforce `municipality_id`, composite tenant-scoped FKs, CHECK constraints, and **ENABLE + FORCE ROW LEVEL SECURITY** (`77/77` total tenant tables verified by `db:check-rls`).
- Dedicated BullMQ queue `QueueName.ConnectSlaMonitoring` (`connect-sla-monitoring`) evaluates active clocks and escalations without blocking ingestion or reconciliation queues.
- Low-cardinality Prometheus metrics (`m360_connect_sla_evaluations_total`, `m360_connect_sla_breaches_total`, `m360_connect_escalations_total`) expose SLA health with zero PII or resident data.
