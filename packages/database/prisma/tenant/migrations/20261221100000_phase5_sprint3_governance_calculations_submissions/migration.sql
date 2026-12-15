-- CreateEnum
CREATE TYPE "tenant"."CalculationFormulaKind" AS ENUM ('percentage', 'ratio', 'direct_count', 'financial_sum', 'average_duration', 'cumulative_sum', 'milestone_binary', 'qualitative_manual');

-- CreateEnum
CREATE TYPE "tenant"."CalculationSourceKind" AS ENUM ('m360_service', 'm360_revenue', 'm360_connect', 'm360_research', 'authorised_import', 'manual_submission');

-- CreateEnum
CREATE TYPE "tenant"."CalculationExecutionStatus" AS ENUM ('completed', 'failed', 'partial');

-- CreateEnum
CREATE TYPE "tenant"."ResultSourceMode" AS ENUM ('automated_calculation', 'authorised_import', 'manual_submission');

-- CreateEnum
CREATE TYPE "tenant"."PerformanceSubmissionStatus" AS ENUM ('draft', 'calculated', 'submitted', 'departmental_review', 'evidence_review', 'returned_for_correction', 'approved', 'locked', 'restated');

-- CreateEnum
CREATE TYPE "tenant"."PerformanceReviewDecision" AS ENUM ('approved_for_next_stage', 'returned_for_correction', 'rejected_evidence');

