-- Phase 2 Sprint 3: Gold analytical materialized views in `reference_views` (zero Prisma 7 drift)
-- plus tightly scoped SECURITY DEFINER refresh procedure callable by unprivileged `m360_app`.

-- 1. Annual financial profile per municipality x financial year x amount_type (exact NUMERIC(20,2), NULL preserved)
CREATE MATERIALIZED VIEW "reference_views"."mv_gold_annual_financial_profile" AS
WITH ie AS (
  SELECT
    demarcation_code,
    financial_year_end,
    amount_type,
    SUM(CASE WHEN flow_class = 'revenue' THEN value END) AS operating_revenue,
    SUM(CASE WHEN flow_class = 'expenditure' THEN value END) AS operating_expenditure,
    SUM(CASE WHEN flow_class = 'expenditure' AND NOT is_non_cash_opex THEN value END) AS cash_operating_expenditure
  FROM "reference_views"."v_incexp_annual_line_items"
  GROUP BY demarcation_code, financial_year_end, amount_type
),
cap AS (
  SELECT
    demarcation_code,
    financial_year_end,
    amount_type,
    SUM(value) AS capital_acquisition_total,
    SUM(CASE WHEN capital_type_code = 'NEW' THEN value END) AS capital_new,
    SUM(CASE WHEN capital_type_code = 'RENEWAL' THEN value END) AS capital_renewal,
    SUM(CASE WHEN capital_type_code = 'UPGRADING' THEN value END) AS capital_upgrading
  FROM "reference_views"."v_capital_annual_acquisitions"
  GROUP BY demarcation_code, financial_year_end, amount_type
),
rm AS (
  SELECT
    demarcation_code,
    financial_year_end,
    amount_type,
    SUM(value) AS repairs_maintenance
  FROM "reference_views"."v_repmaint_annual"
  GROUP BY demarcation_code, financial_year_end, amount_type
),
fp AS (
  SELECT
    demarcation_code,
    financial_year_end,
    amount_type,
    SUM(CASE WHEN item_code IN ('0120', '0125') THEN value END) AS cash_and_equivalents,
    SUM(CASE WHEN item_code IN ('0330', '0350') THEN value END) AS bank_overdraft,
    SUM(CASE WHEN item_code IN ('0220', '0230') THEN value END) AS ppe_and_investment_property
  FROM "reference_views"."v_financial_position_annual"
  GROUP BY demarcation_code, financial_year_end, amount_type
),
cf AS (
  SELECT
    demarcation_code,
    financial_year_end,
    amount_type,
    COALESCE(
      SUM(CASE WHEN item_code = '0230' THEN value END),
      SUM(CASE WHEN item_code IN ('0120','0130','0140','0150','0160','0170','0180','0200','0210','0220') THEN value END)
    ) AS cashflow_operating_net,
    SUM(CASE WHEN item_code = '0430' THEN value END) AS cashflow_year_end_balance
  FROM "reference_views"."v_cashflow_annual"
  GROUP BY demarcation_code, financial_year_end, amount_type
),
uifw AS (
  SELECT
    demarcation_code,
    financial_year_end,
    amount_type,
    SUM(CASE WHEN item_code IN ('unauthorised', 'irregular', 'fruitless') THEN value END) AS uifw_total
  FROM "reference_views"."v_uifw_annual"
  GROUP BY demarcation_code, financial_year_end, amount_type
),
keys AS (
  SELECT demarcation_code, financial_year_end, amount_type FROM ie
  UNION
  SELECT demarcation_code, financial_year_end, amount_type FROM cap
  UNION
  SELECT demarcation_code, financial_year_end, amount_type FROM rm
  UNION
  SELECT demarcation_code, financial_year_end, amount_type FROM fp
  UNION
  SELECT demarcation_code, financial_year_end, amount_type FROM cf
  UNION
  SELECT demarcation_code, financial_year_end, amount_type FROM uifw
)
SELECT
  k.demarcation_code,
  k.financial_year_end,
  k.amount_type,
  ie.operating_revenue,
  ie.operating_expenditure,
  ie.cash_operating_expenditure,
  CASE
    WHEN ie.operating_revenue IS NOT NULL AND ie.operating_expenditure IS NOT NULL
    THEN ie.operating_revenue - ie.operating_expenditure
    ELSE NULL
  END AS operating_surplus_deficit,
  cap.capital_acquisition_total,
  cap.capital_new,
  cap.capital_renewal,
  cap.capital_upgrading,
  rm.repairs_maintenance,
  fp.cash_and_equivalents,
  fp.bank_overdraft,
  fp.ppe_and_investment_property,
  cf.cashflow_operating_net,
  cf.cashflow_year_end_balance,
  uifw.uifw_total
