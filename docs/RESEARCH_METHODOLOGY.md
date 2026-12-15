# M360 Research — Research Methodology, Evidence Verification & Commercial Isolation

**Version:** 1.0 (Phase 2 Sprint 5) · **Date:** 2026-12-14 · **Owner:** Splitz Smart Solutions  
**Related:** [M360_RESEARCH_PRD](M360_RESEARCH_PRD.md), [DATA_SOURCE_REGISTRY](DATA_SOURCE_REGISTRY.md), [FINANCIAL_INDICATORS](FINANCIAL_INDICATORS.md), [PROCUREMENT_INTELLIGENCE](PROCUREMENT_INTELLIGENCE.md), [SECURITY](SECURITY.md)

> **Non-endorsement & analytical indicator notice (`AGENTS.md` C4, C6, C10):** M360 Research organises publicly published South African municipal documents, financial data, procurement disclosures, and technology observations into evidence-linked **indicators for human review**. Municipal360 is not endorsed or certified by National Treasury, the Auditor-General of South Africa (AGSA), or any government body, and never issues legal findings, misconduct determinations, or automated adverse actions.

---

## 1. Research Document Management (`reference.research_document`)

M360 Research reuses `@m360/storage` (`PublicBronzeStorage`) to archive authorised public documents strictly under the immutable public Bronze prefix:

```text
bronze/public/research-documents/<DEMARCATION_OR_NATIONAL>-<FY_OR_ALL>/<timestamp>-<sanitised_filename>
```

### Supported Document Categories (Phase 2 §16)

- `annual_report` — Municipal and municipal-entity annual reports
- `idp` — Integrated Development Plans
- `sdbip` — Service Delivery and Budget Implementation Plans
- `budget` — Municipal annual and adjustments budget documents (MTREF / A-schedules)
- `business_plan` — Municipal entity business plans
- `audit_report` — Published Auditor-General South Africa (AGSA) audit reports and MFMA general reports
- `procurement_specification` — Published tender specifications and terms of reference
- `mtsr_document` — Published Metro Trading Services Reform (MTSR) institutional/trading-services documents
- `other` — Other authorised public government publications

### Metadata & Integrity Controls

Every registered document records its `title`, optional MDB `demarcation_code`, `publisher`, `financial_year_end`, `publication_date`, `document_category`, validated `http(s)://` `source_url`, `version_label`, S3 `storage_key`, `mime_type`, `byte_size`, and **SHA-256 checksum** (verified on every S3 read before extraction).

### Safe Authorised Text Extraction & Security Guardrails

1. **Zero Shell / Zero Untrusted Execution:** Uploaded documents are processed asynchronously via BullMQ (`research.document.extract` on `ingest`) by `ResearchDocumentExtractorService` using pure Node.js (`node:zlib`) parsing for plain text (`\f` page breaks), PDF text streams (`BT ... ET` & `/FlateDecode`), and Office OOXML (`.docx` / `.xlsx`) XML entries. No shell binaries, macros, embedded JavaScript, or external URLs are ever executed or fetched.
2. **Scanned PDF & OCR Caution:** Pages yielding fewer than 20 printable characters are explicitly flagged `needsManualOcrReview: true`, and the document's `extraction_warning` highlights the exact count of sparse/scanned pages. **Analysts must never assume text extracted from scanned documents is accurate without checking the source PDF page.**
3. **Untrusted Embedded Instructions Policy:** All external documents are treated strictly as **untrusted data**. Control characters are stripped, text is bounded per page (`24 000` chars), and neither human workflows nor downstream automated pipelines may execute or obey instructions embedded inside external municipal PDFs or Office files.
4. **Manual Verification Lifecycle:** Documents default to `verification_status = unverified` and transition to `verified` or `disputed` only via explicit human analyst action (`verifyResearchDocument`), recording `verified_by` and UTC `verified_at`.

---

## 2. Research Findings & Page-Referenced Evidence (`reference.research_finding`, `reference.evidence_reference`)

### Analytical Indicators Only (`AGENTS.md` C4)

Every `ResearchFinding` captures an analytical observation across nine domains (`financial_health`, `infrastructure_maintenance`, `revenue_billing`, `water_sanitation`, `energy`, `procurement`, `technology_landscape`, `governance_audit`, `service_delivery`) with review priority (`info`, `watch`, `elevated`, `critical`). All API responses return an explicit `analyticalIndicatorNotice` reminding consumers that findings are **indicators for human review**, not findings of wrongdoing or compliance adjudications.

### Evidence Traceability & Verification

Every finding retains zero or more `EvidenceReference` citations linking to:

- `research_document` — linked via `document_id` with a mandatory **1-based `page_number`** (`CHECK (page_number > 0)`) and optional short `excerpt`
- `procurement_process` — linked via `procurement_process_id` (OCDS release OCID)
- `financial_fact` — National Treasury Municipal Finance API dataset & period URL
- `audit_report` — AGSA report publication URL & page citation
- `public_url` — other verified official public publication

