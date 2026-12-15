-- =============================================================================
-- Phase 4C — Sprint 10: M360 Indigent Benefit Packages, Account & Meter
-- Associations, Benefit Allocations & Approved Debt Relief Applications
-- (4 forced-RLS tables: benefit_type, benefit_package, benefit_allocation,
--  debt_relief_application)
-- =============================================================================

CREATE TYPE "tenant"."BenefitCategory" AS ENUM (
  'free_basic_water',
  'free_basic_electricity',
  'sanitation_subsidy',
  'refuse_removal_subsidy',
  'property_rates_rebate',
  'alternative_energy_voucher',
  'other'
);

CREATE TYPE "tenant"."BenefitUnitType" AS ENUM (
  'kilolitres_per_month',
  'kwh_per_month',
  'zar_per_month',
  'percentage_rebate',
  'voucher_per_month'
);

CREATE TYPE "tenant"."BenefitAssociationMode" AS ENUM (
  'direct_municipal_account',
  'prepaid_electricity_meter',
  'shared_or_communal_meter',
  'informal_settlement_voucher',
  'landlord_pass_through'
);

CREATE TYPE "tenant"."BenefitAllocationStatus" AS ENUM (
  'pending_authorisation',
  'active',
  'suspended',
  'expired',
  'revoked'
);

CREATE TYPE "tenant"."BenefitDeliveryState" AS ENUM (
  'approved_not_yet_allocated',
  'allocated_pending_delivery',
  'billed_or_vended',
  'delivery_discrepancy_flagged'
);

CREATE TYPE "tenant"."DebtReliefStatus" AS ENUM (
  'draft',
  'submitted',
  'under_review',
  'approved_for_erp_instruction',
  'declined',
  'verified_applied'
);

CREATE TABLE "tenant"."benefit_type" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "category" "tenant"."BenefitCategory" NOT NULL,
  "unit_type" "tenant"."BenefitUnitType" NOT NULL,
  "monthly_quantity_allowance" DECIMAL(14,4),
  "monthly_subsidy_cap_zar" DECIMAL(18,2),
  "rates_rebate_percentage" DECIMAL(5,2),
  "supports_accountless_households" BOOLEAN NOT NULL DEFAULT true,
  "council_resolution_ref" VARCHAR(120),
  "is_demonstration_schedule" BOOLEAN NOT NULL DEFAULT true,
  "description" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_by" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "benefit_type_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ben_type_muni_id_key" ON "tenant"."benefit_type"("municipality_id", "id");
CREATE UNIQUE INDEX "ben_type_muni_code_key" ON "tenant"."benefit_type"("municipality_id", "code");
CREATE INDEX "ben_type_cat_act_idx" ON "tenant"."benefit_type"("municipality_id", "category", "is_active");

CREATE TABLE "tenant"."benefit_package" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "policy_version_id" UUID NOT NULL,
  "package_code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "eligibility_tier" VARCHAR(80) NOT NULL,
  "supports_accountless_households" BOOLEAN NOT NULL DEFAULT true,
  "entitlements_json" JSONB NOT NULL DEFAULT '[]',
  "package_snapshot_sha256" VARCHAR(64) NOT NULL,
  "council_resolution_ref" VARCHAR(120),
  "is_demonstration_package" BOOLEAN NOT NULL DEFAULT true,
  "description" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_by" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "benefit_package_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ben_pkg_muni_id_key" ON "tenant"."benefit_package"("municipality_id", "id");
CREATE UNIQUE INDEX "ben_pkg_ver_code_key" ON "tenant"."benefit_package"("municipality_id", "policy_version_id", "package_code");
CREATE INDEX "ben_pkg_ver_act_idx" ON "tenant"."benefit_package"("municipality_id", "policy_version_id", "is_active");

