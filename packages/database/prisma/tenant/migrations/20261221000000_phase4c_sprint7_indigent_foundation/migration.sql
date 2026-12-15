-- Phase 4C Sprint 7: M360 Indigent Management & Free Basic Services Foundation
-- Adds 6 forced-RLS tenant tables:
--   indigent_policy, indigent_policy_version (with btree_gist non-overlap + DB SoD + C9 check),
--   eligibility_criteria, household (supporting accountless residents), household_member, indigent_application.

-- CreateEnum
CREATE TYPE "tenant"."IndigentDeploymentMode" AS ENUM ('full_management', 'assurance_overlay');

-- CreateEnum
CREATE TYPE "tenant"."IndigentPolicyVersionStatus" AS ENUM ('draft', 'in_review', 'approved', 'superseded', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."EligibilityCriteriaCategory" AS ENUM ('income', 'household_composition', 'residency', 'property', 'vulnerability', 'documentation', 'other');

-- CreateEnum
CREATE TYPE "tenant"."AccountAssociationMode" AS ENUM ('direct_municipal_account', 'shared_or_communal_meter', 'informal_no_account', 'tenant_or_backyard', 'landlord_account');

-- CreateEnum
CREATE TYPE "tenant"."DwellingType" AS ENUM ('formal_house', 'formal_flat', 'backyard_dwelling', 'informal_settlement', 'traditional_dwelling', 'communal_shelter', 'other');

-- CreateEnum
CREATE TYPE "tenant"."HouseholdStatus" AS ENUM ('active', 'suspended', 'merged', 'archived');

-- CreateEnum
CREATE TYPE "tenant"."HouseholdMemberRelationship" AS ENUM ('head', 'spouse_partner', 'child', 'parent', 'grandparent', 'dependent_relative', 'other_occupant');

-- CreateEnum
CREATE TYPE "tenant"."IdentityDocumentType" AS ENUM ('sa_id', 'passport', 'asylum_permit', 'birth_certificate', 'sworn_affidavit_no_id', 'other');

-- CreateEnum
CREATE TYPE "tenant"."MemberEmploymentStatus" AS ENUM ('employed_formal', 'employed_informal', 'unemployed', 'pensioner', 'student', 'grant_recipient', 'minor', 'unknown');

-- CreateEnum
CREATE TYPE "tenant"."ApplicationChannel" AS ENUM ('online', 'walk_in', 'assisted_ward_office', 'mobile_outreach', 'imported_register');

-- CreateEnum
CREATE TYPE "tenant"."IndigentApplicationStatus" AS ENUM ('draft', 'submitted', 'document_verification', 'additional_info_requested', 'household_assessment', 'eligibility_assessment', 'field_verification', 'pending_review', 'approved', 'declined', 'withdrawn');

-- CreateTable
CREATE TABLE "tenant"."indigent_policy" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "deployment_mode" "tenant"."IndigentDeploymentMode" NOT NULL DEFAULT 'full_management',
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indigent_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indigent_policy_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "indigent_policy_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "status" "tenant"."IndigentPolicyVersionStatus" NOT NULL DEFAULT 'draft',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "income_threshold_zar" DECIMAL(18,2) NOT NULL,
    "property_value_threshold_zar" DECIMAL(18,2),
    "registration_validity_months" INTEGER NOT NULL DEFAULT 12,
    "renewal_notice_days" INTEGER NOT NULL DEFAULT 60,
    "appeal_window_days" INTEGER NOT NULL DEFAULT 30,
    "allow_accountless_households" BOOLEAN NOT NULL DEFAULT true,
    "allow_alternative_evidence" BOOLEAN NOT NULL DEFAULT true,
    "required_document_types" JSONB NOT NULL DEFAULT '[]',
    "alternative_evidence_types" JSONB NOT NULL DEFAULT '[]',
    "council_resolution_ref" VARCHAR(120),
    "is_demonstration_policy" BOOLEAN NOT NULL DEFAULT true,
    "policy_snapshot_sha256" VARCHAR(64) NOT NULL,
    "approval_notes" TEXT,
    "created_by" VARCHAR(255) NOT NULL,
    "submitted_by" VARCHAR(255),
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by" VARCHAR(255),
    "approved_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indigent_policy_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."eligibility_criteria" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "policy_version_id" UUID NOT NULL,
    "criteria_code" VARCHAR(60) NOT NULL,
    "category" "tenant"."EligibilityCriteriaCategory" NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "rule_definition_json" JSONB NOT NULL DEFAULT '{}',
    "is_mandatory" BOOLEAN NOT NULL DEFAULT true,
    "allow_alternative_evidence" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eligibility_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."household" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "household_ref" VARCHAR(80) NOT NULL,
    "primary_address_display" VARCHAR(300) NOT NULL,
    "suburb" VARCHAR(120),
    "ward_code" VARCHAR(64) NOT NULL,
    "geo_area_id" UUID,
    "property_reference_id" UUID,
    "customer_account_id" UUID,
    "account_association_mode" "tenant"."AccountAssociationMode" NOT NULL,
    "dwelling_type" "tenant"."DwellingType" NOT NULL,
    "is_child_headed" BOOLEAN NOT NULL DEFAULT false,
    "is_pensioner_headed" BOOLEAN NOT NULL DEFAULT false,
    "is_disabled_headed" BOOLEAN NOT NULL DEFAULT false,
    "declared_household_size" INTEGER NOT NULL DEFAULT 1,
    "status" "tenant"."HouseholdStatus" NOT NULL DEFAULT 'active',
    "data_classification" "tenant"."DataClassification" NOT NULL DEFAULT 'restricted_pii',
    "source_system_id" UUID,
    "lineage_batch_id" VARCHAR(120),
    "source_record_ref" VARCHAR(160),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "household_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."household_member" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "household_id" UUID NOT NULL,
    "member_ref" VARCHAR(80) NOT NULL,
    "relationship_to_head" "tenant"."HouseholdMemberRelationship" NOT NULL,
    "full_name_display" VARCHAR(200) NOT NULL,
    "id_type" "tenant"."IdentityDocumentType" NOT NULL,
    "id_number_hash" VARCHAR(64) NOT NULL,
    "id_last_four" VARCHAR(8),
    "birth_year" INTEGER,
    "is_minor" BOOLEAN NOT NULL DEFAULT false,
    "is_pensioner" BOOLEAN NOT NULL DEFAULT false,
    "is_disabled" BOOLEAN NOT NULL DEFAULT false,
    "is_primary_applicant" BOOLEAN NOT NULL DEFAULT false,
    "employment_status" "tenant"."MemberEmploymentStatus" NOT NULL,
    "declared_monthly_income_zar" DECIMAL(18,2),
    "receives_social_grant" BOOLEAN NOT NULL DEFAULT false,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "household_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indigent_application" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "application_ref" VARCHAR(100) NOT NULL,
    "household_id" UUID NOT NULL,
    "policy_version_id" UUID NOT NULL,
    "applicant_member_id" UUID,
    "channel" "tenant"."ApplicationChannel" NOT NULL,
    "assisted_by_officer" VARCHAR(160),
    "has_municipal_account" BOOLEAN NOT NULL,
    "municipal_account_ref" VARCHAR(100),
    "declared_gross_monthly_income_zar" DECIMAL(18,2),
    "status" "tenant"."IndigentApplicationStatus" NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMPTZ(6),
    "incomplete_reason" VARCHAR(160),
    "additional_info_requested_note" TEXT,
    "supporting_document_ids" JSONB NOT NULL DEFAULT '[]',
    "alternative_evidence_used" BOOLEAN NOT NULL DEFAULT false,
    "alternative_evidence_note" TEXT,
    "policy_snapshot_json" JSONB NOT NULL,
    "created_by" VARCHAR(255) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indigent_application_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ind_pol_muni_mode_act_idx" ON "tenant"."indigent_policy"("municipality_id", "deployment_mode", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "ind_pol_muni_id_key" ON "tenant"."indigent_policy"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_pol_muni_code_key" ON "tenant"."indigent_policy"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "ind_pol_ver_pol_stat_idx" ON "tenant"."indigent_policy_version"("municipality_id", "indigent_policy_id", "status");

-- CreateIndex
CREATE INDEX "ind_pol_ver_stat_eff_idx" ON "tenant"."indigent_policy_version"("municipality_id", "status", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "ind_pol_ver_muni_id_key" ON "tenant"."indigent_policy_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_pol_ver_pol_num_key" ON "tenant"."indigent_policy_version"("municipality_id", "indigent_policy_id", "version_number");

-- CreateIndex
CREATE INDEX "elig_crit_ver_ord_idx" ON "tenant"."eligibility_criteria"("municipality_id", "policy_version_id", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "elig_crit_muni_id_key" ON "tenant"."eligibility_criteria"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "elig_crit_ver_code_key" ON "tenant"."eligibility_criteria"("municipality_id", "policy_version_id", "criteria_code");

-- CreateIndex
CREATE INDEX "hh_muni_ward_stat_idx" ON "tenant"."household"("municipality_id", "ward_code", "status");

-- CreateIndex
CREATE INDEX "hh_muni_acct_mode_idx" ON "tenant"."household"("municipality_id", "account_association_mode");

-- CreateIndex
CREATE INDEX "hh_muni_acc_idx" ON "tenant"."household"("municipality_id", "customer_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "hh_muni_id_key" ON "tenant"."household"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "hh_muni_ref_key" ON "tenant"."household"("municipality_id", "household_ref");

-- CreateIndex
CREATE INDEX "hh_mem_muni_idhash_idx" ON "tenant"."household_member"("municipality_id", "id_number_hash");

-- CreateIndex
CREATE INDEX "hh_mem_muni_hh_idx" ON "tenant"."household_member"("municipality_id", "household_id");

-- CreateIndex
CREATE UNIQUE INDEX "hh_mem_muni_id_key" ON "tenant"."household_member"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "hh_mem_hh_ref_key" ON "tenant"."household_member"("municipality_id", "household_id", "member_ref");

-- CreateIndex
CREATE INDEX "ind_app_muni_stat_sub_idx" ON "tenant"."indigent_application"("municipality_id", "status", "submitted_at");

-- CreateIndex
CREATE INDEX "ind_app_muni_hh_idx" ON "tenant"."indigent_application"("municipality_id", "household_id");

-- CreateIndex
CREATE INDEX "ind_app_muni_pol_ver_idx" ON "tenant"."indigent_application"("municipality_id", "policy_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_app_muni_id_key" ON "tenant"."indigent_application"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_app_muni_ref_key" ON "tenant"."indigent_application"("municipality_id", "application_ref");

-- AddForeignKey
ALTER TABLE "tenant"."indigent_policy_version" ADD CONSTRAINT "ind_pol_ver_pol_fkey" FOREIGN KEY ("municipality_id", "indigent_policy_id") REFERENCES "tenant"."indigent_policy"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."eligibility_criteria" ADD CONSTRAINT "elig_crit_ver_fkey" FOREIGN KEY ("municipality_id", "policy_version_id") REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."household" ADD CONSTRAINT "hh_geo_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."household" ADD CONSTRAINT "hh_prop_fkey" FOREIGN KEY ("municipality_id", "property_reference_id") REFERENCES "tenant"."property_reference"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."household" ADD CONSTRAINT "hh_acc_fkey" FOREIGN KEY ("municipality_id", "customer_account_id") REFERENCES "tenant"."customer_account"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."household_member" ADD CONSTRAINT "hh_mem_hh_fkey" FOREIGN KEY ("municipality_id", "household_id") REFERENCES "tenant"."household"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indigent_application" ADD CONSTRAINT "ind_app_hh_fkey" FOREIGN KEY ("municipality_id", "household_id") REFERENCES "tenant"."household"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indigent_application" ADD CONSTRAINT "ind_app_pol_ver_fkey" FOREIGN KEY ("municipality_id", "policy_version_id") REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indigent_application" ADD CONSTRAINT "ind_app_mem_fkey" FOREIGN KEY ("municipality_id", "applicant_member_id") REFERENCES "tenant"."household_member"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written: CHECK constraints, btree_gist non-overlapping active period exclusion, DB SoD, C9 & forced RLS ----

ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_num_pos_chk"
  CHECK ("version_number" >= 1);

ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_eff_range_chk"
  CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");

ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_fin_chk"
  CHECK (
    "income_threshold_zar" >= 0
    AND ("property_value_threshold_zar" IS NULL OR "property_value_threshold_zar" >= 0)
    AND "registration_validity_months" BETWEEN 1 AND 60
    AND "renewal_notice_days" BETWEEN 7 AND 180
    AND "appeal_window_days" BETWEEN 5 AND 180
  );

-- Database-level maker-checker Segregation of Duties (SoD) on indigent policy approval
ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_sod_chk"
  CHECK ("approved_by" IS NULL OR "submitted_by" IS NULL OR lower(trim("approved_by")) <> lower(trim("submitted_by")));

-- AGENTS.md C9: non-demonstration municipal policies must cite a council resolution reference
ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_c9_chk"
  CHECK ("is_demonstration_policy" = true OR ("council_resolution_ref" IS NOT NULL AND length(trim("council_resolution_ref")) >= 3));

ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_sha256_chk"
  CHECK ("policy_snapshot_sha256" ~ '^[0-9a-f]{64}$');

-- Non-overlapping active effective periods for approved versions of the same indigent policy (btree_gist)
ALTER TABLE "tenant"."indigent_policy_version"
  ADD CONSTRAINT "ind_pol_ver_active_no_overlap"
  EXCLUDE USING gist (
    "municipality_id" WITH =,
    "indigent_policy_id" WITH =,
    daterange("effective_from", COALESCE("effective_to", 'infinity'::date), '[)') WITH &&
  )
  WHERE ("status" = 'approved');

ALTER TABLE "tenant"."household"
  ADD CONSTRAINT "hh_size_pos_chk"
  CHECK ("declared_household_size" >= 1 AND "declared_household_size" <= 50);

ALTER TABLE "tenant"."household_member"
  ADD CONSTRAINT "hh_mem_income_nonneg_chk"
  CHECK ("declared_monthly_income_zar" IS NULL OR "declared_monthly_income_zar" >= 0);

ALTER TABLE "tenant"."household_member"
  ADD CONSTRAINT "hh_mem_idhash_chk"
  CHECK ("id_number_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."indigent_application"
  ADD CONSTRAINT "ind_app_income_nonneg_chk"
  CHECK ("declared_gross_monthly_income_zar" IS NULL OR "declared_gross_monthly_income_zar" >= 0);

-- Forced PostgreSQL Row-Level Security (ADR-0015) and m360_app grants across all 6 Sprint 7 Indigent tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'indigent_policy',
    'indigent_policy_version',
    'eligibility_criteria',
    'household',
    'household_member',
    'indigent_application'
  ]
  LOOP
    EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenant.%I TO m360_app', tbl);
  END LOOP;
END $$;
