-- Municipal360 platform control plane: product features, product dependencies, explicit licence status,
-- and per-tenant feature entitlements (Phase 1 Sprint 3 commercial configuration completion).
-- No automatic payment collection or municipal billing logic in Phase 1.

-- CreateEnum
CREATE TYPE "control"."LicenceStatus" AS ENUM ('trial', 'active', 'suspended', 'expired', 'revoked');

-- AlterTable
ALTER TABLE "control"."module_entitlement"
  ADD COLUMN "status" "control"."LicenceStatus" NOT NULL DEFAULT 'active';

-- CreateTable
CREATE TABLE "control"."module_feature" (
    "id" UUID NOT NULL,
    "module_code" VARCHAR(40) NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL,
    "default_enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "module_feature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "control"."module_dependency" (
    "module_code" VARCHAR(40) NOT NULL,
    "depends_on_code" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "module_dependency_pkey" PRIMARY KEY ("module_code","depends_on_code")
);

-- CreateTable
CREATE TABLE "control"."feature_entitlement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "feature_code" VARCHAR(80) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "updated_by" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "feature_entitlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "module_entitlement_tenant_id_status_idx" ON "control"."module_entitlement"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "module_feature_code_key" ON "control"."module_feature"("code");

-- CreateIndex
CREATE INDEX "module_feature_module_code_idx" ON "control"."module_feature"("module_code");

-- CreateIndex
CREATE INDEX "module_dependency_depends_on_code_idx" ON "control"."module_dependency"("depends_on_code");

-- CreateIndex
CREATE INDEX "feature_entitlement_tenant_id_enabled_idx" ON "control"."feature_entitlement"("tenant_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "feature_entitlement_tenant_id_feature_code_key" ON "control"."feature_entitlement"("tenant_id", "feature_code");

-- AddForeignKey
ALTER TABLE "control"."module_feature" ADD CONSTRAINT "module_feature_module_code_fkey" FOREIGN KEY ("module_code") REFERENCES "control"."module"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control"."module_dependency" ADD CONSTRAINT "module_dependency_module_code_fkey" FOREIGN KEY ("module_code") REFERENCES "control"."module"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control"."module_dependency" ADD CONSTRAINT "module_dependency_depends_on_code_fkey" FOREIGN KEY ("depends_on_code") REFERENCES "control"."module"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control"."feature_entitlement" ADD CONSTRAINT "feature_entitlement_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "control"."tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control"."feature_entitlement" ADD CONSTRAINT "feature_entitlement_feature_code_fkey" FOREIGN KEY ("feature_code") REFERENCES "control"."module_feature"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Hand-written: integrity checks -------------------------------------------------------------------------

ALTER TABLE "control"."module_dependency"
  ADD CONSTRAINT "module_dependency_no_self" CHECK ("module_code" <> "depends_on_code");

ALTER TABLE "control"."module_feature"
  ADD CONSTRAINT "module_feature_code_format" CHECK ("code" ~ '^[a-z][a-z0-9._-]{2,79}$');

ALTER TABLE "control"."feature_entitlement"
  ADD CONSTRAINT "feature_entitlement_valid_dates" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from"),
  ADD CONSTRAINT "feature_entitlement_version_positive" CHECK ("version" >= 1);