-- CreateTable
CREATE TABLE "tenant"."calculation_methodology" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "indicator_version_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "formula_kind" "tenant"."CalculationFormulaKind" NOT NULL,
    "source_kind" "tenant"."CalculationSourceKind" NOT NULL,
    "config_json" JSONB NOT NULL DEFAULT '{}',
    "methodology_sha256" CHAR(64) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "calculation_methodology_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."calculation_execution" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "execution_ref" VARCHAR(120) NOT NULL,
    "indicator_version_id" UUID NOT NULL,
    "calculation_methodology_id" UUID,
    "formula_kind" "tenant"."CalculationFormulaKind" NOT NULL,
    "source_kind" "tenant"."CalculationSourceKind" NOT NULL,
    "reporting_period_code" VARCHAR(24) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "source_dataset_versions_json" JSONB NOT NULL DEFAULT '[]',
    "source_record_refs_json" JSONB NOT NULL DEFAULT '[]',
    "numerator_value" DECIMAL(18,4),
    "denominator_value" DECIMAL(18,4),
    "exclusion_count" INTEGER NOT NULL DEFAULT 0,
    "exclusion_refs_json" JSONB NOT NULL DEFAULT '[]',
    "computed_value" DECIMAL(18,4),
    "computed_text" TEXT,
    "milestone_completed" BOOLEAN,
    "outcome" VARCHAR(32) NOT NULL,
    "variance_value" DECIMAL(18,4),
    "is_zero_denominator" BOOLEAN NOT NULL DEFAULT false,
    "data_quality_warnings_json" JSONB NOT NULL DEFAULT '[]',
    "status" "tenant"."CalculationExecutionStatus" NOT NULL DEFAULT 'completed',
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "reproducibility_sha256" CHAR(64) NOT NULL,
    "executed_by" VARCHAR(255) NOT NULL,
    "executed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlation_id" VARCHAR(120),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calculation_execution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."indicator_result" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "performance_plan_version_id" UUID NOT NULL,
    "indicator_version_id" UUID NOT NULL,
    "indicator_target_id" UUID,
    "calculation_execution_id" UUID,
    "reporting_period_code" VARCHAR(24) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "source_mode" "tenant"."ResultSourceMode" NOT NULL,
    "result_value" DECIMAL(18,4),
    "result_text" TEXT,
    "milestone_completed" BOOLEAN,
    "numerator_value" DECIMAL(18,4),
    "denominator_value" DECIMAL(18,4),
    "is_zero_denominator" BOOLEAN NOT NULL DEFAULT false,
    "outcome" VARCHAR(32) NOT NULL,
    "variance_value" DECIMAL(18,4),
    "data_quality_warnings_json" JSONB NOT NULL DEFAULT '[]',
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "locked_at" TIMESTAMPTZ(6),
    "result_sha256" CHAR(64) NOT NULL,
    "is_demonstration_result" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "recorded_by" VARCHAR(255) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indicator_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."performance_submission" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "indicator_result_id" UUID NOT NULL,
    "owner_org_unit_id" UUID,
    "submission_ref" VARCHAR(120) NOT NULL,
    "status" "tenant"."PerformanceSubmissionStatus" NOT NULL DEFAULT 'calculated',
    "narrative_summary" TEXT NOT NULL,
    "corrective_action_note" TEXT,
    "submitted_by" VARCHAR(255),
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_by" VARCHAR(255),
    "reviewed_at" TIMESTAMPTZ(6),
    "approved_by" VARCHAR(255),
    "approved_at" TIMESTAMPTZ(6),
    "locked_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "performance_submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."performance_review" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "review_stage" VARCHAR(32) NOT NULL,
    "decision" "tenant"."PerformanceReviewDecision" NOT NULL,
    "review_comment" TEXT NOT NULL,
    "reviewer_subject" VARCHAR(255) NOT NULL,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "performance_review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."performance_adjustment" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "indicator_result_id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "adjustment_ref" VARCHAR(120) NOT NULL,
    "original_value" DECIMAL(18,4),
    "revised_value" DECIMAL(18,4),
    "original_text" TEXT,
    "revised_text" TEXT,
    "original_outcome" VARCHAR(32) NOT NULL,
    "revised_outcome" VARCHAR(32) NOT NULL,
    "restatement_reason" TEXT NOT NULL,
    "supporting_evidence_ref" VARCHAR(240) NOT NULL,
    "evidence_document_id" UUID,
    "requested_by" VARCHAR(255) NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by" VARCHAR(255) NOT NULL,
    "approved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "adjustment_sha256" CHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "performance_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "calc_meth_muni_src_act_idx" ON "tenant"."calculation_methodology"("municipality_id", "source_kind", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "calc_meth_muni_id_key" ON "tenant"."calculation_methodology"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "calc_meth_ver_code_key" ON "tenant"."calculation_methodology"("municipality_id", "indicator_version_id", "code");

-- CreateIndex
CREATE INDEX "calc_exec_ind_per_idx" ON "tenant"."calculation_execution"("municipality_id", "indicator_version_id", "reporting_period_code");

-- CreateIndex
CREATE INDEX "calc_exec_muni_at_idx" ON "tenant"."calculation_execution"("municipality_id", "executed_at");

-- CreateIndex
CREATE UNIQUE INDEX "calc_exec_muni_id_key" ON "tenant"."calculation_execution"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "calc_exec_muni_ref_key" ON "tenant"."calculation_execution"("municipality_id", "execution_ref");

-- CreateIndex
CREATE INDEX "ind_res_plan_out_idx" ON "tenant"."indicator_result"("municipality_id", "performance_plan_version_id", "outcome");

-- CreateIndex
CREATE INDEX "ind_res_ind_per_idx" ON "tenant"."indicator_result"("municipality_id", "indicator_version_id", "reporting_period_code");

-- CreateIndex
CREATE UNIQUE INDEX "ind_res_muni_id_key" ON "tenant"."indicator_result"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ind_res_plan_ind_per_key" ON "tenant"."indicator_result"("municipality_id", "performance_plan_version_id", "indicator_version_id", "reporting_period_code");

-- CreateIndex
CREATE INDEX "perf_sub_muni_stat_upd_idx" ON "tenant"."performance_submission"("municipality_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "perf_sub_muni_org_idx" ON "tenant"."performance_submission"("municipality_id", "owner_org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_sub_muni_id_key" ON "tenant"."performance_submission"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_sub_muni_ref_key" ON "tenant"."performance_submission"("municipality_id", "submission_ref");

-- CreateIndex
CREATE UNIQUE INDEX "perf_sub_muni_res_key" ON "tenant"."performance_submission"("municipality_id", "indicator_result_id");

-- CreateIndex
CREATE INDEX "perf_rev_sub_at_idx" ON "tenant"."performance_review"("municipality_id", "submission_id", "reviewed_at");

-- CreateIndex
CREATE UNIQUE INDEX "perf_rev_muni_id_key" ON "tenant"."performance_review"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "perf_adj_res_at_idx" ON "tenant"."performance_adjustment"("municipality_id", "indicator_result_id", "approved_at");

-- CreateIndex
CREATE INDEX "perf_adj_sub_idx" ON "tenant"."performance_adjustment"("municipality_id", "submission_id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_adj_muni_id_key" ON "tenant"."performance_adjustment"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "perf_adj_muni_ref_key" ON "tenant"."performance_adjustment"("municipality_id", "adjustment_ref");

-- AddForeignKey
ALTER TABLE "tenant"."calculation_methodology" ADD CONSTRAINT "calc_meth_ind_ver_fkey" FOREIGN KEY ("municipality_id", "indicator_version_id") REFERENCES "tenant"."indicator_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."calculation_execution" ADD CONSTRAINT "calc_exec_ind_ver_fkey" FOREIGN KEY ("municipality_id", "indicator_version_id") REFERENCES "tenant"."indicator_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."calculation_execution" ADD CONSTRAINT "calc_exec_meth_fkey" FOREIGN KEY ("municipality_id", "calculation_methodology_id") REFERENCES "tenant"."calculation_methodology"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_result" ADD CONSTRAINT "ind_res_plan_ver_fkey" FOREIGN KEY ("municipality_id", "performance_plan_version_id") REFERENCES "tenant"."performance_plan_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_result" ADD CONSTRAINT "ind_res_ind_ver_fkey" FOREIGN KEY ("municipality_id", "indicator_version_id") REFERENCES "tenant"."indicator_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_result" ADD CONSTRAINT "ind_res_tgt_fkey" FOREIGN KEY ("municipality_id", "indicator_target_id") REFERENCES "tenant"."indicator_target"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."indicator_result" ADD CONSTRAINT "ind_res_exec_fkey" FOREIGN KEY ("municipality_id", "calculation_execution_id") REFERENCES "tenant"."calculation_execution"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_submission" ADD CONSTRAINT "perf_sub_res_fkey" FOREIGN KEY ("municipality_id", "indicator_result_id") REFERENCES "tenant"."indicator_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_submission" ADD CONSTRAINT "perf_sub_org_fkey" FOREIGN KEY ("municipality_id", "owner_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_review" ADD CONSTRAINT "perf_rev_sub_fkey" FOREIGN KEY ("municipality_id", "submission_id") REFERENCES "tenant"."performance_submission"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_adjustment" ADD CONSTRAINT "perf_adj_res_fkey" FOREIGN KEY ("municipality_id", "indicator_result_id") REFERENCES "tenant"."indicator_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_adjustment" ADD CONSTRAINT "perf_adj_sub_fkey" FOREIGN KEY ("municipality_id", "submission_id") REFERENCES "tenant"."performance_submission"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."performance_adjustment" ADD CONSTRAINT "perf_adj_doc_fkey" FOREIGN KEY ("municipality_id", "evidence_document_id") REFERENCES "tenant"."document"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written: CHECK constraints, DB SoD, SHA-256 verification, and forced RLS ----

ALTER TABLE "tenant"."calculation_methodology"
  ADD CONSTRAINT "calc_meth_sha256_chk"
  CHECK ("methodology_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."calculation_execution"
  ADD CONSTRAINT "calc_exec_period_range_chk"
  CHECK ("period_end" >= "period_start");

ALTER TABLE "tenant"."calculation_execution"
  ADD CONSTRAINT "calc_exec_nonneg_counts_chk"
  CHECK ("exclusion_count" >= 0 AND "duration_ms" >= 0);

ALTER TABLE "tenant"."calculation_execution"
  ADD CONSTRAINT "calc_exec_outcome_chk"
  CHECK ("outcome" IN ('achieved', 'not_achieved', 'pending_verification', 'insufficient_data', 'not_applicable'));

ALTER TABLE "tenant"."calculation_execution"
  ADD CONSTRAINT "calc_exec_sha256_chk"
  CHECK ("reproducibility_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."indicator_result"
  ADD CONSTRAINT "ind_res_period_range_chk"
  CHECK ("period_end" >= "period_start");

ALTER TABLE "tenant"."indicator_result"
  ADD CONSTRAINT "ind_res_outcome_chk"
  CHECK ("outcome" IN ('achieved', 'not_achieved', 'pending_verification', 'insufficient_data', 'not_applicable'));

ALTER TABLE "tenant"."indicator_result"
  ADD CONSTRAINT "ind_res_sha256_chk"
  CHECK ("result_sha256" ~ '^[0-9a-f]{64}$');

-- Database-level maker-checker Segregation of Duties (SoD) on performance result approval (Phase 5 §12)
ALTER TABLE "tenant"."performance_submission"
  ADD CONSTRAINT "perf_sub_sod_chk"
  CHECK ("approved_by" IS NULL OR "submitted_by" IS NULL OR lower(trim("approved_by")) <> lower(trim("submitted_by")));

ALTER TABLE "tenant"."performance_review"
  ADD CONSTRAINT "perf_rev_stage_chk"
  CHECK ("review_stage" IN ('departmental_review', 'evidence_review'));

-- Database-level maker-checker Segregation of Duties (SoD) on authorised restatements (Phase 5 §12)
ALTER TABLE "tenant"."performance_adjustment"
  ADD CONSTRAINT "perf_adj_sod_chk"
  CHECK (lower(trim("approved_by")) <> lower(trim("requested_by")));

ALTER TABLE "tenant"."performance_adjustment"
  ADD CONSTRAINT "perf_adj_outcomes_chk"
  CHECK (
    "original_outcome" IN ('achieved', 'not_achieved', 'pending_verification', 'insufficient_data', 'not_applicable')
    AND "revised_outcome" IN ('achieved', 'not_achieved', 'pending_verification', 'insufficient_data', 'not_applicable')
  );

ALTER TABLE "tenant"."performance_adjustment"
  ADD CONSTRAINT "perf_adj_sha256_chk"
  CHECK ("adjustment_sha256" ~ '^[0-9a-f]{64}$');

-- Forced PostgreSQL Row-Level Security (ADR-0015) across all 6 Sprint 3 Governance tables (123 -> 129/129)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'calculation_methodology',
    'calculation_execution',
    'indicator_result',
    'performance_submission',
    'performance_review',
    'performance_adjustment'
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
