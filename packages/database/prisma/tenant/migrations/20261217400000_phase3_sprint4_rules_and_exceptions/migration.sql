-- CreateEnum
CREATE TYPE "tenant"."RuleFactType" AS ENUM ('reconciliation_result', 'service_request', 'work_order', 'connector_health', 'rejected_record');

-- CreateEnum
CREATE TYPE "tenant"."RuleSeverity" AS ENUM ('low', 'medium', 'high', 'critical');

-- CreateEnum
CREATE TYPE "tenant"."RuleVersionStatus" AS ENUM ('draft', 'active', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."ExceptionCategory" AS ENUM ('duplicate_transaction', 'reconciliation_gap', 'stale_transaction', 'status_conflict', 'data_quality', 'referential_integrity', 'integration_availability', 'synchronisation_delay', 'sla_breach_indicator', 'evidence_gap', 'geographic_validity', 'acknowledgement_gap', 'other');

-- CreateEnum
CREATE TYPE "tenant"."ExceptionStatus" AS ENUM ('detected', 'assigned', 'under_investigation', 'action_required', 'resolved', 'verified', 'closed', 'reopened', 'false_positive', 'dismissed');

-- CreateEnum
CREATE TYPE "tenant"."ExceptionPriority" AS ENUM ('low', 'medium', 'high', 'critical');

-- CreateEnum
CREATE TYPE "tenant"."ExceptionVerificationStatus" AS ENUM ('not_required', 'pending', 'verified', 'rejected');

-- CreateTable
CREATE TABLE "tenant"."business_rule" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "target_fact_type" "tenant"."RuleFactType" NOT NULL,
    "severity" "tenant"."RuleSeverity" NOT NULL DEFAULT 'medium',
    "priority" INTEGER NOT NULL DEFAULT 50,
    "department_scope" VARCHAR(160),
    "schedule_cron" VARCHAR(100),
    "suppression_window_minutes" INTEGER NOT NULL DEFAULT 1440,
    "active_version_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "is_system_default" BOOLEAN NOT NULL DEFAULT false,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."rule_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "business_rule_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "rule_config_json" JSONB NOT NULL,
    "rule_config_sha256" CHAR(64) NOT NULL,
    "status" "tenant"."RuleVersionStatus" NOT NULL DEFAULT 'draft',
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "created_by" VARCHAR(255) NOT NULL,
    "published_by" VARCHAR(255),
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."rule_execution" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "business_rule_id" UUID NOT NULL,
    "rule_version_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(200) NOT NULL,
    "reconciliation_run_id" UUID,
    "facts_evaluated" INTEGER NOT NULL DEFAULT 0,
    "triggered_count" INTEGER NOT NULL DEFAULT 0,
    "exceptions_created_count" INTEGER NOT NULL DEFAULT 0,
    "exceptions_deduplicated_count" INTEGER NOT NULL DEFAULT 0,
    "exceptions_suppressed_count" INTEGER NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "triggered_by" VARCHAR(255) NOT NULL,
    "executed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "rule_execution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."rule_simulation" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "business_rule_id" UUID NOT NULL,
    "rule_version_id" UUID NOT NULL,
    "total_facts_evaluated" INTEGER NOT NULL DEFAULT 0,
    "triggered_count" INTEGER NOT NULL DEFAULT 0,
    "deduplicated_exception_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_by_scope_count" INTEGER NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "simulated_by" VARCHAR(255) NOT NULL,
    "simulated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "rule_simulation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."rule_simulation_result" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "rule_simulation_id" UUID NOT NULL,
    "fact_type" "tenant"."RuleFactType" NOT NULL,
    "entity_external_ref" VARCHAR(200) NOT NULL,
    "triggered" BOOLEAN NOT NULL,
    "skipped_reason" VARCHAR(240),
    "fingerprint_sha256" CHAR(64),
    "predicate_traces_json" JSONB NOT NULL,
    "fact_snapshot_json" JSONB NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "rule_simulation_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."exception" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "exception_ref" VARCHAR(64) NOT NULL,
    "fingerprint_sha256" CHAR(64) NOT NULL,
    "open_fingerprint_key" CHAR(64),
    "municipal_entity" VARCHAR(160),
    "department" VARCHAR(160),
    "category" "tenant"."ExceptionCategory" NOT NULL,
    "severity" "tenant"."RuleSeverity" NOT NULL DEFAULT 'medium',
    "priority" "tenant"."ExceptionPriority" NOT NULL DEFAULT 'medium',
    "status" "tenant"."ExceptionStatus" NOT NULL DEFAULT 'detected',
    "source_systems" TEXT[],
    "related_record_refs" TEXT[],
    "reconciliation_result_id" UUID,
    "business_rule_id" UUID NOT NULL,
    "rule_version_id" UUID NOT NULL,
    "rule_code" VARCHAR(64) NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "summary" TEXT NOT NULL,
    "assigned_to" VARCHAR(255),
    "assignment_group" VARCHAR(120),
    "investigation_deadline_at" TIMESTAMPTZ(6),
    "require_independent_verification" BOOLEAN NOT NULL DEFAULT true,
    "verification_status" "tenant"."ExceptionVerificationStatus" NOT NULL DEFAULT 'pending',
    "recurrence_count" INTEGER NOT NULL DEFAULT 1,
    "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "exception_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."exception_assignment" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "assigned_to" VARCHAR(255) NOT NULL,
    "assigned_by" VARCHAR(255) NOT NULL,
    "assignment_group" VARCHAR(120),
    "previous_assignee" VARCHAR(255),
    "assignment_reason" TEXT,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "exception_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."exception_comment" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "author_subject" VARCHAR(255) NOT NULL,
    "comment_type" VARCHAR(60) NOT NULL DEFAULT 'investigation_note',
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "exception_comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."exception_resolution" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "resolution_reason" TEXT NOT NULL,
    "corrective_action" TEXT NOT NULL,
    "evidence_refs" TEXT[],
    "resolved_by" VARCHAR(255) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verification_status" "tenant"."ExceptionVerificationStatus" NOT NULL DEFAULT 'pending',
    "verified_by" VARCHAR(255),
    "verified_at" TIMESTAMPTZ(6),
    "verification_note" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "exception_resolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."exception_evidence" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "evidence_type" VARCHAR(80) NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "storage_key" VARCHAR(512),
    "sha256" CHAR(64),
    "metadata_json" JSONB NOT NULL,
    "attached_by" VARCHAR(255) NOT NULL,
    "attached_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "exception_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."exception_status_history" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "from_status" "tenant"."ExceptionStatus",
    "to_status" "tenant"."ExceptionStatus" NOT NULL,
    "changed_by" VARCHAR(255) NOT NULL,
    "reason" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "exception_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_rule_municipality_id_target_fact_type_is_active_idx" ON "tenant"."business_rule"("municipality_id", "target_fact_type", "is_active");

-- CreateIndex
CREATE INDEX "business_rule_municipality_id_severity_priority_idx" ON "tenant"."business_rule"("municipality_id", "severity", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "business_rule_municipality_id_id_key" ON "tenant"."business_rule"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "business_rule_municipality_id_code_key" ON "tenant"."business_rule"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "rule_version_municipality_id_business_rule_id_status_idx" ON "tenant"."rule_version"("municipality_id", "business_rule_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rule_version_municipality_id_id_key" ON "tenant"."rule_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rule_version_municipality_id_business_rule_id_version_numbe_key" ON "tenant"."rule_version"("municipality_id", "business_rule_id", "version_number");

-- CreateIndex
CREATE INDEX "rule_execution_municipality_id_business_rule_id_executed_at_idx" ON "tenant"."rule_execution"("municipality_id", "business_rule_id", "executed_at");

-- CreateIndex
CREATE UNIQUE INDEX "rule_execution_municipality_id_id_key" ON "tenant"."rule_execution"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rule_execution_municipality_id_idempotency_key_key" ON "tenant"."rule_execution"("municipality_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "rule_simulation_municipality_id_business_rule_id_simulated__idx" ON "tenant"."rule_simulation"("municipality_id", "business_rule_id", "simulated_at");

-- CreateIndex
CREATE UNIQUE INDEX "rule_simulation_municipality_id_id_key" ON "tenant"."rule_simulation"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "rule_simulation_result_municipality_id_rule_simulation_id_t_idx" ON "tenant"."rule_simulation_result"("municipality_id", "rule_simulation_id", "triggered");

-- CreateIndex
CREATE UNIQUE INDEX "rule_simulation_result_municipality_id_id_key" ON "tenant"."rule_simulation_result"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "exception_municipality_id_fingerprint_sha256_closed_at_idx" ON "tenant"."exception"("municipality_id", "fingerprint_sha256", "closed_at");

-- CreateIndex
CREATE INDEX "exception_municipality_id_status_severity_detected_at_idx" ON "tenant"."exception"("municipality_id", "status", "severity", "detected_at");

-- CreateIndex
CREATE INDEX "exception_municipality_id_assigned_to_status_idx" ON "tenant"."exception"("municipality_id", "assigned_to", "status");

-- CreateIndex
CREATE INDEX "exception_municipality_id_department_status_idx" ON "tenant"."exception"("municipality_id", "department", "status");

-- CreateIndex
CREATE UNIQUE INDEX "exception_municipality_id_id_key" ON "tenant"."exception"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exception_municipality_id_exception_ref_key" ON "tenant"."exception"("municipality_id", "exception_ref");

-- CreateIndex
CREATE UNIQUE INDEX "exception_municipality_id_open_fingerprint_key_key" ON "tenant"."exception"("municipality_id", "open_fingerprint_key");

-- CreateIndex
CREATE INDEX "exception_assignment_municipality_id_exception_id_assigned__idx" ON "tenant"."exception_assignment"("municipality_id", "exception_id", "assigned_at");

-- CreateIndex
CREATE UNIQUE INDEX "exception_assignment_municipality_id_id_key" ON "tenant"."exception_assignment"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "exception_comment_municipality_id_exception_id_created_at_idx" ON "tenant"."exception_comment"("municipality_id", "exception_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "exception_comment_municipality_id_id_key" ON "tenant"."exception_comment"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "exception_resolution_municipality_id_exception_id_resolved__idx" ON "tenant"."exception_resolution"("municipality_id", "exception_id", "resolved_at");

-- CreateIndex
CREATE UNIQUE INDEX "exception_resolution_municipality_id_id_key" ON "tenant"."exception_resolution"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "exception_evidence_municipality_id_exception_id_attached_at_idx" ON "tenant"."exception_evidence"("municipality_id", "exception_id", "attached_at");

-- CreateIndex
CREATE UNIQUE INDEX "exception_evidence_municipality_id_id_key" ON "tenant"."exception_evidence"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "exception_status_history_municipality_id_exception_id_chang_idx" ON "tenant"."exception_status_history"("municipality_id", "exception_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "exception_status_history_municipality_id_id_key" ON "tenant"."exception_status_history"("municipality_id", "id");

-- AddForeignKey
ALTER TABLE "tenant"."rule_version" ADD CONSTRAINT "rule_version_municipality_id_business_rule_id_fkey" FOREIGN KEY ("municipality_id", "business_rule_id") REFERENCES "tenant"."business_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rule_execution" ADD CONSTRAINT "rule_execution_municipality_id_business_rule_id_fkey" FOREIGN KEY ("municipality_id", "business_rule_id") REFERENCES "tenant"."business_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rule_execution" ADD CONSTRAINT "rule_execution_municipality_id_rule_version_id_fkey" FOREIGN KEY ("municipality_id", "rule_version_id") REFERENCES "tenant"."rule_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rule_simulation" ADD CONSTRAINT "rule_simulation_municipality_id_business_rule_id_fkey" FOREIGN KEY ("municipality_id", "business_rule_id") REFERENCES "tenant"."business_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rule_simulation" ADD CONSTRAINT "rule_simulation_municipality_id_rule_version_id_fkey" FOREIGN KEY ("municipality_id", "rule_version_id") REFERENCES "tenant"."rule_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rule_simulation_result" ADD CONSTRAINT "rule_simulation_result_municipality_id_rule_simulation_id_fkey" FOREIGN KEY ("municipality_id", "rule_simulation_id") REFERENCES "tenant"."rule_simulation"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception" ADD CONSTRAINT "exception_municipality_id_business_rule_id_fkey" FOREIGN KEY ("municipality_id", "business_rule_id") REFERENCES "tenant"."business_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception" ADD CONSTRAINT "exception_municipality_id_rule_version_id_fkey" FOREIGN KEY ("municipality_id", "rule_version_id") REFERENCES "tenant"."rule_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception" ADD CONSTRAINT "exception_municipality_id_reconciliation_result_id_fkey" FOREIGN KEY ("municipality_id", "reconciliation_result_id") REFERENCES "tenant"."reconciliation_result"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception_assignment" ADD CONSTRAINT "exception_assignment_municipality_id_exception_id_fkey" FOREIGN KEY ("municipality_id", "exception_id") REFERENCES "tenant"."exception"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception_comment" ADD CONSTRAINT "exception_comment_municipality_id_exception_id_fkey" FOREIGN KEY ("municipality_id", "exception_id") REFERENCES "tenant"."exception"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception_resolution" ADD CONSTRAINT "exception_resolution_municipality_id_exception_id_fkey" FOREIGN KEY ("municipality_id", "exception_id") REFERENCES "tenant"."exception"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception_evidence" ADD CONSTRAINT "exception_evidence_municipality_id_exception_id_fkey" FOREIGN KEY ("municipality_id", "exception_id") REFERENCES "tenant"."exception"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."exception_status_history" ADD CONSTRAINT "exception_status_history_municipality_id_exception_id_fkey" FOREIGN KEY ("municipality_id", "exception_id") REFERENCES "tenant"."exception"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================
-- Hand-written PostgreSQL constraints & forced RLS (below Prisma DDL marker)
-- Phase 3 — Sprint 4: Business Rules & Exception Management (11 tables -> 64/64)
-- =============================================================================

ALTER TABLE "tenant"."business_rule"
  ADD CONSTRAINT "business_rule_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "business_rule_priority_range_chk" CHECK ("priority" >= 1 AND "priority" <= 1000),
  ADD CONSTRAINT "business_rule_suppression_non_neg_chk" CHECK ("suppression_window_minutes" >= 0);

ALTER TABLE "tenant"."rule_version"
  ADD CONSTRAINT "rule_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "rule_version_sha256_hex_chk" CHECK ("rule_config_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."rule_execution"
  ADD CONSTRAINT "rule_execution_counts_non_neg_chk"
    CHECK (
      "facts_evaluated" >= 0
      AND "triggered_count" >= 0
      AND "exceptions_created_count" >= 0
      AND "exceptions_deduplicated_count" >= 0
      AND "exceptions_suppressed_count" >= 0
      AND "duration_ms" >= 0
    );

ALTER TABLE "tenant"."rule_simulation"
  ADD CONSTRAINT "rule_simulation_counts_non_neg_chk"
    CHECK (
      "total_facts_evaluated" >= 0
      AND "triggered_count" >= 0
      AND "deduplicated_exception_count" >= 0
      AND "skipped_by_scope_count" >= 0
      AND "duration_ms" >= 0
    );

ALTER TABLE "tenant"."exception"
  ADD CONSTRAINT "exception_fingerprint_sha256_hex_chk" CHECK ("fingerprint_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "exception_recurrence_positive_chk" CHECK ("recurrence_count" >= 1),
  ADD CONSTRAINT "exception_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "exception_open_fingerprint_consistent_chk"
    CHECK (
      ("status" IN ('closed', 'false_positive', 'dismissed') AND "open_fingerprint_key" IS NULL)
      OR ("status" NOT IN ('closed', 'false_positive', 'dismissed') AND "open_fingerprint_key" = "fingerprint_sha256")
    );

ALTER TABLE "tenant"."exception_resolution"
  ADD CONSTRAINT "exception_resolution_sod_chk"
    CHECK ("verified_by" IS NULL OR "verified_by" <> "resolved_by");

ALTER TABLE "tenant"."exception_evidence"
  ADD CONSTRAINT "exception_evidence_sha256_hex_chk"
    CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$');

-- Forced RLS on all 11 new Phase 3 Sprint 4 tenant tables (ADR-0015, verified by db:check-rls -> 64/64 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'business_rule',
    'rule_version',
    'rule_execution',
    'rule_simulation',
    'rule_simulation_result',
    'exception',
    'exception_assignment',
    'exception_comment',
    'exception_resolution',
    'exception_evidence',
    'exception_status_history'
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
