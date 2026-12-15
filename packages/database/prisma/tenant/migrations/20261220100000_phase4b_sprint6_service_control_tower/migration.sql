-- Phase 4B — Sprint 6: M360 Service Resolution Verification, Completion Evidence,
-- Repeat Infrastructure Failures, Multi-Dimensional Service Performance & Zero-PII Citizen Feedback.
-- Adds 5 forced-RLS tenant tables composing over Phase 3 CanonicalServiceRequest, CanonicalWorkOrder,
-- CanonicalAssetReference, OrgUnit, GeoArea, and Phase 1 Document.

-- CreateEnum
CREATE TYPE "tenant"."ResolutionVerificationStatus" AS ENUM (
    'pending_verification',
    'verified',
    'rejected_insufficient_evidence',
    'reopened_after_verification'
);

-- CreateEnum
CREATE TYPE "tenant"."CompletionEvidenceType" AS ENUM (
    'photo_before',
    'photo_after',
    'geo_checkin',
    'supervisor_signoff',
    'citizen_confirmation',
    'lab_or_test_cert',
    'contractor_job_card',
    'other'
);

-- CreateEnum
CREATE TYPE "tenant"."EvidenceReviewStatus" AS ENUM ('pending', 'accepted', 'rejected');

-- CreateEnum
CREATE TYPE "tenant"."RepeatFailureStatus" AS ENUM (
    'open',
    'under_review',
    'capital_intervention_recommended',
    'resolved',
    'dismissed'
);

-- CreateEnum
CREATE TYPE "tenant"."CitizenFeedbackChannel" AS ENUM (
    'ussd',
    'web_portal',
    'call_centre',
    'walk_in',
    'mobile_app',
    'sms_survey'
);

-- CreateTable: service_resolution
CREATE TABLE "tenant"."service_resolution" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "resolution_ref" VARCHAR(100) NOT NULL,
    "service_request_id" UUID NOT NULL,
    "work_order_id" UUID,
    "reported_resolution_at" TIMESTAMPTZ(6) NOT NULL,
    "reported_by" VARCHAR(255) NOT NULL,
    "reported_summary" TEXT NOT NULL,
    "contractor_ref" VARCHAR(80),
    "contractor_name" VARCHAR(200),
    "verification_status" "tenant"."ResolutionVerificationStatus" NOT NULL DEFAULT 'pending_verification',
    "is_verified_resolution" BOOLEAN NOT NULL DEFAULT false,
    "verified_by" VARCHAR(255),
    "verified_at" TIMESTAMPTZ(6),
    "verification_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_resolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable: completion_evidence
CREATE TABLE "tenant"."completion_evidence" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "service_resolution_id" UUID NOT NULL,
    "work_order_id" UUID,
    "document_id" UUID,
    "evidence_type" "tenant"."CompletionEvidenceType" NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "description" TEXT,
    "external_reference" VARCHAR(200),
    "evidence_sha256" CHAR(64),
    "captured_at" TIMESTAMPTZ(6) NOT NULL,
    "captured_by" VARCHAR(255) NOT NULL,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "review_status" "tenant"."EvidenceReviewStatus" NOT NULL DEFAULT 'pending',
    "reviewed_by" VARCHAR(255),
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "completion_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable: repeat_failure
CREATE TABLE "tenant"."repeat_failure" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "cluster_key" VARCHAR(160) NOT NULL,
    "service_category_id" UUID,
    "service_category_code" VARCHAR(80) NOT NULL,
    "service_domain" "tenant"."ServiceDomain" NOT NULL,
    "geo_area_id" UUID,
    "asset_reference_id" UUID,
    "ward" VARCHAR(80),
    "region" VARCHAR(120),
    "occurrence_count" INTEGER NOT NULL,
    "first_reported_at" TIMESTAMPTZ(6) NOT NULL,
    "last_reported_at" TIMESTAMPTZ(6) NOT NULL,
    "centroid_lat" DECIMAL(10,7),
    "centroid_lng" DECIMAL(10,7),
    "radius_meters" INTEGER NOT NULL,
    "related_request_refs" TEXT[],
    "related_work_order_refs" TEXT[],
    "severity" VARCHAR(24) NOT NULL,
    "status" "tenant"."RepeatFailureStatus" NOT NULL DEFAULT 'open',
    "summary" TEXT NOT NULL,
    "indicator_only" BOOLEAN NOT NULL DEFAULT true,
    "reviewed_by" VARCHAR(255),
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "repeat_failure_pkey" PRIMARY KEY ("id")
);

