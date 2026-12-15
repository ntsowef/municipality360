-- Phase 5 Sprint 2: M360 Governance SDBIP Management, Performance Indicators, Baselines, Targets & Scorecards
-- Adds 7 forced-RLS tenant tables (raising tenant pool RLS coverage from 110/110 to 117/117).

-- CreateEnum
CREATE TYPE "tenant"."PerformancePlanScope" AS ENUM ('municipal_sdbip', 'departmental_sdbip', 'entity_sdbip', 'programme_plan');

-- CreateEnum
CREATE TYPE "tenant"."IndicatorMeasurementType" AS ENUM ('count', 'percentage', 'financial_amount', 'ratio', 'duration', 'milestone', 'binary', 'cumulative', 'point_in_time', 'qualitative');

-- CreateEnum
CREATE TYPE "tenant"."IndicatorTargetDirection" AS ENUM ('higher_is_better', 'lower_is_better', 'threshold_range', 'milestone');

-- CreateEnum
CREATE TYPE "tenant"."IndicatorReportingFrequency" AS ENUM ('monthly', 'quarterly', 'biannual', 'annual');

-- CreateEnum
CREATE TYPE "tenant"."IndicatorAggregationMethod" AS ENUM ('sum', 'average', 'latest', 'weighted_average', 'milestone', 'none');