FROM keys k
LEFT JOIN ie USING (demarcation_code, financial_year_end, amount_type)
LEFT JOIN cap USING (demarcation_code, financial_year_end, amount_type)
LEFT JOIN rm USING (demarcation_code, financial_year_end, amount_type)
LEFT JOIN fp USING (demarcation_code, financial_year_end, amount_type)
LEFT JOIN cf USING (demarcation_code, financial_year_end, amount_type)
LEFT JOIN uifw USING (demarcation_code, financial_year_end, amount_type);

CREATE UNIQUE INDEX "mv_gold_annual_financial_profile_pk"
  ON "reference_views"."mv_gold_annual_financial_profile"(demarcation_code, financial_year_end, amount_type);
CREATE INDEX "mv_gold_annual_financial_profile_fy_idx"
  ON "reference_views"."mv_gold_annual_financial_profile"(financial_year_end, amount_type);

-- 2. Item-level Operating Revenue & Expenditure breakdown (strictly line_item, no subtotals)
CREATE MATERIALIZED VIEW "reference_views"."mv_gold_revenue_expenditure_breakdown" AS
SELECT
  demarcation_code,
  financial_year_end,
  amount_type,
  flow_class,
  item_code,
  MAX(item_label) AS item_label,
  BOOL_OR(is_non_cash_opex) AS is_non_cash_opex,
  SUM(value) AS total_amount
FROM "reference_views"."v_incexp_annual_line_items"
WHERE flow_class IN ('revenue', 'expenditure')
GROUP BY demarcation_code, financial_year_end, amount_type, flow_class, item_code;

CREATE UNIQUE INDEX "mv_gold_rev_exp_breakdown_pk"
  ON "reference_views"."mv_gold_revenue_expenditure_breakdown"(demarcation_code, financial_year_end, amount_type, flow_class, item_code);

-- 3. Infrastructure Capital Acquisitions by capital_type (NEW / RENEWAL / UPGRADING) & mSCOA function
CREATE MATERIALIZED VIEW "reference_views"."mv_gold_capital_infrastructure" AS
SELECT
  demarcation_code,
  financial_year_end,
  amount_type,
  capital_type_code,
  function_code,
  MAX(function_label) AS function_label,
  SUM(value) AS total_amount
FROM "reference_views"."v_capital_annual_acquisitions"
GROUP BY demarcation_code, financial_year_end, amount_type, capital_type_code, function_code;

CREATE UNIQUE INDEX "mv_gold_capital_infra_pk"
  ON "reference_views"."mv_gold_capital_infrastructure"(demarcation_code, financial_year_end, amount_type, capital_type_code, function_code);

