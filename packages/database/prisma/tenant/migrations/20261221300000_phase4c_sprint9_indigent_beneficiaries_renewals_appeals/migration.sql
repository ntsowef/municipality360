-- Phase 4C — Sprint 9: M360 Indigent Beneficiary Registration, Workflow Approvals
-- with SoD, Renewals, Reassessments & Independent Appeals
-- 6 forced-RLS tenant tables + nullable decision columns & SoD/reason CHECKs on indigent_application.

-- =============================================================================
-- 1. Enums
-- =============================================================================

CREATE TYPE "tenant"."BeneficiaryStatus" AS ENUM (
  'active',
  'suspended',
  'deregistered',
  'deceased_or_relocated',
  'archived'
);

CREATE TYPE "tenant"."IndigentRegistrationStatus" AS ENUM (
  'active',
  'renewal_due',
  'expired',
  'suspended',
  'deregistered',
  'reinstated_on_appeal'
);

CREATE TYPE "tenant"."ApplicationDecisionOutcome" AS ENUM (
  'approved',
  'declined',
  'additional_info_requested'
);

CREATE TYPE "tenant"."RenewalApplicationStatus" AS ENUM (
  'draft',
  'submitted',
  'under_review',
  'approved',
  'declined',
  'withdrawn'
);

CREATE TYPE "tenant"."ReassessmentTriggerType" AS ENUM (
  'scheduled_annual',
  'renewal_review',
  'income_change',
  'household_change',
  'appeal_remittal',
  'audit_review'
);

CREATE TYPE "tenant"."ReassessmentStatus" AS ENUM (
  'open',
  'in_progress',
  'completed_retained',
  'completed_revised',
  'completed_deregistration_recommended'
);

CREATE TYPE "tenant"."AppealStatus" AS ENUM (
  'lodged',
  'under_review',
  'hearing_scheduled',
  'upheld',
  'overturned',
  'remitted_for_reassessment',
  'withdrawn'
);

CREATE TYPE "tenant"."AppealDecisionOutcome" AS ENUM (
  'upheld',
  'overturned',
  'remitted_for_reassessment'
);

-- =============================================================================
-- 2. Extend tenant.indigent_application with Decision Tracking Columns
-- =============================================================================

ALTER TABLE "tenant"."indigent_application"
  ADD COLUMN "decision_by" VARCHAR(255),
  ADD COLUMN "decision_at" TIMESTAMPTZ(6),
  ADD COLUMN "decline_reason_code" VARCHAR(80),
  ADD COLUMN "decision_note" TEXT,
  ADD COLUMN "decision_snapshot_sha256" VARCHAR(64);

-- =============================================================================
-- 3. Sprint 9 Tables
-- =============================================================================

CREATE TABLE "tenant"."beneficiary" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "beneficiary_ref" VARCHAR(100) NOT NULL,
  "household_id" UUID NOT NULL,
  "household_member_id" UUID,
  "primary_name_display" VARCHAR(200) NOT NULL,
  "id_type" "tenant"."IdentityDocumentType" NOT NULL,
  "id_number_hash" VARCHAR(64) NOT NULL,
  "id_last_four" VARCHAR(8),
  "account_association_mode" "tenant"."AccountAssociationMode" NOT NULL,
  "has_municipal_account" BOOLEAN NOT NULL,
  "municipal_account_ref" VARCHAR(100),
  "ward_code" VARCHAR(64) NOT NULL,
  "status" "tenant"."BeneficiaryStatus" NOT NULL DEFAULT 'active',
  "data_classification" "tenant"."DataClassification" NOT NULL DEFAULT 'restricted_pii',
  "registered_by" VARCHAR(255) NOT NULL,
  "registered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "beneficiary_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ben_muni_id_key" ON "tenant"."beneficiary"("municipality_id", "id");
CREATE UNIQUE INDEX "ben_muni_ref_key" ON "tenant"."beneficiary"("municipality_id", "beneficiary_ref");
CREATE UNIQUE INDEX "ben_muni_hh_key" ON "tenant"."beneficiary"("municipality_id", "household_id");
CREATE INDEX "ben_muni_stat_ward_idx" ON "tenant"."beneficiary"("municipality_id", "status", "ward_code");
CREATE INDEX "ben_muni_idhash_idx" ON "tenant"."beneficiary"("municipality_id", "id_number_hash");

