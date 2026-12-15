-- CreateEnum
CREATE TYPE "tenant"."EvidenceCategory" AS ENUM ('document', 'source_transaction', 'calculation_record', 'photograph', 'financial_report', 'completion_record', 'other');

-- CreateEnum
CREATE TYPE "tenant"."EvidenceItemStatus" AS ENUM ('pending_review', 'adequate', 'inadequate', 'superseded');

-- CreateEnum
CREATE TYPE "tenant"."PortfolioCompletenessStatus" AS ENUM ('complete', 'missing_evidence', 'inadequate_evidence', 'pending_review');

-- CreateEnum
CREATE TYPE "tenant"."EvidenceReferenceEntityType" AS ENUM ('calculation_execution', 'canonical_service_request', 'canonical_work_order', 'service_resolution', 'revenue_recovery', 'financial_exposure', 'mfa_fact', 'document', 'external_record');

-- CreateEnum
CREATE TYPE "tenant"."VerificationTier" AS ENUM ('management_review', 'internal_review', 'external_readiness');

-- CreateEnum
CREATE TYPE "tenant"."EvidenceVerificationStatus" AS ENUM ('pending', 'verified', 'verified_with_findings', 'missing_evidence', 'inadequate_evidence', 'reconciliation_exception_raised');

-- CreateEnum
CREATE TYPE "tenant"."GovernanceReportSnapshotType" AS ENUM ('sdbip_quarterly', 'mid_year_assessment', 'annual_performance_evidence', 'organisational_scorecard', 'evidence_verification_pack');

-- CreateEnum
CREATE TYPE "tenant"."ReportSnapshotApprovalStatus" AS ENUM ('draft', 'approved', 'superseded');