ALTER TABLE "tenant"."benefit_package"
  ADD CONSTRAINT "ben_pkg_pol_ver_fkey"
    FOREIGN KEY ("municipality_id", "policy_version_id")
    REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."benefit_allocation" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "allocation_ref" VARCHAR(100) NOT NULL,
  "registration_id" UUID NOT NULL,
  "beneficiary_id" UUID NOT NULL,
  "household_id" UUID NOT NULL,
  "benefit_package_id" UUID NOT NULL,
  "benefit_type_id" UUID NOT NULL,
  "association_mode" "tenant"."BenefitAssociationMode" NOT NULL,
  "customer_account_id" UUID,
  "municipal_account_ref" VARCHAR(100),
  "meter_id" UUID,
  "meter_number_ref" VARCHAR(100),
  "communal_point_ref" VARCHAR(120),
  "effective_from" DATE NOT NULL,
  "effective_to" DATE NOT NULL,
  "allocated_monthly_quantity" DECIMAL(14,4),
  "allocated_monthly_value_zar" DECIMAL(18,2),
  "allocation_status" "tenant"."BenefitAllocationStatus" NOT NULL DEFAULT 'pending_authorisation',
  "delivery_state" "tenant"."BenefitDeliveryState" NOT NULL DEFAULT 'approved_not_yet_allocated',
  "essential_services_protected" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "status_reason" TEXT,
  "created_by" VARCHAR(255) NOT NULL,
  "authorised_by" VARCHAR(255),
  "authorised_at" TIMESTAMPTZ(6),
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "benefit_allocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ben_alloc_muni_id_key" ON "tenant"."benefit_allocation"("municipality_id", "id");
CREATE UNIQUE INDEX "ben_alloc_muni_ref_key" ON "tenant"."benefit_allocation"("municipality_id", "allocation_ref");
CREATE INDEX "ben_alloc_reg_type_idx" ON "tenant"."benefit_allocation"("municipality_id", "registration_id", "benefit_type_id");
CREATE INDEX "ben_alloc_stat_deliv_idx" ON "tenant"."benefit_allocation"("municipality_id", "allocation_status", "delivery_state");
CREATE INDEX "ben_alloc_acc_idx" ON "tenant"."benefit_allocation"("municipality_id", "customer_account_id");
CREATE INDEX "ben_alloc_mtr_idx" ON "tenant"."benefit_allocation"("municipality_id", "meter_id");

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_reg_fkey"
    FOREIGN KEY ("municipality_id", "registration_id")
    REFERENCES "tenant"."indigent_registration"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_ben_fkey"
    FOREIGN KEY ("municipality_id", "beneficiary_id")
    REFERENCES "tenant"."beneficiary"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_pkg_fkey"
    FOREIGN KEY ("municipality_id", "benefit_package_id")
    REFERENCES "tenant"."benefit_package"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_type_fkey"
    FOREIGN KEY ("municipality_id", "benefit_type_id")
    REFERENCES "tenant"."benefit_type"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_acc_fkey"
    FOREIGN KEY ("municipality_id", "customer_account_id")
    REFERENCES "tenant"."customer_account"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_mtr_fkey"
    FOREIGN KEY ("municipality_id", "meter_id")
    REFERENCES "tenant"."meter"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "tenant"."debt_relief_application" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "debt_relief_ref" VARCHAR(100) NOT NULL,
  "registration_id" UUID NOT NULL,
  "beneficiary_id" UUID NOT NULL,
  "household_id" UUID NOT NULL,
  "policy_version_id" UUID NOT NULL,
  "customer_account_id" UUID,
  "municipal_account_ref" VARCHAR(100),
  "arrears_balance_as_of_zar" DECIMAL(18,2) NOT NULL,
  "requested_write_off_zar" DECIMAL(18,2) NOT NULL,
  "approved_write_off_zar" DECIMAL(18,2),
  "verified_applied_zar" DECIMAL(18,2),
  "write_off_condition_summary" TEXT NOT NULL,
  "requires_external_erp_execution" BOOLEAN NOT NULL DEFAULT true,
  "erp_journal_ref" VARCHAR(120),
  "council_resolution_ref" VARCHAR(120),
  "supporting_document_ids" JSONB NOT NULL DEFAULT '[]',
  "status" "tenant"."DebtReliefStatus" NOT NULL DEFAULT 'submitted',
  "submitted_by" VARCHAR(255) NOT NULL,
  "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_by" VARCHAR(255),
  "decided_at" TIMESTAMPTZ(6),
  "decision_note" TEXT,
  "decision_snapshot_sha256" VARCHAR(64),
  "verified_by" VARCHAR(255),
  "verified_at" TIMESTAMPTZ(6),
  "verification_note" TEXT,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "debt_relief_application_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "debt_rel_muni_id_key" ON "tenant"."debt_relief_application"("municipality_id", "id");
