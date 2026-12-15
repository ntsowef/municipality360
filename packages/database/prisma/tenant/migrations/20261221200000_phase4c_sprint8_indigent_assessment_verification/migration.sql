-- Phase 4C — Sprint 8: M360 Indigent Eligibility Assessment, Document Verification,
-- Simulated External Verification (Non-Auto-Reject) & Field Verification
-- (6 forced-RLS tenant tables)

-- CreateEnum
CREATE TYPE "tenant"."IncomeSourceType" AS ENUM ('salary_wage', 'old_age_pension', 'disability_grant', 'child_support_grant', 'informal_trade', 'rental_or_other', 'zero_declared', 'undeclared');

-- CreateEnum
CREATE TYPE "tenant"."DocumentVerificationStatus" AS ENUM ('pending', 'verified', 'alternative_accepted', 'clarification_requested', 'unverifiable');

-- CreateEnum
CREATE TYPE "tenant"."VerificationProviderType" AS ENUM ('identity_simulated', 'income_tax_simulated', 'social_grant_simulated', 'electricity_utility_simulated', 'municipal_valuation_internal');

-- CreateEnum
CREATE TYPE "tenant"."VerificationRequestStatus" AS ENUM ('pending', 'completed', 'unavailable', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."VerificationOutcome" AS ENUM ('verified_match', 'discrepancy_flagged', 'no_record_found', 'provider_unavailable', 'manual_review_required');

-- CreateEnum
CREATE TYPE "tenant"."FieldVerificationStatus" AS ENUM ('scheduled', 'in_progress', 'completed_confirmed', 'completed_discrepancy', 'resident_unavailable', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."EligibilityOutcome" AS ENUM ('meets_criteria_for_review', 'exceeds_threshold_review', 'manual_review_required', 'insufficient_information');

-- CreateEnum
CREATE TYPE "tenant"."SocioeconomicVulnerabilityBand" AS ENUM ('priority_vulnerable', 'elevated_vulnerability', 'standard_assessment', 'incomplete_profile');

-- CreateTable
CREATE TABLE "tenant"."income_declaration" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "household_member_id" UUID,
    "declaration_ref" VARCHAR(100) NOT NULL,
    "source_type" "tenant"."IncomeSourceType" NOT NULL,
    "declared_monthly_amount_zar" DECIMAL(18,2),
    "document_id" UUID,
    "document_verification_status" "tenant"."DocumentVerificationStatus" NOT NULL DEFAULT 'pending',
    "verified_by" VARCHAR(255),
    "verified_at" TIMESTAMPTZ(6),
    "notes" TEXT,
    "recorded_by" VARCHAR(255) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "income_declaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."socioeconomic_assessment" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "household_id" UUID NOT NULL,
    "assessment_ref" VARCHAR(100) NOT NULL,
    "declared_household_size" INTEGER NOT NULL,
    "recorded_member_count" INTEGER NOT NULL,
    "total_declared_monthly_income_zar" DECIMAL(18,2),
    "undeclared_member_count" INTEGER NOT NULL DEFAULT 0,
    "minor_count" INTEGER NOT NULL DEFAULT 0,
    "pensioner_count" INTEGER NOT NULL DEFAULT 0,
    "disabled_count" INTEGER NOT NULL DEFAULT 0,
    "grant_recipient_count" INTEGER NOT NULL DEFAULT 0,
    "working_age_adult_count" INTEGER NOT NULL DEFAULT 0,
    "dependency_ratio" DECIMAL(8,4),
    "vulnerability_band" "tenant"."SocioeconomicVulnerabilityBand" NOT NULL,
    "vulnerability_factors_json" JSONB NOT NULL DEFAULT '[]',
    "dwelling_assessment_json" JSONB NOT NULL DEFAULT '{}',
    "assessed_by" VARCHAR(255) NOT NULL,
    "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "socioeconomic_assessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."eligibility_assessment" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "policy_version_id" UUID NOT NULL,
    "assessment_ref" VARCHAR(100) NOT NULL,
    "policy_snapshot_sha256" VARCHAR(64) NOT NULL,
    "assessment_snapshot_sha256" VARCHAR(64) NOT NULL,
    "total_assessed_monthly_income_zar" DECIMAL(18,2),
    "policy_income_threshold_zar" DECIMAL(18,2) NOT NULL,
    "property_market_valuation_zar" DECIMAL(18,2),
    "policy_property_value_threshold_zar" DECIMAL(18,2),
    "has_missing_income_data" BOOLEAN NOT NULL DEFAULT false,
    "has_unavailable_external_verification" BOOLEAN NOT NULL DEFAULT false,
    "criteria_results_json" JSONB NOT NULL DEFAULT '[]',
    "recommended_outcome" "tenant"."EligibilityOutcome" NOT NULL,
    "summary_reason" TEXT NOT NULL,
    "requires_authorised_review" BOOLEAN NOT NULL DEFAULT true,
    "indicator_only" BOOLEAN NOT NULL DEFAULT true,
    "assessed_by" VARCHAR(255) NOT NULL,
    "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" VARCHAR(255),
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "eligibility_assessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."verification_request" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "subject_member_id" UUID,
    "request_ref" VARCHAR(100) NOT NULL,
    "provider_type" "tenant"."VerificationProviderType" NOT NULL,
    "subject_ref_masked" VARCHAR(160) NOT NULL,
    "authorisation_basis" VARCHAR(300) NOT NULL,
    "is_simulated_adapter" BOOLEAN NOT NULL DEFAULT true,
    "status" "tenant"."VerificationRequestStatus" NOT NULL DEFAULT 'pending',
    "requested_by" VARCHAR(255) NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "correlation_id" VARCHAR(120) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "verification_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."verification_result" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "verification_request_id" UUID NOT NULL,
    "outcome" "tenant"."VerificationOutcome" NOT NULL,
    "provider_available" BOOLEAN NOT NULL DEFAULT true,
    "auto_rejection_prohibited" BOOLEAN NOT NULL DEFAULT true,
    "summary_message" TEXT NOT NULL,
    "evidence_payload_json" JSONB NOT NULL DEFAULT '{}',
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" VARCHAR(255),
    "reviewed_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."field_verification" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "household_id" UUID NOT NULL,
    "visit_ref" VARCHAR(100) NOT NULL,
    "assigned_officer" VARCHAR(160) NOT NULL,
    "scheduled_date" DATE NOT NULL,
    "visited_at" TIMESTAMPTZ(6),
    "ward_code" VARCHAR(64) NOT NULL,
    "status" "tenant"."FieldVerificationStatus" NOT NULL DEFAULT 'scheduled',
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "residency_confirmed" BOOLEAN,
    "dwelling_confirmed" BOOLEAN,
    "household_composition_confirmed" BOOLEAN,
    "evidence_document_ids" JSONB NOT NULL DEFAULT '[]',
    "field_notes" TEXT,
    "completed_by" VARCHAR(255),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "field_verification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inc_decl_muni_app_idx" ON "tenant"."income_declaration"("municipality_id", "application_id");
CREATE INDEX "inc_decl_muni_docstat_idx" ON "tenant"."income_declaration"("municipality_id", "document_verification_status");
CREATE UNIQUE INDEX "inc_decl_muni_id_key" ON "tenant"."income_declaration"("municipality_id", "id");
CREATE UNIQUE INDEX "inc_decl_muni_ref_key" ON "tenant"."income_declaration"("municipality_id", "declaration_ref");

CREATE INDEX "soc_assess_app_at_idx" ON "tenant"."socioeconomic_assessment"("municipality_id", "application_id", "assessed_at");
CREATE UNIQUE INDEX "soc_assess_muni_id_key" ON "tenant"."socioeconomic_assessment"("municipality_id", "id");
CREATE UNIQUE INDEX "soc_assess_muni_ref_key" ON "tenant"."socioeconomic_assessment"("municipality_id", "assessment_ref");

CREATE INDEX "elig_assess_app_at_idx" ON "tenant"."eligibility_assessment"("municipality_id", "application_id", "assessed_at");
CREATE INDEX "elig_assess_out_idx" ON "tenant"."eligibility_assessment"("municipality_id", "recommended_outcome");
CREATE UNIQUE INDEX "elig_assess_muni_id_key" ON "tenant"."eligibility_assessment"("municipality_id", "id");
CREATE UNIQUE INDEX "elig_assess_muni_ref_key" ON "tenant"."eligibility_assessment"("municipality_id", "assessment_ref");

CREATE INDEX "ver_req_app_prov_idx" ON "tenant"."verification_request"("municipality_id", "application_id", "provider_type");
CREATE INDEX "ver_req_muni_stat_idx" ON "tenant"."verification_request"("municipality_id", "status");
CREATE UNIQUE INDEX "ver_req_muni_id_key" ON "tenant"."verification_request"("municipality_id", "id");
CREATE UNIQUE INDEX "ver_req_muni_ref_key" ON "tenant"."verification_request"("municipality_id", "request_ref");

CREATE INDEX "ver_res_req_idx" ON "tenant"."verification_result"("municipality_id", "verification_request_id");
CREATE INDEX "ver_res_out_idx" ON "tenant"."verification_result"("municipality_id", "outcome");
CREATE UNIQUE INDEX "ver_res_muni_id_key" ON "tenant"."verification_result"("municipality_id", "id");

CREATE INDEX "fld_ver_app_idx" ON "tenant"."field_verification"("municipality_id", "application_id");
CREATE INDEX "fld_ver_stat_ward_idx" ON "tenant"."field_verification"("municipality_id", "status", "ward_code");
CREATE UNIQUE INDEX "fld_ver_muni_id_key" ON "tenant"."field_verification"("municipality_id", "id");
CREATE UNIQUE INDEX "fld_ver_muni_ref_key" ON "tenant"."field_verification"("municipality_id", "visit_ref");

-- AddForeignKey
ALTER TABLE "tenant"."income_declaration" ADD CONSTRAINT "inc_decl_app_fkey" FOREIGN KEY ("municipality_id", "application_id") REFERENCES "tenant"."indigent_application"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant"."income_declaration" ADD CONSTRAINT "inc_decl_mem_fkey" FOREIGN KEY ("municipality_id", "household_member_id") REFERENCES "tenant"."household_member"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant"."income_declaration" ADD CONSTRAINT "inc_decl_doc_fkey" FOREIGN KEY ("municipality_id", "document_id") REFERENCES "tenant"."document"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."socioeconomic_assessment" ADD CONSTRAINT "soc_assess_app_fkey" FOREIGN KEY ("municipality_id", "application_id") REFERENCES "tenant"."indigent_application"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant"."socioeconomic_assessment" ADD CONSTRAINT "soc_assess_hh_fkey" FOREIGN KEY ("municipality_id", "household_id") REFERENCES "tenant"."household"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."eligibility_assessment" ADD CONSTRAINT "elig_assess_app_fkey" FOREIGN KEY ("municipality_id", "application_id") REFERENCES "tenant"."indigent_application"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant"."eligibility_assessment" ADD CONSTRAINT "elig_assess_pol_ver_fkey" FOREIGN KEY ("municipality_id", "policy_version_id") REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."verification_request" ADD CONSTRAINT "ver_req_app_fkey" FOREIGN KEY ("municipality_id", "application_id") REFERENCES "tenant"."indigent_application"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant"."verification_request" ADD CONSTRAINT "ver_req_mem_fkey" FOREIGN KEY ("municipality_id", "subject_member_id") REFERENCES "tenant"."household_member"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."verification_result" ADD CONSTRAINT "ver_res_req_fkey" FOREIGN KEY ("municipality_id", "verification_request_id") REFERENCES "tenant"."verification_request"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."field_verification" ADD CONSTRAINT "fld_ver_app_fkey" FOREIGN KEY ("municipality_id", "application_id") REFERENCES "tenant"."indigent_application"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant"."field_verification" ADD CONSTRAINT "fld_ver_hh_fkey" FOREIGN KEY ("municipality_id", "household_id") REFERENCES "tenant"."household"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Hand-maintained SQL below this line (CHECK constraints, DB SoD, forced RLS & grants)
-- =============================================================================

ALTER TABLE "tenant"."income_declaration"
  ADD CONSTRAINT "inc_decl_amt_nonneg_chk"
  CHECK ("declared_monthly_amount_zar" IS NULL OR "declared_monthly_amount_zar" >= 0);

ALTER TABLE "tenant"."socioeconomic_assessment"
  ADD CONSTRAINT "soc_assess_size_pos_chk"
  CHECK ("declared_household_size" >= 1 AND "recorded_member_count" >= 0 AND "undeclared_member_count" >= 0);

ALTER TABLE "tenant"."eligibility_assessment"
  ADD CONSTRAINT "elig_assess_thresh_pos_chk"
  CHECK ("policy_income_threshold_zar" > 0 AND ("total_assessed_monthly_income_zar" IS NULL OR "total_assessed_monthly_income_zar" >= 0)),
  ADD CONSTRAINT "elig_assess_human_review_chk"
  CHECK ("requires_authorised_review" = true),
  ADD CONSTRAINT "elig_assess_ind_only_chk"
  CHECK ("indicator_only" = true),
  ADD CONSTRAINT "elig_assess_sod_chk"
  CHECK ("reviewed_by" IS NULL OR lower(trim("reviewed_by")) <> lower(trim("assessed_by")));

ALTER TABLE "tenant"."verification_result"
  ADD CONSTRAINT "ver_res_no_autoreject_chk"
  CHECK ("auto_rejection_prohibited" = true);

-- Forced PostgreSQL Row-Level Security & m360_app role grants
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'income_declaration',
    'socioeconomic_assessment',
    'eligibility_assessment',
    'verification_request',
    'verification_result',
    'field_verification'
  ]
  LOOP
    EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
      tbl || '_tenant_isolation',
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON tenant.%I TO m360_app', tbl);
  END LOOP;
END
$$;
