-- Phase 2 Sprint 2: Conformed FinancialPeriod dimension, RejectedRecord triage workflow,
-- DataSource scheduling metadata, and cube-specific Silver analytical views (`reference_views`).

CREATE TYPE "reference"."FinancialPeriodLength" AS ENUM ('year', 'month', 'quarter');

CREATE TYPE "reference"."RejectedRecordStatus" AS ENUM ('open', 'dismissed', 'reprocessed');

ALTER TABLE "reference"."data_source"
  ADD COLUMN "sync_schedule_cron" VARCHAR(60),
  ADD COLUMN "auto_incremental_sync" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "reference"."rejected_record"
  ADD COLUMN "status" "reference"."RejectedRecordStatus" NOT NULL DEFAULT 'open',
  ADD COLUMN "triaged_by" VARCHAR(120),
  ADD COLUMN "triaged_at" TIMESTAMPTZ(6),
  ADD COLUMN "triage_notes" TEXT;

CREATE INDEX "rejected_record_status_quarantined_at_idx"
  ON "reference"."rejected_record"("status", "quarantined_at");

CREATE TABLE "reference"."financial_period" (
  "id" UUID NOT NULL,
  "financial_year_end" INTEGER NOT NULL,
  "period_length" "reference"."FinancialPeriodLength" NOT NULL,
  "financial_period" INTEGER NOT NULL,
  "period_label" VARCHAR(80) NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "quarter_number" INTEGER,
  "is_annual" BOOLEAN NOT NULL DEFAULT false,
  "is_audit_adjustment" BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT "financial_period_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "financial_period_financial_year_end_period_length_financial_key"
  ON "reference"."financial_period"("financial_year_end", "period_length", "financial_period");

CREATE INDEX "financial_period_financial_year_end_is_annual_idx"
  ON "reference"."financial_period"("financial_year_end", "is_annual");

-- Hand-written constraints, schemas, and Silver analytical views (below Prisma-managed schema definitions)
-- Placed in dedicated `reference_views` schema (outside Prisma `schemas = ["control", "reference"]`)
-- so `prisma migrate diff --exit-code` remains strictly zero-drift.

ALTER TABLE "reference"."financial_period"
  ADD CONSTRAINT "financial_period_date_order_chk" CHECK ("start_date" <= "end_date"),
  ADD CONSTRAINT "financial_period_fy_bounds_chk" CHECK ("financial_year_end" BETWEEN 2005 AND 2100);

GRANT SELECT, INSERT, UPDATE, DELETE ON "reference"."financial_period" TO m360_app;

CREATE SCHEMA IF NOT EXISTS "reference_views";
GRANT USAGE ON SCHEMA "reference_views" TO m360_app;

-- 1. Income & Expenditure annual line items only (Q1/Q2 anti-double-counting: excludes headings & subtotals)
CREATE OR REPLACE VIEW "reference_views"."v_incexp_annual_line_items" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  fp.period_label,
  f.amount_type,
  at.is_budget,
  at.is_actual,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.function_code,
  COALESCE(fn.label, f.function_code) AS function_label,
  fn.category_label AS function_category,
  CASE
    WHEN f.item_code >= '0300' AND f.item_code <= '2899' THEN 'revenue'
    WHEN f.item_code >= '3000' AND f.item_code <= '4399' THEN 'expenditure'
    ELSE 'other'
  END AS flow_class,
  (f.item_code IN ('3000', '3500', '3600', '4000', '4200')) AS is_non_cash_opex,
  f.value,
  f.is_comparative_restatement,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."financial_period" fp
  ON fp.financial_year_end = f.financial_year_end
  AND fp.period_length = 'year'
  AND fp.financial_period = f.financial_period
LEFT JOIN "reference"."mfa_amount_type" at ON at.code = f.amount_type
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'incexp_v2' AND i.code = f.item_code
LEFT JOIN "reference"."mfa_function" fn ON fn.cube = 'incexp_v2' AND fn.code = f.function_code
WHERE f.cube = 'incexp_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.return_form_structure = 'line_item'
  AND f.measure = 'amount';

-- 2. Capital Acquisition annual spend (anti-double-counting: strictly NEW / RENEWAL / UPGRADING, excludes DEPRECIATION & REPAIR_MNT)
CREATE OR REPLACE VIEW "reference_views"."v_capital_annual_acquisitions" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.extra_dim_code AS capital_type_code,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.function_code,
  COALESCE(fn.label, f.function_code) AS function_label,
  f.value,
  f.is_comparative_restatement,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'capital_v2' AND i.code = f.item_code
LEFT JOIN "reference"."mfa_function" fn ON fn.cube = 'capital_v2' AND fn.code = f.function_code
WHERE f.cube = 'capital_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.extra_dim_code IN ('NEW', 'RENEWAL', 'UPGRADING')
  AND f.measure = 'amount';

-- 3. Repairs & Maintenance annual line items (6001..6004)
CREATE OR REPLACE VIEW "reference_views"."v_repmaint_annual" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.value,
  f.is_comparative_restatement,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'repmaint_v2' AND i.code = f.item_code
WHERE f.cube = 'repmaint_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.return_form_structure = 'line_item'
  AND f.measure = 'amount';

-- 4. Financial Position annual line items (balance sheet assets, liabilities & community wealth)
CREATE OR REPLACE VIEW "reference_views"."v_financial_position_annual" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.return_form_structure,
  f.value,
  f.is_comparative_restatement,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'financial_position_v2' AND i.code = f.item_code
WHERE f.cube = 'financial_position_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.measure = 'amount';

-- 5. Cash Flow annual line items
CREATE OR REPLACE VIEW "reference_views"."v_cashflow_annual" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.return_form_structure,
  f.value,
  f.is_comparative_restatement,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'cflow_v2' AND i.code = f.item_code
WHERE f.cube = 'cflow_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.measure = 'amount';

-- 6. Aged Debtors monthly rows (anti-double-counting: extra_dim_code = '' aggregate only, explicit grouping)
CREATE OR REPLACE VIEW "reference_views"."v_aged_debtors_monthly" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  CASE
    WHEN f.item_code >= '1200' AND f.item_code <= '1999' THEN 'income_source'
    WHEN f.item_code >= '2200' AND f.item_code <= '2599' THEN 'customer_group'
    ELSE 'other'
  END AS grouping,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.measure,
  f.value,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'aged_debtor_v2' AND i.code = f.item_code
WHERE f.cube = 'aged_debtor_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'month'
  AND f.extra_dim_code = ''
  AND f.return_form_structure = 'line_item';

-- 7. Aged Creditors monthly rows (anti-double-counting: excludes TP01..TP10 top-10 creditor duplicates)
CREATE OR REPLACE VIEW "reference_views"."v_aged_creditors_monthly" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.item_code,
  COALESCE(i.label, f.item_code) AS item_label,
  f.measure,
  f.value,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
LEFT JOIN "reference"."mfa_item" i ON i.cube = 'aged_creditor_v2' AND i.code = f.item_code
WHERE f.cube = 'aged_creditor_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'month'
  AND f.return_form_structure = 'line_item'
  AND f.item_code NOT LIKE 'TP%';

-- 8. Conditional Grants annual transfers & expenditure
CREATE OR REPLACE VIEW "reference_views"."v_grants_annual" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.extra_dim_code AS grant_code,
  f.value,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
WHERE f.cube = 'grants_v2'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.measure = 'amount';

-- 9. Unauthorised, Irregular, Fruitless & Wasteful (UIFW) annual expenditure
CREATE OR REPLACE VIEW "reference_views"."v_uifw_annual" AS
SELECT
  f.id,
  f.demarcation_code,
  f.financial_year_end,
  f.financial_period,
  f.amount_type,
  f.item_code,
  f.value,
  f.lineage_batch_id
FROM "reference"."mfa_fact" f
WHERE f.cube = 'uifwexp'
  AND f.superseded_at IS NULL
  AND f.period_length = 'year'
  AND f.measure = 'amount';

GRANT SELECT ON ALL TABLES IN SCHEMA "reference_views" TO m360_app;
