import { createHash } from 'node:crypto';

import type { PlatformClient } from './client.js';
import type { Prisma } from './generated/prisma/client.js';
import { IndicatorDirection, IndicatorOrigin, MfaSchemaVersion } from './generated/prisma/enums.js';
import { canonicalJson } from './repositories/audit.repository.js';
import { seedPublicDataSources } from './seed-data-sources.js';
import { seedMetroDemographics } from './seed-demographics.js';
import { seedFinancialPeriods } from './seed-financial-periods.js';

/** All 13 National Treasury Municipal Finance API amount types (verified live 2026-12-12). */
export const MFA_AMOUNT_TYPES = [
  { code: 'ORGB', label: 'Original Budget', isBudget: true, isActual: false },
  { code: 'TABB', label: 'Tabled Budget', isBudget: true, isActual: false },
  { code: 'ADJB', label: 'Adjusted Budget', isBudget: true, isActual: false },
  { code: 'ACT', label: 'Actual', isBudget: false, isActual: true },
  { code: 'PAUD', label: 'Pre-audit', isBudget: false, isActual: true },
  { code: 'AUDA', label: 'Audited Actual', isBudget: false, isActual: true },
  { code: 'RAUD', label: 'Restructured Audit', isBudget: false, isActual: true },
  { code: 'IBY1', label: 'Forecast 1 year ahead of budget year', isBudget: true, isActual: false },
  { code: 'IBY2', label: 'Forecast 2 years ahead of budget year', isBudget: true, isActual: false },
  {
    code: 'ITY1',
    label: 'Unlabelled Forecast (ITY1, meaning unverified — MFA-1)',
    isBudget: true,
    isActual: false,
  },
  {
    code: 'ITY2',
    label: 'Unlabelled Forecast (ITY2, meaning unverified — MFA-1)',
    isBudget: true,
    isActual: false,
  },
  { code: 'SCHD', label: 'Approved payment schedule (Grants)', isBudget: true, isActual: false },
  {
    code: 'TRFR',
    label: 'Transferred from Provincial Departments to Municipalities',
    isBudget: false,
    isActual: true,
  },
] as const;

export interface ResearchIndicatorSeedSpec {
  code: string;
  name: string;
  category: string;
  origin: IndicatorOrigin;
  sourceCitation: string;
  unit: string;
  direction: IndicatorDirection;
  methodology: string;
  formulaSpec: Record<string, unknown>;
  valueBasisPrecedence: readonly string[];
  /** Strictly false until primary MFMA Circular 71 PDF is retrieved and verified (AGENTS.md C9, D-03). */
  isVerifiedRegulatory: boolean;
}

/**
 * Eight baseline M360 Research indicators built strictly on verified National Treasury Municipal Finance API v2 cubes.
 * Tagged `origin: 'm360'` and `isVerifiedRegulatory: false` per AGENTS.md C9 until primary MFMA Circular 71 PDF (D-03)
 * is retrieved and recorded in docs/RESEARCH_SOURCES.md.
 */