-- CreateTable
CREATE TABLE "tenant"."evidence_portfolio" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "portfolio_ref" VARCHAR(120) NOT NULL,
    "indicator_result_id" UUID NOT NULL,
    "performance_submission_id" UUID,
    "title" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "required_categories_json" JSONB NOT NULL DEFAULT '[]',
    "minimum_item_count" INTEGER NOT NULL DEFAULT 1,
    "completeness_status" "tenant"."PortfolioCompletenessStatus" NOT NULL DEFAULT 'missing_evidence',
    "completeness_summary" TEXT,
    "created_by" VARCHAR(255) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_portfolio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."evidence_item" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "portfolio_id" UUID NOT NULL,
    "item_ref" VARCHAR(120) NOT NULL,
    "category" "tenant"."EvidenceCategory" NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "document_id" UUID,
    "source_system_code" VARCHAR(80) NOT NULL,
    "source_record_ref" VARCHAR(160) NOT NULL,
    "reporting_period_code" VARCHAR(24) NOT NULL,
    "checksum_sha256" CHAR(64) NOT NULL,
    "version_number" INTEGER NOT NULL DEFAULT 1,
    "supersedes_item_id" UUID,
    "verification_status" "tenant"."EvidenceItemStatus" NOT NULL DEFAULT 'pending_review',
    "verification_comment" TEXT,
    "uploaded_by" VARCHAR(255) NOT NULL,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_by" VARCHAR(255),
    "verified_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."evidence_reference" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "evidence_item_id" UUID NOT NULL,
    "target_entity_type" "tenant"."EvidenceReferenceEntityType" NOT NULL,
    "target_entity_id" VARCHAR(160) NOT NULL,
    "source_system_code" VARCHAR(80) NOT NULL,
    "source_record_ref" VARCHAR(160) NOT NULL,
    "reporting_period_code" VARCHAR(24) NOT NULL,
    "notes" TEXT,
    "reference_sha256" CHAR(64) NOT NULL,
    "created_by" VARCHAR(255) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_reference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."evidence_verification" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "verification_ref" VARCHAR(120) NOT NULL,
    "portfolio_id" UUID NOT NULL,
    "indicator_result_id" UUID NOT NULL,
    "verification_tier" "tenant"."VerificationTier" NOT NULL,
    "verification_status" "tenant"."EvidenceVerificationStatus" NOT NULL,
    "completeness_status" "tenant"."PortfolioCompletenessStatus" NOT NULL,
    "reported_value" DECIMAL(18,4),
    "calculated_value" DECIMAL(18,4),
    "variance_value" DECIMAL(18,4),
    "findings_count" INTEGER NOT NULL DEFAULT 0,
    "findings_json" JSONB NOT NULL DEFAULT '[]',
    "reviewer_notes" TEXT NOT NULL,
    "non_endorsement_notice" TEXT NOT NULL,
    "exception_id" UUID,
    "submitted_by_ref" VARCHAR(255),
    "verified_by" VARCHAR(255) NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verification_sha256" CHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."governance_report_snapshot" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "snapshot_code" VARCHAR(100) NOT NULL,
    "snapshot_type" "tenant"."GovernanceReportSnapshotType" NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "performance_plan_version_id" UUID NOT NULL,
    "reporting_period_code" VARCHAR(24) NOT NULL,
    "financial_year_end" INTEGER NOT NULL,
    "version_number" INTEGER NOT NULL DEFAULT 1,
    "approval_status" "tenant"."ReportSnapshotApprovalStatus" NOT NULL DEFAULT 'draft',
    "payload_json" JSONB NOT NULL,
    "source_references_json" JSONB NOT NULL DEFAULT '[]',
    "payload_sha256" CHAR(64) NOT NULL,
    "notes" TEXT,
    "approval_notes" TEXT,
    "generated_by" VARCHAR(255) NOT NULL,
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by" VARCHAR(255),
    "approved_at" TIMESTAMPTZ(6),
    "is_demonstration_snapshot" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "governance_report_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ev_port_comp_upd_idx" ON "tenant"."evidence_portfolio"("municipality_id", "completeness_status", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "ev_port_muni_id_key" ON "tenant"."evidence_portfolio"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ev_port_muni_ref_key" ON "tenant"."evidence_portfolio"("municipality_id", "portfolio_ref");

-- CreateIndex
CREATE UNIQUE INDEX "ev_port_muni_res_key" ON "tenant"."evidence_portfolio"("municipality_id", "indicator_result_id");

-- CreateIndex
CREATE INDEX "ev_item_port_stat_idx" ON "tenant"."evidence_item"("municipality_id", "portfolio_id", "verification_status");

-- CreateIndex
CREATE INDEX "ev_item_doc_idx" ON "tenant"."evidence_item"("municipality_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "ev_item_muni_id_key" ON "tenant"."evidence_item"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ev_item_port_ref_ver_key" ON "tenant"."evidence_item"("municipality_id", "portfolio_id", "item_ref", "version_number");

-- CreateIndex
CREATE INDEX "ev_ref_item_idx" ON "tenant"."evidence_reference"("municipality_id", "evidence_item_id");

-- CreateIndex
CREATE INDEX "ev_ref_src_rec_idx" ON "tenant"."evidence_reference"("municipality_id", "source_system_code", "source_record_ref");

-- CreateIndex
CREATE UNIQUE INDEX "ev_ref_muni_id_key" ON "tenant"."evidence_reference"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "ev_ver_port_at_idx" ON "tenant"."evidence_verification"("municipality_id", "portfolio_id", "verified_at");

-- CreateIndex
CREATE INDEX "ev_ver_stat_tier_idx" ON "tenant"."evidence_verification"("municipality_id", "verification_status", "verification_tier");

-- CreateIndex
CREATE INDEX "ev_ver_exc_idx" ON "tenant"."evidence_verification"("municipality_id", "exception_id");

-- CreateIndex
CREATE UNIQUE INDEX "ev_ver_muni_id_key" ON "tenant"."evidence_verification"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ev_ver_muni_ref_key" ON "tenant"."evidence_verification"("municipality_id", "verification_ref");

-- CreateIndex
CREATE INDEX "gov_snap_plan_per_idx" ON "tenant"."governance_report_snapshot"("municipality_id", "performance_plan_version_id", "reporting_period_code");

-- CreateIndex
CREATE INDEX "gov_snap_stat_at_idx" ON "tenant"."governance_report_snapshot"("municipality_id", "approval_status", "generated_at");

-- CreateIndex
CREATE UNIQUE INDEX "gov_snap_muni_id_key" ON "tenant"."governance_report_snapshot"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "gov_snap_code_ver_key" ON "tenant"."governance_report_snapshot"("municipality_id", "snapshot_code", "version_number");

-- AddForeignKey
ALTER TABLE "tenant"."evidence_portfolio" ADD CONSTRAINT "ev_port_res_fkey" FOREIGN KEY ("municipality_id", "indicator_result_id") REFERENCES "tenant"."indicator_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_portfolio" ADD CONSTRAINT "ev_port_sub_fkey" FOREIGN KEY ("municipality_id", "performance_submission_id") REFERENCES "tenant"."performance_submission"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_item" ADD CONSTRAINT "ev_item_port_fkey" FOREIGN KEY ("municipality_id", "portfolio_id") REFERENCES "tenant"."evidence_portfolio"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_item" ADD CONSTRAINT "ev_item_doc_fkey" FOREIGN KEY ("municipality_id", "document_id") REFERENCES "tenant"."document"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_item" ADD CONSTRAINT "ev_item_sup_fkey" FOREIGN KEY ("municipality_id", "supersedes_item_id") REFERENCES "tenant"."evidence_item"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_reference" ADD CONSTRAINT "ev_ref_item_fkey" FOREIGN KEY ("municipality_id", "evidence_item_id") REFERENCES "tenant"."evidence_item"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_verification" ADD CONSTRAINT "ev_ver_port_fkey" FOREIGN KEY ("municipality_id", "portfolio_id") REFERENCES "tenant"."evidence_portfolio"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_verification" ADD CONSTRAINT "ev_ver_res_fkey" FOREIGN KEY ("municipality_id", "indicator_result_id") REFERENCES "tenant"."indicator_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."evidence_verification" ADD CONSTRAINT "ev_ver_exc_fkey" FOREIGN KEY ("municipality_id", "exception_id") REFERENCES "tenant"."exception"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."governance_report_snapshot" ADD CONSTRAINT "gov_snap_plan_ver_fkey" FOREIGN KEY ("municipality_id", "performance_plan_version_id") REFERENCES "tenant"."performance_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Hand-written: CHECK constraints, DB maker-checker SoD, SHA-256 verification, and forced RLS ----

ALTER TABLE "tenant"."evidence_portfolio"
  ADD CONSTRAINT "ev_port_min_items_chk"
  CHECK ("minimum_item_count" >= 1);

ALTER TABLE "tenant"."evidence_item"
  ADD CONSTRAINT "ev_item_ver_pos_chk"
  CHECK ("version_number" >= 1);

ALTER TABLE "tenant"."evidence_item"
  ADD CONSTRAINT "ev_item_sha256_chk"
  CHECK ("checksum_sha256" ~ '^[0-9a-f]{64}$');

-- Database-level Segregation of Duties on evidence item review (verified_by != uploaded_by; Phase 5 §13)
ALTER TABLE "tenant"."evidence_item"
  ADD CONSTRAINT "ev_item_sod_chk"
  CHECK ("verified_by" IS NULL OR lower(trim("verified_by")) <> lower(trim("uploaded_by")));

ALTER TABLE "tenant"."evidence_reference"
  ADD CONSTRAINT "ev_ref_sha256_chk"
  CHECK ("reference_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."evidence_verification"
  ADD CONSTRAINT "ev_ver_findings_nonneg_chk"
  CHECK ("findings_count" >= 0);

ALTER TABLE "tenant"."evidence_verification"
  ADD CONSTRAINT "ev_ver_sha256_chk"
  CHECK ("verification_sha256" ~ '^[0-9a-f]{64}$');

-- Database-level Segregation of Duties on performance verification (verified_by != submitted_by_ref; Phase 5 §14)
ALTER TABLE "tenant"."evidence_verification"
  ADD CONSTRAINT "ev_ver_sod_chk"
  CHECK ("submitted_by_ref" IS NULL OR lower(trim("verified_by")) <> lower(trim("submitted_by_ref")));

ALTER TABLE "tenant"."governance_report_snapshot"
  ADD CONSTRAINT "gov_rep_snap_ver_pos_chk"
  CHECK ("version_number" >= 1 AND "financial_year_end" BETWEEN 2000 AND 2100);

ALTER TABLE "tenant"."governance_report_snapshot"
  ADD CONSTRAINT "gov_rep_snap_sha256_chk"
  CHECK ("payload_sha256" ~ '^[0-9a-f]{64}$');

-- Database-level Segregation of Duties on immutable report snapshot approval (approved_by != generated_by; Phase 5 §12, §29)
ALTER TABLE "tenant"."governance_report_snapshot"
  ADD CONSTRAINT "gov_rep_snap_sod_chk"
  CHECK ("approved_by" IS NULL OR lower(trim("approved_by")) <> lower(trim("generated_by")));

-- Forced PostgreSQL Row-Level Security (ADR-0015) across all 5 Sprint 4 Governance tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'evidence_portfolio',
    'evidence_item',
    'evidence_reference',
    'evidence_verification',
    'governance_report_snapshot'
  ]
  LOOP
    EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;
