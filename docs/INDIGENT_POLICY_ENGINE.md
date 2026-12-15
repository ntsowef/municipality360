# M360 Indigent — Policy Engine Design

**Version:** 1.3 (Phase 4C — Sprints 7–10)  
**Package:** `packages/indigent-engine` (`@m360/indigent-engine`)  
**Runtime:** Pure TypeScript strict mode (`decimal.js@10.6.0`, `zod@4.6.7`, Node `crypto`) — zero database dependencies, deterministic, and unit-tested across all 8 South African metros.

---

## 1. Core Design Principles

1. **Configuration over Code (`AGENTS.md` C1):** Every eligibility threshold, household pathway, documentation requirement, alternative evidence allowance, registration validity period, renewal notice window, and appeal window is stored as versioned data inside `IndigentPolicyVersion` and `EligibilityCriteria`.
2. **Exact Decimal Arithmetic (`decimal.js`):** All ZAR monetary thresholds (`incomeThresholdZar`, `propertyValueThresholdZar`) and household income totals use exact `Decimal` arithmetic (2 decimal places, `ROUND_HALF_UP`). Floating-point arithmetic is forbidden.
3. **Missing Values Are Never Zero:** When summing household member incomes (`summariseHouseholdComposition`), members whose `declaredMonthlyIncomeZar` is `null` are counted in `missingIncomeMemberCount` and never treated as `R 0.00`. Callers can immediately see whether household income declarations are complete or incomplete (`hasUndeclaredMemberIncome`).
4. **Immutable Policy Pinning:** Every `IndigentApplication` records both `policyVersionId` and a canonical JSON snapshot (`policySnapshotJson`) plus `policySnapshotSha256` computed via sorted-key canonical JSON hashing (`computePolicySnapshotHash`). Subsequent council policy amendments never retroactively rewrite the rules under which a historical application was assessed.
5. **Dual-Layer Governance Guardrails:**
   - **Non-overlap window validation (`validatePolicyVersionWindow`):** Half-open `[effectiveFrom, effectiveTo)` interval overlap detection mirrored in PostgreSQL `btree_gist` (`ind_pol_ver_active_no_overlap`).
   - **Segregation of Duties (`validatePolicyApprovalSod`):** Blocks approving a policy version by the same actor who submitted it (`submittedBy !== approvedBy`), mirrored in PostgreSQL `ind_pol_ver_sod_chk`.
   - **C9 Regulatory Honesty:** Rejects `isDemonstrationPolicy: false` unless a valid `councilResolutionRef` (≥ 3 characters) is provided, mirrored in PostgreSQL `ind_pol_ver_c9_chk`.

---

## 2. POPIA Field Masking & Identity Hashing (`popia.ts`)

| Function | Purpose | Example Output |
|---|---|---|
| `hashIdentityNumber(tenantSalt, rawId)` | Computes a tenant-salted SHA-256 hex digest of an identity number so duplicates can be flagged inside one municipality without exposing plaintext IDs or linking across municipalities. | 64-char hex digest |
| `maskIdentityDisplay(idType, lastFour)` | Produces safe display representation for operational lists. | `SA_ID ****0812` |
| `maskPersonalName(name)` | Masks personal names by default when caller lacks `indigent:unmask` or `includeUnmasked = false`. | `S*** N***` |
| `maskResidentialAddress(address, wardCode)` | Replaces street-level address with ward-level placeholder when masked. | `[Restricted Address — Ward 14]` |

---

## 3. Application Intake Lifecycle (Sprint 7 Scope)

```mermaid
flowchart LR
  draft["draft"] --> submitted["submitted"]
  draft --> withdrawn["withdrawn"]
  submitted --> docVer["document_verification"]
  submitted --> addInfo["additional_info_requested"]
  addInfo --> submitted
  addInfo --> withdrawn
  docVer --> hhAssess["household_assessment"]
  hhAssess --> eligAssess["eligibility_assessment"]
  eligAssess --> fieldVer["field_verification (optional / manual review)"]
  eligAssess --> authRev["pending_review (Authorised Human Review — Sprint 9)"]
  fieldVer --> authRev
```

