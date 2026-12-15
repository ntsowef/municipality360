-- Municipal360 tenant database: shared platform services
-- (security_event, notification, notification_preference, document, job_execution).
-- All 5 tables carry municipality_id, composite keys, integrity checks, and forced RLS (19/19 tenant tables).

-- CreateEnum
CREATE TYPE "tenant"."SecurityEventSeverity" AS ENUM ('info', 'warning', 'critical');

-- CreateEnum
CREATE TYPE "tenant"."SecurityEventCategory" AS ENUM ('auth', 'authorisation', 'tenancy', 'pii_access', 'privilege', 'entitlement');

-- CreateEnum
CREATE TYPE "tenant"."SecurityEventOutcome" AS ENUM ('allowed', 'denied', 'failed');

-- CreateEnum
CREATE TYPE "tenant"."NotificationChannel" AS ENUM ('in_app', 'email');

-- CreateEnum
CREATE TYPE "tenant"."NotificationStatus" AS ENUM ('pending', 'sent', 'failed', 'read');

-- CreateEnum
CREATE TYPE "tenant"."DocumentCategory" AS ENUM ('evidence', 'attachment', 'policy', 'report', 'export');

-- CreateEnum
CREATE TYPE "tenant"."JobExecutionStatus" AS ENUM ('queued', 'running', 'completed', 'failed', 'replayed');

-- CreateTable
CREATE TABLE "tenant"."security_event" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "severity" "tenant"."SecurityEventSeverity" NOT NULL,
    "category" "tenant"."SecurityEventCategory" NOT NULL,
    "event_type" VARCHAR(120) NOT NULL,
    "actor" VARCHAR(255) NOT NULL,
    "outcome" "tenant"."SecurityEventOutcome" NOT NULL,
    "resource" VARCHAR(200),
    "correlation_id" VARCHAR(120) NOT NULL,
    "details" JSONB,

    CONSTRAINT "security_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."notification" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "recipient_subject" VARCHAR(255) NOT NULL,
    "recipient_email_hash" VARCHAR(64),
    "channel" "tenant"."NotificationChannel" NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "status" "tenant"."NotificationStatus" NOT NULL DEFAULT 'pending',
    "read_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "correlation_id" VARCHAR(120) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."notification_preference" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "user_subject" VARCHAR(255) NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "in_app_enabled" BOOLEAN NOT NULL DEFAULT true,
    "email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."document" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "category" "tenant"."DocumentCategory" NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(120) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "entity_type" VARCHAR(80),
    "entity_id" VARCHAR(120),
    "uploaded_by" VARCHAR(255) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."job_execution" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "queue_name" VARCHAR(80) NOT NULL,
    "job_id" VARCHAR(160) NOT NULL,
    "job_name" VARCHAR(120) NOT NULL,
    "status" "tenant"."JobExecutionStatus" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,
    "error_summary" TEXT,
    "correlation_id" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "job_execution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "security_event_municipality_id_at_idx" ON "tenant"."security_event"("municipality_id", "at");

-- CreateIndex
CREATE INDEX "security_event_municipality_id_category_severity_idx" ON "tenant"."security_event"("municipality_id", "category", "severity");

-- CreateIndex
CREATE INDEX "notification_municipality_id_recipient_subject_status_creat_idx" ON "tenant"."notification"("municipality_id", "recipient_subject", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_municipality_id_id_key" ON "tenant"."notification"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preference_municipality_id_user_subject_catego_key" ON "tenant"."notification_preference"("municipality_id", "user_subject", "category");

-- CreateIndex
CREATE INDEX "document_municipality_id_category_deleted_at_idx" ON "tenant"."document"("municipality_id", "category", "deleted_at");

-- CreateIndex
CREATE INDEX "document_municipality_id_entity_type_entity_id_idx" ON "tenant"."document"("municipality_id", "entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_municipality_id_id_key" ON "tenant"."document"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_municipality_id_storage_key_key" ON "tenant"."document"("municipality_id", "storage_key");

-- CreateIndex
CREATE INDEX "job_execution_municipality_id_queue_name_created_at_idx" ON "tenant"."job_execution"("municipality_id", "queue_name", "created_at");

-- CreateIndex
CREATE INDEX "job_execution_municipality_id_status_created_at_idx" ON "tenant"."job_execution"("municipality_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "job_execution_municipality_id_job_id_idx" ON "tenant"."job_execution"("municipality_id", "job_id");

-- CreateIndex
CREATE UNIQUE INDEX "job_execution_municipality_id_id_key" ON "tenant"."job_execution"("municipality_id", "id");

-- ---- Hand-written: append-only enforcement, integrity checks, and forced RLS --------------------------------

ALTER TABLE "tenant"."document"
  ADD CONSTRAINT "document_byte_size_positive" CHECK ("byte_size" > 0),
  ADD CONSTRAINT "document_sha256_hex" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "document_version_positive" CHECK ("version" >= 1);

ALTER TABLE "tenant"."job_execution"
  ADD CONSTRAINT "job_execution_attempts_positive" CHECK ("attempts" >= 1),
  ADD CONSTRAINT "job_execution_duration_non_negative" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0);

-- Append-only enforcement on security_event (mirrors audit_event).
CREATE OR REPLACE FUNCTION "tenant"."forbid_security_event_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'tenant.security_event is append-only; % is not permitted', TG_OP;
END;
$$;

CREATE TRIGGER "security_event_append_only"
  BEFORE UPDATE OR DELETE ON "tenant"."security_event"
  FOR EACH ROW
  EXECUTE FUNCTION "tenant"."forbid_security_event_mutation"();

REVOKE UPDATE, DELETE, TRUNCATE ON "tenant"."security_event" FROM m360_app;

-- Forced RLS on all 5 new tenant tables (ADR-0015, verified by db:check-rls -> 19/19 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'security_event',
    'notification',
    'notification_preference',
    'document',
    'job_execution'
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
