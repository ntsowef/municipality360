-- CreateEnum
CREATE TYPE "tenant"."ReconciliationCardinality" AS ENUM ('one_to_one', 'one_to_many', 'many_to_one', 'many_to_many');

-- CreateEnum
CREATE TYPE "tenant"."MatchingStrategy" AS ENUM ('exact_id', 'composite_key', 'timestamp_window', 'status_comparison', 'amount_tolerance', 'geographic_proximity', 'aggregate');

-- CreateEnum
CREATE TYPE "tenant"."ReconciliationRunStatus" AS ENUM ('queued', 'running', 'completed', 'partial', 'failed');

-- CreateEnum
CREATE TYPE "tenant"."ReconciliationClassification" AS ENUM ('matched', 'partially_matched', 'unmatched', 'pending_synchronisation', 'potential_duplicate', 'confirmed_duplicate', 'status_mismatch', 'stale_transaction', 'amount_mismatch', 'insufficient_data', 'manual_review_required');

-- CreateEnum
CREATE TYPE "tenant"."MatchCandidateType" AS ENUM ('fuzzy_match', 'potential_duplicate', 'repeat_complaint', 'status_conflict', 'amount_variance');

-- CreateEnum
CREATE TYPE "tenant"."MatchCandidateStatus" AS ENUM ('pending_review', 'approved_match', 'confirmed_duplicate', 'linked_repeat_incident', 'rejected');

-- CreateTable
CREATE TABLE "tenant"."reconciliation_definition" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "source_system_id" UUID NOT NULL,
    "destination_system_id" UUID NOT NULL,
    "business_domain" VARCHAR(120) NOT NULL,
    "source_entity_type" "tenant"."CanonicalEntityType" NOT NULL,
    "destination_entity_type" "tenant"."CanonicalEntityType" NOT NULL,
    "cardinality" "tenant"."ReconciliationCardinality" NOT NULL DEFAULT 'one_to_many',
    "matching_strategy" "tenant"."MatchingStrategy" NOT NULL DEFAULT 'exact_id',
    "matching_fields" TEXT[],
    "tolerance_config_json" JSONB NOT NULL,
    "reconciliation_window_hours" INTEGER NOT NULL DEFAULT 168,
    "sync_grace_period_minutes" INTEGER NOT NULL DEFAULT 60,
    "require_destination_sync_complete" BOOLEAN NOT NULL DEFAULT true,
    "schedule_cron" VARCHAR(100),
    "exception_policy_json" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reconciliation_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."matching_rule" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "reconciliation_definition_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "active_version_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "matching_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."matching_rule_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "matching_rule_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "rule_config_json" JSONB NOT NULL,
    "rule_config_sha256" CHAR(64) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "created_by" VARCHAR(255) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "matching_rule_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."reconciliation_run" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "reconciliation_definition_id" UUID NOT NULL,
    "matching_rule_version_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(200) NOT NULL,
    "status" "tenant"."ReconciliationRunStatus" NOT NULL DEFAULT 'queued',
    "window_start_at" TIMESTAMPTZ(6) NOT NULL,
    "window_end_at" TIMESTAMPTZ(6) NOT NULL,
    "destination_sync_complete" BOOLEAN NOT NULL DEFAULT false,
    "source_record_count" INTEGER NOT NULL DEFAULT 0,
    "destination_record_count" INTEGER NOT NULL DEFAULT 0,
    "matched_count" INTEGER NOT NULL DEFAULT 0,
    "partially_matched_count" INTEGER NOT NULL DEFAULT 0,
    "unmatched_count" INTEGER NOT NULL DEFAULT 0,
    "pending_sync_count" INTEGER NOT NULL DEFAULT 0,
    "potential_duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "confirmed_duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "status_mismatch_count" INTEGER NOT NULL DEFAULT 0,
    "stale_transaction_count" INTEGER NOT NULL DEFAULT 0,
    "amount_mismatch_count" INTEGER NOT NULL DEFAULT 0,
    "insufficient_data_count" INTEGER NOT NULL DEFAULT 0,
    "manual_review_count" INTEGER NOT NULL DEFAULT 0,
    "match_rate_pct" DECIMAL(5,2),
    "duration_ms" INTEGER,
    "aggregate_summary_json" JSONB,
    "error_summary" TEXT,
    "triggered_by" VARCHAR(255) NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."reconciliation_result" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "reconciliation_run_id" UUID NOT NULL,
    "reconciliation_definition_id" UUID NOT NULL,
    "matching_rule_version_id" UUID NOT NULL,
    "classification" "tenant"."ReconciliationClassification" NOT NULL,
    "confidence_score" DECIMAL(5,4),
    "source_entity_type" "tenant"."CanonicalEntityType" NOT NULL,
    "source_canonical_id" UUID,
    "source_external_ref" VARCHAR(200) NOT NULL,
    "destination_entity_type" "tenant"."CanonicalEntityType" NOT NULL,
    "destination_canonical_ids" TEXT[],
    "destination_external_refs" TEXT[],
    "amount_delta" DECIMAL(18,2),
    "geo_distance_meters" DECIMAL(12,2),
    "summary_message" TEXT NOT NULL,
    "reconciled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "reconciliation_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."match_candidate" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "reconciliation_run_id" UUID NOT NULL,
    "reconciliation_result_id" UUID NOT NULL,
    "candidate_type" "tenant"."MatchCandidateType" NOT NULL,
    "status" "tenant"."MatchCandidateStatus" NOT NULL DEFAULT 'pending_review',
    "confidence_score" DECIMAL(5,4) NOT NULL,
    "source_external_ref" VARCHAR(200) NOT NULL,
    "target_external_ref" VARCHAR(200) NOT NULL,
    "rationale" TEXT NOT NULL,
    "evidence_json" JSONB NOT NULL,
    "reviewed_by" VARCHAR(255),
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "match_candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."reconciliation_evidence" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "reconciliation_run_id" UUID NOT NULL,
    "reconciliation_result_id" UUID NOT NULL,
    "evidence_type" VARCHAR(80) NOT NULL,
    "source_snapshot_json" JSONB NOT NULL,
    "destination_snapshot_json" JSONB NOT NULL,
    "comparison_details_json" JSONB NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "reconciliation_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reconciliation_definition_municipality_id_source_system_id__idx" ON "tenant"."reconciliation_definition"("municipality_id", "source_system_id", "destination_system_id");