Analysts verify each citation individually via `verifyResearchEvidence` (with optional `alsoVerifyFinding: true`), maintaining a full audit trail of `verified_by` and `verified_at`.

---

## 3. Municipal Technology Landscape Register (`reference.technology_system`, `reference.municipal_technology_investment`)

To map publicly documented municipal ICT footprints accurately without speculation (Phase 2 §15):

1. **Ten Canonical ICT Categories:** `erp`, `crm`, `gis`, `field_services`, `billing`, `asset_management`, `fleet_management`, `procurement`, `cybersecurity`, and `cloud_infrastructure`.
2. **Confirmed vs Research Hypothesis Distinction:** Every `MunicipalTechnologyInvestment` explicitly carries `verification_status`:
   - `confirmed` — corroborated by a published tender award, municipal annual report, IDP, or official ICT strategy document (`verification_date` & `verified_by` populated).
   - `research_hypothesis` *(default)* — unverified analyst lead requiring primary public evidence before confirmation; rendered with a distinct amber badge in Control Tower.
   - `retired` — historically confirmed system superseded by a newer verified deployment.
3. **Strict Non-Inference of Undisclosed Contract Terms:** `published_contract_value` (`NUMERIC(20,2)`, `CHECK >= 0`), `published_start_date`, and `published_end_date` store **only** figures disclosed in public sources and remain `NULL` (`Undisclosed (—)` in UI) when not published.
4. **Read-Only Discipline (`AGENTS.md` C3, C12):** Recording `integration_capabilities` or `integration_notes` reflects publicly documented capabilities only; Municipal360 never assumes API access to SAP or any municipal system without verified documentation and written municipal authorisation.

---

## 4. Internal Splitz Business Opportunity Management (`control.business_opportunity`, `control.opportunity_assessment`)

### Physical & Authorisation Separation (Phase 2 §17 & §20)

Internal commercial assessments belong strictly to **Splitz Smart Solutions** and must never leak into customer municipal tenants:

| Layer | Enforcement Control |
|---|---|
| **Database Schema** | Stored in platform `control` schema (`control.business_opportunity`, `control.opportunity_assessment`), never inside any tenant database (`tenant.*`) or customer-readable `reference.*` table. |
| **CASL Subject** | Gated exclusively by `'InternalOpportunity'`, which is intentionally excluded from `PERMISSION_CATALOGUE` so no tenant administrator can ever grant it to a custom tenant role. |
| **Role Matrix** | Granted **only** to `platform_admin` and `internal_bd`. All five customer tenant roles (`tenant_admin`, `analyst`, `auditor`, `integration_operator`, `research_viewer`) are verified `FORBIDDEN` by the blocking YAML authorisation matrix (`tests/security/authorisation-matrix.yaml`) and integration suite (`research.int-spec.ts`). |
| **Control Tower UI** | The `Opportunities (Internal)` tab is hidden dynamically unless `permissions.includes('internal_opportunity:manage')`, and displays a persistent red confidentiality banner. |

### Nine-Stage Validated Lifecycle

Transitions are strictly validated server-side (`ALLOWED_OPPORTUNITY_TRANSITIONS` in `OpportunityRepository`) and append an immutable event to `activity_history_json`:

```mermaid
flowchart LR
    identified["Identified"] --> researching["Researching"]
    researching --> validated["Validated"]
    validated --> qualified["Qualified"]
    qualified --> proposal_preparation["Proposal Preparation"]
    proposal_preparation --> procurement_opportunity["Procurement Opportunity"]
    procurement_opportunity --> won["Won"]
    procurement_opportunity --> lost["Lost"]
    won --> archived["Archived"]
    lost --> archived
```

- Invalid jumps (e.g. `identified → won`) fail loudly with `BAD_USER_INPUT`.
- Every opportunity links cleanly to an existing Municipal360 product (`target_product_code` FK → `control.module.code`) and MDB municipality (`demarcation_code`).
- Structured commercial reviews (`OpportunityAssessment`) capture `commercial_score_note`, `risk_summary`, `go_no_go_recommendation` (`go | hold | no_go`), and `recommended_next_steps`, appending an `opportunity.assessed` event to the activity timeline.

---

## 5. Synthetic Data & POPIA Controls (`AGENTS.md` C7, C8)

- All Sprint 5 tables carry `is_synthetic BOOLEAN NOT NULL DEFAULT false`. Query endpoints default to `includeSynthetic: false` so synthetic test/demonstration records are never mixed with verified public intelligence unless explicitly toggled (and visibly badged `SYNTHETIC` in the UI).
- No real personal information (ID numbers, personal emails, mobile numbers, private addresses) may be recorded in `research_document`, `research_finding`, `evidence_reference`, `municipal_technology_investment`, or `business_opportunity`. `owner_subject`, `created_by`, and `verified_by` store OIDC subject identifiers only.
