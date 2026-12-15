-- CreateEnum
CREATE TYPE "tenant"."SchemaCompatibilityMode" AS ENUM ('backward', 'forward', 'full', 'none');

-- CreateEnum
CREATE TYPE "tenant"."SchemaVersionStatus" AS ENUM ('draft', 'active', 'deprecated', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."MappingVersionStatus" AS ENUM ('draft', 'in_review', 'active', 'retired');

-- CreateEnum
CREATE TYPE "tenant"."CanonicalEntityType" AS ENUM ('service_request', 'work_order', 'asset_reference', 'service_event', 'billing_account', 'meter_reading', 'payment_transaction', 'fleet_vehicle', 'utility_node');

-- CreateEnum
CREATE TYPE "tenant"."CanonicalPriority" AS ENUM ('low', 'medium', 'high', 'critical');

-- CreateEnum
CREATE TYPE "tenant"."ServiceRequestStatus" AS ENUM ('open', 'acknowledged', 'assigned', 'in_progress', 'on_hold', 'resolved', 'closed', 'reopened', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."WorkOrderStatus" AS ENUM ('created', 'scheduled', 'dispatched', 'in_progress', 'on_hold', 'completed', 'verified', 'closed', 'reopened', 'cancelled');

-- CreateEnum
CREATE TYPE "tenant"."AssetOperationalStatus" AS ENUM ('active', 'degraded', 'under_maintenance', 'decommissioned', 'unknown');

-- CreateEnum
CREATE TYPE "tenant"."DataQualityDimension" AS ENUM ('completeness', 'validity', 'consistency', 'uniqueness', 'timeliness', 'referential_integrity', 'geographic_validity', 'accuracy');

-- CreateEnum
CREATE TYPE "tenant"."ValidationSeverity" AS ENUM ('error', 'warning', 'info');

-- CreateEnum
CREATE TYPE "tenant"."ValidationClassification" AS ENUM ('valid', 'valid_with_warnings', 'rejected', 'quarantined', 'pending_verification');

-- CreateEnum
CREATE TYPE "tenant"."TenantRejectedRecordStatus" AS ENUM ('open', 'corrected', 'reprocessed', 'dismissed');

-- AlterTable
ALTER TABLE "tenant"."integration_event" ADD COLUMN     "schema_version_id" UUID;

-- AlterTable
ALTER TABLE "tenant"."sync_execution" ADD COLUMN     "mapping_version_id" UUID,
ADD COLUMN     "schema_version_id" UUID;

-- CreateTable
CREATE TABLE "tenant"."source_schema" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "entity_name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "active_version_id" UUID,
    "status" "tenant"."SchemaVersionStatus" NOT NULL DEFAULT 'draft',
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "source_schema_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."schema_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_schema_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "schema_hash" CHAR(64) NOT NULL,
    "fields_json" JSONB NOT NULL,
    "compatibility_mode" "tenant"."SchemaCompatibilityMode" NOT NULL DEFAULT 'backward',
    "compatibility_report_json" JSONB,
    "status" "tenant"."SchemaVersionStatus" NOT NULL DEFAULT 'draft',
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "created_by" VARCHAR(255) NOT NULL,
    "activated_by" VARCHAR(255),
    "activated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schema_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."mapping_definition" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "source_schema_id" UUID,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "target_entity" "tenant"."CanonicalEntityType" NOT NULL,
    "description" TEXT,
    "active_version_id" UUID,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mapping_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."mapping_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "mapping_definition_id" UUID NOT NULL,
    "source_schema_version_id" UUID,
    "version_number" INTEGER NOT NULL,
    "config_json" JSONB NOT NULL,
    "config_sha256" CHAR(64) NOT NULL,
    "status" "tenant"."MappingVersionStatus" NOT NULL DEFAULT 'draft',
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" VARCHAR(255) NOT NULL,
    "approved_by" VARCHAR(255),
    "approved_at" TIMESTAMPTZ(6),
    "activated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mapping_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."field_mapping" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "mapping_version_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "source_path" VARCHAR(160),
    "target_field" VARCHAR(120) NOT NULL,
    "target_type" VARCHAR(40) NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "source_timezone" VARCHAR(80),
    "default_value_json" JSONB,
    "allow_default" BOOLEAN NOT NULL DEFAULT false,
    "transform_json" JSONB,
    "lookup_domain" VARCHAR(60),
    "value_map_field" VARCHAR(80),

    CONSTRAINT "field_mapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."value_mapping" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "mapping_version_id" UUID NOT NULL,
    "field_name" VARCHAR(80) NOT NULL,
    "source_value" VARCHAR(160) NOT NULL,
    "target_value" VARCHAR(160) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "value_mapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."canonical_asset_reference" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "external_asset_ref" VARCHAR(160) NOT NULL,
    "asset_category" VARCHAR(120) NOT NULL,
    "asset_name" VARCHAR(200) NOT NULL,
    "location_description" VARCHAR(500),
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "ward" VARCHAR(80),
    "region" VARCHAR(120),
    "geo_area_id" UUID,
    "org_unit_id" UUID,
    "responsible_department" VARCHAR(160),
    "operational_status" "tenant"."AssetOperationalStatus" NOT NULL DEFAULT 'active',
    "source_updated_at" TIMESTAMPTZ(6),
    "last_source_event_at" TIMESTAMPTZ(6),
    "lineage_batch_id" UUID NOT NULL,
    "schema_version_id" UUID,
    "mapping_version_id" UUID,
    "source_record_ref" VARCHAR(200) NOT NULL,
    "record_version" INTEGER NOT NULL DEFAULT 1,
    "ext_attributes_json" JSONB,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "canonical_asset_reference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."canonical_service_request" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "org_unit_id" UUID,
    "municipal_entity" VARCHAR(160),
    "department" VARCHAR(160),
    "external_reference" VARCHAR(160) NOT NULL,
    "service_category" VARCHAR(120) NOT NULL,
    "service_subcategory" VARCHAR(120),
    "description" TEXT,
    "priority" "tenant"."CanonicalPriority" NOT NULL DEFAULT 'medium',
    "normalised_status" "tenant"."ServiceRequestStatus" NOT NULL DEFAULT 'open',
    "original_source_status" VARCHAR(120),
    "reported_at" TIMESTAMPTZ(6) NOT NULL,
    "source_updated_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "last_source_event_at" TIMESTAMPTZ(6) NOT NULL,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "ward" VARCHAR(80),
    "region" VARCHAR(120),
    "geo_area_id" UUID,
    "asset_reference_id" UUID,
    "lineage_batch_id" UUID NOT NULL,
    "schema_version_id" UUID,
    "mapping_version_id" UUID,
    "source_record_ref" VARCHAR(200) NOT NULL,
    "record_version" INTEGER NOT NULL DEFAULT 1,
    "ext_attributes_json" JSONB,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "canonical_service_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."canonical_work_order" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "external_work_order_ref" VARCHAR(160) NOT NULL,
    "service_request_id" UUID,
    "related_service_request_refs" TEXT[],
    "asset_reference_id" UUID,
    "org_unit_id" UUID,
    "responsible_department" VARCHAR(160),
    "assigned_team_ref" VARCHAR(160),
    "work_category" VARCHAR(120) NOT NULL,
    "priority" "tenant"."CanonicalPriority" NOT NULL DEFAULT 'medium',
    "normalised_status" "tenant"."WorkOrderStatus" NOT NULL DEFAULT 'created',
    "original_source_status" VARCHAR(120),
    "scheduled_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "source_updated_at" TIMESTAMPTZ(6),
    "last_source_event_at" TIMESTAMPTZ(6),
    "resolution_summary" TEXT,
    "completion_evidence_refs" TEXT[],
    "lineage_batch_id" UUID NOT NULL,
    "schema_version_id" UUID,
    "mapping_version_id" UUID,
    "source_record_ref" VARCHAR(200) NOT NULL,
    "record_version" INTEGER NOT NULL DEFAULT 1,
    "ext_attributes_json" JSONB,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "canonical_work_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."canonical_service_event" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "canonical_entity_type" "tenant"."CanonicalEntityType" NOT NULL,
    "canonical_entity_id" UUID NOT NULL,
    "event_type" VARCHAR(80) NOT NULL,
    "previous_status" VARCHAR(60),
    "new_status" VARCHAR(60) NOT NULL,
    "source_event_at" TIMESTAMPTZ(6) NOT NULL,
    "source_recorded_at" TIMESTAMPTZ(6),
    "ingested_at" TIMESTAMPTZ(6) NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source_reference" VARCHAR(200) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "is_reopening" BOOLEAN NOT NULL DEFAULT false,
    "is_status_reversal" BOOLEAN NOT NULL DEFAULT false,
    "approval_ref" VARCHAR(120),
    "out_of_order_ignored" BOOLEAN NOT NULL DEFAULT false,
    "lineage_batch_id" UUID NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "canonical_service_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."external_reference" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "source_entity_type" VARCHAR(80) NOT NULL,
    "source_record_id" VARCHAR(200) NOT NULL,
    "canonical_entity_type" "tenant"."CanonicalEntityType" NOT NULL,
    "canonical_entity_id" UUID NOT NULL,
    "first_seen_batch_id" UUID NOT NULL,
    "last_seen_batch_id" UUID NOT NULL,
    "last_payload_sha256" CHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "external_reference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."source_record_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "external_reference_id" UUID NOT NULL,
    "source_system_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "payload_sha256" CHAR(64) NOT NULL,
    "source_event_at" TIMESTAMPTZ(6),
    "ingested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lineage_batch_id" UUID NOT NULL,
    "schema_version_id" UUID,
    "bronze_storage_key" VARCHAR(512) NOT NULL,
    "is_superseded" BOOLEAN NOT NULL DEFAULT false,
    "superseded_by_version" INTEGER,
    "superseded_reason" VARCHAR(120),
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "source_record_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."validation_rule" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "target_entity" "tenant"."CanonicalEntityType" NOT NULL,
    "dimension" "tenant"."DataQualityDimension" NOT NULL,
    "severity" "tenant"."ValidationSeverity" NOT NULL DEFAULT 'error',
    "failure_outcome" "tenant"."ValidationClassification" NOT NULL DEFAULT 'rejected',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system_default" BOOLEAN NOT NULL DEFAULT false,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "validation_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."validation_rule_version" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "validation_rule_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "definition_json" JSONB NOT NULL,
    "definition_sha256" CHAR(64) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "created_by" VARCHAR(255) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "validation_rule_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."validation_result" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sync_execution_id" UUID,
    "integration_event_id" UUID,
    "validation_rule_id" UUID,
    "validation_rule_version_id" UUID,
    "rule_code" VARCHAR(64) NOT NULL,
    "target_entity" "tenant"."CanonicalEntityType" NOT NULL,
    "source_record_ref" VARCHAR(200) NOT NULL,
    "canonical_entity_id" UUID,
    "dimension" "tenant"."DataQualityDimension" NOT NULL,
    "classification" "tenant"."ValidationClassification" NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "evidence_json" JSONB NOT NULL,
    "message" TEXT NOT NULL,
    "evaluated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "validation_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."quality_report" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sync_execution_id" UUID,
    "connector_id" UUID,
    "target_entity" "tenant"."CanonicalEntityType" NOT NULL,
    "total_records" INTEGER NOT NULL,
    "valid_count" INTEGER NOT NULL,
    "valid_with_warnings_count" INTEGER NOT NULL,
    "rejected_count" INTEGER NOT NULL,
    "quarantined_count" INTEGER NOT NULL,
    "pending_verification_count" INTEGER NOT NULL,
    "completeness_score" DECIMAL(5,2),
    "validity_score" DECIMAL(5,2),
    "consistency_score" DECIMAL(5,2),
    "uniqueness_score" DECIMAL(5,2),
    "timeliness_score" DECIMAL(5,2),
    "referential_integrity_score" DECIMAL(5,2),
    "geographic_validity_score" DECIMAL(5,2),
    "accuracy_score" DECIMAL(5,2),
    "dimension_breakdown_json" JSONB NOT NULL,
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "quality_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant"."rejected_record" (
    "id" UUID NOT NULL,
    "municipality_id" UUID NOT NULL,
    "sync_execution_id" UUID,
    "integration_event_id" UUID,
    "connector_id" UUID,
    "source_system_id" UUID NOT NULL,
    "target_entity" "tenant"."CanonicalEntityType" NOT NULL,
    "source_record_ref" VARCHAR(200) NOT NULL,
    "classification" "tenant"."ValidationClassification" NOT NULL,
    "reason_codes" TEXT[],
    "validation_evidence_json" JSONB NOT NULL,
    "raw_payload_json" JSONB NOT NULL,
    "bronze_storage_key" VARCHAR(512),
    "status" "tenant"."TenantRejectedRecordStatus" NOT NULL DEFAULT 'open',
    "corrected_payload_json" JSONB,
    "reprocessed_canonical_id" UUID,
    "reprocessed_at" TIMESTAMPTZ(6),
    "reprocessed_by" VARCHAR(255),
    "dismissed_reason" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 1,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rejected_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "source_schema_municipality_id_source_system_id_status_idx" ON "tenant"."source_schema"("municipality_id", "source_system_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "source_schema_municipality_id_id_key" ON "tenant"."source_schema"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "source_schema_municipality_id_source_system_id_code_key" ON "tenant"."source_schema"("municipality_id", "source_system_id", "code");

-- CreateIndex
CREATE INDEX "schema_version_municipality_id_source_schema_id_status_idx" ON "tenant"."schema_version"("municipality_id", "source_schema_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "schema_version_municipality_id_id_key" ON "tenant"."schema_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "schema_version_municipality_id_source_schema_id_version_num_key" ON "tenant"."schema_version"("municipality_id", "source_schema_id", "version_number");

-- CreateIndex
CREATE INDEX "mapping_definition_municipality_id_source_system_id_target__idx" ON "tenant"."mapping_definition"("municipality_id", "source_system_id", "target_entity");

-- CreateIndex
CREATE UNIQUE INDEX "mapping_definition_municipality_id_id_key" ON "tenant"."mapping_definition"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "mapping_definition_municipality_id_code_key" ON "tenant"."mapping_definition"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "mapping_version_municipality_id_mapping_definition_id_statu_idx" ON "tenant"."mapping_version"("municipality_id", "mapping_definition_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "mapping_version_municipality_id_id_key" ON "tenant"."mapping_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "mapping_version_municipality_id_mapping_definition_id_versi_key" ON "tenant"."mapping_version"("municipality_id", "mapping_definition_id", "version_number");

-- CreateIndex
CREATE INDEX "field_mapping_municipality_id_mapping_version_id_sort_order_idx" ON "tenant"."field_mapping"("municipality_id", "mapping_version_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "field_mapping_municipality_id_id_key" ON "tenant"."field_mapping"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "field_mapping_municipality_id_mapping_version_id_target_fie_key" ON "tenant"."field_mapping"("municipality_id", "mapping_version_id", "target_field");

-- CreateIndex
CREATE INDEX "value_mapping_municipality_id_mapping_version_id_field_name_idx" ON "tenant"."value_mapping"("municipality_id", "mapping_version_id", "field_name");

-- CreateIndex
CREATE UNIQUE INDEX "value_mapping_municipality_id_id_key" ON "tenant"."value_mapping"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "value_mapping_municipality_id_mapping_version_id_field_name_key" ON "tenant"."value_mapping"("municipality_id", "mapping_version_id", "field_name", "source_value");

-- CreateIndex
CREATE INDEX "canonical_asset_reference_municipality_id_asset_category_op_idx" ON "tenant"."canonical_asset_reference"("municipality_id", "asset_category", "operational_status");

-- CreateIndex
CREATE INDEX "canonical_asset_reference_municipality_id_lineage_batch_id_idx" ON "tenant"."canonical_asset_reference"("municipality_id", "lineage_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_asset_reference_municipality_id_id_key" ON "tenant"."canonical_asset_reference"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_asset_reference_municipality_id_source_system_id__key" ON "tenant"."canonical_asset_reference"("municipality_id", "source_system_id", "external_asset_ref");

-- CreateIndex
CREATE INDEX "canonical_service_request_municipality_id_normalised_status_idx" ON "tenant"."canonical_service_request"("municipality_id", "normalised_status", "reported_at");

-- CreateIndex
CREATE INDEX "canonical_service_request_municipality_id_service_category__idx" ON "tenant"."canonical_service_request"("municipality_id", "service_category", "priority");

-- CreateIndex
CREATE INDEX "canonical_service_request_municipality_id_external_referenc_idx" ON "tenant"."canonical_service_request"("municipality_id", "external_reference");

-- CreateIndex
CREATE INDEX "canonical_service_request_municipality_id_lineage_batch_id_idx" ON "tenant"."canonical_service_request"("municipality_id", "lineage_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_service_request_municipality_id_id_key" ON "tenant"."canonical_service_request"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_service_request_municipality_id_source_system_id__key" ON "tenant"."canonical_service_request"("municipality_id", "source_system_id", "external_reference");

-- CreateIndex
CREATE INDEX "canonical_work_order_municipality_id_normalised_status_sche_idx" ON "tenant"."canonical_work_order"("municipality_id", "normalised_status", "scheduled_at");

-- CreateIndex
CREATE INDEX "canonical_work_order_municipality_id_service_request_id_idx" ON "tenant"."canonical_work_order"("municipality_id", "service_request_id");

-- CreateIndex
CREATE INDEX "canonical_work_order_municipality_id_lineage_batch_id_idx" ON "tenant"."canonical_work_order"("municipality_id", "lineage_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_work_order_municipality_id_id_key" ON "tenant"."canonical_work_order"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_work_order_municipality_id_source_system_id_exter_key" ON "tenant"."canonical_work_order"("municipality_id", "source_system_id", "external_work_order_ref");

-- CreateIndex
CREATE INDEX "canonical_service_event_municipality_id_canonical_entity_ty_idx" ON "tenant"."canonical_service_event"("municipality_id", "canonical_entity_type", "canonical_entity_id", "source_event_at");

-- CreateIndex
CREATE INDEX "canonical_service_event_municipality_id_out_of_order_ignore_idx" ON "tenant"."canonical_service_event"("municipality_id", "out_of_order_ignored", "processed_at");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_service_event_municipality_id_id_key" ON "tenant"."canonical_service_event"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "external_reference_municipality_id_canonical_entity_type_ca_idx" ON "tenant"."external_reference"("municipality_id", "canonical_entity_type", "canonical_entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_reference_municipality_id_id_key" ON "tenant"."external_reference"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "external_reference_municipality_id_source_system_id_source__key" ON "tenant"."external_reference"("municipality_id", "source_system_id", "source_entity_type", "source_record_id");

-- CreateIndex
CREATE INDEX "source_record_version_municipality_id_lineage_batch_id_idx" ON "tenant"."source_record_version"("municipality_id", "lineage_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_record_version_municipality_id_id_key" ON "tenant"."source_record_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "source_record_version_municipality_id_external_reference_id_key" ON "tenant"."source_record_version"("municipality_id", "external_reference_id", "version_number");

-- CreateIndex
CREATE INDEX "validation_rule_municipality_id_target_entity_is_active_idx" ON "tenant"."validation_rule"("municipality_id", "target_entity", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "validation_rule_municipality_id_id_key" ON "tenant"."validation_rule"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "validation_rule_municipality_id_code_key" ON "tenant"."validation_rule"("municipality_id", "code");

-- CreateIndex
CREATE INDEX "validation_rule_version_municipality_id_validation_rule_id__idx" ON "tenant"."validation_rule_version"("municipality_id", "validation_rule_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "validation_rule_version_municipality_id_id_key" ON "tenant"."validation_rule_version"("municipality_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "validation_rule_version_municipality_id_validation_rule_id__key" ON "tenant"."validation_rule_version"("municipality_id", "validation_rule_id", "version_number");

-- CreateIndex
CREATE INDEX "validation_result_municipality_id_sync_execution_id_classif_idx" ON "tenant"."validation_result"("municipality_id", "sync_execution_id", "classification");

-- CreateIndex
CREATE INDEX "validation_result_municipality_id_dimension_passed_evaluate_idx" ON "tenant"."validation_result"("municipality_id", "dimension", "passed", "evaluated_at");

-- CreateIndex
CREATE UNIQUE INDEX "validation_result_municipality_id_id_key" ON "tenant"."validation_result"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "quality_report_municipality_id_target_entity_generated_at_idx" ON "tenant"."quality_report"("municipality_id", "target_entity", "generated_at");

-- CreateIndex
CREATE INDEX "quality_report_municipality_id_sync_execution_id_idx" ON "tenant"."quality_report"("municipality_id", "sync_execution_id");

-- CreateIndex
CREATE UNIQUE INDEX "quality_report_municipality_id_id_key" ON "tenant"."quality_report"("municipality_id", "id");

-- CreateIndex
CREATE INDEX "rejected_record_municipality_id_status_classification_creat_idx" ON "tenant"."rejected_record"("municipality_id", "status", "classification", "created_at");

-- CreateIndex
CREATE INDEX "rejected_record_municipality_id_source_system_id_target_ent_idx" ON "tenant"."rejected_record"("municipality_id", "source_system_id", "target_entity");

-- CreateIndex
CREATE UNIQUE INDEX "rejected_record_municipality_id_id_key" ON "tenant"."rejected_record"("municipality_id", "id");

-- AddForeignKey
ALTER TABLE "tenant"."source_schema" ADD CONSTRAINT "source_schema_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."schema_version" ADD CONSTRAINT "schema_version_municipality_id_source_schema_id_fkey" FOREIGN KEY ("municipality_id", "source_schema_id") REFERENCES "tenant"."source_schema"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."mapping_definition" ADD CONSTRAINT "mapping_definition_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."mapping_definition" ADD CONSTRAINT "mapping_definition_municipality_id_source_schema_id_fkey" FOREIGN KEY ("municipality_id", "source_schema_id") REFERENCES "tenant"."source_schema"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."mapping_version" ADD CONSTRAINT "mapping_version_municipality_id_mapping_definition_id_fkey" FOREIGN KEY ("municipality_id", "mapping_definition_id") REFERENCES "tenant"."mapping_definition"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."mapping_version" ADD CONSTRAINT "mapping_version_municipality_id_source_schema_version_id_fkey" FOREIGN KEY ("municipality_id", "source_schema_version_id") REFERENCES "tenant"."schema_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."field_mapping" ADD CONSTRAINT "field_mapping_municipality_id_mapping_version_id_fkey" FOREIGN KEY ("municipality_id", "mapping_version_id") REFERENCES "tenant"."mapping_version"("municipality_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."value_mapping" ADD CONSTRAINT "value_mapping_municipality_id_mapping_version_id_fkey" FOREIGN KEY ("municipality_id", "mapping_version_id") REFERENCES "tenant"."mapping_version"("municipality_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_asset_reference" ADD CONSTRAINT "canonical_asset_reference_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_asset_reference" ADD CONSTRAINT "canonical_asset_reference_municipality_id_org_unit_id_fkey" FOREIGN KEY ("municipality_id", "org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_asset_reference" ADD CONSTRAINT "canonical_asset_reference_municipality_id_geo_area_id_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_service_request" ADD CONSTRAINT "canonical_service_request_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_service_request" ADD CONSTRAINT "canonical_service_request_municipality_id_org_unit_id_fkey" FOREIGN KEY ("municipality_id", "org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_service_request" ADD CONSTRAINT "canonical_service_request_municipality_id_geo_area_id_fkey" FOREIGN KEY ("municipality_id", "geo_area_id") REFERENCES "tenant"."geo_area"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_service_request" ADD CONSTRAINT "canonical_service_request_municipality_id_asset_reference__fkey" FOREIGN KEY ("municipality_id", "asset_reference_id") REFERENCES "tenant"."canonical_asset_reference"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_work_order" ADD CONSTRAINT "canonical_work_order_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_work_order" ADD CONSTRAINT "canonical_work_order_municipality_id_org_unit_id_fkey" FOREIGN KEY ("municipality_id", "org_unit_id") REFERENCES "tenant"."org_unit"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_work_order" ADD CONSTRAINT "canonical_work_order_municipality_id_service_request_id_fkey" FOREIGN KEY ("municipality_id", "service_request_id") REFERENCES "tenant"."canonical_service_request"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_work_order" ADD CONSTRAINT "canonical_work_order_municipality_id_asset_reference_id_fkey" FOREIGN KEY ("municipality_id", "asset_reference_id") REFERENCES "tenant"."canonical_asset_reference"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."canonical_service_event" ADD CONSTRAINT "canonical_service_event_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."external_reference" ADD CONSTRAINT "external_reference_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."source_record_version" ADD CONSTRAINT "source_record_version_municipality_id_external_reference_i_fkey" FOREIGN KEY ("municipality_id", "external_reference_id") REFERENCES "tenant"."external_reference"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."source_record_version" ADD CONSTRAINT "source_record_version_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."validation_rule_version" ADD CONSTRAINT "validation_rule_version_municipality_id_validation_rule_id_fkey" FOREIGN KEY ("municipality_id", "validation_rule_id") REFERENCES "tenant"."validation_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."validation_result" ADD CONSTRAINT "validation_result_municipality_id_sync_execution_id_fkey" FOREIGN KEY ("municipality_id", "sync_execution_id") REFERENCES "tenant"."sync_execution"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."validation_result" ADD CONSTRAINT "validation_result_municipality_id_integration_event_id_fkey" FOREIGN KEY ("municipality_id", "integration_event_id") REFERENCES "tenant"."integration_event"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."validation_result" ADD CONSTRAINT "validation_result_municipality_id_validation_rule_id_fkey" FOREIGN KEY ("municipality_id", "validation_rule_id") REFERENCES "tenant"."validation_rule"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."validation_result" ADD CONSTRAINT "validation_result_municipality_id_validation_rule_version__fkey" FOREIGN KEY ("municipality_id", "validation_rule_version_id") REFERENCES "tenant"."validation_rule_version"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."quality_report" ADD CONSTRAINT "quality_report_municipality_id_sync_execution_id_fkey" FOREIGN KEY ("municipality_id", "sync_execution_id") REFERENCES "tenant"."sync_execution"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."quality_report" ADD CONSTRAINT "quality_report_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rejected_record" ADD CONSTRAINT "rejected_record_municipality_id_sync_execution_id_fkey" FOREIGN KEY ("municipality_id", "sync_execution_id") REFERENCES "tenant"."sync_execution"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rejected_record" ADD CONSTRAINT "rejected_record_municipality_id_integration_event_id_fkey" FOREIGN KEY ("municipality_id", "integration_event_id") REFERENCES "tenant"."integration_event"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rejected_record" ADD CONSTRAINT "rejected_record_municipality_id_connector_id_fkey" FOREIGN KEY ("municipality_id", "connector_id") REFERENCES "tenant"."connector"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant"."rejected_record" ADD CONSTRAINT "rejected_record_municipality_id_source_system_id_fkey" FOREIGN KEY ("municipality_id", "source_system_id") REFERENCES "tenant"."source_system"("municipality_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Hand-written: integrity checks, coordinate bounds, SHA-256 checks, and forced RLS ----------

ALTER TABLE "tenant"."source_schema"
  ADD CONSTRAINT "source_schema_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."schema_version"
  ADD CONSTRAINT "schema_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "schema_version_sha256_hex_chk" CHECK ("schema_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."mapping_definition"
  ADD CONSTRAINT "mapping_definition_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."mapping_version"
  ADD CONSTRAINT "mapping_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "mapping_version_sha256_hex_chk" CHECK ("config_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."canonical_asset_reference"
  ADD CONSTRAINT "canonical_asset_record_version_positive_chk" CHECK ("record_version" >= 1),
  ADD CONSTRAINT "canonical_asset_lat_bounds_chk" CHECK ("latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)),
  ADD CONSTRAINT "canonical_asset_lng_bounds_chk" CHECK ("longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180));

ALTER TABLE "tenant"."canonical_service_request"
  ADD CONSTRAINT "canonical_sr_record_version_positive_chk" CHECK ("record_version" >= 1),
  ADD CONSTRAINT "canonical_sr_lat_bounds_chk" CHECK ("latitude" IS NULL OR ("latitude" >= -90 AND "latitude" <= 90)),
  ADD CONSTRAINT "canonical_sr_lng_bounds_chk" CHECK ("longitude" IS NULL OR ("longitude" >= -180 AND "longitude" <= 180));

ALTER TABLE "tenant"."canonical_work_order"
  ADD CONSTRAINT "canonical_wo_record_version_positive_chk" CHECK ("record_version" >= 1);

ALTER TABLE "tenant"."canonical_service_event"
  ADD CONSTRAINT "canonical_event_version_positive_chk" CHECK ("event_version" >= 1);

ALTER TABLE "tenant"."external_reference"
  ADD CONSTRAINT "external_reference_sha256_hex_chk" CHECK ("last_payload_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."source_record_version"
  ADD CONSTRAINT "source_record_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "source_record_version_sha256_hex_chk" CHECK ("payload_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."validation_rule"
  ADD CONSTRAINT "validation_rule_version_positive_chk" CHECK ("version" >= 1);

ALTER TABLE "tenant"."validation_rule_version"
  ADD CONSTRAINT "validation_rule_version_number_positive_chk" CHECK ("version_number" >= 1),
  ADD CONSTRAINT "validation_rule_version_sha256_hex_chk" CHECK ("definition_sha256" ~ '^[0-9a-f]{64}$');

ALTER TABLE "tenant"."quality_report"
  ADD CONSTRAINT "quality_report_counts_non_neg_chk"
    CHECK (
      "total_records" >= 0
      AND "valid_count" >= 0
      AND "valid_with_warnings_count" >= 0
      AND "rejected_count" >= 0
      AND "quarantined_count" >= 0
      AND "pending_verification_count" >= 0
    ),
  ADD CONSTRAINT "quality_report_scores_range_chk"
    CHECK (
      ("completeness_score" IS NULL OR ("completeness_score" >= 0 AND "completeness_score" <= 100))
      AND ("validity_score" IS NULL OR ("validity_score" >= 0 AND "validity_score" <= 100))
      AND ("consistency_score" IS NULL OR ("consistency_score" >= 0 AND "consistency_score" <= 100))
      AND ("uniqueness_score" IS NULL OR ("uniqueness_score" >= 0 AND "uniqueness_score" <= 100))
      AND ("timeliness_score" IS NULL OR ("timeliness_score" >= 0 AND "timeliness_score" <= 100))
      AND ("referential_integrity_score" IS NULL OR ("referential_integrity_score" >= 0 AND "referential_integrity_score" <= 100))
      AND ("geographic_validity_score" IS NULL OR ("geographic_validity_score" >= 0 AND "geographic_validity_score" <= 100))
      AND ("accuracy_score" IS NULL OR ("accuracy_score" >= 0 AND "accuracy_score" <= 100))
    );

ALTER TABLE "tenant"."rejected_record"
  ADD CONSTRAINT "rejected_record_attempts_positive_chk" CHECK ("attempt_count" >= 1);

-- Forced RLS on all 17 new Phase 3 Sprint 2 tenant tables (ADR-0015, verified by db:check-rls -> 46/46 tables).
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'source_schema',
    'schema_version',
    'mapping_definition',
    'mapping_version',
    'field_mapping',
    'value_mapping',
    'canonical_asset_reference',
    'canonical_service_request',
    'canonical_work_order',
    'canonical_service_event',
    'external_reference',
    'source_record_version',
    'validation_rule',
    'validation_rule_version',
    'validation_result',
    'quality_report',
    'rejected_record'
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
