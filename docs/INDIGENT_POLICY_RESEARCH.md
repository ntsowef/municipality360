# South African Municipal Indigent Policy Research Register

**Version:** 1.0 (Phase 4C — Sprint 7)  
**Compliance:** Strictly governed by `AGENTS.md` C1 (no hardcoded municipal logic), C9 (verify before you calculate), C10 (no endorsement claims), and C12 (never assume external government API access).  
**Related:** [RESEARCH_SOURCES](RESEARCH_SOURCES.md), [M360_INDIGENT_PRD](M360_INDIGENT_PRD.md), [INDIGENT_POLICY_ENGINE](INDIGENT_POLICY_ENGINE.md)

---

## 1. Primary Authoritative Sources Register (`AGENTS.md` C9)

Nothing in the table below marked **To retrieve** may be shipped as an official statutory calculation or binding municipal threshold until the primary government document or adopted council by-law/policy is directly retrieved, archived, and verified.

| Source | Issuing Body | Verification Status | Architectural Implication |
|---|---|---|---|
| *National Framework for Municipal Indigent Policies* (2005) | DPLG / CoGTA | **To retrieve** | Engine treats all national thresholds and targeting models as configurable policy parameters, never hardcoded defaults. |
| *Guidelines for the Implementation of the National Indigent Policy by Municipalities* | CoGTA | **To retrieve** | Verification channels, targeting approaches (means test, geographic/blanket, self-targeting), and exit strategies remain configurable per `IndigentPolicyVersion`. |
| *Local Government: Municipal Systems Act 32 of 2000* (ss. 74, 96–97) | Parliament of South Africa | **To retrieve** | Tariff policy and credit control/indigent policy alignment captured via optional `councilResolutionRef` and effective dates. |
| *Local Government: Municipal Property Rates Act 6 of 2004* (s. 15) | Parliament of South Africa | **To retrieve** | Rates rebates and property valuation thresholds are optional nullable fields on `IndigentPolicyVersion` and `BenefitPackage`. |
| *Water Services Act 108 of 1997* & Free Basic Water implementation guidelines | DWS | **To retrieve** | Free Basic Water allowance quantities (e.g., kL/month) are configured per municipal `BenefitPackage` in Sprint 10 — never hardcoded. |
| *Electricity Basic Services Support Tariff (EBSST) Policy* (Free Basic Electricity) | DMRE / National Treasury | **To retrieve** | Free Basic Electricity kWh allocations and Eskom-vs-municipal distributor boundaries are configured per `BenefitPackage`, never assuming Eskom API access (C12). |
| *Division of Revenue Act (DoRA) — Local Government Equitable Share (LGES)* | National Treasury | **To retrieve** | LGES basic-services subsidy component references remain informational; Municipal360 never computes statutory LGES allocations. |
| *Protection of Personal Information Act 4 of 2013 (POPIA)* | Information Regulator | **To retrieve** | Platform implements conservative data minimisation, SHA-256 identity hashing, default masking, audited unmasking, forced RLS, and small-count (`< 5`) map suppression. |
| Published Metropolitan Council Indigent Policies (JHB, CPT, ETH, EKU, TSH, NMA, BUF, MAN) | Respective Metro Councils | **To retrieve** | Seeded 8-metro demo policies are explicitly flagged `isDemonstrationPolicy = true` and `isSynthetic = true` until a municipality's own adopted council policy is loaded with a `councilResolutionRef`. |

---

## 2. Observed Structural Variations Across South African Municipal Indigent Policies

To ensure the data model and policy engine can accommodate **every South African municipality** without custom code (`AGENTS.md` C1), the platform models the following configurable axes explicitly:

1. **Targeting & Eligibility Pathways:**
   - **Means-tested household income:** Combined gross monthly household income (often expressed in municipal policies relative to multiples of the national old-age grant or a council-adopted ZAR ceiling) — modelled as exact `Decimal(18,2)` `incomeThresholdZar` on `IndigentPolicyVersion`.
   - **Property valuation threshold / blanket targeting:** Optional `propertyValueThresholdZar Decimal(18,2)` (nullable when not applicable) plus `EligibilityCriteria` records for geographic or property-value-based targeting.
   - **Vulnerable household pathways:** Explicit boolean and criteria support for child-headed households (`isChildHeaded`), pensioner-headed households (`isPensionerHeaded`), and disability-headed households (`isDisabledHeaded`), which municipal policies frequently assess under tailored income or age rules.
2. **Accountless, Backyard & Informal Settlement Residents:**
   - Many indigent households in South African metros do not hold an individual municipal billing account (e.g., informal settlements using communal standpipes, backyard dwellings sharing a main stand meter, tenants renting from landlords, or families awaiting title deeds).
   - `IndigentPolicyVersion.allowAccountlessHouseholds` and `Household.accountAssociationMode` (`direct_municipal_account | shared_or_communal_meter | informal_no_account | tenant_or_backyard | landlord_account`) make accountless households first-class records without blocking application intake.
3. **Documentation & Alternative Verification Evidence:**
   - Strict paper requirements (payslips, bank statements, municipal bills) can exclude vulnerable residents. `IndigentPolicyVersion.allowAlternativeEvidence`, `requiredDocumentTypes`, and `alternativeEvidenceTypes` allow municipalities to configure sworn SAPS/commissioner-of-oaths affidavits, ward councillor/committee confirmations, or social worker letters as approved alternative proof.
4. **External Verification Boundaries (`AGENTS.md` C12):**
   - South African municipalities may seek lawful, authorised verification against Department of Home Affairs (alive/citizenship), SASSA (social grants), SARS (income), Deeds Office (property ownership), or Eskom (prepaid FBE).
   - Municipal360 **never assumes live API access** to these organs of state. All verification connectors are optional, isolated adapters built only against verified documentation and lawful data-sharing agreements; unavailability or missing records NEVER trigger automatic rejection.
5. **Validity, Renewal & Appeals:**
   - Council policies vary between 12, 24, and 36-month registration validity periods (`registrationValidityMonths`), pre-expiry renewal notice windows (`renewalNoticeDays`), and administrative appeal windows (`appealWindowDays`). All three are versioned fields on `IndigentPolicyVersion` pinned onto each application via `policySnapshotJson`.
