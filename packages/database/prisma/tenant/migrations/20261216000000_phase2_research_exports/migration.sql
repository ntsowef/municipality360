-- Municipal360 Phase 2: Tenant-scoped asynchronous CSV/XLSX export jobs (`tenant.export_job`)
-- with forced PostgreSQL row-level security (docs/REST_API.md §7, E8-6).

-- CreateEnum
CREATE TYPE "tenant"."ExportJobStatus" AS ENUM ('queued', 'processing', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "tenant"."ExportFormat" AS ENUM ('csv', 'xlsx');

-- CreateTable
CREATE TABLE "tenant"."export_job" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "requested_by" VARCHAR(255) NOT NULL,
    "dataset" VARCHAR(60) NOT NULL,
    "format" "tenant"."ExportFormat" NOT NULL,
    "filter_json" JSONB NOT NULL,
    "status" "tenant"."ExportJobStatus" NOT NULL DEFAULT 'queued',
    "document_id" UUID,
    "row_count" INTEGER,
    "error_summary" TEXT,
    "correlation_id" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "export_job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "export_job_municipality_id_requested_by_created_at_idx" ON "tenant"."export_job"("municipality_id", "requested_by", "created_at");

-- CreateIndex
CREATE INDEX "export_job_municipality_id_status_created_at_idx" ON "tenant"."export_job"("municipality_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "export_job_municipality_id_id_key" ON "tenant"."export_job"("municipality_id", "id");

-- ---- Hand-written: forced RLS and integrity constraints -----------------------------------------------------

ALTER TABLE "tenant"."export_job"
  ADD CONSTRAINT "export_job_version_positive" CHECK ("version" >= 1);

ALTER TABLE "tenant"."export_job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant"."export_job" FORCE ROW LEVEL SECURITY;

CREATE POLICY "export_job_tenant_isolation" ON "tenant"."export_job"
  USING ("municipality_id" = NULLIF(current_setting('m360.tenant_id', true), '')::uuid)
  WITH CHECK ("municipality_id" = NULLIF(current_setting('m360.tenant_id', true), '')::uuid);
