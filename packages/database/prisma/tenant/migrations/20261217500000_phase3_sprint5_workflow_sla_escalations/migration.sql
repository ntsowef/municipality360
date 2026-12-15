-- CreateEnum
CREATE TYPE "tenant"."WorkflowEntityType" AS ENUM ('exception', 'corrective_action', 'reconciliation_review', 'configuration_change');

-- CreateEnum
CREATE TYPE "tenant"."WorkflowVersionStatus" AS ENUM ('draft', 'active', 'deprecated');

-- CreateEnum
CREATE TYPE "tenant"."WorkflowInstanceStatus" AS ENUM ('active', 'paused', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."SlaCategory" AS ENUM ('integration_processing', 'exception_resolution', 'service_delivery');

-- CreateEnum
CREATE TYPE "tenant"."SlaClockMode" AS ENUM ('calendar_hours', 'business_hours');

-- CreateEnum
CREATE TYPE "tenant"."SlaClockStatus" AS ENUM ('running', 'paused', 'approaching', 'breached', 'met');

-- CreateEnum
CREATE TYPE "tenant"."SlaEventType" AS ENUM ('clock_started', 'clock_paused', 'clock_resumed', 'approaching_threshold', 'response_breached', 'resolution_breached', 'clock_met', 'escalation_triggered');

-- CreateEnum
CREATE TYPE "tenant"."EscalationStatus" AS ENUM ('triggered', 'acknowledged', 'resolved', 'suppressed_outage_flood');

-- CreateTable
CREATE TABLE "tenant"."workflow_definition" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "entity_type" "tenant"."WorkflowEntityType" NOT NULL DEFAULT 'exception',
    "department" VARCHAR(160),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workflow_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."workflow_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "workflow_definition_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "tenant"."WorkflowVersionStatus" NOT NULL DEFAULT 'draft',
    "config_json" JSONB NOT NULL,
    "config_sha256" CHAR(64) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "published_by" VARCHAR(255),
    "published_at" TIMESTAMPTZ(6),
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "workflow_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."workflow_state" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "state_code" VARCHAR(60) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "is_initial" BOOLEAN NOT NULL DEFAULT false,
    "is_terminal" BOOLEAN NOT NULL DEFAULT false,
    "sla_pause" BOOLEAN NOT NULL DEFAULT false,
    "timeout_hours" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "workflow_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."workflow_transition" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "action_code" VARCHAR(60) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "from_state_code" VARCHAR(60) NOT NULL,
    "to_state_code" VARCHAR(60) NOT NULL,
    "required_roles" TEXT[],
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "requires_evidence" BOOLEAN NOT NULL DEFAULT false,
    "enforce_segregation_of_duties" BOOLEAN NOT NULL DEFAULT false,
    "required_fields" TEXT[],
    "auto_assign_group" VARCHAR(120),
    "description" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "workflow_transition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."workflow_instance" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "workflow_definition_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "entity_type" "tenant"."WorkflowEntityType" NOT NULL,
    "entity_id" UUID NOT NULL,
    "entity_ref" VARCHAR(160) NOT NULL,
    "current_state_code" VARCHAR(60) NOT NULL,
    "status" "tenant"."WorkflowInstanceStatus" NOT NULL DEFAULT 'active',
    "assigned_to" VARCHAR(255),
    "assignment_group" VARCHAR(120),
    "prior_actors" TEXT[],
    "state_entered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state_timeout_at" TIMESTAMPTZ(6),
    "started_by" VARCHAR(255) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workflow_instance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."workflow_execution_history" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "workflow_instance_id" UUID NOT NULL,
    "from_state_code" VARCHAR(60),
    "to_state_code" VARCHAR(60) NOT NULL,
    "action_code" VARCHAR(60) NOT NULL,
    "actor_subject" VARCHAR(255) NOT NULL,
    "actor_roles" TEXT[],
    "approved_by" VARCHAR(255),
    "evidence_refs" TEXT[],
    "note" TEXT,
    "metadata_json" JSONB,
    "transitioned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "workflow_execution_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sla_policy" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "category" "tenant"."SlaCategory" NOT NULL,
    "department" VARCHAR(160),
    "service_category" VARCHAR(120),
    "is_demonstration_target" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sla_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sla_policy_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sla_policy_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "clock_mode" "tenant"."SlaClockMode" NOT NULL DEFAULT 'business_hours',
    "calendar_config_json" JSONB NOT NULL,
    "policy_config_sha256" CHAR(64) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "sla_policy_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sla_target" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sla_policy_version_id" UUID NOT NULL,
    "severity_or_priority" VARCHAR(40) NOT NULL,
    "response_target_minutes" INTEGER NOT NULL,
    "resolution_target_minutes" INTEGER NOT NULL,
    "warning_threshold_percent" INTEGER NOT NULL DEFAULT 80,
    "sync_grace_period_minutes" INTEGER NOT NULL DEFAULT 0,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "sla_target_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sla_clock" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sla_policy_id" UUID NOT NULL,
    "sla_policy_version_id" UUID NOT NULL,
    "sla_target_id" UUID NOT NULL,
    "sla_category" "tenant"."SlaCategory" NOT NULL,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" UUID NOT NULL,
    "entity_ref" VARCHAR(160) NOT NULL,
    "severity_or_priority" VARCHAR(40) NOT NULL,
    "outage_group_key" VARCHAR(160) NOT NULL DEFAULT 'default',
    "status" "tenant"."SlaClockStatus" NOT NULL DEFAULT 'running',
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "response_due_at" TIMESTAMPTZ(6) NOT NULL,
    "resolution_due_at" TIMESTAMPTZ(6) NOT NULL,
    "responded_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "paused_at" TIMESTAMPTZ(6),
    "pause_reason" VARCHAR(240),
    "total_paused_minutes" INTEGER NOT NULL DEFAULT 0,
    "pause_intervals_json" JSONB NOT NULL DEFAULT '[]',
    "elapsed_minutes" INTEGER NOT NULL DEFAULT 0,
    "percent_elapsed" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "breached_at" TIMESTAMPTZ(6),
    "approaching_notified_at" TIMESTAMPTZ(6),
    "breach_notified_at" TIMESTAMPTZ(6),
    "last_evaluated_at" TIMESTAMPTZ(6),
    "is_demonstration_target" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sla_clock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sla_event" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sla_clock_id" UUID NOT NULL,
    "event_type" "tenant"."SlaEventType" NOT NULL,
    "actor_subject" VARCHAR(255) NOT NULL,
    "reason" TEXT,
    "metadata_json" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "sla_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."escalation_policy" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "sla_category" "tenant"."SlaCategory" NOT NULL,
    "levels_config_json" JSONB NOT NULL,
    "cooldown_minutes" INTEGER NOT NULL DEFAULT 60,
    "outage_cluster_threshold" INTEGER NOT NULL DEFAULT 5,
    "outage_suppression_window_minutes" INTEGER NOT NULL DEFAULT 15,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "escalation_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."escalation" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "escalation_policy_id" UUID NOT NULL,
    "sla_clock_id" UUID,
    "entity_type" VARCHAR(60) NOT NULL,
    "entity_id" UUID NOT NULL,
    "entity_ref" VARCHAR(160) NOT NULL,
    "level" INTEGER NOT NULL,
    "trigger_type" VARCHAR(40) NOT NULL,
    "target_role" VARCHAR(60) NOT NULL,
    "target_group" VARCHAR(120) NOT NULL,
    "channels" TEXT[],
    "outage_group_key" VARCHAR(160) NOT NULL DEFAULT 'default',
    "outage_aggregate_count" INTEGER NOT NULL DEFAULT 1,
    "dedupe_key" CHAR(64) NOT NULL,
    "status" "tenant"."EscalationStatus" NOT NULL DEFAULT 'triggered',
    "summary" TEXT NOT NULL,
    "notification_id" UUID,
    "acknowledged_by" VARCHAR(255),
    "acknowledged_at" TIMESTAMPTZ(6),
    "acknowledgement_note" TEXT,
    "triggered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "escalation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_definition_municipality_id_entity_type_is_active_idx" ON "tenant"."workflow_definition"("municipality_id", "entity_type", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_definition_municipality_id_id_key" ON "tenant"."workflow_definition"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_definition_municipality_id_code_key" ON "tenant"."workflow_definition"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "workflow_version_municipality_id_workflow_definition_id_sta_idx" ON "tenant"."workflow_version"("municipality_id", "workflow_definition_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_version_municipality_id_id_key" ON "tenant"."workflow_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_version_municipality_id_workflow_definition_id_ver_key" ON "tenant"."workflow_version"("municipality_id", "workflow_definition_id", "version_number");

-- CreateIndex
CREATE INDEX "workflow_state_municipality_id_workflow_version_id_sort_ord_idx" ON "tenant"."workflow_state"("municipality_id", "workflow_version_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_state_municipality_id_id_key" ON "tenant"."workflow_state"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_state_municipality_id_workflow_version_id_state_co_key" ON "tenant"."workflow_state"("municipality_id", "workflow_version_id", "state_code");

-- CreateIndex
CREATE INDEX "workflow_transition_municipality_id_workflow_version_id_fro_idx" ON "tenant"."workflow_transition"("municipality_id", "workflow_version_id", "from_state_code");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_transition_municipality_id_id_key" ON "tenant"."workflow_transition"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_transition_municipality_id_workflow_version_id_fro_key" ON "tenant"."workflow_transition"("municipality_id", "workflow_version_id", "from_state_code", "action_code");

-- CreateIndex
CREATE INDEX "workflow_instance_municipality_id_status_current_state_code_idx" ON "tenant"."workflow_instance"("municipality_id", "status", "current_state_code");

-- CreateIndex
CREATE INDEX "workflow_instance_municipality_id_entity_type_entity_id_idx" ON "tenant"."workflow_instance"("municipality_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "workflow_instance_municipality_id_assigned_to_status_idx" ON "tenant"."workflow_instance"("municipality_id", "assigned_to", "status");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_instance_municipality_id_id_key" ON "tenant"."workflow_instance"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_instance_municipality_id_entity_type_entity_id_wor_key" ON "tenant"."workflow_instance"("municipality_id", "entity_type", "entity_id", "workflow_definition_id");

-- CreateIndex
CREATE INDEX "workflow_execution_history_municipality_id_workflow_instanc_idx" ON "tenant"."workflow_execution_history"("municipality_id", "workflow_instance_id", "transitioned_at");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_execution_history_municipality_id_id_key" ON "tenant"."workflow_execution_history"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "sla_policy_municipality_id_category_is_active_idx" ON "tenant"."sla_policy"("municipality_id", "category", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "sla_policy_municipality_id_id_key" ON "tenant"."sla_policy"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_policy_municipality_id_code_key" ON "tenant"."sla_policy"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "sla_policy_version_municipality_id_sla_policy_id_is_active_idx" ON "tenant"."sla_policy_version"("municipality_id", "sla_policy_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "sla_policy_version_municipality_id_id_key" ON "tenant"."sla_policy_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_policy_version_municipality_id_sla_policy_id_version_nu_key" ON "tenant"."sla_policy_version"("municipality_id", "sla_policy_id", "version_number");

-- CreateIndex
CREATE INDEX "sla_target_municipality_id_sla_policy_version_id_idx" ON "tenant"."sla_target"("municipality_id", "sla_policy_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_target_municipality_id_id_key" ON "tenant"."sla_target"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_target_municipality_id_sla_policy_version_id_severity_o_key" ON "tenant"."sla_target"("municipality_id", "sla_policy_version_id", "severity_or_priority");

-- CreateIndex
CREATE INDEX "sla_clock_municipality_id_status_sla_category_idx" ON "tenant"."sla_clock"("municipality_id", "status", "sla_category");

-- CreateIndex
CREATE INDEX "sla_clock_municipality_id_resolution_due_at_idx" ON "tenant"."sla_clock"("municipality_id", "resolution_due_at");

-- CreateIndex
CREATE INDEX "sla_clock_municipality_id_outage_group_key_idx" ON "tenant"."sla_clock"("municipality_id", "outage_group_key");

-- CreateIndex
CREATE UNIQUE INDEX "sla_clock_municipality_id_id_key" ON "tenant"."sla_clock"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_clock_municipality_id_sla_category_entity_type_entity_i_key" ON "tenant"."sla_clock"("municipality_id", "sla_category", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "sla_event_municipality_id_sla_clock_id_occurred_at_idx" ON "tenant"."sla_event"("municipality_id", "sla_clock_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "sla_event_municipality_id_id_key" ON "tenant"."sla_event"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "escalation_policy_municipality_id_sla_category_is_active_idx" ON "tenant"."escalation_policy"("municipality_id", "sla_category", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "escalation_policy_municipality_id_id_key" ON "tenant"."escalation_policy"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "escalation_policy_municipality_id_code_key" ON "tenant"."escalation_policy"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "escalation_municipality_id_status_triggered_at_idx" ON "tenant"."escalation"("municipality_id", "status", "triggered_at");

-- CreateIndex
CREATE INDEX "escalation_municipality_id_outage_group_key_triggered_at_idx" ON "tenant"."escalation"("municipality_id", "outage_group_key", "triggered_at");

-- CreateIndex
CREATE INDEX "escalation_municipality_id_sla_clock_id_idx" ON "tenant"."escalation"("municipality_id", "sla_clock_id");

-- CreateIndex
CREATE UNIQUE INDEX "escalation_municipality_id_id_key" ON "tenant"."escalation"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "escalation_municipality_id_dedupe_key_key" ON "tenant"."escalation"("municipality_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "tenant"."workflow_version" ADD CONSTRAINT "workflow_version_municipality_id_workflow_definition_id_fkey" FOREIGN KEY ("municipality_id", "workflow_definition_id") REFERENCES "tenant"."workflow_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."workflow_state" ADD CONSTRAINT "workflow_state_municipality_id_workflow_version_id_fkey" FOREIGN KEY ("municipality_id", "workflow_version_id") REFERENCES "tenant"."workflow_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."workflow_transition" ADD CONSTRAINT "workflow_transition_municipality_id_workflow_version_id_fkey" FOREIGN KEY ("municipality_id", "workflow_version_id") REFERENCES "tenant"."workflow_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."workflow_instance" ADD CONSTRAINT "workflow_instance_municipality_id_workflow_definition_id_fkey" FOREIGN KEY ("municipality_id", "workflow_definition_id") REFERENCES "tenant"."workflow_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."workflow_instance" ADD CONSTRAINT "workflow_instance_municipality_id_workflow_version_id_fkey" FOREIGN KEY ("municipality_id", "workflow_version_id") REFERENCES "tenant"."workflow_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."workflow_execution_history" ADD CONSTRAINT "workflow_execution_history_municipality_id_workflow_instan_fkey" FOREIGN KEY ("municipality_id", "workflow_instance_id") REFERENCES "tenant"."workflow_instance"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sla_policy_version" ADD CONSTRAINT "sla_policy_version_municipality_id_sla_policy_id_fkey" FOREIGN KEY ("municipality_id", "sla_policy_id") REFERENCES "tenant"."sla_policy"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sla_target" ADD CONSTRAINT "sla_target_municipality_id_sla_policy_version_id_fkey" FOREIGN KEY ("municipality_id", "sla_policy_version_id") REFERENCES "tenant"."sla_policy_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sla_clock" ADD CONSTRAINT "sla_clock_municipality_id_sla_policy_id_fkey" FOREIGN KEY ("municipality_id", "sla_policy_id") REFERENCES "tenant"."sla_policy"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sla_clock" ADD CONSTRAINT "sla_clock_municipality_id_sla_policy_version_id_fkey" FOREIGN KEY ("municipality_id", "sla_policy_version_id") REFERENCES "tenant"."sla_policy_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sla_clock" ADD CONSTRAINT "sla_clock_municipality_id_sla_target_id_fkey" FOREIGN KEY ("municipality_id", "sla_target_id") REFERENCES "tenant"."sla_target"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sla_event" ADD CONSTRAINT "sla_event_municipality_id_sla_clock_id_fkey" FOREIGN KEY ("municipality_id", "sla_clock_id") REFERENCES "tenant"."sla_clock"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."escalation" ADD CONSTRAINT "escalation_municipality_id_escalation_policy_id_fkey" FOREIGN KEY ("municipality_id", "escalation_policy_id") REFERENCES "tenant"."escalation_policy"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."escalation" ADD CONSTRAINT "escalation_municipality_id_sla_clock_id_fkey" FOREIGN KEY ("municipality_id", "sla_clock_id") REFERENCES "tenant"."sla_clock"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- =============================================================================
-- Hand-written PostgreSQL constraints & forced RLS (below Prisma DDL marker)
-- Phase 3 — Sprint 5: Workflow Engine, SLA Management & Escalations (13 tables -> 77/77)
-- =============================================================================

ALTER TABLE "tenant"."workflow_definition"
  ADD CONSTRAINT "workflow_definition_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."workflow_version"
  ADD CONSTRAINT "workflow_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "workflow_version_sha256_hex_chk" CHECK ("config_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."workflow_state"
  ADD CONSTRAINT "workflow_state_timeout_positive_chk" CHECK ("timeout_hours" IS NULL OR "timeout_hours" >= 1);

ALTER TABLE "tenant"."workflow_instance"
  ADD CONSTRAINT "workflow_instance_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."sla_policy"
  ADD CONSTRAINT "sla_policy_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."sla_policy_version"
  ADD CONSTRAINT "sla_policy_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "sla_policy_version_sha256_hex_chk" CHECK ("policy_config_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."sla_target"
  ADD CONSTRAINT "sla_target_positive_chk"
    CHECK (
      "response_target_minutes" >= 1
      AND "resolution_target_minutes" >= "response_target_minutes"
      AND "warning_threshold_percent" >= 10
      AND "warning_threshold_percent" <= 99
      AND "sync_grace_period_minutes" >= 0
    );

ALTER TABLE "tenant"."sla_clock"
  ADD CONSTRAINT "sla_clock_counters_non_neg_chk"
    CHECK ("total_paused_minutes" >= 0 AND "elapsed_minutes" >= 0 AND "percent_elapsed" >= 0);

ALTER TABLE "tenant"."escalation_policy"
  ADD CONSTRAINT "escalation_policy_params_chk"
    CHECK (
      "version" >= 1
      AND "cooldown_minutes" >= 0
      AND "outage_cluster_threshold" >= 2
      AND "outage_suppression_window_minutes" >= 1
    );

ALTER TABLE "tenant"."escalation"
  ADD CONSTRAINT "escalation_level_range_chk" CHECK ("level" >= 1 AND "level" <= 5),
  ADD CONSTRAINT "escalation_dedupe_sha256_hex_chk" CHECK ("dedupe_key" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "escalation_aggregate_positive_chk" CHECK ("outage_aggregate_count" >= 1);

-- Forced RLS on all 13 new Phase 3 Sprint 5 tenant tables (ADR-0015, verified by db:check-rls -> 77/77 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'workflow_definition',
    'workflow_version',
    'workflow_state',
    'workflow_transition',
    'workflow_instance',
    'workflow_execution_history',
    'sla_policy',
    'sla_policy_version',
    'sla_target',
    'sla_clock',
    'sla_event',
    'escalation_policy',
    'escalation'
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
