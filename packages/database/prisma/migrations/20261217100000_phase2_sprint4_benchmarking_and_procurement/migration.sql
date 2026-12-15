-- Phase 2 Sprint 4: Municipal Benchmarking, Demographic Denominators, Civic Centroids & OCDS Procurement Intelligence
-- Zero Prisma 7 drift: all tables/enums/indexes match packages/database/prisma/schema.prisma exactly.

CREATE TYPE "reference"."BenchmarkMetricBasis" AS ENUM ('raw', 'per_capita', 'per_household');

CREATE TYPE "reference"."ProcurementProcessStatus" AS ENUM (
  'planning',
  'active',
  'awarded',
  'complete',
  'cancelled',
  'unsuccessful',
  'unknown'
);

CREATE TYPE "reference"."IctProcurementCategory" AS ENUM (
  'erp',
  'crm',
  'gis',
  'field_services',
  'billing',
  'asset_management',
  'fleet_management',
  'procurement',
  'cybersecurity',
  'cloud_infrastructure',
  'network_telecoms',
  'general_ict'
);

ALTER TABLE "reference"."municipality"
  ADD COLUMN "centroid_lat" DECIMAL(9,6),
  ADD COLUMN "centroid_lng" DECIMAL(9,6);

CREATE TABLE "reference"."demographic_metric" (
  "id" UUID NOT NULL,
  "demarcation_code" VARCHAR(10) NOT NULL,
  "source_year" INTEGER NOT NULL,
  "population" INTEGER,
  "households" INTEGER,
  "source_name" VARCHAR(200) NOT NULL,
  "source_url" TEXT NOT NULL,
  "is_official_census" BOOLEAN NOT NULL DEFAULT true,
  "boundary_change_flag" BOOLEAN NOT NULL DEFAULT false,
  "comparability_note" TEXT,
  "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "demographic_metric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "demographic_metric_demarcation_code_source_year_key"
  ON "reference"."demographic_metric"("demarcation_code", "source_year");
CREATE INDEX "demographic_metric_source_year_idx"
  ON "reference"."demographic_metric"("source_year");

CREATE TABLE "reference"."research_benchmark" (
  "id" UUID NOT NULL,
  "metric_code" VARCHAR(100) NOT NULL,
  "metric_label" VARCHAR(240) NOT NULL,
  "unit" VARCHAR(40) NOT NULL,
  "financial_year_end" INTEGER NOT NULL,
  "peer_group_code" VARCHAR(10) NOT NULL,
  "metric_basis" "reference"."BenchmarkMetricBasis" NOT NULL DEFAULT 'raw',
  "demographic_year" INTEGER,
  "sample_size" INTEGER NOT NULL,
  "min_value" DECIMAL(20,4),
  "p25_value" DECIMAL(20,4),
  "median_value" DECIMAL(20,4),
  "p75_value" DECIMAL(20,4),
  "max_value" DECIMAL(20,4),
  "mean_value" DECIMAL(20,4),
  "non_comparable_count" INTEGER NOT NULL DEFAULT 0,
  "methodology_note" TEXT NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "research_benchmark_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "research_benchmark_metric_fy_peer_basis_key"
  ON "reference"."research_benchmark"("metric_code", "financial_year_end", "peer_group_code", "metric_basis");
CREATE INDEX "research_benchmark_peer_fy_basis_idx"
  ON "reference"."research_benchmark"("peer_group_code", "financial_year_end", "metric_basis");

CREATE TABLE "reference"."procurement_supplier" (
  "id" UUID NOT NULL,
  "identifier_fingerprint" VARCHAR(128) NOT NULL,
  "identifier_scheme" VARCHAR(80),
  "identifier_id" VARCHAR(120),
  "legal_name" VARCHAR(300) NOT NULL,
  "normalized_name" VARCHAR(300) NOT NULL,
  "province_code" VARCHAR(5),
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "source_url" TEXT,
  "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "procurement_supplier_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "procurement_supplier_identifier_fingerprint_key"
  ON "reference"."procurement_supplier"("identifier_fingerprint");
CREATE INDEX "procurement_supplier_normalized_name_idx"
  ON "reference"."procurement_supplier"("normalized_name");
CREATE INDEX "procurement_supplier_is_synthetic_idx"
  ON "reference"."procurement_supplier"("is_synthetic");

CREATE TABLE "reference"."procurement_process" (
  "id" UUID NOT NULL,
  "ocid" VARCHAR(200) NOT NULL,
  "data_source_id" UUID,
  "demarcation_code" VARCHAR(10),
  "buyer_name" VARCHAR(300) NOT NULL,
  "buyer_identifier" VARCHAR(120),
  "title" VARCHAR(500) NOT NULL,
  "description" TEXT,
  "status" "reference"."ProcurementProcessStatus" NOT NULL DEFAULT 'unknown',
  "procurement_method" VARCHAR(60),
  "main_category" VARCHAR(60),
  "is_ict_related" BOOLEAN NOT NULL DEFAULT false,
  "ict_category" "reference"."IctProcurementCategory",
  "published_date" TIMESTAMPTZ(6),
  "tender_start_date" TIMESTAMPTZ(6),
  "tender_end_date" TIMESTAMPTZ(6),
  "source_url" TEXT NOT NULL,
  "raw_release_sha256" CHAR(64) NOT NULL,
  "coverage_limitation_note" TEXT NOT NULL,
  "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
  "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "procurement_process_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "procurement_process_ocid_key"
  ON "reference"."procurement_process"("ocid");
CREATE INDEX "procurement_process_demarcation_code_status_idx"
  ON "reference"."procurement_process"("demarcation_code", "status");
CREATE INDEX "procurement_process_is_ict_related_ict_category_idx"
  ON "reference"."procurement_process"("is_ict_related", "ict_category");
CREATE INDEX "procurement_process_tender_end_date_idx"
  ON "reference"."procurement_process"("tender_end_date");
CREATE INDEX "procurement_process_is_synthetic_idx"
  ON "reference"."procurement_process"("is_synthetic");

ALTER TABLE "reference"."procurement_process"
  ADD CONSTRAINT "procurement_process_data_source_id_fkey"
  FOREIGN KEY ("data_source_id") REFERENCES "reference"."data_source"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "reference"."procurement_tender" (
  "id" UUID NOT NULL,
  "process_id" UUID NOT NULL,
  "external_tender_id" VARCHAR(200) NOT NULL,
  "title" VARCHAR(500) NOT NULL,
  "status" VARCHAR(60),
  "value_amount" DECIMAL(20,2),
  "value_currency" VARCHAR(10),
  "submission_deadline" TIMESTAMPTZ(6),
  "briefing_date" TIMESTAMPTZ(6),
  "documents_json" JSONB,

  CONSTRAINT "procurement_tender_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "procurement_tender_process_id_external_tender_id_key"
  ON "reference"."procurement_tender"("process_id", "external_tender_id");
CREATE INDEX "procurement_tender_submission_deadline_idx"
  ON "reference"."procurement_tender"("submission_deadline");

ALTER TABLE "reference"."procurement_tender"
  ADD CONSTRAINT "procurement_tender_process_id_fkey"
  FOREIGN KEY ("process_id") REFERENCES "reference"."procurement_process"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "reference"."procurement_award" (
  "id" UUID NOT NULL,
  "process_id" UUID NOT NULL,
  "external_award_id" VARCHAR(200) NOT NULL,
  "supplier_id" UUID,
  "supplier_name" VARCHAR(300),
  "title" VARCHAR(500),
  "status" VARCHAR(60),
  "award_date" TIMESTAMPTZ(6),
  "value_amount" DECIMAL(20,2),
  "value_currency" VARCHAR(10),

  CONSTRAINT "procurement_award_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "procurement_award_process_id_external_award_id_key"
  ON "reference"."procurement_award"("process_id", "external_award_id");
CREATE INDEX "procurement_award_supplier_id_idx"
  ON "reference"."procurement_award"("supplier_id");
CREATE INDEX "procurement_award_award_date_idx"
  ON "reference"."procurement_award"("award_date");

ALTER TABLE "reference"."procurement_award"
  ADD CONSTRAINT "procurement_award_process_id_fkey"
  FOREIGN KEY ("process_id") REFERENCES "reference"."procurement_process"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "reference"."procurement_award"
  ADD CONSTRAINT "procurement_award_supplier_id_fkey"
  FOREIGN KEY ("supplier_id") REFERENCES "reference"."procurement_supplier"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "reference"."procurement_contract" (
  "id" UUID NOT NULL,
  "process_id" UUID NOT NULL,
  "award_id" UUID,
  "supplier_id" UUID,
  "external_contract_id" VARCHAR(200) NOT NULL,
  "title" VARCHAR(500),
  "status" VARCHAR(60),
  "signed_date" TIMESTAMPTZ(6),
  "period_start_date" TIMESTAMPTZ(6),
  "period_end_date" TIMESTAMPTZ(6),
  "value_amount" DECIMAL(20,2),
  "value_currency" VARCHAR(10),
  "amendments_json" JSONB,

  CONSTRAINT "procurement_contract_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "procurement_contract_process_id_external_contract_id_key"
  ON "reference"."procurement_contract"("process_id", "external_contract_id");
CREATE INDEX "procurement_contract_supplier_id_idx"
  ON "reference"."procurement_contract"("supplier_id");

ALTER TABLE "reference"."procurement_contract"
  ADD CONSTRAINT "procurement_contract_process_id_fkey"
  FOREIGN KEY ("process_id") REFERENCES "reference"."procurement_process"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "reference"."procurement_contract"
  ADD CONSTRAINT "procurement_contract_award_id_fkey"
  FOREIGN KEY ("award_id") REFERENCES "reference"."procurement_award"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reference"."procurement_contract"
  ADD CONSTRAINT "procurement_contract_supplier_id_fkey"
  FOREIGN KEY ("supplier_id") REFERENCES "reference"."procurement_supplier"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Below-the-marker hand-maintained PostgreSQL constraints & least-privilege grants
-- (ADR-0016)

ALTER TABLE "reference"."demographic_metric"
  ADD CONSTRAINT "demographic_metric_non_negative_chk"
  CHECK (
    ("population" IS NULL OR "population" > 0)
    AND ("households" IS NULL OR "households" > 0)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "reference"."demographic_metric",
  "reference"."research_benchmark",
  "reference"."procurement_supplier",
  "reference"."procurement_process",
  "reference"."procurement_tender",
  "reference"."procurement_award",
  "reference"."procurement_contract"
TO m360_app;