-- CreateEnum
CREATE TYPE "tenant"."IndicatorVersionStatus" AS ENUM ('draft', 'approved', 'superseded', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."TargetPeriodType" AS ENUM ('annual', 'quarterly', 'monthly');

-- CreateEnum
CREATE TYPE "tenant"."ScorecardType" AS ENUM ('municipal_executive', 'departmental', 'municipal_entity', 'regional', 'ward', 'strategic_programme');

-- CreateTable
CREATE TABLE "tenant"."performance_plan" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "plan_scope" "tenant"."PerformancePlanScope" NOT NULL,
    "financial_year_end" INTEGER NOT NULL,
    "strategic_plan_version_id" UUID,
    "owner_org_unit_id" UUID,
    "responsible_department" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "performance_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."performance_plan_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "performance_plan_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "tenant"."StrategicPlanVersionStatus" NOT NULL DEFAULT 'draft',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "mayor_approval_ref" VARCHAR(160),
    "council_resolution_ref" VARCHAR(160),
    "amendment_reason" TEXT,
    "approval_notes" TEXT,
    "document_id" UUID,
    "snapshot_sha256" CHAR(64) NOT NULL,
    "is_demonstration_plan" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_by" VARCHAR(255) NOT NULL,
    "submitted_by" VARCHAR(255),
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by" VARCHAR(255),
    "approved_at" TIMESTAMPTZ(6),
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "performance_plan_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indicator_definition" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "strategic_objective_id" UUID,
    "key_performance_area_id" UUID,
    "owner_org_unit_id" UUID,
    "responsible_department" VARCHAR(160) NOT NULL,
    "responsible_official_ref" VARCHAR(160),
    "reviewer_official_ref" VARCHAR(160),
    "measurement_type" "tenant"."IndicatorMeasurementType" NOT NULL,
    "target_direction" "tenant"."IndicatorTargetDirection" NOT NULL,
    "reporting_frequency" "tenant"."IndicatorReportingFrequency" NOT NULL,
    "aggregation_method" "tenant"."IndicatorAggregationMethod" NOT NULL,
    "unit_of_measure" VARCHAR(60) NOT NULL,
    "reference_framework_tag" VARCHAR(120),
    "is_demonstration_indicator" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indicator_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indicator_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "indicator_definition_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "tenant"."IndicatorVersionStatus" NOT NULL DEFAULT 'draft',
    "calculation_methodology" TEXT NOT NULL,
    "numerator_definition" TEXT,
    "denominator_definition" TEXT,
    "applicable_population" TEXT,
    "approved_exclusions" TEXT,
    "data_sources" JSONB NOT NULL DEFAULT '[]',
    "evidence_requirements" JSONB NOT NULL DEFAULT '[]',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "version_sha256" CHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indicator_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indicator_baseline" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "indicator_definition_id" UUID NOT NULL,
    "financial_year_end" INTEGER NOT NULL,
    "baseline_value" DECIMAL(18,4),
    "baseline_text" TEXT,
    "source_reference" VARCHAR(240) NOT NULL,
    "audit_status" VARCHAR(32) NOT NULL DEFAULT 'demonstration',
    "is_verified_baseline" BOOLEAN NOT NULL DEFAULT false,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "recorded_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indicator_baseline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indicator_target" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "performance_plan_version_id" UUID NOT NULL,
    "indicator_version_id" UUID NOT NULL,
    "period_type" "tenant"."TargetPeriodType" NOT NULL,
    "period_code" VARCHAR(24) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "target_value" DECIMAL(18,4),
    "threshold_min" DECIMAL(18,4),
    "threshold_max" DECIMAL(18,4),
    "target_text" TEXT,
    "budget_reference" VARCHAR(120),
    "allocated_budget_zar" DECIMAL(18,2),
    "is_demonstration_target" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indicator_target_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."scorecard" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "scorecard_type" "tenant"."ScorecardType" NOT NULL,
    "performance_plan_version_id" UUID NOT NULL,
    "owner_org_unit_id" UUID,
    "geo_area_id" UUID,
    "strategic_programme_id" UUID,
    "description" TEXT,
    "indicator_entries" JSONB NOT NULL DEFAULT '[]',
    "allow_composite_score" BOOLEAN NOT NULL DEFAULT false,
    "composite_methodology_ref" VARCHAR(240),
    "is_demonstration_scorecard" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "scorecard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "perf_plan_muni_fy_scope_idx" ON "tenant"."performance_plan"("municipality_id", "financial_year_end", "plan_scope");

-- CreateIndex
CREATE INDEX "perf_plan_muni_org_idx" ON "tenant"."performance_plan"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE INDEX "perf_plan_muni_spv_idx" ON "tenant"."performance_plan"("municipality_id", "strategic_plan_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_plan_muni_id_key" ON "tenant"."performance_plan"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_plan_muni_code_key" ON "tenant"."performance_plan"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "perf_plan_ver_plan_stat_idx" ON "tenant"."performance_plan_version"("municipality_id", "performance_plan_id", "status");

-- CreateIndex
CREATE INDEX "perf_plan_ver_stat_eff_idx" ON "tenant"."performance_plan_version"("municipality_id", "status", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "perf_plan_ver_muni_id_key" ON "tenant"."performance_plan_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_plan_ver_plan_num_key" ON "tenant"."performance_plan_version"("municipality_id", "performance_plan_id", "version_number");

-- CreateIndex
CREATE INDEX "ind_def_muni_obj_idx" ON "tenant"."indicator_definition"("municipality_id", "strategic_objective_id");

-- CreateIndex
CREATE INDEX "ind_def_muni_org_act_idx" ON "tenant"."indicator_definition"("municipality_id", "owner_org_unit_id", "is_active");

-- CreateIndex
CREATE INDEX "ind_def_muni_type_dir_idx" ON "tenant"."indicator_definition"("municipality_id", "measurement_type", "target_direction");

-- CreateIndex
CREATE UNIQUE INDEX "ind_def_muni_id_key" ON "tenant"."indicator_definition"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_def_muni_code_key" ON "tenant"."indicator_definition"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "ind_ver_def_stat_idx" ON "tenant"."indicator_version"("municipality_id", "indicator_definition_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ind_ver_muni_id_key" ON "tenant"."indicator_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_ver_def_num_key" ON "tenant"."indicator_version"("municipality_id", "indicator_definition_id", "version_number");

-- CreateIndex
CREATE INDEX "ind_base_muni_fy_idx" ON "tenant"."indicator_baseline"("municipality_id", "financial_year_end");

-- CreateIndex
CREATE UNIQUE INDEX "ind_base_muni_id_key" ON "tenant"."indicator_baseline"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_base_def_fy_key" ON "tenant"."indicator_baseline"("municipality_id", "indicator_definition_id", "financial_year_end");

-- CreateIndex
CREATE INDEX "ind_tgt_plan_ver_type_idx" ON "tenant"."indicator_target"("municipality_id", "performance_plan_version_id", "period_type");

-- CreateIndex
CREATE INDEX "ind_tgt_ind_ver_idx" ON "tenant"."indicator_target"("municipality_id", "indicator_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_tgt_muni_id_key" ON "tenant"."indicator_target"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_tgt_ver_ind_per_key" ON "tenant"."indicator_target"("municipality_id", "performance_plan_version_id", "indicator_version_id", "period_code");

-- CreateIndex
CREATE INDEX "sc_muni_plan_type_idx" ON "tenant"."scorecard"("municipality_id", "performance_plan_version_id", "scorecard_type");

-- CreateIndex
CREATE INDEX "sc_muni_org_idx" ON "tenant"."scorecard"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "sc_muni_id_key" ON "tenant"."scorecard"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sc_muni_code_key" ON "tenant"."scorecard"("municipality_id", "code");

-- AddForeignKey
ALTER TABLE "tenant"."performance_plan" ADD CONSTRAINT "perf_plan_spv_fkey" FOREIGN KEY ("municipality_id", "strategic_plan_version_id") REFERENCES "tenant"."strategic_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_plan" ADD CONSTRAINT "perf_plan_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_plan_version" ADD CONSTRAINT "perf_plan_ver_plan_fkey" FOREIGN KEY ("municipality_id", "performance_plan_id") REFERENCES "tenant"."performance_plan"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_plan_version" ADD CONSTRAINT "perf_plan_ver_doc_fkey" FOREIGN KEY ("municipality_id", "document_id") REFERENCES "tenant"."document"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_definition" ADD CONSTRAINT "ind_def_obj_fkey" FOREIGN KEY ("municipality_id", "strategic_objective_id") REFERENCES "tenant"."strategic_objective"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_definition" ADD CONSTRAINT "ind_def_kpa_fkey" FOREIGN KEY ("municipality_id", "key_performance_area_id") REFERENCES "tenant"."key_performance_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_definition" ADD CONSTRAINT "ind_def_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_version" ADD CONSTRAINT "ind_ver_def_fkey" FOREIGN KEY ("municipality_id", "indicator_definition_id") REFERENCES "tenant"."indicator_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_baseline" ADD CONSTRAINT "ind_base_def_fkey" FOREIGN KEY ("municipality_id", "indicator_definition_id") REFERENCES "tenant"."indicator_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_target" ADD CONSTRAINT "ind_tgt_plan_ver_fkey" FOREIGN KEY ("municipality_id", "performance_plan_version_id") REFERENCES "tenant"."performance_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_target" ADD CONSTRAINT "ind_tgt_ind_ver_fkey" FOREIGN KEY ("municipality_id", "indicator_version_id") REFERENCES "tenant"."indicator_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."scorecard" ADD CONSTRAINT "sc_plan_ver_fkey" FOREIGN KEY ("municipality_id", "performance_plan_version_id") REFERENCES "tenant"."performance_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."scorecard" ADD CONSTRAINT "sc_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."scorecard" ADD CONSTRAINT "sc_geo_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."scorecard" ADD CONSTRAINT "sc_prg_fkey" FOREIGN KEY ("municipality_id", "strategic_programme_id") REFERENCES "tenant"."strategic_programme"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written: CHECK constraints, DB SoD, btree_gist non-overlapping active period exclusions, and forced RLS ----

ALTER TABLE "tenant"."performance_plan"
  ADD CONSTRAINT "perf_plan_fy_range_chk"
  CHECK ("financial_year_end" BETWEEN 2001 AND 2100);

ALTER TABLE "tenant"."performance_plan_version"
  ADD CONSTRAINT "perf_plan_ver_num_pos_chk"
  CHECK ("version_number" >= 1);

ALTER TABLE "tenant"."performance_plan_version"
  ADD CONSTRAINT "perf_plan_ver_eff_range_chk"
  CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");

-- Database-level maker-checker Segregation of Duties (SoD) on SDBIP approval
ALTER TABLE "tenant"."performance_plan_version"
  ADD CONSTRAINT "perf_plan_ver_sod_chk"
  CHECK ("approved_by" IS NULL OR "submitted_by" IS NULL OR lower(trim("approved_by")) <> lower(trim("submitted_by")));

ALTER TABLE "tenant"."performance_plan_version"
  ADD CONSTRAINT "perf_plan_ver_sha256_chk"
  CHECK ("snapshot_sha256" ~ '^[0-9a-f]{64}$');

-- Non-overlapping active effective periods for approved/amended versions of the same SDBIP (btree_gist)
ALTER TABLE "tenant"."performance_plan_version"
  ADD CONSTRAINT "perf_plan_ver_active_no_overlap"
  EXCLUDE USING gist (
    "municipality_id" WITH =,
    "performance_plan_id" WITH =,
    daterange("effective_from", COALESCE("effective_to", 'infinity'::date), '[)') WITH &&
  )
  WHERE ("status" IN ('approved', 'amended'));

ALTER TABLE "tenant"."indicator_version"
  ADD CONSTRAINT "ind_ver_num_pos_chk"
  CHECK ("version_number" >= 1);

ALTER TABLE "tenant"."indicator_version"
  ADD CONSTRAINT "ind_ver_eff_range_chk"
  CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");

ALTER TABLE "tenant"."indicator_version"
  ADD CONSTRAINT "ind_ver_sha256_chk"
  CHECK ("version_sha256" ~ '^[0-9a-f]{64}$');

-- Non-overlapping active effective periods for approved methodology versions of the same indicator (btree_gist)
ALTER TABLE "tenant"."indicator_version"
  ADD CONSTRAINT "ind_ver_active_no_overlap"
  EXCLUDE USING gist (
    "municipality_id" WITH =,
    "indicator_definition_id" WITH =,
    daterange("effective_from", COALESCE("effective_to", 'infinity'::date), '[)') WITH &&
  )
  WHERE ("status" = 'approved');

ALTER TABLE "tenant"."indicator_baseline"
  ADD CONSTRAINT "ind_base_fy_range_chk"
  CHECK ("financial_year_end" BETWEEN 2001 AND 2100);

ALTER TABLE "tenant"."indicator_baseline"
  ADD CONSTRAINT "ind_base_audit_status_chk"
  CHECK ("audit_status" IN ('unaudited', 'internally_reviewed', 'externally_audited', 'demonstration'));

ALTER TABLE "tenant"."indicator_target"
  ADD CONSTRAINT "ind_tgt_period_range_chk"
  CHECK ("period_end" >= "period_start");

ALTER TABLE "tenant"."indicator_target"
  ADD CONSTRAINT "ind_tgt_threshold_range_chk"
  CHECK ("threshold_min" IS NULL OR "threshold_max" IS NULL OR "threshold_max" >= "threshold_min");

ALTER TABLE "tenant"."indicator_target"
  ADD CONSTRAINT "ind_tgt_budget_nonneg_chk"
  CHECK ("allocated_budget_zar" IS NULL OR "allocated_budget_zar" >= 0);

-- Composite scorecard guard: enabling composite scoring requires a non-empty methodology reference (Phase 5 §15)
ALTER TABLE "tenant"."scorecard"
  ADD CONSTRAINT "sc_composite_ref_chk"
  CHECK ("allow_composite_score" = false OR ("composite_methodology_ref" IS NOT NULL AND length(trim("composite_methodology_ref")) > 0));

-- Forced PostgreSQL Row-Level Security (ADR-0015) across all 7 Sprint 2 Governance tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'performance_plan',
    'performance_plan_version',
    'indicator_definition',
    'indicator_version',
    'indicator_baseline',
    'indicator_target',
    'scorecard'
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