CREATE UNIQUE INDEX "debt_rel_muni_ref_key" ON "tenant"."debt_relief_application"("municipality_id", "debt_relief_ref");
CREATE INDEX "debt_rel_stat_sub_idx" ON "tenant"."debt_relief_application"("municipality_id", "status", "submitted_at");
CREATE INDEX "debt_rel_reg_idx" ON "tenant"."debt_relief_application"("municipality_id", "registration_id");
CREATE INDEX "debt_rel_acc_idx" ON "tenant"."debt_relief_application"("municipality_id", "customer_account_id");

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_reg_fkey"
    FOREIGN KEY ("municipality_id", "registration_id")
    REFERENCES "tenant"."indigent_registration"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_ben_fkey"
    FOREIGN KEY ("municipality_id", "beneficiary_id")
    REFERENCES "tenant"."beneficiary"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_hh_fkey"
    FOREIGN KEY ("municipality_id", "household_id")
    REFERENCES "tenant"."household"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_pol_ver_fkey"
    FOREIGN KEY ("municipality_id", "policy_version_id")
    REFERENCES "tenant"."indigent_policy_version"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_acc_fkey"
    FOREIGN KEY ("municipality_id", "customer_account_id")
    REFERENCES "tenant"."customer_account"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Custom SQL below this line is maintained outside Prisma schema diffing
-- =============================================================================

-- BenefitType non-negative decimal bounds & C9 council-resolution guard
ALTER TABLE "tenant"."benefit_type"
  ADD CONSTRAINT "ben_type_qty_nonneg_chk"
    CHECK ("monthly_quantity_allowance" IS NULL OR "monthly_quantity_allowance" >= 0);

ALTER TABLE "tenant"."benefit_type"
  ADD CONSTRAINT "ben_type_cap_nonneg_chk"
    CHECK ("monthly_subsidy_cap_zar" IS NULL OR "monthly_subsidy_cap_zar" >= 0);

ALTER TABLE "tenant"."benefit_type"
  ADD CONSTRAINT "ben_type_pct_range_chk"
    CHECK ("rates_rebate_percentage" IS NULL OR ("rates_rebate_percentage" >= 0 AND "rates_rebate_percentage" <= 100));

ALTER TABLE "tenant"."benefit_type"
  ADD CONSTRAINT "ben_type_c9_chk"
    CHECK ("is_demonstration_schedule" = true OR ("council_resolution_ref" IS NOT NULL AND length(trim("council_resolution_ref")) >= 3));

-- BenefitPackage C9 council-resolution guard
ALTER TABLE "tenant"."benefit_package"
  ADD CONSTRAINT "ben_pkg_c9_chk"
    CHECK ("is_demonstration_package" = true OR ("council_resolution_ref" IS NOT NULL AND length(trim("council_resolution_ref")) >= 3));

-- BenefitAllocation window, non-negative quantities/values, DB SoD & C4 non-disconnection guard
ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_window_chk"
    CHECK ("effective_to" > "effective_from");

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_qty_nonneg_chk"
    CHECK ("allocated_monthly_quantity" IS NULL OR "allocated_monthly_quantity" >= 0);

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_val_nonneg_chk"
    CHECK ("allocated_monthly_value_zar" IS NULL OR "allocated_monthly_value_zar" >= 0);

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_sod_chk"
    CHECK ("authorised_by" IS NULL OR lower(trim("authorised_by")) <> lower(trim("created_by")));

ALTER TABLE "tenant"."benefit_allocation"
  ADD CONSTRAINT "ben_alloc_services_prot_chk"
    CHECK ("essential_services_protected" = true);

-- DebtReliefApplication C3 read-only ERP guard, C5 monetary bounds & two-stage DB SoD
ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_arrears_pos_chk"
    CHECK ("arrears_balance_as_of_zar" > 0);

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_req_bound_chk"
    CHECK ("requested_write_off_zar" > 0 AND "requested_write_off_zar" <= "arrears_balance_as_of_zar");

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_app_bound_chk"
    CHECK ("approved_write_off_zar" IS NULL OR ("approved_write_off_zar" > 0 AND "approved_write_off_zar" <= "requested_write_off_zar"));

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_ver_bound_chk"
    CHECK ("verified_applied_zar" IS NULL OR ("approved_write_off_zar" IS NOT NULL AND "verified_applied_zar" >= 0 AND "verified_applied_zar" <= "approved_write_off_zar"));

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_no_auto_writeback_chk"
    CHECK ("requires_external_erp_execution" = true);

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_sod_chk"
    CHECK ("decided_by" IS NULL OR lower(trim("decided_by")) <> lower(trim("submitted_by")));

ALTER TABLE "tenant"."debt_relief_application"
  ADD CONSTRAINT "debt_rel_ver_sod_chk"
    CHECK ("verified_by" IS NULL OR ("decided_by" IS NOT NULL AND lower(trim("verified_by")) <> lower(trim("decided_by"))));

-- Forced PostgreSQL Row-Level Security & m360_app grants across all 4 Sprint 10 tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'benefit_type',
    'benefit_package',
    'benefit_allocation',
    'debt_relief_application'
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