ALTER TABLE "tenant"."beneficiary"
  ADD CONSTRAINT "ben_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."beneficiary"
  ADD CONSTRAINT "ben_mem_fkey"
    FOREIGN KEY ("municipality_id", "household_member_id")
    REFERENCES "tenant"."household_member"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."indigent_registration" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "registration_ref" VARCHAR(100) NOT NULL,
  "beneficiary_id" UUID NOT NULL,
  "household_id" UUID NOT NULL,
  "application_id" UUID NOT NULL,
  "policy_version_id" UUID NOT NULL,
  "policy_snapshot_sha256" VARCHAR(64) NOT NULL,
  "eligibility_assessment_id" UUID,
  "status" "tenant"."IndigentRegistrationStatus" NOT NULL DEFAULT 'active',
  "effective_from" DATE NOT NULL,
  "effective_to" DATE NOT NULL,
  "renewal_due_date" DATE NOT NULL,
  "submitted_by" VARCHAR(255) NOT NULL,
  "approved_by" VARCHAR(255) NOT NULL,
  "approved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approval_note" TEXT,
  "decision_snapshot_sha256" VARCHAR(64) NOT NULL,
  "suspension_reason" TEXT,
  "suspended_by" VARCHAR(255),
  "suspended_at" TIMESTAMPTZ(6),
  "deregistration_reason" TEXT,
  "deregistered_by" VARCHAR(255),
  "deregistered_at" TIMESTAMPTZ(6),
  "essential_services_protected" BOOLEAN NOT NULL DEFAULT true,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "indigent_registration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ind_reg_muni_id_key" ON "tenant"."indigent_registration"("municipality_id", "id");
CREATE UNIQUE INDEX "ind_reg_muni_ref_key" ON "tenant"."indigent_registration"("municipality_id", "registration_ref");
CREATE INDEX "ind_reg_stat_to_idx" ON "tenant"."indigent_registration"("municipality_id", "status", "effective_to");
CREATE INDEX "ind_reg_ben_idx" ON "tenant"."indigent_registration"("municipality_id", "beneficiary_id");
CREATE INDEX "ind_reg_hh_idx" ON "tenant"."indigent_registration"("municipality_id", "household_id");

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_ben_fkey"
    FOREIGN KEY ("municipality_id", "beneficiary_id")
    REFERENCES "tenant"."beneficiary"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_app_fkey"
    FOREIGN KEY ("municipality_id", "application_id")
    REFERENCES "tenant"."indigent_application"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_pol_ver_fkey"
    FOREIGN KEY ("municipality_id", "policy_version_id")
    REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_elig_fkey"
    FOREIGN KEY ("municipality_id", "eligibility_assessment_id")
    REFERENCES "tenant"."eligibility_assessment"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."renewal_application" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "renewal_ref" VARCHAR(100) NOT NULL,
  "registration_id" UUID NOT NULL,
  "beneficiary_id" UUID NOT NULL,
  "household_id" UUID NOT NULL,
  "policy_version_id" UUID NOT NULL,
  "channel" "tenant"."ApplicationChannel" NOT NULL,
  "declared_gross_monthly_income_zar" DECIMAL(18,2),
  "has_household_changes" BOOLEAN NOT NULL DEFAULT false,
  "change_summary" TEXT,
  "supporting_document_ids" JSONB NOT NULL DEFAULT '[]',
  "alternative_evidence_used" BOOLEAN NOT NULL DEFAULT false,
  "status" "tenant"."RenewalApplicationStatus" NOT NULL DEFAULT 'submitted',
  "submitted_by" VARCHAR(255) NOT NULL,
  "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_by" VARCHAR(255),
  "decided_at" TIMESTAMPTZ(6),
  "decision_reason" TEXT,
  "new_effective_from" DATE,
  "new_effective_to" DATE,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "renewal_application_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ren_app_muni_id_key" ON "tenant"."renewal_application"("municipality_id", "id");
CREATE UNIQUE INDEX "ren_app_muni_ref_key" ON "tenant"."renewal_application"("municipality_id", "renewal_ref");
CREATE INDEX "ren_app_stat_sub_idx" ON "tenant"."renewal_application"("municipality_id", "status", "submitted_at");
CREATE INDEX "ren_app_reg_idx" ON "tenant"."renewal_application"("municipality_id", "registration_id");

