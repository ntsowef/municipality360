-- Phase 4A Sprint 3: M360 Revenue Assessments, Overlap-Deduplicated Financial Exposure & Verified Recovery
-- 3 new forced-RLS tables -> 94/94 tenant tables verified by db:check-rls.
-- Enforces DB-level Segregation of Duties (rev_rec_sod_chk) & read-only indicator invariant (AGENTS.md C4, C5).

CREATE TYPE "tenant"."RevenueAssessmentStatus" AS ENUM ('completed', 'partial', 'failed');
CREATE TYPE "tenant"."FinancialExposureStage" AS ENUM (
  'potential_exposure',
  'under_investigation',
  'confirmed_billing_error',
  'authorised_correction',
  'verified_adjustment',
  'actual_recovery',
  'closed_no_action'
);
CREATE TYPE "tenant"."RevenueRecoveryStatus" AS ENUM (
  'pending_verification',
  'verified_adjustment',
  'actual_recovery_confirmed',
  'rejected'
);

-- 1. RevenueAssessment
CREATE TABLE "tenant"."revenue_assessment" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "billing_period_id" UUID NOT NULL,
  "assessment_ref" VARCHAR(100) NOT NULL,
  "period_code" VARCHAR(16) NOT NULL,
  "status" "tenant"."RevenueAssessmentStatus" NOT NULL DEFAULT 'completed',
  "total_findings" INTEGER NOT NULL DEFAULT 0,
  "overlap_group_count" INTEGER NOT NULL DEFAULT 0,
  "suppressed_finding_count" INTEGER NOT NULL DEFAULT 0,
  "gross_exposure_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "net_deduplicated_exposure_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "overlap_suppressed_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "exceptions_raised_count" INTEGER NOT NULL DEFAULT 0,
  "reconciliation_totals_json" JSONB NOT NULL,
  "assessed_by" VARCHAR(255) NOT NULL,
  "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "correlation_id" VARCHAR(120) NOT NULL,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "revenue_assessment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "rev_asmt_muni_id_key" ON "tenant"."revenue_assessment"("municipality_id", "id");
CREATE UNIQUE INDEX "rev_asmt_muni_ref_key" ON "tenant"."revenue_assessment"("municipality_id", "assessment_ref");
CREATE INDEX "rev_asmt_muni_per_at_idx" ON "tenant"."revenue_assessment"("municipality_id", "billing_period_id", "assessed_at");

ALTER TABLE "tenant"."revenue_assessment"
  ADD CONSTRAINT "revenue_assessment_municipality_id_billing_period_id_fkey"
  FOREIGN KEY ("municipality_id", "billing_period_id")
  REFERENCES "tenant"."billing_period"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. FinancialExposure
CREATE TABLE "tenant"."financial_exposure" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "revenue_assessment_id" UUID NOT NULL,
  "billing_period_id" UUID NOT NULL,
  "customer_account_id" UUID,
  "meter_id" UUID,
  "billing_record_id" UUID,
  "exception_id" UUID,
  "finding_fingerprint" CHAR(64) NOT NULL,
  "overlap_group_key" CHAR(64) NOT NULL,
  "category" VARCHAR(64) NOT NULL,
  "severity" VARCHAR(24) NOT NULL,
  "rule_code" VARCHAR(40) NOT NULL,
  "primary_entity_type" VARCHAR(48) NOT NULL,
  "primary_entity_ref" VARCHAR(160) NOT NULL,
  "stage" "tenant"."FinancialExposureStage" NOT NULL DEFAULT 'potential_exposure',
  "expected_amount_incl_vat_zar" DECIMAL(18,2),
  "actual_amount_incl_vat_zar" DECIMAL(18,2),
  "gross_exposure_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "deduplicated_exposure_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "is_primary_in_overlap_group" BOOLEAN NOT NULL DEFAULT true,
  "superseded_by_fingerprint" CHAR(64),
  "summary" TEXT NOT NULL,
  "evidence_json" JSONB NOT NULL,
  "indicator_only" BOOLEAN NOT NULL DEFAULT true,
  "investigated_by" VARCHAR(255),
  "investigated_at" TIMESTAMPTZ(6),
  "confirmed_by" VARCHAR(255),
  "confirmed_at" TIMESTAMPTZ(6),
  "authorised_by" VARCHAR(255),
  "authorised_at" TIMESTAMPTZ(6),
  "erp_correction_ref" VARCHAR(120),
  "stage_note" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "financial_exposure_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "fin_exp_muni_id_key" ON "tenant"."financial_exposure"("municipality_id", "id");
CREATE UNIQUE INDEX "fin_exp_muni_per_fp_key" ON "tenant"."financial_exposure"("municipality_id", "billing_period_id", "finding_fingerprint");
CREATE INDEX "fin_exp_muni_per_stage_idx" ON "tenant"."financial_exposure"("municipality_id", "billing_period_id", "stage");
CREATE INDEX "fin_exp_muni_overlap_idx" ON "tenant"."financial_exposure"("municipality_id", "overlap_group_key");
CREATE INDEX "fin_exp_muni_cat_prim_idx" ON "tenant"."financial_exposure"("municipality_id", "category", "is_primary_in_overlap_group");
CREATE INDEX "fin_exp_muni_exc_idx" ON "tenant"."financial_exposure"("municipality_id", "exception_id");

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "financial_exposure_municipality_id_revenue_assessment_id_fkey"
  FOREIGN KEY ("municipality_id", "revenue_assessment_id")
  REFERENCES "tenant"."revenue_assessment"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "financial_exposure_municipality_id_billing_period_id_fkey"
  FOREIGN KEY ("municipality_id", "billing_period_id")
  REFERENCES "tenant"."billing_period"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "financial_exposure_municipality_id_customer_account_id_fkey"
  FOREIGN KEY ("municipality_id", "customer_account_id")
  REFERENCES "tenant"."customer_account"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "financial_exposure_municipality_id_meter_id_fkey"
  FOREIGN KEY ("municipality_id", "meter_id")
  REFERENCES "tenant"."meter"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "financial_exposure_municipality_id_billing_record_id_fkey"
  FOREIGN KEY ("municipality_id", "billing_record_id")
  REFERENCES "tenant"."billing_record"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "financial_exposure_municipality_id_exception_id_fkey"
  FOREIGN KEY ("municipality_id", "exception_id")
  REFERENCES "tenant"."exception"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. RevenueRecovery
