-- Phase 2 Sprint 5: Research Documents, Findings/Evidence, Municipal Technology Landscape & Internal Business Opportunities
-- Zero Prisma 7 drift: all enums, tables, indexes, and FKs match packages/database/prisma/schema.prisma exactly.

CREATE TYPE "control"."OpportunityStage" AS ENUM (
  'identified',
  'researching',
  'validated',
  'qualified',
  'proposal_preparation',
  'procurement_opportunity',
  'won',
  'lost',
  'archived'
);

CREATE TYPE "control"."OpportunityEffort" AS ENUM ('low', 'medium', 'high', 'multi_year');

CREATE TYPE "control"."OpportunityDataAvailability" AS ENUM (
  'public_only',
  'partial_documented',
  'requires_discovery'
);

CREATE TYPE "control"."OpportunityFeasibility" AS ENUM ('unassessed', 'low', 'moderate', 'high');

CREATE TYPE "control"."OpportunityProcurementStatus" AS ENUM (
  'no_active_tender',
  'rfi_expected',
  'active_tender',
  'transversal_panel',
  'direct_engagement'
);

CREATE TYPE "control"."OpportunityRecommendation" AS ENUM ('go', 'hold', 'no_go', 'needs_research');

CREATE TYPE "reference"."ResearchDocumentCategory" AS ENUM (
  'annual_report',
  'idp',
  'sdbip',
  'budget',
  'business_plan',
  'audit_report',
  'procurement_specification',
  'mtsr_document',
  'other'
);

CREATE TYPE "reference"."DocumentExtractionStatus" AS ENUM (
  'pending',
  'processing',
  'extracted',
  'failed',
  'manual_only'
);

CREATE TYPE "reference"."ResearchVerificationStatus" AS ENUM ('unverified', 'verified', 'disputed');

CREATE TYPE "reference"."ResearchFindingDomain" AS ENUM (
  'financial_health',
  'infrastructure_maintenance',
  'revenue_billing',
  'water_sanitation',
  'energy',
  'procurement',
  'technology_landscape',
  'governance_audit',
  'service_delivery'
);

CREATE TYPE "reference"."ResearchFindingSeverity" AS ENUM ('info', 'watch', 'elevated', 'critical');

CREATE TYPE "reference"."EvidenceSourceType" AS ENUM (
  'research_document',
  'financial_fact',
  'procurement_process',
  'public_url',
  'audit_report'
);

CREATE TYPE "reference"."TechLandscapeCategory" AS ENUM (
  'erp',
  'crm',
  'gis',
  'field_services',
  'billing',
  'asset_management',
  'fleet_management',
  'procurement',
  'cybersecurity',
  'cloud_infrastructure'
);

CREATE TYPE "reference"."TechVerificationStatus" AS ENUM ('confirmed', 'research_hypothesis', 'retired');