ALTER TABLE "tenant"."renewal_application"
  ADD CONSTRAINT "ren_app_reg_fkey"
    FOREIGN KEY ("municipality_id", "registration_id")
    REFERENCES "tenant"."indigent_registration"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."renewal_application"
  ADD CONSTRAINT "ren_app_ben_fkey"
    FOREIGN KEY ("municipality_id", "beneficiary_id")
    REFERENCES "tenant"."beneficiary"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."renewal_application"
  ADD CONSTRAINT "ren_app_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."renewal_application"
  ADD CONSTRAINT "ren_app_pol_ver_fkey"
    FOREIGN KEY ("municipality_id", "policy_version_id")
    REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."reassessment" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "reassessment_ref" VARCHAR(100) NOT NULL,
  "registration_id" UUID NOT NULL,
  "household_id" UUID NOT NULL,
  "policy_version_id" UUID NOT NULL,
  "trigger_type" "tenant"."ReassessmentTriggerType" NOT NULL,
  "trigger_reason" TEXT NOT NULL,
  "reassessed_monthly_income_zar" DECIMAL(18,2),
  "policy_income_threshold_zar" DECIMAL(18,2) NOT NULL,
  "has_missing_income_data" BOOLEAN NOT NULL DEFAULT false,
  "recommended_action" VARCHAR(80) NOT NULL,
  "requires_authorised_review" BOOLEAN NOT NULL DEFAULT true,
  "status" "tenant"."ReassessmentStatus" NOT NULL DEFAULT 'open',
  "initiated_by" VARCHAR(255) NOT NULL,
  "initiated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verified_by" VARCHAR(255),
  "verified_at" TIMESTAMPTZ(6),
  "verification_note" TEXT,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "reassessment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reass_muni_id_key" ON "tenant"."reassessment"("municipality_id", "id");
CREATE UNIQUE INDEX "reass_muni_ref_key" ON "tenant"."reassessment"("municipality_id", "reassessment_ref");
CREATE INDEX "reass_stat_trig_idx" ON "tenant"."reassessment"("municipality_id", "status", "trigger_type");
CREATE INDEX "reass_reg_idx" ON "tenant"."reassessment"("municipality_id", "registration_id");

ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_reg_fkey"
    FOREIGN KEY ("municipality_id", "registration_id")
    REFERENCES "tenant"."indigent_registration"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_pol_ver_fkey"
    FOREIGN KEY ("municipality_id", "policy_version_id")
    REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."appeal" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "appeal_ref" VARCHAR(100) NOT NULL,
  "application_id" UUID NOT NULL,
  "registration_id" UUID,
  "household_id" UUID NOT NULL,
  "policy_version_id" UUID NOT NULL,
  "appeal_grounds" TEXT NOT NULL,
  "supporting_document_ids" JSONB NOT NULL DEFAULT '[]',
  "decline_decision_ref" VARCHAR(120),
  "original_decision_by" VARCHAR(255) NOT NULL,
  "appeal_window_deadline" DATE NOT NULL,
  "is_within_window" BOOLEAN NOT NULL DEFAULT true,
  "late_submission_justification" TEXT,
  "status" "tenant"."AppealStatus" NOT NULL DEFAULT 'lodged',
  "lodged_by" VARCHAR(255) NOT NULL,
  "lodged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "appeal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "appeal_muni_id_key" ON "tenant"."appeal"("municipality_id", "id");
CREATE UNIQUE INDEX "appeal_muni_ref_key" ON "tenant"."appeal"("municipality_id", "appeal_ref");
CREATE INDEX "appeal_stat_at_idx" ON "tenant"."appeal"("municipality_id", "status", "lodged_at");
CREATE INDEX "appeal_app_idx" ON "tenant"."appeal"("municipality_id", "application_id");

ALTER TABLE "tenant"."appeal"
  ADD CONSTRAINT "appeal_app_fkey"
    FOREIGN KEY ("municipality_id", "application_id")
    REFERENCES "tenant"."indigent_application"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."appeal"
  ADD CONSTRAINT "appeal_reg_fkey"
    FOREIGN KEY ("municipality_id", "registration_id")
    REFERENCES "tenant"."indigent_registration"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."appeal"
  ADD CONSTRAINT "appeal_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."appeal"
  ADD CONSTRAINT "appeal_pol_ver_fkey"
    FOREIGN KEY ("municipality_id", "policy_version_id")
    REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."appeal_decision" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "decision_ref" VARCHAR(100) NOT NULL,
  "appeal_id" UUID NOT NULL,
  "decision_round" INTEGER NOT NULL DEFAULT 1,
  "outcome" "tenant"."AppealDecisionOutcome" NOT NULL,
  "decision_rationale" TEXT NOT NULL,
  "policy_version_snapshot_sha256" VARCHAR(64) NOT NULL,
  "decision_snapshot_sha256" VARCHAR(64) NOT NULL,
  "original_decision_by" VARCHAR(255) NOT NULL,
  "lodged_by" VARCHAR(255) NOT NULL,
  "decided_by" VARCHAR(255) NOT NULL,
  "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resulting_registration_id" UUID,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "appeal_decision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "app_dec_muni_id_key" ON "tenant"."appeal_decision"("municipality_id", "id");
