# M360 Service — Service Delivery Indicators & Methodology (Phase 4B)

**Version:** 1.0 (Phase 4B — Complete: Sprints 4–6)  
**Owner:** Splitz Smart Solutions  
**Related:** [M360_SERVICE_PRD](M360_SERVICE_PRD.md), [SERVICE_DELIVERY_MODEL](SERVICE_DELIVERY_MODEL.md), [SLA_ENGINE](SLA_ENGINE.md), [RESEARCH_SOURCES](RESEARCH_SOURCES.md), [SECURITY](SECURITY.md)

---

## 1. Calculation Governance Principles (`AGENTS.md` C4, C8, C9, C10)

Every M360 Service indicator adheres to strict mathematical, privacy, and governance guardrails:

1. **Null-when-unavailable (never coerce missing or zero-denominator rates to `0`):** When a denominator is `0` (e.g. zero reported resolutions, zero evaluated SLA clocks, or zero citizen ratings), percentage and average metrics return `null` with an explicit unavailable explanation rather than fabricating `0.00%` or `0.00`.
2. **Exact decimal rounding:** Rates and averages are computed deterministically with `decimal.js` (`ROUND_HALF_UP`, 2 decimal places) and persisted in PostgreSQL `NUMERIC` columns (`Decimal(6,2)` for percentages, `Decimal(10,2)` for mean minutes, `Decimal(4,2)` for ratings).
3. **Demonstration vs Council-Approved Standards (`AGENTS.md` C9):** Any SLA compliance or overdue metric derived from standards lacking a cited `councilResolutionRef` carries `isDemonstrationStandards = true`. Indicators are never represented as National Treasury Circular 88 official statutory calculations unless explicitly mapped to verified sources in [RESEARCH_SOURCES](RESEARCH_SOURCES.md).
4. **Reported Resolution ≠ Verified Resolution (Phase 4 §7):** A CRM or field-services closure (`reportedResolvedCount`) is tracked separately from independently verified physical completion (`verifiedResolvedCount`), which requires **Segregation of Duties** (`verifiedBy ≠ reportedBy`, enforced in both domain logic and PostgreSQL `svc_res_sod_chk`) plus accepted `CompletionEvidence` whenever `ServiceCategory.requiresCompletionEvidence = true`.
5. **Small-Count Geographic Suppression & Zero Household PII (`AGENTS.md` C8, Phase 4 §16–17):** Public and executive geographic summaries suppress granular counts where `0 < n < 5` (`suppressedSmallCount = true`) and aggregate solely to ward/region polygons or civic centroids — never displaying individual residential coordinates or complainant PII on management maps.
6. **Indicators for Review Only (`AGENTS.md` C3–C4):** Repeat-failure hotspots, contractor verification gaps, and citizen dissatisfaction flags carry `indicatorOnly = true` and never trigger automated contractor penalties, billing actions, or ticket mutations.

---

## 2. Indicator Catalogue (Formulas, Numerators, Denominators & Exclusions)