- `validateApplicationSubmission` verifies:
  1. Target policy version is `approved` and active on the submission date.
  2. If `hasMunicipalAccount === false`, the pinned policy version permits accountless households (`allowAccountlessHouseholds === true`).
  3. At least one `HouseholdMember` exists for the household.
  4. Missing external verifications or optional documents do **not** reject submission — incomplete documentation routes transparently to `additional_info_requested` rather than automated decline.

---

## 4. Sprint 8 Eligibility Assessment, Non-Auto-Reject External Verification & Field Verification

1. **Pinned Snapshot Evaluation (`assessHouseholdEligibility`):**
   - Evaluates an application strictly against the immutable `policySnapshotJson` / `policySnapshotSha256` captured at application intake — never against a later policy revision.
   - Uses exact `Decimal.js` arithmetic across verified/declared `IncomeDeclaration` rows and `HouseholdMember` declarations.
   - Preserves `NULL ≠ 0`: any undeclared member income sets `hasMissingIncomeData = true` and yields `recommendedOutcome = 'insufficient_information'` (never coerced to `R 0.00`, never auto-rejected).
2. **External Verification Non-Auto-Reject Guarantee (Phase 4 §9 & §19 Scenario #16):**
   - `SimulatedExternalVerificationAdapter` implements strictly read-only synthetic placeholders (`identity_simulated`, `income_tax_simulated`, `social_grant_simulated`, `electricity_utility_simulated`, `municipal_valuation_internal`) with zero live access to Home Affairs, SARS, SASSA, or Eskom (`AGENTS.md` C12).
   - Every `VerificationResult` enforces `autoRejectionProhibited = true`. Whenever an external provider returns `provider_unavailable`, `no_record_found`, or `manual_review_required`, `assessHouseholdEligibility` sets `hasUnavailableExternalVerification = true` and routes to `recommendedOutcome = 'manual_review_required'` (supporting alternative evidence and field verification) — **never automatic rejection or service disconnection** (`AGENTS.md` C4).
3. **Human-in-the-Loop & Segregation of Duties:**
   - Every `EligibilityAssessment` produces `indicatorOnly = true` and `requiresAuthorisedReview = true` (even when declared income demonstrably exceeds the policy threshold: `exceeds_threshold_review`).
   - Independent review (`reviewEligibilityAssessment`) enforces dual-layer Segregation of Duties (`reviewedBy !== assessedBy`, backed by PostgreSQL `elig_assess_sod_chk`), logging a `SecurityEvent` (`indigent.eligibility.sod_violation`) on self-review attempts.
4. **Transparent Non-Composite Socioeconomic Profile (`evaluateSocioeconomicProfile`):**
   - Reports household size, recorded members, employment/grant breakdown, explicit vulnerability flags (child-headed, pensioner-headed, disabled-headed), account association mode, dwelling type, and exact `Decimal.js` dependency ratio (`null` when working-age denominator = 0) without arbitrary opaque composite scoring.

---

## 5. Sprint 9 Beneficiary Registration, Authorised Decisions, Renewals, Reassessments & Appeals

1. **Authorised Application Decisions & Automatic Beneficiary Registration (Phase 4 §10, Scenario #9):**
   - Only authorised human approvers (`indigent:approve`) independent of the intake/creating officer (`decidedBy !== createdBy`, enforced at both domain and PostgreSQL `ind_app_decision_sod_chk` / `ind_reg_sod_chk`) may approve or decline an indigent application.
   - Approval atomically registers the `Beneficiary` (POPIA-protected, supporting both municipal-account and accountless informal households) and issues an `IndigentRegistration` whose `[effectiveFrom, effectiveTo]` and `renewalDueDate` are computed strictly from the pinned `IndigentPolicyVersion.registrationValidityMonths` and `renewalNoticeDays` (`AGENTS.md` C1).
   - Decline requires a structured `declineReasonCode` and human rationale (`>= 10` chars), never permits automatic decline solely due to external provider unavailability (Scenario #16 continuity), and preserves the full `decisionSnapshotSha256`.
2. **Non-Disconnection & Authorised Status Governance (`AGENTS.md` C4):**
   - Every `IndigentRegistration` carries PostgreSQL CHECK `ind_reg_services_prot_chk` (`essential_services_protected = true`). Registration expiry, suspension, or deregistration NEVER triggers automatic water or electricity disconnection.
   - Suspension (`suspended`) and deregistration (`deregistered`) require an authorised approver, documented reason (`>= 5` chars), and hash-chained audit event.
3. **Renewals & Reassessments (Scenario #14):**
   - `evaluateRegistrationExpiryStatus` flags registrations approaching `renewalDueDate` (`renewal_due`) or past `effectiveTo` (`expired`) for proactive outreach and `RenewalApplication` / `Reassessment` handling.
   - `RenewalApplication` decisions enforce DB SoD (`ren_app_sod_chk`), preserve `NULL ≠ 0` for undeclared income, and upon approval extend the registration validity window under the approved policy version.
   - `Reassessment` evaluates income with exact `Decimal.js`, never coerces missing income to zero (`request_additional_information`), always sets `requiresAuthorisedReview = true`, and requires independent verification (`reass_sod_chk`).
4. **Independent Appeals & Reconsideration (Scenario #15):**
   - Applicants may lodge an `Appeal` within the pinned policy's `appealWindowDays` (or late with documented `lateSubmissionJustification` for human consideration).
   - `AppealDecision` enforces **dual Segregation of Duties** at both domain and PostgreSQL levels (`app_dec_sod_orig_chk`: `decidedBy !== originalDecisionBy`; `app_dec_sod_lodge_chk`: `decidedBy !== lodgedBy`), supports round-numbered reconsideration (`decisionRound`), records a canonical SHA-256 `decisionSnapshotSha256`, and atomically registers/reinstates the beneficiary (`reinstated_on_appeal`) when an adverse decision is `overturned`, or re-opens human reassessment when `remitted_for_reassessment`.

---

## 6. Sprint 10 Benefit Packages, Account/Meter Allocations & Debt Relief Governance

1. **Configurable Benefit Catalogue & Packages (`AGENTS.md` C1 & C9):**
   - Free Basic Water, Free Basic Electricity, Sanitation, Refuse Removal, Property Rates Rebates, and Alternative Energy Vouchers are configured per municipality inside `BenefitType` and `BenefitPackage` — never hardcoded to national or metro quantities.
   - Any non-demonstration schedule (`isDemonstrationSchedule = false` / `isDemonstrationPackage = false`) requires a `councilResolutionRef`, enforced in domain validation and PostgreSQL `CHECK` constraints (`ben_type_c9_chk`, `ben_pkg_c9_chk`).
2. **Accountless & Meter-Flexible Benefit Allocations (Phase 4 §8 & §11):**
   - `BenefitAllocation` binds an active or appeal-reinstated `IndigentRegistration` to a `BenefitPackage` and `BenefitType` across five association modes (`direct_municipal_account`, `prepaid_electricity_meter`, `shared_or_communal_meter`, `informal_settlement_voucher`, `landlord_pass_through`).
   - Foreign keys to `CustomerAccount` and `Meter` are strictly optional so standalone Mode 1 `M360 Indigent` operates cleanly without requiring an `M360 Revenue` licence (Phase 4 §5).
   - Every allocation records both `allocationStatus` and `deliveryState` (`approved_not_yet_allocated`, `allocated_pending_delivery`, `billed_or_vended`, `delivery_discrepancy_flagged`), requires independent maker ≠ checker authorisation (`ben_alloc_sod_chk`), and enforces `essential_services_protected = true` (`AGENTS.md` C4).
3. **Read-Only Approved Debt Relief Workflow (`AGENTS.md` C3 & C5):**
   - `DebtReliefApplication` strictly separates `arrearsBalanceAsOfZar`, `requestedWriteOffZar`, `approvedWriteOffZar` (set only by an independent approver via `debt_rel_sod_chk`), and `verifiedAppliedZar` (set only after an independent verifier records the external ERP journal/batch reference via `debt_rel_ver_sod_chk`).
   - `requiresExternalErpExecution = true` is DB-enforced (`debt_rel_no_auto_writeback_chk`): M360 generates an authorised ERP instruction and verifies downstream execution without automatically mutating external municipal billing ledgers.