export const RESEARCH_INDICATOR_SEEDS: readonly ResearchIndicatorSeedSpec[] = [
  {
    code: 'research.opex_budget_execution_pct',
    name: 'Operating Expenditure Budget Execution',
    category: 'budget_vs_actual',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube incexp_v2 (line_item items 3000..4300), verified 2026-12-13. Not certified as an official MFMA Circular 71 calculation (D-03).',
    unit: '%',
    direction: IndicatorDirection.neutral,
    methodology:
      'Actual operating expenditure (sum of incexp_v2 line_item codes 3000..4300, period_length=year) divided by adjusted or original budget (ADJB > ORGB) × 100.',
    formulaSpec: {
      cube: 'incexp_v2',
      numerator: { itemRange: ['3000', '4300'], returnFormStructure: 'line_item', basis: 'actual' },
      denominator: { itemRange: ['3000', '4300'], returnFormStructure: 'line_item', basis: 'budget' },
      multiplier: 100,
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.oprev_budget_realisation_pct',
    name: 'Operating Revenue Budget Realisation',
    category: 'budget_vs_actual',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube incexp_v2 (line_item items 0300..2800), verified 2026-12-13.',
    unit: '%',
    direction: IndicatorDirection.higher_is_better,
    methodology:
      'Actual operating revenue excluding capital transfers (sum of incexp_v2 line_item codes 0300..2800, period_length=year) divided by adjusted or original budget (ADJB > ORGB) × 100.',
    formulaSpec: {
      cube: 'incexp_v2',
      numerator: { itemRange: ['0300', '2800'], returnFormStructure: 'line_item', basis: 'actual' },
      denominator: { itemRange: ['0300', '2800'], returnFormStructure: 'line_item', basis: 'budget' },
      multiplier: 100,
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.capital_budget_spend_pct',
    name: 'Capital Budget Spend',
    category: 'capital',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube capital_v2 (capital_type IN NEW, RENEWAL, UPGRADING), verified 2026-12-13.',
    unit: '%',
    direction: IndicatorDirection.higher_is_better,
    methodology:
      'Actual capital expenditure excluding DEPRECIATION and REPAIR_MNT rows (capital_v2 extra_dim_code IN NEW, RENEWAL, UPGRADING) divided by capital budget (ADJB > ORGB) × 100.',
    formulaSpec: {
      cube: 'capital_v2',
      capitalTypes: ['NEW', 'RENEWAL', 'UPGRADING'],
      multiplier: 100,
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.repairs_maintenance_pct_ppe',
    name: 'Repairs & Maintenance as % of PPE & Investment Property',
    category: 'infrastructure',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cubes repmaint_v2 (items 6001..6004) & financial_position_v2 (items 0220 Investment Property + 0230 PPE), verified 2026-12-13. Primary MFMA Circular 71 PDF pending verification (D-03).',
    unit: '%',
    direction: IndicatorDirection.higher_is_better,
    methodology:
      'Total repairs and maintenance expenditure (repmaint_v2 line_item 6001..6004) divided by carrying value of PPE (0230) plus Investment Property (0220) in financial_position_v2 × 100.',
    formulaSpec: {
      numeratorCube: 'repmaint_v2',
      denominatorCube: 'financial_position_v2',
      denominatorItems: ['0220', '0230'],
      multiplier: 100,
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.aged_debtors_over_90_pct',
    name: 'Aged Debtors Over 90 Days (% of Total)',
    category: 'debtors_creditors',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube aged_debtor_v2 (item 2600 / customer_group aggregate, latest financial_period ACT), verified 2026-12-13.',
    unit: '%',
    direction: IndicatorDirection.lower_is_better,
    methodology:
      'Sum of debtor balances aged > 90 days (l120 + l150 + l180 + l1 + g1) divided by total gross debtors (total_amount) at the latest reported monthly period (extra_dim_code = empty aggregate to prevent customer-group double counting) × 100.',
    formulaSpec: {
      cube: 'aged_debtor_v2',
      measuresOver90: ['l120_amount', 'l150_amount', 'l180_amount', 'l1_amount', 'g1_amount'],
      denominatorMeasure: 'total_amount',
      itemRange: ['1200', '1999'],
      extraDimCode: '',
      multiplier: 100,
    },
    valueBasisPrecedence: ['ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.aged_creditors_over_30_pct',
    name: 'Aged Creditors Over 30 Days (% of Total)',
    category: 'debtors_creditors',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube aged_creditor_v2 (line_item codes excluding TP01..TP10, latest financial_period ACT), verified 2026-12-13.',
    unit: '%',
    direction: IndicatorDirection.lower_is_better,
    methodology:
      'Creditor balances aged > 30 days (total_amount minus l30_amount across category line items excluding TP01..TP10) divided by total creditors × 100.',
    formulaSpec: {
      cube: 'aged_creditor_v2',
      excludeItemPrefix: 'TP',
      multiplier: 100,
    },
    valueBasisPrecedence: ['ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.cash_cost_coverage_months',
    name: 'Cash Coverage (Months of Cash Operating Expenditure)',
    category: 'liquidity',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cubes financial_position_v2 (items 0120, 0125, 0330, 0350) & incexp_v2 (items 3000..4300 excluding non-cash 3000, 3500, 3600, 4000, 4200), verified 2026-12-13. Primary MFMA Circular 71 PDF pending verification (D-03).',
    unit: 'months',
    direction: IndicatorDirection.higher_is_better,
    methodology:
      'Available cash & short-term investments less bank overdraft (financial_position_v2 0120 + 0125 - 0330 - 0350) divided by average monthly cash operating expenditure ((incexp_v2 line items 3000..4300 excluding non-cash 3000, 3500, 3600, 4000, 4200) / 12).',
    formulaSpec: {
      cashItems: ['0120', '0125'],
      overdraftItems: ['0330', '0350'],
      nonCashOpexItems: ['3000', '3500', '3600', '4000', '4200'],
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.uifw_expenditure_total',
    name: 'Total UIFW Expenditure (Unauthorised, Irregular, Fruitless & Wasteful)',
    category: 'governance_compliance',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube uifwexp (items unauthorised, irregular, fruitless), verified 2026-12-13.',
    unit: 'ZAR',
    direction: IndicatorDirection.lower_is_better,
    methodology:
      'Annual sum of unauthorised, irregular, and fruitless & wasteful expenditure published in the uifwexp cube (whole rand).',
    formulaSpec: {
      cube: 'uifwexp',
      items: ['unauthorised', 'irregular', 'fruitless'],
    },
    valueBasisPrecedence: ['AUDA'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.capital_renewal_upgrading_share_pct',
    name: 'Asset Renewal & Upgrading Share of Capital Expenditure',
    category: 'infrastructure',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube capital_v2 (capital_type IN (RENEWAL, UPGRADING) / (NEW, RENEWAL, UPGRADING); excludes DEPRECIATION & REPAIR_MNT), verified 2026-12-13.',
    unit: '%',
    direction: IndicatorDirection.higher_is_better,
    methodology:
      'Capital acquisitions classified as RENEWAL plus UPGRADING divided by total capital acquisitions (NEW + RENEWAL + UPGRADING) × 100, excluding non-acquisition DEPRECIATION and REPAIR_MNT rows.',
    formulaSpec: {
      cube: 'capital_v2',
      numeratorCapitalTypes: ['RENEWAL', 'UPGRADING'],
      denominatorCapitalTypes: ['NEW', 'RENEWAL', 'UPGRADING'],
      excludedCapitalTypes: ['DEPRECIATION', 'REPAIR_MNT'],
      multiplier: 100,
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
  {
    code: 'research.operating_surplus_margin_pct',
    name: 'Operating Surplus / (Deficit) Margin',
    category: 'financial_performance',
    origin: IndicatorOrigin.m360,
    sourceCitation:
      'National Treasury Municipal Finance Data API (municipaldata.treasury.gov.za), cube incexp_v2 (return_form_structure = line_item; revenue 0300..2899 less expenditure 3000..4399), verified 2026-12-13.',
    unit: '%',
    direction: IndicatorDirection.higher_is_better,
    methodology:
      '(Operating Revenue line items 0300..2899 minus Operating Expenditure line items 3000..4399) divided by Operating Revenue × 100. Excludes subtotal and heading rows.',
    formulaSpec: {
      cube: 'incexp_v2',
      returnFormStructure: 'line_item',
      revenueRange: ['0300', '2899'],
      expenditureRange: ['3000', '4399'],
      multiplier: 100,
    },
    valueBasisPrecedence: ['AUDA', 'RAUD', 'PAUD', 'ACT'],
    isVerifiedRegulatory: false,
  },
];

const INDICATOR_EFFECTIVE_FROM = new Date('2019-07-01T00:00:00Z');

/** Idempotent seeder for `reference.data_source`, `reference.mfa_amount_type`, and versioned M360 Research indicators. */
export async function seedResearchReferenceCatalogues(db: PlatformClient): Promise<{
  dataSources: number;
  financialPeriods: number;
  demographics: number;
  amountTypes: number;
  indicators: number;
}> {
  const dataSources = await seedPublicDataSources(db);
  const financialPeriods = await seedFinancialPeriods(db);
  const demographics = await seedMetroDemographics(db);
  for (const at of MFA_AMOUNT_TYPES) {
    await db.mfaAmountType.upsert({
      where: { code: at.code },
      create: at,
      update: { label: at.label, isBudget: at.isBudget, isActual: at.isActual },
    });
  }

  for (const spec of RESEARCH_INDICATOR_SEEDS) {
    const def = await db.indicatorDefinition.upsert({
      where: { code: spec.code },
      create: {
        code: spec.code,
        name: spec.name,
        category: spec.category,
        origin: spec.origin,
        sourceCitation: spec.sourceCitation,
        unit: spec.unit,
        direction: spec.direction,
      },
      update: {
        name: spec.name,
        category: spec.category,
        origin: spec.origin,
        sourceCitation: spec.sourceCitation,
        unit: spec.unit,
        direction: spec.direction,
      },
    });

    const bodySha256 = createHash('sha256')
      .update(
        canonicalJson({
          code: spec.code,
          methodology: spec.methodology,
          formulaSpec: spec.formulaSpec,
          valueBasisPrecedence: spec.valueBasisPrecedence,
          isVerifiedRegulatory: spec.isVerifiedRegulatory,
        }),
      )
      .digest('hex');

    await db.indicatorVersion.upsert({
      where: { indicatorDefinitionId_version: { indicatorDefinitionId: def.id, version: 1 } },
      create: {
        indicatorDefinitionId: def.id,
        version: 1,
        schemaVersion: MfaSchemaVersion.v2,
        methodology: spec.methodology,
        formulaSpec: spec.formulaSpec as Prisma.InputJsonValue,
        valueBasisPrecedence: [...spec.valueBasisPrecedence] as Prisma.InputJsonValue,
        isVerifiedRegulatory: spec.isVerifiedRegulatory,
        effectiveFrom: INDICATOR_EFFECTIVE_FROM,
        bodySha256,
      },
      update: {
        methodology: spec.methodology,
        formulaSpec: spec.formulaSpec as Prisma.InputJsonValue,
        valueBasisPrecedence: [...spec.valueBasisPrecedence] as Prisma.InputJsonValue,
        isVerifiedRegulatory: spec.isVerifiedRegulatory,
        bodySha256,
      },
    });
  }

  return {
    dataSources,
    financialPeriods,
    demographics,
    amountTypes: MFA_AMOUNT_TYPES.length,
    indicators: RESEARCH_INDICATOR_SEEDS.length,
  };
}