-- CreateTable: service_performance
CREATE TABLE "tenant"."service_performance" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "period_code" VARCHAR(16) NOT NULL,
    "scope_type" VARCHAR(32) NOT NULL,
    "scope_key" VARCHAR(160) NOT NULL,
    "scope_label" VARCHAR(200) NOT NULL,
    "org_unit_id" UUID,
    "geo_area_id" UUID,
    "service_category_id" UUID,
    "contractor_ref" VARCHAR(80),
    "total_requests" INTEGER NOT NULL DEFAULT 0,
    "open_backlog_count" INTEGER NOT NULL DEFAULT 0,
    "resolved_count" INTEGER NOT NULL DEFAULT 0,
    "reported_resolved_count" INTEGER NOT NULL DEFAULT 0,
    "verified_resolved_count" INTEGER NOT NULL DEFAULT 0,
    "verification_rate_pct" DECIMAL(6,2),
    "sla_evaluated_count" INTEGER NOT NULL DEFAULT 0,
    "sla_met_count" INTEGER NOT NULL DEFAULT 0,
    "sla_compliance_pct" DECIMAL(6,2),
    "avg_resolution_minutes" DECIMAL(10,2),
    "reopened_count" INTEGER NOT NULL DEFAULT 0,
    "reopen_rate_pct" DECIMAL(6,2),
    "repeat_failure_count" INTEGER NOT NULL DEFAULT 0,
    "missing_evidence_count" INTEGER NOT NULL DEFAULT 0,
    "avg_citizen_rating" DECIMAL(4,2),
    "citizen_feedback_count" INTEGER NOT NULL DEFAULT 0,
    "citizen_confirmation_rate_pct" DECIMAL(6,2),
    "is_demonstration_standards" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "computed_by" VARCHAR(255) NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_performance_pkey" PRIMARY KEY ("id")
);

-- CreateTable: citizen_feedback
CREATE TABLE "tenant"."citizen_feedback" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "feedback_ref" VARCHAR(100) NOT NULL,
    "service_request_id" UUID NOT NULL,
    "service_resolution_id" UUID,
    "channel" "tenant"."CitizenFeedbackChannel" NOT NULL,
    "rating" INTEGER NOT NULL,
    "resolution_confirmed_by_citizen" BOOLEAN,
    "comment_redacted" TEXT,
    "ward" VARCHAR(80),
    "region" VARCHAR(120),
    "submitted_at" TIMESTAMPTZ(6) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "citizen_feedback_pkey" PRIMARY KEY ("id")
);

-- Indexes & Unique Constraints
CREATE UNIQUE INDEX "svc_res_muni_id_key" ON "tenant"."service_resolution"("municipality_id", "id");
CREATE UNIQUE INDEX "svc_res_muni_ref_key" ON "tenant"."service_resolution"("municipality_id", "resolution_ref");
CREATE INDEX "svc_res_muni_sr_idx" ON "tenant"."service_resolution"("municipality_id", "service_request_id");
CREATE INDEX "svc_res_muni_stat_at_idx" ON "tenant"."service_resolution"("municipality_id", "verification_status", "reported_resolution_at");
CREATE INDEX "svc_res_muni_ctr_idx" ON "tenant"."service_resolution"("municipality_id", "contractor_ref");

CREATE UNIQUE INDEX "comp_evd_muni_id_key" ON "tenant"."completion_evidence"("municipality_id", "id");
CREATE INDEX "comp_evd_muni_res_stat_idx" ON "tenant"."completion_evidence"("municipality_id", "service_resolution_id", "review_status");
CREATE INDEX "comp_evd_muni_doc_idx" ON "tenant"."completion_evidence"("municipality_id", "document_id");

CREATE UNIQUE INDEX "rep_fail_muni_id_key" ON "tenant"."repeat_failure"("municipality_id", "id");
CREATE UNIQUE INDEX "rep_fail_muni_key_key" ON "tenant"."repeat_failure"("municipality_id", "cluster_key");
CREATE INDEX "rep_fail_muni_stat_sev_idx" ON "tenant"."repeat_failure"("municipality_id", "status", "severity");
CREATE INDEX "rep_fail_muni_ward_dom_idx" ON "tenant"."repeat_failure"("municipality_id", "ward", "service_domain");

