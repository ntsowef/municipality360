# M360 Indigent — Data Model Blueprint

**Version:** 1.3 (Phase 4C — Sprints 7–10 Implemented; Sprints 11–12 Mapped)  
**Schema:** `tenant` (`packages/database/prisma/tenant/schema.prisma`)  
**Tenancy & Privacy:** 100% forced PostgreSQL Row-Level Security (`municipality_id`), composite tenant-scoped foreign keys, UTC `timestamptz(6)` timestamps, `Decimal(18,2)` for ZAR money, zero plaintext SA ID numbers in logs/telemetry.

---

## 1. Sprint 7 Implemented Tables (6 Forced-RLS Tables)

Migration: `20261221000000_phase4c_sprint7_indigent_foundation`

| Table (`tenant.*`) | Prisma Model | Key Constraints & Guarantees |
|---|---|---|
| `indigent_policy` | `IndigentPolicy` | Municipality-scoped policy header (`code`, `name`, `deploymentMode` [`full_management` \| `assurance_overlay`]); unique `(municipality_id, code)`. |
| `indigent_policy_version` | `IndigentPolicyVersion` | Effective-dated `[effective_from, effective_to)` policy version; PostgreSQL **`btree_gist` non-overlap exclusion `ind_pol_ver_active_no_overlap`** on `WHERE status = 'approved'`; DB-level Segregation of Duties **`ind_pol_ver_sod_chk`** (`approved_by <> submitted_by`); C9 check **`ind_pol_ver_c9_chk`** (`is_demonstration_policy = true OR council_resolution_ref IS NOT NULL`); SHA-256 `policy_snapshot_sha256`; positive `income_threshold_zar`, `registration_validity_months`, `renewal_notice_days`, `appeal_window_days`. |
| `eligibility_criteria` | `EligibilityCriteria` | Ordered configurable criteria under `IndigentPolicyVersion` (`criteria_code`, `criteria_category`, `rule_definition_json`, `is_mandatory`, `allow_alternative_evidence`, `display_order`); composite FK `(municipality_id, policy_version_id)`. |
| `household` | `Household` | POPIA-classified (`restricted_pii`) household master (`household_ref`, `primary_address_display`, `ward_code`, optional `geo_area_id` FK → `geo_area`, optional `property_reference_id` FK → `property_reference`, optional `customer_account_id` FK → `customer_account`, `account_association_mode`, `dwelling_type`, vulnerability flags `is_child_headed`/`is_pensioner_headed`/`is_disabled_headed`, `declared_household_size >= 1`, Bronze→Silver lineage columns). **Explicitly permits `customer_account_id = NULL` and `property_reference_id = NULL` for accountless/informal residents.** |
| `household_member` | `HouseholdMember` | POPIA-minimised member under `Household` (`member_ref`, `relationship_to_head`, `full_name_display`, `id_type`, `id_number_hash` [salted SHA-256 hex], `id_last_four`, `birth_year`, `is_minor`, `is_pensioner`, `is_disabled`, `is_primary_applicant`, `employment_status`, nullable `declared_monthly_income_zar Decimal(18,2)` [missing ≠ zero!], `receives_social_grant`). |
| `indigent_application` | `IndigentApplication` | Multi-channel application (`online`, `walk_in`, `assisted_ward_office`, `mobile_outreach`, `imported_register`) pinned immutably to `policy_version_id` and `policy_snapshot_json` at intake/submission; supports `has_municipal_account = false`, `alternative_evidence_used`, `supporting_document_ids` (Phase 1 `tenant.document` UUIDs), `incomplete_reason`, `additional_info_requested_note`, and optimistic concurrency `version`. |

---

## 2. Sprint 8 Implemented Tables (6 Forced-RLS Tables — Total 12 M360 Indigent Tables)

Migration: `20261221200000_phase4c_sprint8_indigent_assessment_verification`

