-- Phase 4B Sprint 4: M360 Service Catalogue, Municipal Service Standards & Departmental Routing
-- Adds 3 forced-RLS tenant tables (raising tenant pool RLS coverage from 94/94 to 97/97).

-- CreateEnum
CREATE TYPE "tenant"."ServiceDomain" AS ENUM (
  'water',
  'electricity',
  'sanitation',
  'roads',
  'waste',
  'streetlights',
  'stormwater',
  'parks_recreation',
  'environmental',
  'other'
);

-- CreateTable
CREATE TABLE "tenant"."service_category" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "domain" "tenant"."ServiceDomain" NOT NULL,
    "description" TEXT,
    "default_priority" "tenant"."CanonicalPriority" NOT NULL DEFAULT 'medium',
    "default_org_unit_id" UUID,
    "expected_routing_department" VARCHAR(160),
    "requires_completion_evidence" BOOLEAN NOT NULL DEFAULT true,
    "allows_multiple_work_orders" BOOLEAN NOT NULL DEFAULT true,
    "duplicate_radius_meters" INTEGER NOT NULL DEFAULT 50,
    "duplicate_window_hours" INTEGER NOT NULL DEFAULT 24,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."service_standard" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "service_category_id" UUID NOT NULL,
    "standard_code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "priority" "tenant"."CanonicalPriority" NOT NULL,
    "acknowledgement_target_minutes" INTEGER NOT NULL,
    "response_target_minutes" INTEGER NOT NULL,
    "resolution_target_minutes" INTEGER NOT NULL,
    "stale_threshold_hours" INTEGER NOT NULL,
    "clock_mode" "tenant"."SlaClockMode" NOT NULL DEFAULT 'calendar_hours',
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "council_resolution_ref" VARCHAR(160),
    "is_demonstration_target" BOOLEAN NOT NULL DEFAULT true,
    "standard_sha256" CHAR(64) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_standard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."service_routing_config" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "routing_code" VARCHAR(80) NOT NULL,
    "service_category_id" UUID NOT NULL,
    "geo_area_id" UUID,
    "priority" "tenant"."CanonicalPriority",
    "org_unit_id" UUID NOT NULL,
    "responsible_department" VARCHAR(160) NOT NULL,
    "escalation_org_unit_id" UUID,
    "auto_route_group" VARCHAR(120),
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_routing_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "svc_cat_muni_dom_act_idx" ON "tenant"."service_category"("municipality_id", "domain", "is_active");

