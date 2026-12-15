-- Municipal360 Phase 2 (M360 Research): National Treasury Municipal Finance API Bronze manifests,
-- list-partitioned Silver fact store (`reference.mfa_fact`), conformed dimensions, Q1-Q9 validation results,
-- shared versioned indicator definitions (GOV-R1), and Gold computed indicator values.

-- CreateEnum
CREATE TYPE "reference"."MfaSchemaVersion" AS ENUM ('v1', 'v2');

-- CreateEnum
CREATE TYPE "reference"."PublicBatchStatus" AS ENUM ('requested', 'landed', 'loading', 'loaded', 'failed', 'superseded');

-- CreateEnum
CREATE TYPE "reference"."DqSeverity" AS ENUM ('info', 'warning', 'error');

-- CreateEnum
CREATE TYPE "reference"."IndicatorOrigin" AS ENUM ('national', 'municipal', 'm360');

-- CreateEnum
CREATE TYPE "reference"."IndicatorDirection" AS ENUM ('higher_is_better', 'lower_is_better', 'neutral');

-- AlterTable
ALTER TABLE "reference"."municipality"
    ADD COLUMN "is_disestablished" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "population" INTEGER;

-- CreateTable
CREATE TABLE "reference"."mfa_cube" (
    "name" VARCHAR(60) NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "schema_version" "reference"."MfaSchemaVersion" NOT NULL,
    "update_cycle" VARCHAR(20) NOT NULL,
    "last_updated_raw" VARCHAR(60),
    "last_updated_at" TIMESTAMPTZ(6),
    "last_updated_tz_assumed" BOOLEAN NOT NULL DEFAULT true,
    "model_json" JSONB NOT NULL,
    "model_sha256" CHAR(64) NOT NULL,
    "schema_drift_detected" BOOLEAN NOT NULL DEFAULT false,
    "source_url" TEXT NOT NULL,
    "last_checked_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mfa_cube_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "reference"."mfa_snapshot" (
    "id" UUID NOT NULL,
    "cube" VARCHAR(60) NOT NULL,
    "source_last_updated_raw" VARCHAR(60) NOT NULL,
    "source_last_updated_at" TIMESTAMPTZ(6) NOT NULL,
    "model_sha256" CHAR(64) NOT NULL,
    "model_bronze_uri" TEXT,
    "schema_drift_details" JSONB,
    "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."public_ingest_batch" (
    "id" UUID NOT NULL,
    "snapshot_id" UUID NOT NULL,
    "cube" VARCHAR(60) NOT NULL,
    "financial_year_end" INTEGER,
    "demarcation_code" VARCHAR(10),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "status" "reference"."PublicBatchStatus" NOT NULL DEFAULT 'requested',
    "rows_extracted" INTEGER NOT NULL DEFAULT 0,
    "rows_loaded" INTEGER NOT NULL DEFAULT 0,
    "rows_superseded" INTEGER NOT NULL DEFAULT 0,
    "rows_quarantined" INTEGER NOT NULL DEFAULT 0,
    "correlation_id" VARCHAR(100) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "error_summary" TEXT,

    CONSTRAINT "public_ingest_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."public_raw_object" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "page_number" INTEGER NOT NULL,
    "uri" TEXT NOT NULL,
    "source_url" TEXT NOT NULL,
    "http_status" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "bytes" BIGINT NOT NULL,
    "record_count" INTEGER NOT NULL,
    "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "public_raw_object_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."mfa_item" (
    "cube" VARCHAR(60) NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "label" VARCHAR(300) NOT NULL,
    "position_in_return_form" INTEGER,
    "return_form_structure" VARCHAR(20) NOT NULL DEFAULT 'unknown',
    "composition" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "mfa_item_pkey" PRIMARY KEY ("cube","code")
);

-- CreateTable
CREATE TABLE "reference"."mfa_function" (
    "cube" VARCHAR(60) NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "label" VARCHAR(300) NOT NULL,
    "category_label" VARCHAR(200),
    "subcategory_label" VARCHAR(200),

    CONSTRAINT "mfa_function_pkey" PRIMARY KEY ("cube","code")
);

-- CreateTable
CREATE TABLE "reference"."mfa_amount_type" (
    "code" VARCHAR(20) NOT NULL,
    "label" VARCHAR(160) NOT NULL,
    "is_budget" BOOLEAN NOT NULL DEFAULT false,
    "is_actual" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "mfa_amount_type_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "reference"."demarcation_change" (
    "id" UUID NOT NULL,
    "old_demarcation_code" VARCHAR(10) NOT NULL,
    "new_demarcation_code" VARCHAR(10) NOT NULL,
    "old_code_transition" VARCHAR(60),
    "new_code_transition" VARCHAR(60),
    "effective_date" DATE,

    CONSTRAINT "demarcation_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."mfa_audit_opinion" (
    "id" UUID NOT NULL,
    "demarcation_code" VARCHAR(10) NOT NULL,
    "financial_year_end" INTEGER NOT NULL,
    "opinion_code" VARCHAR(60) NOT NULL,
    "opinion_label" VARCHAR(200) NOT NULL,
    "report_url" TEXT,
    "lineage_batch_id" UUID NOT NULL,
    "source_retrieved_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mfa_audit_opinion_pkey" PRIMARY KEY ("id")
);

-- CreateTable (list-partitioned by cube; child partitions live in schema reference_part below)
CREATE TABLE "reference"."mfa_fact" (
    "id" BIGSERIAL NOT NULL,
    "cube" VARCHAR(60) NOT NULL,
    "demarcation_code" VARCHAR(10) NOT NULL,
    "financial_year_end" INTEGER NOT NULL,
    "period_length" VARCHAR(10) NOT NULL,
    "financial_period" INTEGER NOT NULL,
    "amount_type" VARCHAR(20) NOT NULL,
    "item_code" VARCHAR(40) NOT NULL DEFAULT '',
    "function_code" VARCHAR(40) NOT NULL DEFAULT '',
    "extra_dim_code" VARCHAR(40) NOT NULL DEFAULT '',
    "measure" VARCHAR(30) NOT NULL,
    "value" DECIMAL(20,2),
    "return_form_structure" VARCHAR(20) NOT NULL DEFAULT 'unknown',
    "is_comparative_restatement" BOOLEAN NOT NULL DEFAULT false,
    "lineage_batch_id" UUID NOT NULL,
    "superseded_at" TIMESTAMPTZ(6),
    "superseded_by_batch_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_fact_pkey" PRIMARY KEY ("cube","id")
) PARTITION BY LIST ("cube");

-- CreateTable
CREATE TABLE "reference"."public_dq_result" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "cube" VARCHAR(60) NOT NULL,
    "demarcation_code" VARCHAR(10),
    "financial_year_end" INTEGER,
    "check_code" VARCHAR(60) NOT NULL,
    "severity" "reference"."DqSeverity" NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "metric_value" DECIMAL(20,4),
    "summary" TEXT NOT NULL,
    "details" JSONB,
    "evaluated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "public_dq_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."indicator_definition" (
    "id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "origin" "reference"."IndicatorOrigin" NOT NULL,
    "source_citation" TEXT NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "direction" "reference"."IndicatorDirection" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "indicator_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."indicator_version" (
    "id" UUID NOT NULL,
    "indicator_definition_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "schema_version" "reference"."MfaSchemaVersion" NOT NULL DEFAULT 'v2',
    "methodology" TEXT NOT NULL,
    "formula_spec" JSONB NOT NULL,
    "value_basis_precedence" JSONB NOT NULL,
    "is_verified_regulatory" BOOLEAN NOT NULL DEFAULT false,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "body_sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "indicator_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference"."research_indicator_value" (
    "id" BIGSERIAL NOT NULL,
    "demarcation_code" VARCHAR(10) NOT NULL,
    "financial_year_end" INTEGER NOT NULL,
    "indicator_version_id" UUID NOT NULL,
    "value" DECIMAL(20,4),
    "numerator" DECIMAL(20,2),
    "denominator" DECIMAL(20,2),
    "value_basis" VARCHAR(20) NOT NULL,
    "budget_basis" VARCHAR(20),
    "primary_cube" VARCHAR(60) NOT NULL,
    "snapshot_id" UUID,
    "source_published_at" TIMESTAMPTZ(6),
    "source_retrieved_at" TIMESTAMPTZ(6) NOT NULL,
    "is_provisional" BOOLEAN NOT NULL DEFAULT false,
    "inputs_ref" JSONB NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "research_indicator_value_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mfa_snapshot_cube_detected_at_idx" ON "reference"."mfa_snapshot"("cube", "detected_at");
CREATE UNIQUE INDEX "mfa_snapshot_cube_source_last_updated_raw_model_sha256_key" ON "reference"."mfa_snapshot"("cube", "source_last_updated_raw", "model_sha256");
CREATE UNIQUE INDEX "public_ingest_batch_idempotency_key_key" ON "reference"."public_ingest_batch"("idempotency_key");
CREATE INDEX "public_ingest_batch_cube_financial_year_end_status_idx" ON "reference"."public_ingest_batch"("cube", "financial_year_end", "status");
CREATE INDEX "public_ingest_batch_snapshot_id_idx" ON "reference"."public_ingest_batch"("snapshot_id");
CREATE INDEX "public_raw_object_batch_id_idx" ON "reference"."public_raw_object"("batch_id");
CREATE UNIQUE INDEX "public_raw_object_batch_id_page_number_key" ON "reference"."public_raw_object"("batch_id", "page_number");
CREATE INDEX "mfa_item_cube_return_form_structure_idx" ON "reference"."mfa_item"("cube", "return_form_structure");
CREATE INDEX "demarcation_change_old_demarcation_code_idx" ON "reference"."demarcation_change"("old_demarcation_code");
CREATE INDEX "demarcation_change_new_demarcation_code_idx" ON "reference"."demarcation_change"("new_demarcation_code");
CREATE UNIQUE INDEX "demarcation_change_old_demarcation_code_new_demarcation_cod_key" ON "reference"."demarcation_change"("old_demarcation_code", "new_demarcation_code");
CREATE INDEX "mfa_audit_opinion_financial_year_end_opinion_code_idx" ON "reference"."mfa_audit_opinion"("financial_year_end", "opinion_code");
CREATE UNIQUE INDEX "mfa_audit_opinion_demarcation_code_financial_year_end_key" ON "reference"."mfa_audit_opinion"("demarcation_code", "financial_year_end");
CREATE INDEX "mfa_fact_slice_idx" ON "reference"."mfa_fact"("cube", "demarcation_code", "financial_year_end", "amount_type", "period_length", "financial_period");
CREATE INDEX "mfa_fact_natural_key_idx" ON "reference"."mfa_fact"("cube", "demarcation_code", "financial_year_end", "item_code", "function_code", "extra_dim_code", "period_length", "financial_period", "amount_type", "measure");
CREATE INDEX "mfa_fact_batch_idx" ON "reference"."mfa_fact"("lineage_batch_id");
CREATE INDEX "public_dq_result_demarcation_code_financial_year_end_cube_idx" ON "reference"."public_dq_result"("demarcation_code", "financial_year_end", "cube");
CREATE INDEX "public_dq_result_batch_id_idx" ON "reference"."public_dq_result"("batch_id");
CREATE UNIQUE INDEX "indicator_definition_code_key" ON "reference"."indicator_definition"("code");
CREATE INDEX "indicator_definition_category_origin_idx" ON "reference"."indicator_definition"("category", "origin");
CREATE INDEX "indicator_version_indicator_definition_id_effective_from_idx" ON "reference"."indicator_version"("indicator_definition_id", "effective_from");
CREATE UNIQUE INDEX "indicator_version_indicator_definition_id_version_key" ON "reference"."indicator_version"("indicator_definition_id", "version");
CREATE INDEX "research_indicator_value_indicator_version_id_financial_yea_idx" ON "reference"."research_indicator_value"("indicator_version_id", "financial_year_end");
CREATE INDEX "research_indicator_value_demarcation_code_financial_year_en_idx" ON "reference"."research_indicator_value"("demarcation_code", "financial_year_end");
CREATE UNIQUE INDEX "research_indicator_value_demarcation_code_financial_year_en_key" ON "reference"."research_indicator_value"("demarcation_code", "financial_year_end", "indicator_version_id");
CREATE INDEX "municipality_miif_category_is_disestablished_idx" ON "reference"."municipality"("miif_category", "is_disestablished");

-- AddForeignKey
ALTER TABLE "reference"."mfa_snapshot" ADD CONSTRAINT "mfa_snapshot_cube_fkey" FOREIGN KEY ("cube") REFERENCES "reference"."mfa_cube"("name") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reference"."public_ingest_batch" ADD CONSTRAINT "public_ingest_batch_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "reference"."mfa_snapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reference"."public_ingest_batch" ADD CONSTRAINT "public_ingest_batch_cube_fkey" FOREIGN KEY ("cube") REFERENCES "reference"."mfa_cube"("name") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reference"."public_raw_object" ADD CONSTRAINT "public_raw_object_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "reference"."public_ingest_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reference"."public_dq_result" ADD CONSTRAINT "public_dq_result_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "reference"."public_ingest_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reference"."indicator_version" ADD CONSTRAINT "indicator_version_indicator_definition_id_fkey" FOREIGN KEY ("indicator_definition_id") REFERENCES "reference"."indicator_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reference"."research_indicator_value" ADD CONSTRAINT "research_indicator_value_indicator_version_id_fkey" FOREIGN KEY ("indicator_version_id") REFERENCES "reference"."indicator_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written: declarative list partitions (in reference_part) and integrity CHECK constraints ----------

CREATE SCHEMA IF NOT EXISTS "reference_part";
GRANT USAGE ON SCHEMA "reference_part" TO "m360_app";

CREATE TABLE "reference_part"."mfa_fact_incexp_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('incexp_v2');
CREATE TABLE "reference_part"."mfa_fact_financial_position_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('financial_position_v2');
CREATE TABLE "reference_part"."mfa_fact_cflow_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('cflow_v2');
CREATE TABLE "reference_part"."mfa_fact_capital_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('capital_v2');
CREATE TABLE "reference_part"."mfa_fact_repmaint_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('repmaint_v2');
CREATE TABLE "reference_part"."mfa_fact_aged_debtor_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('aged_debtor_v2');
CREATE TABLE "reference_part"."mfa_fact_aged_creditor_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('aged_creditor_v2');
CREATE TABLE "reference_part"."mfa_fact_grants_v2" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('grants_v2');
CREATE TABLE "reference_part"."mfa_fact_uifwexp" PARTITION OF "reference"."mfa_fact" FOR VALUES IN ('uifwexp');
CREATE TABLE "reference_part"."mfa_fact_default" PARTITION OF "reference"."mfa_fact" DEFAULT;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "reference_part" TO "m360_app";

ALTER TABLE "reference"."mfa_fact"
  ADD CONSTRAINT "mfa_fact_period_length_check" CHECK ("period_length" IN ('month', 'year')),
  ADD CONSTRAINT "mfa_fact_rfs_check" CHECK ("return_form_structure" IN ('line_item', 'subtotal', 'heading', 'unknown')),
  ADD CONSTRAINT "mfa_fact_fy_bounds_check" CHECK ("financial_year_end" BETWEEN 2005 AND 2100);

ALTER TABLE "reference"."public_raw_object"
  ADD CONSTRAINT "public_raw_object_sha256_hex" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "public_raw_object_page_positive" CHECK ("page_number" >= 1),
  ADD CONSTRAINT "public_raw_object_bytes_nonneg" CHECK ("bytes" >= 0);

ALTER TABLE "reference"."mfa_cube"
  ADD CONSTRAINT "mfa_cube_sha256_hex" CHECK ("model_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "reference"."indicator_version"
  ADD CONSTRAINT "indicator_version_sha256_hex" CHECK ("body_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "indicator_version_valid_dates" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");