| Table (`tenant.*`) | Prisma Model | Key Constraints & Guarantees |
|---|---|---|
| `income_declaration` | `IncomeDeclaration` | Per-application/member declared monthly income (`declared_monthly_amount_zar Decimal(18,2)?` — nullable when undeclared so **`NULL ≠ 0`**, CHECK `>= 0` when non-null); `source_type` (`salary_wage`, `old_age_pension`, `disability_grant`, `child_support_grant`, `informal_trade`, `rental_or_other`, `zero_declared`, `undeclared`); optional `document_id` FK → Phase 1 `tenant.document` (`doc_ver_status`: `pending`, `verified`, `alternative_accepted`, `clarification_requested`, `unverifiable`). |
| `socioeconomic_assessment` | `SocioeconomicAssessment` | Transparent non-composite household socioeconomic profile linked to `indigent_application` + `household`; exact `Decimal(18,2)?` `total_declared_monthly_income_zar`, `undeclared_member_count`, exact `Decimal(8,4)?` `dependency_ratio` (`NULL` when working-age denominator = 0), `vulnerability_band`, `dwelling_assessment_json`, zero arbitrary composite scores. |
| `eligibility_assessment` | `EligibilityAssessment` | Policy-pinned assessment referencing `indigent_application` + `indigent_policy_version`, `policy_snapshot_sha256`, `assessment_snapshot_sha256`, `total_assessed_monthly_income_zar Decimal(18,2)?`, `policy_income_threshold_zar Decimal(18,2)`, `has_missing_income_data`, `has_unavailable_external_verification`, `criteria_results_json`, `recommended_outcome` (`meets_criteria_for_review`, `exceeds_threshold_review`, `manual_review_required`, `insufficient_information`), **`elig_assess_human_review_chk`** (`requires_authorised_review = true`), **`elig_assess_ind_only_chk`** (`indicator_only = true`), and DB-enforced Segregation of Duties **`elig_assess_sod_chk`** (`reviewed_by IS NULL OR lower(trim(reviewed_by)) <> lower(trim(assessed_by))`). |
| `verification_request` | `VerificationRequest` | Authorised internal or strictly simulated external verification request (`provider_type`: `identity_simulated`, `income_tax_simulated`, `social_grant_simulated`, `electricity_utility_simulated`, `municipal_valuation_internal`); stores masked reference only (zero raw IDs in logs/telemetry), `authorisation_basis`, `is_simulated_adapter = true` for external providers (`AGENTS.md` C12), `status`, `requested_by`, `correlation_id`. |
| `verification_result` | `VerificationResult` | Immutable outcome linked to `verification_request` (`outcome`: `verified_match`, `discrepancy_flagged`, `no_record_found`, `provider_unavailable`, `manual_review_required`), `provider_available`, **`ver_res_no_autoreject_chk`** (`auto_rejection_prohibited = true` — guarantees external unavailability or missing data NEVER auto-rejects an application per Phase 4 §9 & §19 Scenario #16), `summary_message` (zero raw PII), `evidence_payload_json`, `reviewed_by`. |
| `field_verification` | `FieldVerification` | On-site or ward-office verification visit linked to `indigent_application` + `household` (`visit_ref`, `status`: `scheduled`, `in_progress`, `completed_confirmed`, `completed_discrepancy`, `resident_unavailable`, `cancelled`), `assigned_officer`, `scheduled_date`, `visited_at`, `ward_code`, optional `latitude`/`longitude Decimal(9,6)`, `residency_confirmed`, `dwelling_confirmed`, `household_composition_confirmed`, `evidence_document_ids` (Phase 1 `tenant.document` UUIDs), optimistic concurrency `version`. |

---

## 3. Sprint 9 Implemented Tables (6 Forced-RLS Tables — Total 18 M360 Indigent Tables)

Migration: `20261221300000_phase4c_sprint9_indigent_beneficiaries_renewals_appeals`

Also extends `tenant.indigent_application` with nullable decision columns (`decision_by`, `decision_at`, `decline_reason_code`, `decision_note`, `decision_snapshot_sha256`) guarded by **`ind_app_decline_reason_chk`** (declined applications require structured reason code, narrative, and authorising officer) and **`ind_app_decision_sod_chk`** (authorising decision officer cannot equal `created_by`).

| Table (`tenant.*`) | Prisma Model | Key Constraints & Guarantees |
|---|---|---|
| `beneficiary` | `Beneficiary` | POPIA-restricted (`restricted_pii`) registered indigent beneficiary linked to `household` and optional `household_member`; stores masked display name and tenant-salted SHA-256 `id_number_hash` + `id_last_four` (zero plaintext IDs); supports accountless households (`has_municipal_account = false`, `account_association_mode = 'informal_no_account'`); unique `(municipality_id, household_id)` & `(municipality_id, beneficiary_ref)`. |
| `indigent_registration` | `IndigentRegistration` | Active, renewal-due, expired, suspended, deregistered, or appeal-reinstated registration pinned to `beneficiary`, `household`, `indigent_application`, `indigent_policy_version`, and optional `eligibility_assessment`; **`ind_reg_date_window_chk`** (`effective_to > effective_from`), DB Segregation of Duties **`ind_reg_sod_chk`** (`lower(trim(approved_by)) <> lower(trim(submitted_by))`), **`ind_reg_services_prot_chk`** (`essential_services_protected = true` — expiry/suspension/deregistration NEVER triggers automatic service disconnection per `AGENTS.md` C4), plus mandatory reason CHECKs on suspension/deregistration (`ind_reg_susp_reason_chk`, `ind_reg_dereg_reason_chk`). |
| `renewal_application` | `RenewalApplication` | Policy-window renewal submission linked to `indigent_registration`, `beneficiary`, `household`, and target `indigent_policy_version`; nullable `declared_gross_monthly_income_zar Decimal(18,2)?` (`NULL ≠ 0`, **`ren_app_inc_nonneg_chk`**); DB SoD **`ren_app_sod_chk`** (`decided_by IS NULL OR lower(trim(decided_by)) <> lower(trim(submitted_by))`); supports alternative evidence & Phase 1 `tenant.document` UUIDs (Scenario #14). |
| `reassessment` | `Reassessment` | Periodic, renewal, income-change, household-change, appeal-remittal, or audit reassessment linked to `indigent_registration`, `household`, and `indigent_policy_version`; exact `Decimal(18,2)?` income comparison (`NULL ≠ 0`, **`reass_inc_nonneg_chk`**, **`reass_thresh_pos_chk`**), **`reass_human_rev_chk`** (`requires_authorised_review = true`), and DB SoD **`reass_sod_chk`** (`verified_by IS NULL OR lower(trim(verified_by)) <> lower(trim(initiated_by))`). |
| `appeal` | `Appeal` | Applicant appeal against a declined application or adverse registration action linked to `indigent_application`, optional `indigent_registration`, `household`, and pinned `indigent_policy_version`; tracks `original_decision_by`, `appeal_window_deadline` derived from `policyVersion.appealWindowDays`, `is_within_window`, optional `late_submission_justification`, and Phase 1 supporting documents (Scenario #15). |
| `appeal_decision` | `AppealDecision` | Immutable round-numbered (`decision_round`) appeal determination (`upheld`, `overturned`, `remitted_for_reassessment`) with canonical SHA-256 `decision_snapshot_sha256`, mandatory rationale **`app_dec_rationale_chk`** (≥ 10 chars), and dual PostgreSQL SoD **`app_dec_sod_orig_chk`** (`decided_by <> original_decision_by`) and **`app_dec_sod_lodge_chk`** (`decided_by <> lodged_by`). Overturning a decline atomically registers/reinstates the beneficiary (`reinstated_on_appeal`). |

---

## 4. Sprint 10 Implemented Tables (4 Forced-RLS Tables — Total 22 M360 Indigent Tables)

Migration: `20261222100000_phase4c_sprint10_indigent_benefits_debt_relief`

| Table (`tenant.*`) | Prisma Model | Key Constraints & Guarantees |
|---|---|---|
| `benefit_type` | `BenefitType` | Configurable municipal Free Basic Service benefit catalogue (`free_basic_water`, `free_basic_electricity`, `sanitation_subsidy`, `refuse_removal_subsidy`, `property_rates_rebate`, `alternative_energy_voucher`, `other`); exact `Decimal(14,4)?` monthly quantity allowance, `Decimal(18,2)?` monthly ZAR cap, `Decimal(5,2)?` rates rebate %, non-negative CHECKs (`ben_type_qty_nonneg_chk`, `ben_type_cap_nonneg_chk`, `ben_type_pct_range_chk`), and C9 honesty guard **`ben_type_c9_chk`** (`is_demonstration_schedule = true OR council_resolution_ref IS NOT NULL`). |
| `benefit_package` | `BenefitPackage` | Versioned bundle of benefit entitlements pinned to `indigent_policy_version` (`package_code`, `eligibility_tier`, `entitlements_json`, deterministic SHA-256 `package_snapshot_sha256`), guarded by **`ben_pkg_c9_chk`** (`is_demonstration_package = true OR council_resolution_ref IS NOT NULL`); supports both formal account-holding packages and accountless/informal packages (`AGENTS.md` C1). |
| `benefit_allocation` | `BenefitAllocation` | Effective-dated beneficiary benefit entitlement linked to `indigent_registration`, `beneficiary`, `household`, `benefit_package`, and `benefit_type`; supports `direct_municipal_account`, `prepaid_electricity_meter`, `shared_or_communal_meter`, `informal_settlement_voucher`, and `landlord_pass_through` modes; strictly OPTIONAL composite FKs to `customer_account` & `meter` so standalone Mode 1 never requires an `M360 Revenue` licence (Phase 4 §5); tracks `allocation_status` and `delivery_state` (`approved_not_yet_allocated`, `allocated_pending_delivery`, `billed_or_vended`, `delivery_discrepancy_flagged`); enforces **`ben_alloc_window_chk`** (`effective_to > effective_from`), **`ben_alloc_sod_chk`** (`authorised_by <> created_by`), and C4 non-disconnection **`ben_alloc_services_prot_chk`** (`essential_services_protected = true`). |
| `debt_relief_application` | `DebtReliefApplication` | Indigent arrears write-off workflow linked to `indigent_registration`, `beneficiary`, `household`, `indigent_policy_version`, and optional `customer_account`; strictly separates `arrears_balance_as_of_zar`, `requested_write_off_zar`, `approved_write_off_zar`, and ERP-confirmed `verified_applied_zar` (`AGENTS.md` C5); enforces C3 read-only non-write-back **`debt_rel_no_auto_writeback_chk`** (`requires_external_erp_execution = true`), exact Decimal bounds (`debt_rel_arrears_pos_chk`, `debt_rel_req_bound_chk`, `debt_rel_app_bound_chk`, `debt_rel_ver_bound_chk`), and two-stage DB SoD **`debt_rel_sod_chk`** (`decided_by <> submitted_by`) & **`debt_rel_ver_sod_chk`** (`verified_by <> decided_by`). |

---

## 5. Planned Phase 4C Tables (Sprints 11–12, Not Yet Migrated)

| Sprint | Planned Models | Shared Platform Reuse |
|---|---|---|
| **Sprint 11** | `SubsidyTransaction`, `SubsidyBudget`, `SubsidyReconciliation` | Reuses Phase 3 `@m360/reconciliation`, `Exception`, and `BusinessRule`. |
| **Sprint 12** | Analytical KPI views, PostGIS ward coverage aggregation (`< 5` suppression), and OWASP-safe report packs | Reuses `ExportJob`, `Document`, `GeoArea`, and `ServiceSpatialMap`/MapLibre patterns. |

---

## 6. Data Minimisation & Lineage Guarantees

- Every Sprint 7 table carries `municipality_id UUID NOT NULL`, composite `UNIQUE (municipality_id, id)`, `is_synthetic BOOLEAN NOT NULL DEFAULT false`, and UTC `TIMESTAMPTZ(6)` timestamps (`Africa/Johannesburg` display in UI and reports).
- `Household` and `HouseholdMember` sensitive fields are masked in the API layer by default (`maskPersonalName`, `maskResidentialAddress`, `maskIdentityDisplay`) unless the caller holds `indigent:unmask`, in which case every unmask read appends both an immutable `AuditEvent` and a `SecurityEvent`.
- `declared_monthly_income_zar` is nullable so an undeclared or pending income value is never miscounted as `R 0.00`.
