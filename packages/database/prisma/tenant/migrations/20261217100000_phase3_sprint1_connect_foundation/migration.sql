-- CreateEnum
CREATE TYPE "tenant"."SourceSystemCategory" AS ENUM ('erp', 'crm', 'billing', 'metering', 'field_service', 'asset_management', 'gis', 'fleet_management', 'document_management', 'procurement', 'financial_management', 'iot', 'external_public_data');

-- CreateEnum
CREATE TYPE "tenant"."SourceSystemEnvironment" AS ENUM ('simulated', 'development', 'staging', 'production');

-- CreateEnum
CREATE TYPE "tenant"."DataClassification" AS ENUM ('public', 'internal', 'confidential', 'restricted_pii');

-- CreateEnum
CREATE TYPE "tenant"."SourceSystemStatus" AS ENUM ('simulated', 'onboarding', 'active', 'degraded', 'maintenance', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."ConnectorType" AS ENUM ('rest_api', 'graphql', 'webhook', 'csv_file', 'excel_file', 'json_file', 'sftp', 'simulated_crm', 'simulated_fsm', 'soap', 'xml_file', 'sap_odata', 'arcgis_rest', 'ogc_wfs', 'mqtt', 'enterprise_messaging');

-- CreateEnum
CREATE TYPE "tenant"."ConnectorStatus" AS ENUM ('simulated', 'configured', 'active', 'paused', 'degraded', 'failing', 'disabled');

-- CreateEnum
CREATE TYPE "tenant"."ConnectorAuthType" AS ENUM ('none', 'api_key', 'bearer_token', 'basic', 'oauth2_client_credentials', 'custom_header', 'hmac_webhook', 'mtls', 'sftp_key');

-- CreateEnum
CREATE TYPE "tenant"."CircuitBreakerState" AS ENUM ('closed', 'open', 'half_open');

-- CreateEnum
CREATE TYPE "tenant"."SyncMode" AS ENUM ('incremental', 'full');

-- CreateEnum
CREATE TYPE "tenant"."SyncTriggerType" AS ENUM ('manual', 'scheduled', 'webhook', 'file_upload', 'replay');

-- CreateEnum
CREATE TYPE "tenant"."SyncExecutionStatus" AS ENUM ('queued', 'running', 'completed', 'partial', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."IntegrationEventStatus" AS ENUM ('landed', 'processed', 'duplicate_ignored', 'failed');

-- CreateEnum
CREATE TYPE "tenant"."IntegrationHealthStatus" AS ENUM ('healthy', 'degraded', 'failing', 'late', 'unknown');

-- CreateTable
CREATE TABLE "tenant"."source_system" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "org_unit_id" UUID,
    "municipal_entity" VARCHAR(160),
    "department" VARCHAR(160),
    "category" "tenant"."SourceSystemCategory" NOT NULL,
    "vendor" VARCHAR(120) NOT NULL,
    "system_version" VARCHAR(60),
    "environment" "tenant"."SourceSystemEnvironment" NOT NULL DEFAULT 'simulated',
    "description" TEXT,
    "business_owner" VARCHAR(160),
    "technical_owner" VARCHAR(160),
    "authoritative_domains" TEXT[],
    "integration_methods" TEXT[],
    "data_classification" "tenant"."DataClassification" NOT NULL DEFAULT 'internal',
    "operational_status" "tenant"."SourceSystemStatus" NOT NULL DEFAULT 'simulated',
    "read_only_mode" BOOLEAN NOT NULL DEFAULT true,
    "authorisation_ref" VARCHAR(120),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "source_system_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."connector" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "connector_type" "tenant"."ConnectorType" NOT NULL,
    "status" "tenant"."ConnectorStatus" NOT NULL DEFAULT 'configured',
    "data_format" VARCHAR(40) NOT NULL DEFAULT 'json',
    "target_entity" VARCHAR(80) NOT NULL,
    "expected_freshness_minutes" INTEGER NOT NULL DEFAULT 60,
    "read_only" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMPTZ(6),
    "last_successful_sync_at" TIMESTAMPTZ(6),
    "last_health_check_at" TIMESTAMPTZ(6),
    "last_health_status" "tenant"."IntegrationHealthStatus" NOT NULL DEFAULT 'unknown',
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "circuit_state" "tenant"."CircuitBreakerState" NOT NULL DEFAULT 'closed',
    "circuit_opened_at" TIMESTAMPTZ(6),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "connector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."connector_configuration" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config_json" JSONB NOT NULL,
    "config_sha256" CHAR(64) NOT NULL,
    "allowed_hosts" TEXT[],
    "timeout_ms" INTEGER NOT NULL DEFAULT 15000,
    "max_retries" INTEGER NOT NULL DEFAULT 3,
    "backoff_base_ms" INTEGER NOT NULL DEFAULT 500,
    "rate_limit_per_minute" INTEGER NOT NULL DEFAULT 120,
    "circuit_breaker_threshold" INTEGER NOT NULL DEFAULT 5,
    "circuit_breaker_cooldown_ms" INTEGER NOT NULL DEFAULT 60000,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" VARCHAR(255) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "connector_configuration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."connector_credential_ref" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "auth_type" "tenant"."ConnectorAuthType" NOT NULL,
    "secret_ref" VARCHAR(200) NOT NULL,
    "header_name" VARCHAR(80),
    "rotation_policy_days" INTEGER,
    "last_rotated_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "connector_credential_ref_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sync_schedule" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "cron_expression" VARCHAR(80) NOT NULL,
    "timezone" VARCHAR(80) NOT NULL DEFAULT 'Africa/Johannesburg',
    "sync_mode" "tenant"."SyncMode" NOT NULL DEFAULT 'incremental',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "next_run_at" TIMESTAMPTZ(6),
    "last_triggered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sync_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sync_checkpoint" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "cursor" VARCHAR(512),
    "watermark_at" TIMESTAMPTZ(6),
    "etag" VARCHAR(255),
    "last_page" INTEGER,
    "last_schema_hash" CHAR(64),
    "last_batch_checksum" CHAR(64),
    "metadata_json" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sync_checkpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."sync_execution" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "trigger_type" "tenant"."SyncTriggerType" NOT NULL,
    "status" "tenant"."SyncExecutionStatus" NOT NULL DEFAULT 'queued',
    "idempotency_key" VARCHAR(160) NOT NULL,
    "correlation_id" VARCHAR(120) NOT NULL,
    "requested_by" VARCHAR(255) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,
    "records_received" INTEGER NOT NULL DEFAULT 0,
    "records_stored" INTEGER NOT NULL DEFAULT 0,
    "records_rejected" INTEGER NOT NULL DEFAULT 0,
    "batches_processed" INTEGER NOT NULL DEFAULT 0,
    "bytes_received" BIGINT NOT NULL DEFAULT 0,
    "checkpoint_before_json" JSONB,
    "checkpoint_after_json" JSONB,
    "bronze_object_keys" TEXT[],
    "schema_hash" CHAR(64),
    "schema_drift_detected" BOOLEAN NOT NULL DEFAULT false,
    "error_category" VARCHAR(60),
    "error_summary" TEXT,
    "attempt_number" INTEGER NOT NULL DEFAULT 1,
    "replayed_from_execution_id" UUID,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sync_execution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."integration_event" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "sync_execution_id" UUID,
    "event_type" VARCHAR(120) NOT NULL,
    "external_delivery_id" VARCHAR(200) NOT NULL,
    "source_schema_hash" CHAR(64),
    "payload_sha256" CHAR(64) NOT NULL,
    "record_count" INTEGER NOT NULL DEFAULT 0,
    "byte_size" BIGINT NOT NULL DEFAULT 0,
    "bronze_storage_key" VARCHAR(512) NOT NULL,
    "source_event_at" TIMESTAMPTZ(6),
    "ingested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processing_status" "tenant"."IntegrationEventStatus" NOT NULL DEFAULT 'landed',
    "error_summary" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."integration_health_check" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "status" "tenant"."IntegrationHealthStatus" NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "http_status" INTEGER,
    "circuit_state" "tenant"."CircuitBreakerState" NOT NULL DEFAULT 'closed',
    "freshness_lag_seconds" INTEGER,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT NOT NULL,
    "details_json" JSONB,
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_health_check_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "source_system_municipality_id_category_operational_status_idx" ON "tenant"."source_system"("municipality_id", "category", "operational_status");

-- CreateIndex
CREATE INDEX "source_system_municipality_id_environment_idx" ON "tenant"."source_system"("municipality_id", "environment");

-- CreateIndex
CREATE INDEX "source_system_municipality_id_org_unit_id_idx" ON "tenant"."source_system"("municipality_id", "org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_system_municipality_id_id_key" ON "tenant"."source_system"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "source_system_municipality_id_code_key" ON "tenant"."source_system"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "connector_municipality_id_source_system_id_idx" ON "tenant"."connector"("municipality_id", "source_system_id");

-- CreateIndex
CREATE INDEX "connector_municipality_id_connector_type_status_idx" ON "tenant"."connector"("municipality_id", "connector_type", "status");

-- CreateIndex
CREATE INDEX "connector_municipality_id_last_health_status_idx" ON "tenant"."connector"("municipality_id", "last_health_status");

-- CreateIndex
CREATE UNIQUE INDEX "connector_municipality_id_id_key" ON "tenant"."connector"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "connector_municipality_id_code_key" ON "tenant"."connector"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "connector_configuration_municipality_id_connector_id_is_act_idx" ON "tenant"."connector_configuration"("municipality_id", "connector_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "connector_configuration_municipality_id_id_key" ON "tenant"."connector_configuration"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "connector_configuration_municipality_id_connector_id_versio_key" ON "tenant"."connector_configuration"("municipality_id", "connector_id", "version");

-- CreateIndex
CREATE INDEX "connector_credential_ref_municipality_id_connector_id_is_ac_idx" ON "tenant"."connector_credential_ref"("municipality_id", "connector_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "connector_credential_ref_municipality_id_id_key" ON "tenant"."connector_credential_ref"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "sync_schedule_municipality_id_enabled_idx" ON "tenant"."sync_schedule"("municipality_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "sync_schedule_municipality_id_id_key" ON "tenant"."sync_schedule"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sync_schedule_municipality_id_connector_id_key" ON "tenant"."sync_schedule"("municipality_id", "connector_id");

-- CreateIndex
CREATE UNIQUE INDEX "sync_checkpoint_municipality_id_id_key" ON "tenant"."sync_checkpoint"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sync_checkpoint_municipality_id_connector_id_key" ON "tenant"."sync_checkpoint"("municipality_id", "connector_id");

-- CreateIndex
CREATE INDEX "sync_execution_municipality_id_connector_id_started_at_idx" ON "tenant"."sync_execution"("municipality_id", "connector_id", "started_at");

-- CreateIndex
CREATE INDEX "sync_execution_municipality_id_status_started_at_idx" ON "tenant"."sync_execution"("municipality_id", "status", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "sync_execution_municipality_id_id_key" ON "tenant"."sync_execution"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sync_execution_municipality_id_idempotency_key_key" ON "tenant"."sync_execution"("municipality_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "integration_event_municipality_id_connector_id_ingested_at_idx" ON "tenant"."integration_event"("municipality_id", "connector_id", "ingested_at");

-- CreateIndex
CREATE INDEX "integration_event_municipality_id_sync_execution_id_idx" ON "tenant"."integration_event"("municipality_id", "sync_execution_id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_event_municipality_id_id_key" ON "tenant"."integration_event"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_event_municipality_id_connector_id_external_del_key" ON "tenant"."integration_event"("municipality_id", "connector_id", "external_delivery_id");

-- CreateIndex
CREATE INDEX "integration_health_check_municipality_id_connector_id_check_idx" ON "tenant"."integration_health_check"("municipality_id", "connector_id", "checked_at");

-- CreateIndex
CREATE INDEX "integration_health_check_municipality_id_status_checked_at_idx" ON "tenant"."integration_health_check"("municipality_id", "status", "checked_at");

-- CreateIndex
CREATE UNIQUE INDEX "integration_health_check_municipality_id_id_key" ON "tenant"."integration_health_check"("municipality_id", "id");

-- AddForeignKey
ALTER TABLE "tenant"."source_system" ADD CONSTRAINT "source_system_municipality_id_org_unit_id_fkey" FOREIGN KEY ("municipality_id", "org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."connector" ADD CONSTRAINT "connector_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."connector_configuration" ADD CONSTRAINT "connector_configuration_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."connector_credential_ref" ADD CONSTRAINT "connector_credential_ref_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sync_schedule" ADD CONSTRAINT "sync_schedule_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sync_checkpoint" ADD CONSTRAINT "sync_checkpoint_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."sync_execution" ADD CONSTRAINT "sync_execution_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."integration_event" ADD CONSTRAINT "integration_event_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."integration_event" ADD CONSTRAINT "integration_event_municipality_id_sync_execution_id_fkey" FOREIGN KEY ("municipality_id", "sync_execution_id") REFERENCES "tenant"."sync_execution"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."integration_health_check" ADD CONSTRAINT "integration_health_check_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Hand-written: read-only guards, secret-reference-only checks, integrity checks, and forced RLS ----------

ALTER TABLE "tenant"."source_system"
  ADD CONSTRAINT "source_system_read_only_enforced_chk" CHECK ("read_only_mode" = true),
  ADD CONSTRAINT "source_system_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."connector"
  ADD CONSTRAINT "connector_read_only_enforced_chk" CHECK ("read_only" = true),
  ADD CONSTRAINT "connector_freshness_positive_chk" CHECK ("expected_freshness_minutes" >= 1),
  ADD CONSTRAINT "connector_consecutive_failures_non_neg_chk" CHECK ("consecutive_failures" >= 0),
  ADD CONSTRAINT "connector_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."connector_configuration"
  ADD CONSTRAINT "connector_configuration_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "connector_configuration_sha256_hex_chk" CHECK ("config_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "connector_configuration_timeout_bounds_chk" CHECK ("timeout_ms" >= 500 AND "timeout_ms" <= 300000),
  ADD CONSTRAINT "connector_configuration_retries_bounds_chk" CHECK ("max_retries" >= 0 AND "max_retries" <= 10),
  ADD CONSTRAINT "connector_configuration_backoff_positive_chk" CHECK ("backoff_base_ms" >= 10),
  ADD CONSTRAINT "connector_configuration_rate_limit_positive_chk" CHECK ("rate_limit_per_minute" >= 1),
  ADD CONSTRAINT "connector_configuration_cb_threshold_positive_chk" CHECK ("circuit_breaker_threshold" >= 1),
  ADD CONSTRAINT "connector_configuration_cb_cooldown_positive_chk" CHECK ("circuit_breaker_cooldown_ms" >= 1000);

ALTER TABLE "tenant"."connector_credential_ref"
  ADD CONSTRAINT "connector_credential_ref_no_inline_creds_chk"
    CHECK ("secret_ref" !~* '(://|bearer |basic |-----begin)' AND char_length(trim("secret_ref")) >= 2);

ALTER TABLE "tenant"."sync_schedule"
  ADD CONSTRAINT "sync_schedule_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."sync_execution"
  ADD CONSTRAINT "sync_execution_counts_non_neg_chk"
    CHECK (
      "records_received" >= 0
      AND "records_stored" >= 0
      AND "records_rejected" >= 0
      AND "batches_processed" >= 0
      AND "bytes_received" >= 0
      AND "attempt_number" >= 1
      AND ("duration_ms" IS NULL OR "duration_ms" >= 0)
    );

ALTER TABLE "tenant"."integration_event"
  ADD CONSTRAINT "integration_event_sha256_hex_chk" CHECK ("payload_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "integration_event_counts_non_neg_chk" CHECK ("record_count" >= 0 AND "byte_size" >= 0);

ALTER TABLE "tenant"."integration_health_check"
  ADD CONSTRAINT "integration_health_check_non_neg_chk"
    CHECK ("latency_ms" >= 0 AND "consecutive_failures" >= 0);

-- Forced RLS on all 9 new Phase 3 Sprint 1 tenant tables (ADR-0015, verified by db:check-rls -> 29/29 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'source_system',
    'connector',
    'connector_configuration',
    'connector_credential_ref',
    'sync_schedule',
    'sync_checkpoint',
    'sync_execution',
    'integration_event',
    'integration_health_check'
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