-- CreateIndex
CREATE INDEX "reconciliation_definition_municipality_id_business_domain_i_idx" ON "tenant"."reconciliation_definition"("municipality_id", "business_domain", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_definition_municipality_id_id_key" ON "tenant"."reconciliation_definition"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_definition_municipality_id_code_key" ON "tenant"."reconciliation_definition"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "matching_rule_municipality_id_reconciliation_definition_id__idx" ON "tenant"."matching_rule"("municipality_id", "reconciliation_definition_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "matching_rule_municipality_id_id_key" ON "tenant"."matching_rule"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "matching_rule_municipality_id_code_key" ON "tenant"."matching_rule"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "matching_rule_version_municipality_id_matching_rule_id_is_a_idx" ON "tenant"."matching_rule_version"("municipality_id", "matching_rule_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "matching_rule_version_municipality_id_id_key" ON "tenant"."matching_rule_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "matching_rule_version_municipality_id_matching_rule_id_vers_key" ON "tenant"."matching_rule_version"("municipality_id", "matching_rule_id", "version_number");

-- CreateIndex
CREATE INDEX "reconciliation_run_municipality_id_reconciliation_definitio_idx" ON "tenant"."reconciliation_run"("municipality_id", "reconciliation_definition_id", "created_at");

-- CreateIndex
CREATE INDEX "reconciliation_run_municipality_id_status_created_at_idx" ON "tenant"."reconciliation_run"("municipality_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_run_municipality_id_id_key" ON "tenant"."reconciliation_run"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_run_municipality_id_idempotency_key_key" ON "tenant"."reconciliation_run"("municipality_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "reconciliation_result_municipality_id_reconciliation_run_id_idx" ON "tenant"."reconciliation_result"("municipality_id", "reconciliation_run_id", "classification");

-- CreateIndex
CREATE INDEX "reconciliation_result_municipality_id_source_external_ref_idx" ON "tenant"."reconciliation_result"("municipality_id", "source_external_ref");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_result_municipality_id_id_key" ON "tenant"."reconciliation_result"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "match_candidate_municipality_id_status_candidate_type_creat_idx" ON "tenant"."match_candidate"("municipality_id", "status", "candidate_type", "created_at");

-- CreateIndex
CREATE INDEX "match_candidate_municipality_id_reconciliation_run_id_statu_idx" ON "tenant"."match_candidate"("municipality_id", "reconciliation_run_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "match_candidate_municipality_id_id_key" ON "tenant"."match_candidate"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "reconciliation_evidence_municipality_id_reconciliation_resu_idx" ON "tenant"."reconciliation_evidence"("municipality_id", "reconciliation_result_id");

-- CreateIndex
CREATE INDEX "reconciliation_evidence_municipality_id_reconciliation_run__idx" ON "tenant"."reconciliation_evidence"("municipality_id", "reconciliation_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_evidence_municipality_id_id_key" ON "tenant"."reconciliation_evidence"("municipality_id", "id");

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_definition" ADD CONSTRAINT "reconciliation_definition_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_definition" ADD CONSTRAINT "reconciliation_definition_municipality_id_destination_syst_fkey" FOREIGN KEY ("municipality_id", "destination_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."matching_rule" ADD CONSTRAINT "matching_rule_municipality_id_reconciliation_definition_id_fkey" FOREIGN KEY ("municipality_id", "reconciliation_definition_id") REFERENCES "tenant"."reconciliation_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."matching_rule_version" ADD CONSTRAINT "matching_rule_version_municipality_id_matching_rule_id_fkey" FOREIGN KEY ("municipality_id", "matching_rule_id") REFERENCES "tenant"."matching_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_run" ADD CONSTRAINT "reconciliation_run_municipality_id_reconciliation_definiti_fkey" FOREIGN KEY ("municipality_id", "reconciliation_definition_id") REFERENCES "tenant"."reconciliation_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_run" ADD CONSTRAINT "reconciliation_run_municipality_id_matching_rule_version_i_fkey" FOREIGN KEY ("municipality_id", "matching_rule_version_id") REFERENCES "tenant"."matching_rule_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_result" ADD CONSTRAINT "reconciliation_result_municipality_id_reconciliation_run_i_fkey" FOREIGN KEY ("municipality_id", "reconciliation_run_id") REFERENCES "tenant"."reconciliation_run"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_result" ADD CONSTRAINT "reconciliation_result_municipality_id_reconciliation_defin_fkey" FOREIGN KEY ("municipality_id", "reconciliation_definition_id") REFERENCES "tenant"."reconciliation_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_result" ADD CONSTRAINT "reconciliation_result_municipality_id_matching_rule_versio_fkey" FOREIGN KEY ("municipality_id", "matching_rule_version_id") REFERENCES "tenant"."matching_rule_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."match_candidate" ADD CONSTRAINT "match_candidate_municipality_id_reconciliation_run_id_fkey" FOREIGN KEY ("municipality_id", "reconciliation_run_id") REFERENCES "tenant"."reconciliation_run"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."match_candidate" ADD CONSTRAINT "match_candidate_municipality_id_reconciliation_result_id_fkey" FOREIGN KEY ("municipality_id", "reconciliation_result_id") REFERENCES "tenant"."reconciliation_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_evidence" ADD CONSTRAINT "reconciliation_evidence_municipality_id_reconciliation_run_fkey" FOREIGN KEY ("municipality_id", "reconciliation_run_id") REFERENCES "tenant"."reconciliation_run"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."reconciliation_evidence" ADD CONSTRAINT "reconciliation_evidence_municipality_id_reconciliation_res_fkey" FOREIGN KEY ("municipality_id", "reconciliation_result_id") REFERENCES "tenant"."reconciliation_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Hand-written PostgreSQL constraints & forced RLS (below Prisma DDL marker)
-- Phase 3 — Sprint 3: Reconciliation Engine (7 new forced-RLS tables -> 53/53)
-- =============================================================================

ALTER TABLE "tenant"."reconciliation_definition"
  ADD CONSTRAINT "reconciliation_definition_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "reconciliation_definition_window_positive_chk" CHECK ("reconciliation_window_hours" > 0),
  ADD CONSTRAINT "reconciliation_definition_grace_non_neg_chk" CHECK ("sync_grace_period_minutes" >= 0);

ALTER TABLE "tenant"."matching_rule"
  ADD CONSTRAINT "matching_rule_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."matching_rule_version"
  ADD CONSTRAINT "matching_rule_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "matching_rule_version_sha256_hex_chk" CHECK ("rule_config_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."reconciliation_run"
  ADD CONSTRAINT "reconciliation_run_window_order_chk" CHECK ("window_end_at" >= "window_start_at"),
  ADD CONSTRAINT "reconciliation_run_counts_non_neg_chk"
    CHECK (
      "source_record_count" >= 0
      AND "destination_record_count" >= 0
      AND "matched_count" >= 0
      AND "partially_matched_count" >= 0
      AND "unmatched_count" >= 0
      AND "pending_sync_count" >= 0
      AND "potential_duplicate_count" >= 0
      AND "confirmed_duplicate_count" >= 0
      AND "status_mismatch_count" >= 0
      AND "stale_transaction_count" >= 0
      AND "amount_mismatch_count" >= 0
      AND "insufficient_data_count" >= 0
      AND "manual_review_count" >= 0
    ),
  ADD CONSTRAINT "reconciliation_run_match_rate_range_chk"
    CHECK ("match_rate_pct" IS NULL OR ("match_rate_pct" >= 0 AND "match_rate_pct" <= 100)),
  ADD CONSTRAINT "reconciliation_run_duration_non_neg_chk"
    CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0);

ALTER TABLE "tenant"."reconciliation_result"
  ADD CONSTRAINT "reconciliation_result_confidence_range_chk"
    CHECK ("confidence_score" IS NULL OR ("confidence_score" >= 0 AND "confidence_score" <= 1)),
  ADD CONSTRAINT "reconciliation_result_geo_distance_non_neg_chk"
    CHECK ("geo_distance_meters" IS NULL OR "geo_distance_meters" >= 0);

ALTER TABLE "tenant"."match_candidate"
  ADD CONSTRAINT "match_candidate_confidence_range_chk"
    CHECK ("confidence_score" >= 0 AND "confidence_score" <= 1);

-- Forced RLS on all 7 new Phase 3 Sprint 3 tenant tables (ADR-0015, verified by db:check-rls -> 53/53 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'reconciliation_definition',
    'matching_rule',
    'matching_rule_version',
    'reconciliation_run',
    'reconciliation_result',
    'match_candidate',
    'reconciliation_evidence'
  ] LOOP
    EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END
$$;