-- CreateIndex
CREATE INDEX "svc_cat_muni_parent_idx" ON "tenant"."service_category"("municipality_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_cat_muni_id_key" ON "tenant"."service_category"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_cat_muni_code_key" ON "tenant"."service_category"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "svc_std_muni_lookup_idx" ON "tenant"."service_standard"("municipality_id", "service_category_id", "priority", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "svc_std_muni_id_key" ON "tenant"."service_standard"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_std_muni_code_key" ON "tenant"."service_standard"("municipality_id", "standard_code");

-- CreateIndex
CREATE INDEX "svc_rte_muni_lookup_idx" ON "tenant"."service_routing_config"("municipality_id", "service_category_id", "geo_area_id", "is_active");

-- CreateIndex
CREATE INDEX "svc_rte_muni_org_idx" ON "tenant"."service_routing_config"("municipality_id", "org_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_rte_muni_id_key" ON "tenant"."service_routing_config"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "svc_rte_muni_code_key" ON "tenant"."service_routing_config"("municipality_id", "routing_code");

-- AddForeignKey
ALTER TABLE "tenant"."service_category" ADD CONSTRAINT "service_category_municipality_id_parent_id_fkey" FOREIGN KEY ("municipality_id", "parent_id") REFERENCES "tenant"."service_category"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_category" ADD CONSTRAINT "service_category_municipality_id_default_org_unit_id_fkey" FOREIGN KEY ("municipality_id", "default_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_standard" ADD CONSTRAINT "service_standard_municipality_id_service_category_id_fkey" FOREIGN KEY ("municipality_id", "service_category_id") REFERENCES "tenant"."service_category"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_routing_config" ADD CONSTRAINT "service_routing_config_municipality_id_service_category_id_fkey" FOREIGN KEY ("municipality_id", "service_category_id") REFERENCES "tenant"."service_category"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_routing_config" ADD CONSTRAINT "service_routing_config_municipality_id_geo_area_id_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_routing_config" ADD CONSTRAINT "service_routing_config_municipality_id_org_unit_id_fkey" FOREIGN KEY ("municipality_id", "org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."service_routing_config" ADD CONSTRAINT "svc_rte_esc_org_fkey" FOREIGN KEY ("municipality_id", "escalation_org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Hand-written: integrity CHECKs, btree_gist non-overlap exclusion & forced RLS ----

ALTER TABLE "tenant"."service_category"
  ADD CONSTRAINT "svc_cat_code_format_chk" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9._-]{1,79}$'),
  ADD CONSTRAINT "svc_cat_no_self_parent_chk" CHECK ("parent_id" IS NULL OR "parent_id" <> "id"),
  ADD CONSTRAINT "svc_cat_dup_radius_pos_chk" CHECK ("duplicate_radius_meters" > 0),
  ADD CONSTRAINT "svc_cat_dup_window_pos_chk" CHECK ("duplicate_window_hours" > 0),
  ADD CONSTRAINT "svc_cat_version_pos_chk" CHECK ("version" >= 1);

-- Half-open effective period [effective_from, effective_to): adjacent municipal financial years
-- touch cleanly without overlap, while overlapping active standards for the same category+priority fail in DB.
ALTER TABLE "tenant"."service_standard"
  ADD CONSTRAINT "svc_std_code_format_chk" CHECK ("standard_code" ~ '^[A-Z0-9][A-Z0-9._-]{1,79}$'),
  ADD CONSTRAINT "svc_std_ack_pos_chk" CHECK ("acknowledgement_target_minutes" > 0),
  ADD CONSTRAINT "svc_std_resp_ge_ack_chk" CHECK ("response_target_minutes" >= "acknowledgement_target_minutes"),
  ADD CONSTRAINT "svc_std_res_ge_resp_chk" CHECK ("resolution_target_minutes" >= "response_target_minutes"),
  ADD CONSTRAINT "svc_std_stale_pos_chk" CHECK ("stale_threshold_hours" > 0),
  ADD CONSTRAINT "svc_std_effective_dates_chk" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  ADD CONSTRAINT "svc_std_sha256_hex_chk" CHECK ("standard_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "svc_std_version_pos_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "svc_std_active_no_overlap"
    EXCLUDE USING GIST (
      "municipality_id" WITH =,
      "service_category_id" WITH =,
      (CASE "priority"
        WHEN 'low' THEN 1
        WHEN 'medium' THEN 2
        WHEN 'high' THEN 3
        WHEN 'critical' THEN 4
      END) WITH =,
      daterange("effective_from", COALESCE("effective_to", 'infinity'::date), '[)') WITH &&
    )
    WHERE ("is_active" = true);

ALTER TABLE "tenant"."service_routing_config"
  ADD CONSTRAINT "svc_rte_code_format_chk" CHECK ("routing_code" ~ '^[A-Z0-9][A-Z0-9._-]{1,79}$'),
  ADD CONSTRAINT "svc_rte_version_pos_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "svc_rte_active_scope_excl"
    EXCLUDE USING GIST (
      "municipality_id" WITH =,
      "service_category_id" WITH =,
      COALESCE("geo_area_id", '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
      (CASE "priority"
        WHEN 'low' THEN 1
        WHEN 'medium' THEN 2
        WHEN 'high' THEN 3
        WHEN 'critical' THEN 4
        ELSE 0
      END) WITH =
    )
    WHERE ("is_active" = true);

-- Forced RLS on all 3 new Phase 4B Sprint 4 tenant tables (ADR-0015, verified by db:check-rls -> 97/97 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'service_category',
    'service_standard',
    'service_routing_config'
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