| Indicator Code | Display Name | Formula | Numerator | Denominator | Exclusions & Null Rules |
|---|---|---|---|---|---|
| `SVC-IND-01` | **Resolution Verification Rate (%)** | `(verifiedResolvedCount / reportedResolvedCount) × 100` | Resolutions with `verificationStatus = 'verified'` (independent SoD verifier + accepted evidence where required) | Total `ServiceResolution` records reported resolved in scope | Excludes cancelled requests. Returns `null` when `reportedResolvedCount = 0`. |
| `SVC-IND-02` | **Service SLA Compliance Rate (%)** | `(slaMetCount / slaEvaluatedCount) × 100` | Phase 3 `SLAClock` (`service_delivery`) records with `status = 'met'` | Phase 3 `SLAClock` records in terminal/breached evaluation (`status IN ('met', 'breached')`) | Excludes active/paused clocks still inside window so compliance is not artificially deflated or inflated. Returns `null` when `slaEvaluatedCount = 0`. Carries `isDemonstrationStandards` C9 flag. |
| `SVC-IND-03` | **Mean Time to Resolution (Minutes)** | `SUM(resolutionMinutes) / COUNT(resolvedRequests)` | Sum of `(resolvedAt - reportedAt)` in whole minutes across resolved canonical requests | Count of requests with valid `resolvedAt >= reportedAt` | Excludes open/cancelled requests and invalid negative timestamps (`resolvedAt < reportedAt`). Returns `null` when count is `0`. |
| `SVC-IND-04` | **Incident Reopen Rate (%)** | `(reopenedCount / totalResolvedOrReopened) × 100` | Canonical requests currently `reopened` OR `ServiceResolution` records with `verificationStatus = 'reopened_after_verification'` | `resolvedCount + reopenedCount` in scope | Excludes newly logged open tickets never previously resolved. Returns `null` when denominator is `0`. |
| `SVC-IND-05` | **Completion Evidence Compliance Rate (%)** | `(resolutionsWithAcceptedEvidence / evidenceRequiredResolutions) × 100` | Resolutions on evidence-required categories having `>= 1` `CompletionEvidence` with `reviewStatus = 'accepted'` | Resolutions on categories where `requiresCompletionEvidence = true` | Excludes categories with `requiresCompletionEvidence = false`. Returns `null` when denominator is `0`. |
| `SVC-IND-06` | **Repeat Infrastructure Failure Density** | `COUNT(RepeatFailure WHERE status IN ('open', 'under_review', 'capital_intervention_recommended'))` | Active deterministic `RepeatFailure` clusters (`>= 2` distinct incidents on same asset or within `2× duplicateRadiusMeters` outside open-duplicate window) | Scope total (ward, region, category, or municipality) | Strictly excludes open spatial/temporal duplicate clusters (`potential_duplicate_cluster`) so duplicate calls during one outage are never double-counted as repeat failures. |
| `SVC-IND-07` | **Citizen Satisfaction Mean Rating (1–5)** | `SUM(rating) / COUNT(CitizenFeedback)` | Sum of integer ratings (`1..5`) across zero-PII `CitizenFeedback` rows | Count of `CitizenFeedback` submissions in scope | Returns `null` when `citizenFeedbackCount = 0`. Zero PII stored; anonymous/redacted comments only (`AGENTS.md` C8). |
| `SVC-IND-08` | **Citizen Resolution Confirmation Rate (%)** | `(confirmedCount / answeredConfirmationCount) × 100` | `CitizenFeedback` rows where `resolutionConfirmedByCitizen = true` | `CitizenFeedback` rows where `resolutionConfirmedByCitizen IS NOT NULL` | Excludes feedback where the citizen left confirmation unanswered (`NULL`). Returns `null` when denominator is `0`. |

---

## 3. Performance Dimensions (`tenant.service_performance`)

All 8 indicators above are computed deterministically across six configurable dimensions keyed uniquely by `(municipality_id, period_code, scope_type, scope_key)`:

1. **Municipality (`municipality`)**: Whole-of-municipality executive Control Tower rollup (`municipality:all`).
2. **Region (`region`)**: Regional performance rollups (`region:<slug>`).
3. **Ward (`ward`)**: Ward-level service delivery performance and hotspot ranking (`ward:<slug>`).
4. **Department (`department`)**: Authoritative departmental / municipal-entity performance (`department:<slug>`, linked to `OrgUnit`).
5. **Contractor (`contractor`)**: Contractor completion assurance — comparing reported completions vs independently verified completions, evidence compliance, reopen rate, and citizen ratings (`contractor:<ref>`).
6. **Service Category (`service_category`)**: Service domain / subcategory operational breakdown (`category:<CODE>`).

---

## 4. Small-Count Geographic Suppression Rule (Phase 4 §16–17)

When `serviceGeographicIntelligence` is queried with `applySmallCountSuppression = true` (default for management/executive maps):
- Any ward or hotspot cell with `0 < count < 5` returns `displayedCount = null` and `suppressedSmallCount = true` (`suppressionThreshold = 5`), preventing accidental re-identification of sparse residential incidents.
- Authorised operational users with `service:manage` or `service:verify` may pass `applySmallCountSuppression: false` for operational dispatch review, which is audited without ever exposing personal complainant data.