-- 4. Latest monthly Aged Debtors & Aged Creditors summary per municipality x FY
CREATE MATERIALIZED VIEW "reference_views"."mv_gold_debt_ageing_latest" AS
WITH latest_ad AS (
  SELECT demarcation_code, financial_year_end, MAX(financial_period) AS max_p
  FROM "reference_views"."v_aged_debtors_monthly"
  WHERE amount_type = 'ACT' AND grouping = 'income_source'
  GROUP BY demarcation_code, financial_year_end
),
ad AS (
  SELECT
    v.demarcation_code,
    v.financial_year_end,
    l.max_p AS aged_debtors_period,
    SUM(CASE WHEN v.measure = 'total_amount' THEN v.value END) AS aged_debtors_total,
    SUM(CASE WHEN v.measure IN ('l120_amount','l150_amount','l180_amount','l1_amount','g1_amount') THEN v.value END) AS aged_debtors_over_90
  FROM latest_ad l
  JOIN "reference_views"."v_aged_debtors_monthly" v
    ON v.demarcation_code = l.demarcation_code
    AND v.financial_year_end = l.financial_year_end
    AND v.financial_period = l.max_p
  WHERE v.amount_type = 'ACT' AND v.grouping = 'income_source'
  GROUP BY v.demarcation_code, v.financial_year_end, l.max_p
),
latest_ac AS (
  SELECT demarcation_code, financial_year_end, MAX(financial_period) AS max_p
  FROM "reference_views"."v_aged_creditors_monthly"
  WHERE amount_type = 'ACT'
  GROUP BY demarcation_code, financial_year_end
),
ac AS (
  SELECT
    v.demarcation_code,
    v.financial_year_end,
    l.max_p AS aged_creditors_period,
    SUM(CASE WHEN v.measure = 'total_amount' THEN v.value END) AS aged_creditors_total,
    SUM(CASE WHEN v.measure = 'l30_amount' THEN v.value END) AS aged_creditors_l30
  FROM latest_ac l
  JOIN "reference_views"."v_aged_creditors_monthly" v
    ON v.demarcation_code = l.demarcation_code
    AND v.financial_year_end = l.financial_year_end
    AND v.financial_period = l.max_p
  WHERE v.amount_type = 'ACT'
  GROUP BY v.demarcation_code, v.financial_year_end, l.max_p
),
keys AS (
  SELECT demarcation_code, financial_year_end FROM ad
  UNION
  SELECT demarcation_code, financial_year_end FROM ac
)
SELECT
  k.demarcation_code,
  k.financial_year_end,
  ad.aged_debtors_period,
  ad.aged_debtors_total,
  ad.aged_debtors_over_90,
  ac.aged_creditors_period,
  ac.aged_creditors_total,
  CASE
    WHEN ac.aged_creditors_total IS NOT NULL AND ac.aged_creditors_l30 IS NOT NULL
    THEN ac.aged_creditors_total - ac.aged_creditors_l30
    ELSE NULL
  END AS aged_creditors_over_30
FROM keys k
LEFT JOIN ad USING (demarcation_code, financial_year_end)
LEFT JOIN ac USING (demarcation_code, financial_year_end);

CREATE UNIQUE INDEX "mv_gold_debt_ageing_latest_pk"
  ON "reference_views"."mv_gold_debt_ageing_latest"(demarcation_code, financial_year_end);

GRANT SELECT ON
  "reference_views"."mv_gold_annual_financial_profile",
  "reference_views"."mv_gold_revenue_expenditure_breakdown",
  "reference_views"."mv_gold_capital_infrastructure",
  "reference_views"."mv_gold_debt_ageing_latest"
TO m360_app;

-- Narrow SECURITY DEFINER refresh procedure owned by m360_migrator so m360_app remains unprivileged.
CREATE OR REPLACE FUNCTION "reference_views"."refresh_gold_materialized_views"(
  p_concurrently BOOLEAN DEFAULT true
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, reference_views, reference
AS $$
BEGIN
  IF p_concurrently THEN
    REFRESH MATERIALIZED VIEW CONCURRENTLY "reference_views"."mv_gold_annual_financial_profile";
    REFRESH MATERIALIZED VIEW CONCURRENTLY "reference_views"."mv_gold_revenue_expenditure_breakdown";
    REFRESH MATERIALIZED VIEW CONCURRENTLY "reference_views"."mv_gold_capital_infrastructure";
    REFRESH MATERIALIZED VIEW CONCURRENTLY "reference_views"."mv_gold_debt_ageing_latest";
  ELSE
    REFRESH MATERIALIZED VIEW "reference_views"."mv_gold_annual_financial_profile";
    REFRESH MATERIALIZED VIEW "reference_views"."mv_gold_revenue_expenditure_breakdown";
    REFRESH MATERIALIZED VIEW "reference_views"."mv_gold_capital_infrastructure";
    REFRESH MATERIALIZED VIEW "reference_views"."mv_gold_debt_ageing_latest";
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION "reference_views"."refresh_gold_materialized_views"(BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "reference_views"."refresh_gold_materialized_views"(BOOLEAN) TO m360_app;
