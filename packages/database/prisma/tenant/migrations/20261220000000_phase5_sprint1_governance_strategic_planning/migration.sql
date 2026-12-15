-- Phase 5 Sprint 1: M360 Governance Strategic Planning & IDP Foundation
-- Adds 7 forced-RLS tenant tables (raising tenant pool RLS coverage from 98/98 to 105/105).

-- CreateEnum
CREATE TYPE "tenant"."StrategicPlanType" AS ENUM ('idp', 'municipal_strategy', 'departmental_strategy', 'sector_plan');

-- CreateEnum
CREATE TYPE "tenant"."StrategicPlanVersionStatus" AS ENUM ('draft', 'in_review', 'approved', 'amended', 'superseded', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."ProgrammeStatus" AS ENUM ('planned', 'active', 'on_hold', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."InitiativeStatus" AS ENUM ('planned', 'in_progress', 'delayed', 'completed', 'cancelled');

-- CreateTable
CREATE TABLE "tenant"."strategic_plan" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "plan_type" "tenant"."StrategicPlanType" NOT NULL,
    "municipal_entity" VARCHAR(160),
    "owner_org_unit_id" UUID,
    "cycle_start_year" INTEGER NOT NULL,
    "cycle_end_year" INTEGER NOT NULL,
    "description" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "strategic_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."strategic_plan_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "strategic_plan_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "tenant"."StrategicPlanVersionStatus" NOT NULL DEFAULT 'draft',
    "vision" TEXT,
    "mission" TEXT,
    "strategic_priorities" JSONB NOT NULL DEFAULT '[]',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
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

    CONSTRAINT "strategic_plan_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."key_performance_area" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "plan_version_id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "weight_pct" DECIMAL(5,2),
    "is_demonstration_kpa" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "key_performance_area_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."strategic_objective" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "plan_version_id" UUID NOT NULL,
    "key_performance_area_id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "expected_outcome" TEXT,
    "owner_org_unit_id" UUID,
    "responsible_department" VARCHAR(160) NOT NULL,
    "responsible_official_ref" VARCHAR(160),
    "indicative_budget_zar" DECIMAL(18,2),
    "priority_order" INTEGER NOT NULL DEFAULT 0,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "strategic_objective_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."strategic_programme" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "plan_version_id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "owner_org_unit_id" UUID,
    "responsible_department" VARCHAR(160) NOT NULL,
    "responsible_official_ref" VARCHAR(160),
    "budget_reference" VARCHAR(120),
    "indicative_allocation_zar" DECIMAL(18,2),
    "start_date" DATE,
    "end_date" DATE,
    "status" "tenant"."ProgrammeStatus" NOT NULL DEFAULT 'planned',
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "strategic_programme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."strategic_initiative" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "strategic_programme_id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "owner_org_unit_id" UUID,
    "geo_area_id" UUID,
    "ward_code" VARCHAR(64),
    "indicative_budget_zar" DECIMAL(18,2),
    "planned_start_date" DATE,
    "planned_end_date" DATE,
    "status" "tenant"."InitiativeStatus" NOT NULL DEFAULT 'planned',
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "strategic_initiative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."objective_programme_link" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "strategic_objective_id" UUID NOT NULL,
    "strategic_programme_id" UUID NOT NULL,
    "contribution_notes" TEXT,
    "allocation_weight_pct" DECIMAL(5,2),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "objective_programme_link_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "strat_plan_muni_type_yr_idx" ON "tenant"."strategic_plan"("municipality_id", "plan_type", "cycle_start_year");

-- CreateIndex
CREATE INDEX "strat_plan_muni_org_idx" ON "tenant"."strategic_plan"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_plan_muni_id_key" ON "tenant"."strategic_plan"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_plan_muni_code_key" ON "tenant"."strategic_plan"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "strat_plan_ver_plan_stat_idx" ON "tenant"."strategic_plan_version"("municipality_id", "strategic_plan_id", "status");

-- CreateIndex
CREATE INDEX "strat_plan_ver_stat_eff_idx" ON "tenant"."strategic_plan_version"("municipality_id", "status", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "strat_plan_ver_muni_id_key" ON "tenant"."strategic_plan_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_plan_ver_plan_num_key" ON "tenant"."strategic_plan_version"("municipality_id", "strategic_plan_id", "version_number");

-- CreateIndex
CREATE INDEX "kpa_muni_ver_ord_idx" ON "tenant"."key_performance_area"("municipality_id", "plan_version_id", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "kpa_muni_id_key" ON "tenant"."key_performance_area"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "kpa_muni_ver_code_key" ON "tenant"."key_performance_area"("municipality_id", "plan_version_id", "code");

-- CreateIndex
CREATE INDEX "strat_obj_muni_ver_kpa_idx" ON "tenant"."strategic_objective"("municipality_id", "plan_version_id", "key_performance_area_id");

-- CreateIndex
CREATE INDEX "strat_obj_muni_org_idx" ON "tenant"."strategic_objective"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_obj_muni_id_key" ON "tenant"."strategic_objective"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_obj_muni_ver_code_key" ON "tenant"."strategic_objective"("municipality_id", "plan_version_id", "code");

-- CreateIndex
CREATE INDEX "strat_prg_muni_ver_stat_idx" ON "tenant"."strategic_programme"("municipality_id", "plan_version_id", "status");

-- CreateIndex
CREATE INDEX "strat_prg_muni_org_idx" ON "tenant"."strategic_programme"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_prg_muni_id_key" ON "tenant"."strategic_programme"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_prg_muni_ver_code_key" ON "tenant"."strategic_programme"("municipality_id", "plan_version_id", "code");

-- CreateIndex
CREATE INDEX "strat_init_muni_prg_stat_idx" ON "tenant"."strategic_initiative"("municipality_id", "strategic_programme_id", "status");

-- CreateIndex
CREATE INDEX "strat_init_muni_org_idx" ON "tenant"."strategic_initiative"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_init_muni_id_key" ON "tenant"."strategic_initiative"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "strat_init_muni_prg_code_key" ON "tenant"."strategic_initiative"("municipality_id", "strategic_programme_id", "code");

-- CreateIndex
CREATE INDEX "obj_prg_lnk_muni_prg_idx" ON "tenant"."objective_programme_link"("municipality_id", "strategic_programme_id");

-- CreateIndex
CREATE UNIQUE INDEX "obj_prg_lnk_muni_id_key" ON "tenant"."objective_programme_link"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "obj_prg_lnk_muni_pair_key" ON "tenant"."objective_programme_link"("municipality_id", "strategic_objective_id", "strategic_programme_id");

-- AddForeignKey
ALTER TABLE "tenant"."strategic_plan" ADD CONSTRAINT "strat_plan_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_plan_version" ADD CONSTRAINT "strat_plan_ver_plan_fkey" FOREIGN KEY ("municipality_id", "strategic_plan_id") REFERENCES "tenant"."strategic_plan"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_plan_version" ADD CONSTRAINT "strat_plan_ver_doc_fkey" FOREIGN KEY ("municipality_id", "document_id") REFERENCES "tenant"."document"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."key_performance_area" ADD CONSTRAINT "kpa_plan_ver_fkey" FOREIGN KEY ("municipality_id", "plan_version_id") REFERENCES "tenant"."strategic_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_objective" ADD CONSTRAINT "strat_obj_ver_fkey" FOREIGN KEY ("municipality_id", "plan_version_id") REFERENCES "tenant"."strategic_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_objective" ADD CONSTRAINT "strat_obj_kpa_fkey" FOREIGN KEY ("municipality_id", "key_performance_area_id") REFERENCES "tenant"."key_performance_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_objective" ADD CONSTRAINT "strat_obj_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_programme" ADD CONSTRAINT "strat_prg_ver_fkey" FOREIGN KEY ("municipality_id", "plan_version_id") REFERENCES "tenant"."strategic_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_programme" ADD CONSTRAINT "strat_prg_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_initiative" ADD CONSTRAINT "strat_init_prg_fkey" FOREIGN KEY ("municipality_id", "strategic_programme_id") REFERENCES "tenant"."strategic_programme"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_initiative" ADD CONSTRAINT "strat_init_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."strategic_initiative" ADD CONSTRAINT "strat_init_geo_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."objective_programme_link" ADD CONSTRAINT "obj_prg_lnk_obj_fkey" FOREIGN KEY ("municipality_id", "strategic_objective_id") REFERENCES "tenant"."strategic_objective"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."objective_programme_link" ADD CONSTRAINT "obj_prg_lnk_prg_fkey" FOREIGN KEY ("municipality_id", "strategic_programme_id") REFERENCES "tenant"."strategic_programme"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written: CHECK constraints, btree_gist non-overlapping active period exclusion, and forced RLS ----

ALTER TABLE "tenant"."strategic_plan"
  ADD CONSTRAINT "strat_plan_cycle_range_chk"
  CHECK ("cycle_end_year" >= "cycle_start_year" AND "cycle_start_year" >= 2000 AND "cycle_end_year" <= 2100);

ALTER TABLE "tenant"."strategic_plan_version"
  ADD CONSTRAINT "strat_plan_ver_num_pos_chk"
  CHECK ("version_number" >= 1);

ALTER TABLE "tenant"."strategic_plan_version"
  ADD CONSTRAINT "strat_plan_ver_eff_range_chk"
  CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from");

-- Database-level maker-checker Segregation of Duties (SoD) on strategic plan approval
ALTER TABLE "tenant"."strategic_plan_version"
  ADD CONSTRAINT "strat_plan_ver_sod_chk"
  CHECK ("approved_by" IS NULL OR "submitted_by" IS NULL OR lower(trim("approved_by")) <> lower(trim("submitted_by")));

ALTER TABLE "tenant"."strategic_plan_version"
  ADD CONSTRAINT "strat_plan_ver_sha256_chk"
  CHECK ("snapshot_sha256" ~ '^[0-9a-f]{64}$');

-- Non-overlapping active effective periods for approved/amended versions of the same strategic plan (btree_gist)
ALTER TABLE "tenant"."strategic_plan_version"
  ADD CONSTRAINT "strat_plan_ver_active_no_overlap"
  EXCLUDE USING gist (
    "municipality_id" WITH =,
    "strategic_plan_id" WITH =,
    daterange("effective_from", COALESCE("effective_to", 'infinity'::date), '[)') WITH &&
  )
  WHERE ("status" IN ('approved', 'amended'));

ALTER TABLE "tenant"."key_performance_area"
  ADD CONSTRAINT "kpa_display_order_chk"
  CHECK ("display_order" >= 0);

ALTER TABLE "tenant"."key_performance_area"
  ADD CONSTRAINT "kpa_weight_pct_chk"
  CHECK ("weight_pct" IS NULL OR ("weight_pct" >= 0 AND "weight_pct" <= 100));

ALTER TABLE "tenant"."strategic_objective"
  ADD CONSTRAINT "strat_obj_priority_chk"
  CHECK ("priority_order" >= 0);

ALTER TABLE "tenant"."strategic_objective"
  ADD CONSTRAINT "strat_obj_budget_nonneg_chk"
  CHECK ("indicative_budget_zar" IS NULL OR "indicative_budget_zar" >= 0);

ALTER TABLE "tenant"."strategic_programme"
  ADD CONSTRAINT "strat_prg_alloc_nonneg_chk"
  CHECK ("indicative_allocation_zar" IS NULL OR "indicative_allocation_zar" >= 0);

ALTER TABLE "tenant"."strategic_programme"
  ADD CONSTRAINT "strat_prg_dates_chk"
  CHECK ("start_date" IS NULL OR "end_date" IS NULL OR "end_date" >= "start_date");

ALTER TABLE "tenant"."strategic_initiative"
  ADD CONSTRAINT "strat_init_budget_nonneg_chk"
  CHECK ("indicative_budget_zar" IS NULL OR "indicative_budget_zar" >= 0);

ALTER TABLE "tenant"."strategic_initiative"
  ADD CONSTRAINT "strat_init_dates_chk"
  CHECK ("planned_start_date" IS NULL OR "planned_end_date" IS NULL OR "planned_end_date" >= "planned_start_date");

ALTER TABLE "tenant"."objective_programme_link"
  ADD CONSTRAINT "obj_prg_lnk_weight_chk"
  CHECK ("allocation_weight_pct" IS NULL OR ("allocation_weight_pct" >= 0 AND "allocation_weight_pct" <= 100));

-- Forced PostgreSQL Row-Level Security (ADR-0015) across all 7 Sprint 1 Governance tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'strategic_plan',
    'strategic_plan_version',
    'key_performance_area',
    'strategic_objective',
    'strategic_programme',
    'strategic_initiative',
    'objective_programme_link'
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
