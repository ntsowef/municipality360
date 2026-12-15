-- Phase 2 Sprint 1: Data Source Registry, Dataset Metadata & Versions, Resumable Ingestion Jobs, Rejected Record Quarantine

CREATE TYPE "reference"."DataSourceCategory" AS ENUM (
  'public_finance',
  'procurement',
  'audit',
  'demographics',
  'demarcation',
  'water_sanitation',
  'municipal_reports',
  'reform_monitoring'
);

CREATE TYPE "reference"."DataSourceIntegrationType" AS ENUM (
  'rest_api',
  'bulk_download',
  'ocds_api',
  'manual_upload',
  'portal_reference'
);

CREATE TYPE "reference"."DataSourceAuthType" AS ENUM (
  'none',
  'api_key',
  'oauth2',
  'basic',
  'custom_header'
);

CREATE TYPE "reference"."DataOwnershipClass" AS ENUM (
  'public_open',
  'public_attributed',
  'licensed_public',
  'confidential_internal'
);

CREATE TYPE "reference"."IngestionJobStatus" AS ENUM (
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled'
);

CREATE TYPE "reference"."IngestionImportMode" AS ENUM (
  'paginated_json',
  'bulk_csv'
);

CREATE TABLE "reference"."data_source" (
  "id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "publishing_organisation" VARCHAR(200) NOT NULL,
  "category" "reference"."DataSourceCategory" NOT NULL,
  "base_url" TEXT NOT NULL,
  "allowed_hosts" TEXT[] NOT NULL,
  "data_format" VARCHAR(80) NOT NULL,
  "integration_type" "reference"."DataSourceIntegrationType" NOT NULL,
  "auth_type" "reference"."DataSourceAuthType" NOT NULL DEFAULT 'none',
  "secret_ref" VARCHAR(200),
  "publication_frequency" VARCHAR(60) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "last_successful_import_at" TIMESTAMPTZ(6),
  "last_attempted_import_at" TIMESTAMPTZ(6),
  "last_available_period" VARCHAR(60),
  "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  "last_error_message" TEXT,
  "ownership_class" "reference"."DataOwnershipClass" NOT NULL,
  "usage_terms" TEXT NOT NULL,
  "data_quality_notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "data_source_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "data_source_code_key" ON "reference"."data_source"("code");
CREATE INDEX "data_source_category_enabled_idx" ON "reference"."data_source"("category", "enabled");

CREATE TABLE "reference"."dataset" (
  "id" UUID NOT NULL,
  "data_source_id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(240) NOT NULL,
  "description" TEXT,
  "category" VARCHAR(60) NOT NULL,
  "schema_version" "reference"."MfaSchemaVersion" NOT NULL DEFAULT 'v2',
  "format" VARCHAR(40) NOT NULL,
  "update_cycle" VARCHAR(30) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "is_blocked" BOOLEAN NOT NULL DEFAULT false,
  "block_reason" TEXT,
  "available_periods_json" JSONB,
  "dimensions_json" JSONB,
  "measures_json" JSONB,
  "last_synced_at" TIMESTAMPTZ(6),
  "last_available_period" VARCHAR(60),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "dataset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dataset_data_source_id_code_key" ON "reference"."dataset"("data_source_id", "code");
CREATE INDEX "dataset_data_source_id_enabled_is_blocked_idx" ON "reference"."dataset"("data_source_id", "enabled", "is_blocked");

ALTER TABLE "reference"."dataset"
  ADD CONSTRAINT "dataset_data_source_id_fkey"
  FOREIGN KEY ("data_source_id") REFERENCES "reference"."data_source"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "reference"."dataset_version" (
  "id" UUID NOT NULL,
  "dataset_id" UUID NOT NULL,
  "version_label" VARCHAR(80) NOT NULL,
  "schema_hash" CHAR(64) NOT NULL,
  "source_url" TEXT NOT NULL,
  "bronze_uri" TEXT,
  "published_at" TIMESTAMPTZ(6),
  "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "schema_drift_detected" BOOLEAN NOT NULL DEFAULT false,
  "model_json" JSONB NOT NULL,

  CONSTRAINT "dataset_version_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dataset_version_dataset_id_version_label_schema_hash_key"
  ON "reference"."dataset_version"("dataset_id", "version_label", "schema_hash");
CREATE INDEX "dataset_version_dataset_id_detected_at_idx"
  ON "reference"."dataset_version"("dataset_id", "detected_at");

ALTER TABLE "reference"."dataset_version"
  ADD CONSTRAINT "dataset_version_dataset_id_fkey"
  FOREIGN KEY ("dataset_id") REFERENCES "reference"."dataset"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "reference"."ingestion_job" (
  "id" UUID NOT NULL,
  "data_source_id" UUID NOT NULL,
  "dataset_id" UUID NOT NULL,
  "batch_id" UUID,
  "import_mode" "reference"."IngestionImportMode" NOT NULL DEFAULT 'paginated_json',
  "status" "reference"."IngestionJobStatus" NOT NULL DEFAULT 'queued',
  "demarcation_codes" TEXT[] NOT NULL,
  "financial_years" INTEGER[] NOT NULL,
  "checkpoint_json" JSONB,
  "records_extracted" INTEGER NOT NULL DEFAULT 0,
  "records_loaded" INTEGER NOT NULL DEFAULT 0,
  "records_rejected" INTEGER NOT NULL DEFAULT 0,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
  "correlation_id" VARCHAR(100) NOT NULL,
  "requested_by" VARCHAR(120) NOT NULL,
  "started_at" TIMESTAMPTZ(6),
  "finished_at" TIMESTAMPTZ(6),
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "ingestion_job_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ingestion_job_data_source_id_status_created_at_idx"
  ON "reference"."ingestion_job"("data_source_id", "status", "created_at");
CREATE INDEX "ingestion_job_dataset_id_status_created_at_idx"
  ON "reference"."ingestion_job"("dataset_id", "status", "created_at");

ALTER TABLE "reference"."ingestion_job"
  ADD CONSTRAINT "ingestion_job_data_source_id_fkey"
  FOREIGN KEY ("data_source_id") REFERENCES "reference"."data_source"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reference"."ingestion_job"
  ADD CONSTRAINT "ingestion_job_dataset_id_fkey"
  FOREIGN KEY ("dataset_id") REFERENCES "reference"."dataset"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reference"."ingestion_job"
  ADD CONSTRAINT "ingestion_job_batch_id_fkey"
  FOREIGN KEY ("batch_id") REFERENCES "reference"."public_ingest_batch"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "reference"."rejected_record" (
  "id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "job_id" UUID,
  "cube" VARCHAR(60) NOT NULL,
  "row_ref" VARCHAR(160) NOT NULL,
  "reason_code" VARCHAR(80) NOT NULL,
  "reason_detail" TEXT NOT NULL,
  "raw_payload_json" JSONB NOT NULL,
  "quarantined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "rejected_record_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "rejected_record_batch_id_reason_code_idx"
  ON "reference"."rejected_record"("batch_id", "reason_code");
CREATE INDEX "rejected_record_job_id_idx"
  ON "reference"."rejected_record"("job_id");

ALTER TABLE "reference"."rejected_record"
  ADD CONSTRAINT "rejected_record_batch_id_fkey"
  FOREIGN KEY ("batch_id") REFERENCES "reference"."public_ingest_batch"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reference"."rejected_record"
  ADD CONSTRAINT "rejected_record_job_id_fkey"
  FOREIGN KEY ("job_id") REFERENCES "reference"."ingestion_job"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraints (below Prisma-managed schema definitions)
-- Enforce secret references (never raw inline credentials) and non-empty SSRF destination allowlists.

ALTER TABLE "reference"."data_source"
  ADD CONSTRAINT "data_source_allowed_hosts_nonempty_chk"
  CHECK (cardinality("allowed_hosts") >= 1);

ALTER TABLE "reference"."data_source"
  ADD CONSTRAINT "data_source_secret_ref_no_inline_creds_chk"
  CHECK (
    "secret_ref" IS NULL
    OR (
      "secret_ref" ~ '^[A-Za-z0-9_./:-]{3,200}$'
      AND "secret_ref" !~* '(://|bearer|basic|password=|token=)'
    )
  );

ALTER TABLE "reference"."dataset_version"
  ADD CONSTRAINT "dataset_version_schema_hash_hex_chk"
  CHECK ("schema_hash" ~ '^[0-9a-f]{64}$');

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "reference"."data_source",
  "reference"."dataset",
  "reference"."dataset_version",
  "reference"."ingestion_job",
  "reference"."rejected_record"
TO m360_app;