CREATE UNIQUE INDEX "app_dec_muni_ref_key" ON "tenant"."appeal_decision"("municipality_id", "decision_ref");
CREATE UNIQUE INDEX "app_dec_appeal_round_key" ON "tenant"."appeal_decision"("municipality_id", "appeal_id", "decision_round");
CREATE INDEX "app_dec_appeal_at_idx" ON "tenant"."appeal_decision"("municipality_id", "appeal_id", "decided_at");

ALTER TABLE "tenant"."appeal_decision"
  ADD CONSTRAINT "app_dec_appeal_fkey"
    FOREIGN KEY ("municipality_id", "appeal_id")
    REFERENCES "tenant"."appeal"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Custom SQL below this line is maintained outside Prisma schema diffing
-- =============================================================================

-- Application decision SoD & structured decline reason checks
ALTER TABLE "tenant"."indigent_application"
  ADD CONSTRAINT "ind_app_decline_reason_chk"
    CHECK ("status" <> 'declined' OR ("decline_reason_code" IS NOT NULL AND "decision_by" IS NOT NULL AND "decision_note" IS NOT NULL));

ALTER TABLE "tenant"."indigent_application"
  ADD CONSTRAINT "ind_app_decision_sod_chk"
    CHECK ("decision_by" IS NULL OR lower(trim("decision_by")) <> lower(trim("created_by")));

-- Registration window, DB SoD, C4 non-disconnection & authorised reason checks
ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_date_window_chk"
    CHECK ("effective_to" > "effective_from");

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_sod_chk"
    CHECK (lower(trim("approved_by")) <> lower(trim("submitted_by")));

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_services_prot_chk"
    CHECK ("essential_services_protected" = true);

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_susp_reason_chk"
    CHECK ("status" <> 'suspended' OR ("suspension_reason" IS NOT NULL AND length(trim("suspension_reason")) >= 5 AND "suspended_by" IS NOT NULL));

ALTER TABLE "tenant"."indigent_registration"
  ADD CONSTRAINT "ind_reg_dereg_reason_chk"
    CHECK ("status" <> 'deregistered' OR ("deregistration_reason" IS NOT NULL AND length(trim("deregistration_reason")) >= 5 AND "deregistered_by" IS NOT NULL));

-- Renewal non-negative income & DB SoD checks
ALTER TABLE "tenant"."renewal_application"
  ADD CONSTRAINT "ren_app_inc_nonneg_chk"
    CHECK ("declared_gross_monthly_income_zar" IS NULL OR "declared_gross_monthly_income_zar" >= 0);

ALTER TABLE "tenant"."renewal_application"
  ADD CONSTRAINT "ren_app_sod_chk"
    CHECK ("decided_by" IS NULL OR lower(trim("decided_by")) <> lower(trim("submitted_by")));

-- Reassessment non-negative income, positive threshold, human review & DB SoD checks
ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_inc_nonneg_chk"
    CHECK ("reassessed_monthly_income_zar" IS NULL OR "reassessed_monthly_income_zar" >= 0);

ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_thresh_pos_chk"
    CHECK ("policy_income_threshold_zar" > 0);

ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_human_rev_chk"
    CHECK ("requires_authorised_review" = true);

ALTER TABLE "tenant"."reassessment"
  ADD CONSTRAINT "reass_sod_chk"
    CHECK ("verified_by" IS NULL OR lower(trim("verified_by")) <> lower(trim("initiated_by")));

-- Appeal decision dual DB SoD & mandatory rationale checks
ALTER TABLE "tenant"."appeal_decision"
  ADD CONSTRAINT "app_dec_sod_orig_chk"
    CHECK (lower(trim("decided_by")) <> lower(trim("original_decision_by")));

ALTER TABLE "tenant"."appeal_decision"
  ADD CONSTRAINT "app_dec_sod_lodge_chk"
    CHECK (lower(trim("decided_by")) <> lower(trim("lodged_by")));

ALTER TABLE "tenant"."appeal_decision"
  ADD CONSTRAINT "app_dec_rationale_chk"
    CHECK (length(trim("decision_rationale")) >= 10);

-- Forced PostgreSQL Row-Level Security & m360_app grants across all 6 Sprint 9 tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'beneficiary',
    'indigent_registration',
    'renewal_application',
    'reassessment',
    'appeal',
    'appeal_decision'
  ] LOOP
    EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenant.%I TO m360_app', tbl);
  END LOOP;
END
$$;