CREATE UNIQUE INDEX "svc_perf_muni_id_key" ON "tenant"."service_performance"("municipality_id", "id");
CREATE UNIQUE INDEX "svc_perf_muni_per_scope_key" ON "tenant"."service_performance"("municipality_id", "period_code", "scope_key");
CREATE INDEX "svc_perf_muni_per_type_idx" ON "tenant"."service_performance"("municipality_id", "period_code", "scope_type");
CREATE INDEX "svc_perf_muni_ctr_idx" ON "tenant"."service_performance"("municipality_id", "contractor_ref");

CREATE UNIQUE INDEX "cit_fb_muni_id_key" ON "tenant"."citizen_feedback"("municipality_id", "id");
CREATE UNIQUE INDEX "cit_fb_muni_ref_key" ON "tenant"."citizen_feedback"("municipality_id", "feedback_ref");
CREATE INDEX "cit_fb_muni_sr_idx" ON "tenant"."citizen_feedback"("municipality_id", "service_request_id");
CREATE INDEX "cit_fb_muni_ward_at_idx" ON "tenant"."citizen_feedback"("municipality_id", "ward", "submitted_at");

-- Composite Tenant-Scoped Foreign Keys
ALTER TABLE "tenant"."service_resolution"
    ADD CONSTRAINT "svc_res_sr_fkey"
    FOREIGN KEY ("municipality_id", "service_request_id")
    REFERENCES "tenant"."canonical_service_request"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."service_resolution"
    ADD CONSTRAINT "svc_res_wo_fkey"
    FOREIGN KEY ("municipality_id", "work_order_id")
    REFERENCES "tenant"."canonical_work_order"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."completion_evidence"
    ADD CONSTRAINT "comp_evd_res_fkey"
    FOREIGN KEY ("municipality_id", "service_resolution_id")
    REFERENCES "tenant"."service_resolution"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."completion_evidence"
    ADD CONSTRAINT "comp_evd_wo_fkey"
    FOREIGN KEY ("municipality_id", "work_order_id")
    REFERENCES "tenant"."canonical_work_order"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."completion_evidence"
    ADD CONSTRAINT "comp_evd_doc_fkey"
    FOREIGN KEY ("municipality_id", "document_id")
    REFERENCES "tenant"."document"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."repeat_failure"
    ADD CONSTRAINT "rep_fail_cat_fkey"
    FOREIGN KEY ("municipality_id", "service_category_id")
    REFERENCES "tenant"."service_category"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."repeat_failure"
    ADD CONSTRAINT "rep_fail_geo_fkey"
    FOREIGN KEY ("municipality_id", "geo_area_id")
    REFERENCES "tenant"."geo_area"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."repeat_failure"
    ADD CONSTRAINT "rep_fail_asset_fkey"
    FOREIGN KEY ("municipality_id", "asset_reference_id")
    REFERENCES "tenant"."canonical_asset_reference"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."service_performance"
    ADD CONSTRAINT "svc_perf_org_fkey"
    FOREIGN KEY ("municipality_id", "org_unit_id")
    REFERENCES "tenant"."org_unit"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."service_performance"
    ADD CONSTRAINT "svc_perf_geo_fkey"
    FOREIGN KEY ("municipality_id", "geo_area_id")
    REFERENCES "tenant"."geo_area"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."service_performance"
    ADD CONSTRAINT "svc_perf_cat_fkey"
    FOREIGN KEY ("municipality_id", "service_category_id")
    REFERENCES "tenant"."service_category"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."citizen_feedback"
    ADD CONSTRAINT "cit_fb_sr_fkey"
    FOREIGN KEY ("municipality_id", "service_request_id")
    REFERENCES "tenant"."canonical_service_request"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant"."citizen_feedback"
    ADD CONSTRAINT "cit_fb_res_fkey"
    FOREIGN KEY ("municipality_id", "service_resolution_id")
    REFERENCES "tenant"."service_resolution"("municipality_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Custom SQL beyond Prisma (CHECK constraints, DB-enforced SoD & Forced RLS)
-- =============================================================================

-- ServiceResolution: Segregation of Duties (verifier <> reporter) + verified flag consistency
ALTER TABLE "tenant"."service_resolution"
    ADD CONSTRAINT "svc_res_sod_chk"
    CHECK ("verified_by" IS NULL OR lower(trim("verified_by")) <> lower(trim("reported_by"))),
    ADD CONSTRAINT "svc_res_ver_flag_chk"
    CHECK (
        ("verification_status" = 'verified' AND "is_verified_resolution" = true)
        OR ("verification_status" <> 'verified' AND "is_verified_resolution" = false)
    ),
    ADD CONSTRAINT "svc_res_version_chk"
    CHECK ("version" >= 1);

-- CompletionEvidence: SHA-256 & WGS 84 bounds
ALTER TABLE "tenant"."completion_evidence"
    ADD CONSTRAINT "comp_evd_sha_chk"
    CHECK ("evidence_sha256" IS NULL OR "evidence_sha256" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "comp_evd_lat_chk"
    CHECK ("latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)),
    ADD CONSTRAINT "comp_evd_lng_chk"
    CHECK ("longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180));

-- RepeatFailure: indicator-only (C4), occurrence >= 2, positive radius
ALTER TABLE "tenant"."repeat_failure"
    ADD CONSTRAINT "rep_fail_occ_chk"
    CHECK ("occurrence_count" >= 2),
    ADD CONSTRAINT "rep_fail_ind_chk"
    CHECK ("indicator_only" = true),
    ADD CONSTRAINT "rep_fail_rad_chk"
    CHECK ("radius_meters" > 0),
    ADD CONSTRAINT "rep_fail_ver_chk"
    CHECK ("version" >= 1);

-- ServicePerformance: scope types, non-negative counters & bounded percentages/ratings
ALTER TABLE "tenant"."service_performance"
    ADD CONSTRAINT "svc_perf_scope_chk"
    CHECK ("scope_type" IN ('municipality', 'region', 'ward', 'department', 'contractor', 'service_category')),
    ADD CONSTRAINT "svc_perf_nonneg_chk"
    CHECK (
        "total_requests" >= 0
        AND "open_backlog_count" >= 0
        AND "resolved_count" >= 0
        AND "reported_resolved_count" >= 0
        AND "verified_resolved_count" >= 0
        AND "sla_evaluated_count" >= 0
        AND "sla_met_count" >= 0
        AND "reopened_count" >= 0
        AND "repeat_failure_count" >= 0
        AND "missing_evidence_count" >= 0
        AND "citizen_feedback_count" >= 0
    ),
    ADD CONSTRAINT "svc_perf_pct_chk"
    CHECK (
        ("verification_rate_pct" IS NULL OR ("verification_rate_pct" >= 0 AND "verification_rate_pct" <= 100))
        AND ("sla_compliance_pct" IS NULL OR ("sla_compliance_pct" >= 0 AND "sla_compliance_pct" <= 100))
        AND ("reopen_rate_pct" IS NULL OR ("reopen_rate_pct" >= 0 AND "reopen_rate_pct" <= 100))
        AND ("citizen_confirmation_rate_pct" IS NULL OR ("citizen_confirmation_rate_pct" >= 0 AND "citizen_confirmation_rate_pct" <= 100))
        AND ("avg_citizen_rating" IS NULL OR ("avg_citizen_rating" >= 1 AND "avg_citizen_rating" <= 5))
        AND ("avg_resolution_minutes" IS NULL OR "avg_resolution_minutes" >= 0)
    );

-- CitizenFeedback: rating 1..5
ALTER TABLE "tenant"."citizen_feedback"
    ADD CONSTRAINT "cit_fb_rating_chk"
    CHECK ("rating" >= 1 AND "rating" <= 5);

-- Forced PostgreSQL Row-Level Security & m360_app grants across all 5 Sprint 6 tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'service_resolution',
        'completion_evidence',
        'repeat_failure',
        'service_performance',
        'citizen_feedback'
    ]
    LOOP
        EXECUTE format('ALTER TABLE tenant.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE tenant.%I FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format(
            'CREATE POLICY %I ON tenant.%I USING (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid) WITH CHECK (municipality_id = NULLIF(current_setting(''m360.tenant_id'', true), '''')::uuid)',
            tbl || '_tenant_isolation',
            tbl
        );
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON tenant.%I TO m360_app', tbl);
    END LOOP;
END
$$;