CREATE TABLE "tenant"."revenue_recovery" (
  "id" UUID NOT NULL,
  "municipality_id" UUID NOT NULL,
  "financial_exposure_id" UUID NOT NULL,
  "billing_period_id" UUID NOT NULL,
  "customer_account_id" UUID,
  "recovery_ref" VARCHAR(100) NOT NULL,
  "status" "tenant"."RevenueRecoveryStatus" NOT NULL DEFAULT 'pending_verification',
  "confirmed_billing_error_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "authorised_correction_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "verified_adjustment_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "confirmed_recoverable_amount_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "actual_recovered_amount_zar" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "erp_adjustment_ref" VARCHAR(120) NOT NULL,
  "evidence_summary" TEXT NOT NULL,
  "recorded_by" VARCHAR(255) NOT NULL,
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verified_by" VARCHAR(255),
  "verified_at" TIMESTAMPTZ(6),
  "verification_note" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "revenue_recovery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "rev_rec_muni_id_key" ON "tenant"."revenue_recovery"("municipality_id", "id");
CREATE UNIQUE INDEX "rev_rec_muni_ref_key" ON "tenant"."revenue_recovery"("municipality_id", "recovery_ref");
CREATE INDEX "rev_rec_muni_per_stat_idx" ON "tenant"."revenue_recovery"("municipality_id", "billing_period_id", "status");
CREATE INDEX "rev_rec_muni_exp_idx" ON "tenant"."revenue_recovery"("municipality_id", "financial_exposure_id");

ALTER TABLE "tenant"."revenue_recovery"
  ADD CONSTRAINT "revenue_recovery_municipality_id_financial_exposure_id_fkey"
  FOREIGN KEY ("municipality_id", "financial_exposure_id")
  REFERENCES "tenant"."financial_exposure"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."revenue_recovery"
  ADD CONSTRAINT "revenue_recovery_municipality_id_billing_period_id_fkey"
  FOREIGN KEY ("municipality_id", "billing_period_id")
  REFERENCES "tenant"."billing_period"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."revenue_recovery"
  ADD CONSTRAINT "revenue_recovery_municipality_id_customer_account_id_fkey"
  FOREIGN KEY ("municipality_id", "customer_account_id")
  REFERENCES "tenant"."customer_account"("municipality_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Controlled SQL below marker: financial CHECKs, SHA-256 CHECKs, DB SoD & Forced RLS
-- =============================================================================

ALTER TABLE "tenant"."revenue_assessment"
  ADD CONSTRAINT "rev_asmt_amounts_chk"
    CHECK (
      "gross_exposure_zar" >= 0
      AND "net_deduplicated_exposure_zar" >= 0
      AND "overlap_suppressed_zar" >= 0
      AND "gross_exposure_zar" = "net_deduplicated_exposure_zar" + "overlap_suppressed_zar"
    ),
  ADD CONSTRAINT "rev_asmt_counts_chk"
    CHECK ("total_findings" >= 0 AND "overlap_group_count" >= 0 AND "suppressed_finding_count" >= 0);

ALTER TABLE "tenant"."financial_exposure"
  ADD CONSTRAINT "fin_exp_amounts_chk"
    CHECK (
      "gross_exposure_zar" >= 0
      AND "deduplicated_exposure_zar" >= 0
      AND "deduplicated_exposure_zar" <= "gross_exposure_zar"
    ),
  ADD CONSTRAINT "fin_exp_indicator_only_chk" CHECK ("indicator_only" = true),
  ADD CONSTRAINT "fin_exp_fp_hex_chk" CHECK ("finding_fingerprint" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "fin_exp_overlap_hex_chk" CHECK ("overlap_group_key" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "fin_exp_version_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."revenue_recovery"
  ADD CONSTRAINT "rev_rec_amounts_chk"
    CHECK (
      "confirmed_billing_error_zar" >= 0
      AND "authorised_correction_zar" >= 0
      AND "verified_adjustment_zar" >= 0
      AND "confirmed_recoverable_amount_zar" >= 0
      AND "actual_recovered_amount_zar" >= 0
      AND "actual_recovered_amount_zar" <= "confirmed_recoverable_amount_zar"
    ),
  ADD CONSTRAINT "rev_rec_sod_chk"
    CHECK ("verified_by" IS NULL OR lower(trim("verified_by")) <> lower(trim("recorded_by"))),
  ADD CONSTRAINT "rev_rec_version_chk" CHECK ("version" >= 1);

-- Forced PostgreSQL Row-Level Security & least-privilege grants (ADR-0015 / AGENTS.md C2)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'revenue_assessment',
    'financial_exposure',
    'revenue_recovery'
  ] LOOP
    EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenant.%I TO m360_app', tbl);
  END LOOP;
END $$;
