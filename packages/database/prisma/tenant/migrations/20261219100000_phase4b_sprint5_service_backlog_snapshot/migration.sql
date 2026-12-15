-- Phase 4B Sprint 5: M360 Service Backlog Snapshots
-- Adds 1 forced-RLS tenant table (raising tenant pool RLS coverage from 97/97 to 98/98).
-- Reuses Phase 3 CanonicalWorkOrder, SLAPolicy, SLAClock, SLAEvent, EscalationPolicy, Escalation & Notification.

-- CreateTable
CREATE TABLE "tenant"."service_backlog_snapshot" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "snapshot_date" DATE NOT NULL,
    "scope_type" VARCHAR(32) NOT NULL,
    "scope_key" VARCHAR(160) NOT NULL,
    "scope_label" VARCHAR(200) NOT NULL,
    "service_category_id" UUID,
    "org_unit_id" UUID,
    "geo_area_id" UUID,
    "total_open_count" INTEGER NOT NULL DEFAULT 0,
    "lt_24h_count" INTEGER NOT NULL DEFAULT 0,
    "h24_to_72h_count" INTEGER NOT NULL DEFAULT 0,
    "d3_to_7d_count" INTEGER NOT NULL DEFAULT 0,
    "d7_to_30d_count" INTEGER NOT NULL DEFAULT 0,
    "gt_30d_count" INTEGER NOT NULL DEFAULT 0,
    "missing_work_order_count" INTEGER NOT NULL DEFAULT 0,
    "overdue_count" INTEGER NOT NULL DEFAULT 0,
    "stale_count" INTEGER NOT NULL DEFAULT 0,
    "reopened_count" INTEGER NOT NULL DEFAULT 0,
    "breached_sla_count" INTEGER NOT NULL DEFAULT 0,
    "approaching_sla_count" INTEGER NOT NULL DEFAULT 0,
    "escalated_count" INTEGER NOT NULL DEFAULT 0,
    "is_demonstration_standards" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "captured_by" VARCHAR(255) NOT NULL,
    "captured_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_backlog_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "svc_bklg_muni_type_dt_idx" ON "tenant"."service_backlog_snapshot"("municipality_id", "scope_type", "snapshot_date");

-- CreateIndex
CREATE INDEX "svc_bklg_muni_cat_idx" ON "tenant"."service_backlog_snapshot"("municipality_id", "service_category_id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_bklg_muni_id_key" ON "tenant"."service_backlog_snapshot"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_bklg_muni_dt_scope_key" ON "tenant"."service_backlog_snapshot"("municipality_id", "snapshot_date", "scope_key");

-- AddForeignKey
ALTER TABLE "tenant"."service_backlog_snapshot" ADD CONSTRAINT "svc_bklg_cat_fkey" FOREIGN KEY ("municipality_id", "service_category_id") REFERENCES "tenant"."service_category"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_backlog_snapshot" ADD CONSTRAINT "svc_bklg_org_fkey" FOREIGN KEY ("municipality_id", "org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_backlog_snapshot" ADD CONSTRAINT "svc_bklg_geo_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Hand-written: backlog integrity CHECKs & forced RLS ----

ALTER TABLE "tenant"."service_backlog_snapshot"
  ADD CONSTRAINT "svc_bklg_scope_type_chk" CHECK ("scope_type" IN ('municipality', 'service_category', 'ward')),
  ADD CONSTRAINT "svc_bklg_counts_non_neg_chk" CHECK (
    "total_open_count" >= 0
    AND "lt_24h_count" >= 0
    AND "h24_to_72h_count" >= 0
    AND "d3_to_7d_count" >= 0
    AND "d7_to_30d_count" >= 0
    AND "gt_30d_count" >= 0
    AND "missing_work_order_count" >= 0
    AND "overdue_count" >= 0
    AND "stale_count" >= 0
    AND "reopened_count" >= 0
    AND "breached_sla_count" >= 0
    AND "approaching_sla_count" >= 0
    AND "escalated_count" >= 0
  ),
  ADD CONSTRAINT "svc_bklg_buckets_sum_chk" CHECK (
    "lt_24h_count" + "h24_to_72h_count" + "d3_to_7d_count" + "d7_to_30d_count" + "gt_30d_count" = "total_open_count"
  );

ALTER TABLE "tenant"."service_backlog_snapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant"."service_backlog_snapshot" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "tenant"."service_backlog_snapshot"
  USING (municipality_id = NULLIF(current_setting('m360.tenant_id', true), '')::uuid)
  WITH CHECK (municipality_id = NULLIF(current_setting('m360.tenant_id', true), '')::uuid);