CREATE TABLE "control"."business_opportunity" (
  "id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "demarcation_code" VARCHAR(10) NOT NULL,
  "title" VARCHAR(300) NOT NULL,
  "operational_problem" TEXT NOT NULL,
  "supporting_evidence_json" JSONB,
  "existing_tech_summary" TEXT,
  "proposed_intervention" TEXT NOT NULL,
  "target_product_code" VARCHAR(40) NOT NULL,
  "potential_sponsor" VARCHAR(200),
  "estimated_effort" "control"."OpportunityEffort" NOT NULL DEFAULT 'medium',
  "data_availability" "control"."OpportunityDataAvailability" NOT NULL DEFAULT 'public_only',
  "integration_dependencies" TEXT,
  "commercial_feasibility" "control"."OpportunityFeasibility" NOT NULL DEFAULT 'unassessed',
  "procurement_status" "control"."OpportunityProcurementStatus" NOT NULL DEFAULT 'no_active_tender',
  "stage" "control"."OpportunityStage" NOT NULL DEFAULT 'identified',
  "owner_subject" VARCHAR(120) NOT NULL,
  "next_action" TEXT,
  "next_action_due_date" DATE,
  "activity_history_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "business_opportunity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "business_opportunity_code_key" ON "control"."business_opportunity"("code");
CREATE INDEX "business_opportunity_demarcation_code_stage_idx"
  ON "control"."business_opportunity"("demarcation_code", "stage");
CREATE INDEX "business_opportunity_target_product_code_stage_idx"
  ON "control"."business_opportunity"("target_product_code", "stage");
CREATE INDEX "business_opportunity_owner_subject_stage_idx"
  ON "control"."business_opportunity"("owner_subject", "stage");

ALTER TABLE "control"."business_opportunity"
  ADD CONSTRAINT "business_opportunity_target_product_code_fkey"
  FOREIGN KEY ("target_product_code") REFERENCES "control"."module"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "control"."opportunity_assessment" (
  "id" UUID NOT NULL,
  "opportunity_id" UUID NOT NULL,
  "assessed_by" VARCHAR(120) NOT NULL,
  "commercial_score_note" TEXT NOT NULL,
  "risk_summary" TEXT NOT NULL,
  "go_no_go_recommendation" "control"."OpportunityRecommendation" NOT NULL,
  "recommended_next_steps" TEXT NOT NULL,
  "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "opportunity_assessment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "opportunity_assessment_opportunity_id_assessed_at_idx"
  ON "control"."opportunity_assessment"("opportunity_id", "assessed_at");

ALTER TABLE "control"."opportunity_assessment"
  ADD CONSTRAINT "opportunity_assessment_opportunity_id_fkey"
  FOREIGN KEY ("opportunity_id") REFERENCES "control"."business_opportunity"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "reference"."research_document" (
  "id" UUID NOT NULL,
  "title" VARCHAR(300) NOT NULL,
  "demarcation_code" VARCHAR(10),
  "publisher" VARCHAR(200) NOT NULL,
  "financial_year_end" INTEGER,
  "publication_date" DATE,
  "document_category" "reference"."ResearchDocumentCategory" NOT NULL,
  "source_url" TEXT NOT NULL,
  "version_label" VARCHAR(60) NOT NULL DEFAULT '1.0',
  "sha256" CHAR(64),
  "storage_key" TEXT,
  "mime_type" VARCHAR(120),
  "byte_size" BIGINT,
  "extraction_status" "reference"."DocumentExtractionStatus" NOT NULL DEFAULT 'pending',
  "verification_status" "reference"."ResearchVerificationStatus" NOT NULL DEFAULT 'unverified',
  "extracted_pages_json" JSONB,
  "extraction_warning" TEXT NOT NULL,
  "verified_by" VARCHAR(120),
  "verified_at" TIMESTAMPTZ(6),
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "research_document_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "research_doc_muni_fy_cat_idx"
  ON "reference"."research_document"("demarcation_code", "financial_year_end", "document_category");
CREATE INDEX "research_document_extraction_status_verification_status_idx"
  ON "reference"."research_document"("extraction_status", "verification_status");
CREATE INDEX "research_document_is_synthetic_idx"
  ON "reference"."research_document"("is_synthetic");

CREATE TABLE "reference"."research_finding" (
  "id" UUID NOT NULL,
  "demarcation_code" VARCHAR(10),
  "financial_year_end" INTEGER,
  "title" VARCHAR(300) NOT NULL,
  "summary" TEXT NOT NULL,
  "domain" "reference"."ResearchFindingDomain" NOT NULL,
  "severity" "reference"."ResearchFindingSeverity" NOT NULL DEFAULT 'info',
  "verification_status" "reference"."ResearchVerificationStatus" NOT NULL DEFAULT 'unverified',
  "created_by" VARCHAR(120) NOT NULL,
  "verified_by" VARCHAR(120),
  "verified_at" TIMESTAMPTZ(6),
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "research_finding_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "research_finding_muni_fy_domain_idx"
  ON "reference"."research_finding"("demarcation_code", "financial_year_end", "domain");
CREATE INDEX "research_finding_verification_status_severity_idx"
  ON "reference"."research_finding"("verification_status", "severity");
CREATE INDEX "research_finding_is_synthetic_idx"
  ON "reference"."research_finding"("is_synthetic");

CREATE TABLE "reference"."evidence_reference" (
  "id" UUID NOT NULL,
  "finding_id" UUID NOT NULL,
  "document_id" UUID,
  "procurement_process_id" UUID,
  "source_type" "reference"."EvidenceSourceType" NOT NULL,
  "source_title" VARCHAR(300) NOT NULL,
  "source_url" TEXT NOT NULL,
  "page_number" INTEGER,
  "excerpt" TEXT,
  "verification_status" "reference"."ResearchVerificationStatus" NOT NULL DEFAULT 'unverified',
  "verified_by" VARCHAR(120),
  "verified_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "evidence_reference_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "evidence_reference_finding_id_idx" ON "reference"."evidence_reference"("finding_id");
CREATE INDEX "evidence_reference_document_id_idx" ON "reference"."evidence_reference"("document_id");
CREATE INDEX "evidence_reference_procurement_process_id_idx"
  ON "reference"."evidence_reference"("procurement_process_id");

ALTER TABLE "reference"."evidence_reference"
  ADD CONSTRAINT "evidence_reference_finding_id_fkey"
  FOREIGN KEY ("finding_id") REFERENCES "reference"."research_finding"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "reference"."evidence_reference"
  ADD CONSTRAINT "evidence_reference_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "reference"."research_document"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reference"."evidence_reference"
  ADD CONSTRAINT "evidence_reference_procurement_process_id_fkey"
  FOREIGN KEY ("procurement_process_id") REFERENCES "reference"."procurement_process"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "reference"."technology_system" (
  "id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "product_name" VARCHAR(200) NOT NULL,
  "vendor_name" VARCHAR(200) NOT NULL,
  "category" "reference"."TechLandscapeCategory" NOT NULL,
  "business_domain" VARCHAR(120) NOT NULL,
  "integration_capabilities" TEXT,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "technology_system_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "technology_system_code_key" ON "reference"."technology_system"("code");
CREATE INDEX "technology_system_category_vendor_name_idx"
  ON "reference"."technology_system"("category", "vendor_name");
CREATE INDEX "technology_system_is_synthetic_idx"
  ON "reference"."technology_system"("is_synthetic");

CREATE TABLE "reference"."municipal_technology_investment" (
  "id" UUID NOT NULL,
  "demarcation_code" VARCHAR(10) NOT NULL,
  "technology_system_id" UUID NOT NULL,
  "implementation_partner" VARCHAR(200),
  "business_domain" VARCHAR(120) NOT NULL,
  "contract_reference" VARCHAR(160),
  "procurement_process_id" UUID,
  "published_contract_value" DECIMAL(20,2),
  "published_value_currency" VARCHAR(10),
  "published_start_date" DATE,
  "published_end_date" DATE,
  "integration_notes" TEXT,
  "evidence_sources_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "verification_status" "reference"."TechVerificationStatus" NOT NULL DEFAULT 'research_hypothesis',
  "verification_date" TIMESTAMPTZ(6),
  "verified_by" VARCHAR(120),
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "municipal_technology_investment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "muni_tech_invest_muni_sys_domain_key"
  ON "reference"."municipal_technology_investment"("demarcation_code", "technology_system_id", "business_domain");
CREATE INDEX "municipal_technology_investment_demarcation_code_verificati_idx"
  ON "reference"."municipal_technology_investment"("demarcation_code", "verification_status");
CREATE INDEX "municipal_technology_investment_is_synthetic_idx"
  ON "reference"."municipal_technology_investment"("is_synthetic");

ALTER TABLE "reference"."municipal_technology_investment"
  ADD CONSTRAINT "municipal_technology_investment_technology_system_id_fkey"
  FOREIGN KEY ("technology_system_id") REFERENCES "reference"."technology_system"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reference"."municipal_technology_investment"
  ADD CONSTRAINT "municipal_technology_investment_procurement_process_id_fkey"
  FOREIGN KEY ("procurement_process_id") REFERENCES "reference"."procurement_process"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Below-the-marker hand-maintained PostgreSQL constraints & least-privilege grants (ADR-0016)

ALTER TABLE "reference"."evidence_reference"
  ADD CONSTRAINT "evidence_reference_page_number_pos_chk"
  CHECK ("page_number" IS NULL OR "page_number" > 0);

ALTER TABLE "reference"."research_document"
  ADD CONSTRAINT "research_document_byte_size_nonneg_chk"
  CHECK ("byte_size" IS NULL OR "byte_size" >= 0);

ALTER TABLE "reference"."municipal_technology_investment"
  ADD CONSTRAINT "muni_tech_investment_value_nonneg_chk"
  CHECK ("published_contract_value" IS NULL OR "published_contract_value" >= 0);

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "control"."business_opportunity",
  "control"."opportunity_assessment",
  "reference"."research_document",
  "reference"."research_finding",
  "reference"."evidence_reference",
  "reference"."technology_system",
  "reference"."municipal_technology_investment"
TO m360_app;
