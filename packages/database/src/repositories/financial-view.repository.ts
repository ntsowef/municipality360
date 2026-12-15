import Decimal from 'decimal.js';

import type { PlatformClient } from '../client.js';
import { Prisma } from '../generated/prisma/client.js';

export interface AnnualFinancialSummary {
  demarcationCode: string;
  financialYearEnd: number;
  periodLabel: string;
  actualBasis: string | null;
  budgetBasis: string | null;
  operatingRevenueActual: string | null;
  operatingRevenueBudget: string | null;
  operatingExpenditureActual: string | null;
  operatingExpenditureBudget: string | null;
  operatingSurplusDeficit: string | null;
  capitalAcquisitionActual: string | null;
  capitalAcquisitionBudget: string | null;
  repairsMaintenanceActual: string | null;
  cashAndEquivalents: string | null;
  ppeAndInvestmentProperty: string | null;
  cashflowOperatingNet: string | null;
  cashflowYearEndBalance: string | null;
  agedDebtorsTotal: string | null;
  agedDebtorsSelectedPeriod: number | null;
  agedCreditorsTotal: string | null;
  agedCreditorsSelectedPeriod: number | null;
  grantsTransferred: string | null;
  grantsActualSpend: string | null;
  uifwTotal: string | null;
  isProvisional: boolean;
}

export interface NationalMetroOverviewRow {
  demarcationCode: string;
  municipalityName: string;
  provinceCode: string;
  actualBasis: string | null;
  operatingRevenue: string | null;
  operatingExpenditure: string | null;
  operatingSurplusDeficit: string | null;
  capitalAcquisitionTotal: string | null;
  repairsMaintenance: string | null;
  uifwTotal: string | null;
  agedDebtorsTotal: string | null;
  agedCreditorsTotal: string | null;
  auditOpinionCode: string | null;
  auditOpinionLabel: string | null;
}

export interface AuditOpinionBucket {
  opinionCode: string;
  opinionLabel: string;
  count: number;
}

export interface NationalResearchOverview {
  financialYearEnd: number;
  periodLabel: string;
  totalMunicipalitiesCatalogued: number;
  activeMetrosCount: number;
  metrosWithFinancialData: number;
  aggregateOperatingRevenue: string | null;
  aggregateOperatingExpenditure: string | null;
  aggregateCapitalAcquisition: string | null;
  aggregateRepairsMaintenance: string | null;
  aggregateUifwTotal: string | null;
  aggregateAgedDebtors: string | null;
  auditOpinionDistribution: AuditOpinionBucket[];
  metros: NationalMetroOverviewRow[];
}

export interface RevenueExpenditureItemRow {
  itemCode: string;
  itemLabel: string;
  isNonCashOpex: boolean;
  actualAmount: string | null;
  budgetAmount: string | null;
  varianceAmount: string | null;
  variancePct: string | null;
  shareOfActualPct: string | null;
}

export interface RevenueExpenditureAnalysisReport {
  demarcationCode: string;
  financialYearEnd: number;
  flowClass: 'revenue' | 'expenditure';
  actualBasis: string | null;
  budgetBasis: string | null;
  totalActual: string | null;
  totalBudget: string | null;
  nonCashOpexTotal: string | null;
  rows: RevenueExpenditureItemRow[];
}

export interface CapitalTypeMixRow {
  capitalTypeCode: string;
  actualAmount: string | null;
  budgetAmount: string | null;
  shareOfActualPct: string | null;
}

export interface CapitalFunctionRow {
  functionCode: string;
  functionLabel: string;
  newAmount: string | null;
  renewalAmount: string | null;
  upgradingAmount: string | null;
  totalAmount: string;
}

export interface RepairsMaintenanceItemRow {
  itemCode: string;
  itemLabel: string;
  actualAmount: string | null;
  budgetAmount: string | null;
  shareOfActualPct: string | null;
}

export interface InfrastructureIntelligenceReport {
  demarcationCode: string;
  financialYearEnd: number;
  actualBasis: string | null;
  budgetBasis: string | null;
  capitalTotalActual: string | null;
  capitalTotalBudget: string | null;
  renewalAndUpgradingSharePct: string | null;
  repairsMaintenanceTotal: string | null;
  ppeAndInvestmentProperty: string | null;
  repairsMaintenancePctPpe: string | null;
  capitalMix: CapitalTypeMixRow[];
  topCapitalFunctions: CapitalFunctionRow[];
  repairsMaintenanceItems: RepairsMaintenanceItemRow[];
}

const ACTUAL_PRECEDENCE = ['AUDA', 'RAUD', 'PAUD', 'ACT'] as const;
const BUDGET_PRECEDENCE = ['ADJB', 'ORGB', 'TABB'] as const;

function pickBasis(available: readonly string[], precedence: readonly string[]): string | null {
  for (const p of precedence) {
    if (available.includes(p)) return p;
  }
  return null;
}

function fmtExact(val: string | null | undefined): string | null {
  if (val === null || val === undefined || val === '') return null;
  return new Decimal(val).toFixed(2);
}

/**
 * Queries the Sprint 2 cube-specific Silver analytical views (`reference_views.*`) using
 * strictly parameterised `Prisma.sql` tagged templates (never `$queryRawUnsafe`, ADR-0016).
 * Preserves SQL `NULL` whenever a metric has no reported data — never treats missing values as zero.
 */
export class FinancialViewRepository {
  constructor(private readonly db: PlatformClient) {}

  async getAnnualFinancialSummary(
    demarcationCode: string,
    financialYearEnd: number,
  ): Promise<AnnualFinancialSummary> {
    const code = demarcationCode.trim().toUpperCase();
    const fpRow = await this.db.financialPeriod.findUnique({
      where: {
        financialYearEnd_periodLength_financialPeriod: {
          financialYearEnd,
          periodLength: 'year',
          financialPeriod: financialYearEnd,
        },
      },
    });
    const periodLabel =
      fpRow?.periodLabel ?? `FY${financialYearEnd - 1}/${String(financialYearEnd).slice(-2)} Annual`;

    // Discover available amount types on v_incexp_annual_line_items
    const ieBasesRows = await this.db.$queryRaw<{ amount_type: string }[]>(Prisma.sql`
      SELECT DISTINCT amount_type
      FROM "reference_views"."v_incexp_annual_line_items"
      WHERE demarcation_code = ${code} AND financial_year_end = ${financialYearEnd}
    `);
    const ieBases = ieBasesRows.map((r) => r.amount_type);
    const actualBasis = pickBasis(ieBases, ACTUAL_PRECEDENCE);
    const budgetBasis = pickBasis(ieBases, BUDGET_PRECEDENCE);

    const [
      ieActual,
      ieBudget,
      capActual,
      capBudget,
      rmActual,
      fpPos,
      cfRow,
      adRow,
      acRow,
      grantsRow,
      uifwRow,
    ] = await Promise.all([
      actualBasis
        ? this.db.$queryRaw<{ rev: string | null; exp: string | null }[]>(Prisma.sql`
              SELECT
                SUM(CASE WHEN flow_class = 'revenue' THEN value END)::text AS rev,
                SUM(CASE WHEN flow_class = 'expenditure' THEN value END)::text AS exp
              FROM "reference_views"."v_incexp_annual_line_items"
              WHERE demarcation_code = ${code}
                AND financial_year_end = ${financialYearEnd}
                AND amount_type = ${actualBasis}
            `)
        : Promise.resolve([]),
      budgetBasis
        ? this.db.$queryRaw<{ rev: string | null; exp: string | null }[]>(Prisma.sql`
              SELECT
                SUM(CASE WHEN flow_class = 'revenue' THEN value END)::text AS rev,
                SUM(CASE WHEN flow_class = 'expenditure' THEN value END)::text AS exp
              FROM "reference_views"."v_incexp_annual_line_items"
              WHERE demarcation_code = ${code}
                AND financial_year_end = ${financialYearEnd}
                AND amount_type = ${budgetBasis}
            `)
        : Promise.resolve([]),
      actualBasis
        ? this.db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
              SELECT SUM(value)::text AS total
              FROM "reference_views"."v_capital_annual_acquisitions"
              WHERE demarcation_code = ${code}
                AND financial_year_end = ${financialYearEnd}
                AND amount_type = ${actualBasis}
            `)
        : Promise.resolve([]),
      budgetBasis
        ? this.db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
              SELECT SUM(value)::text AS total
              FROM "reference_views"."v_capital_annual_acquisitions"
              WHERE demarcation_code = ${code}
                AND financial_year_end = ${financialYearEnd}
                AND amount_type = ${budgetBasis}
            `)
        : Promise.resolve([]),
      actualBasis
        ? this.db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
              SELECT SUM(value)::text AS total
              FROM "reference_views"."v_repmaint_annual"
              WHERE demarcation_code = ${code}
                AND financial_year_end = ${financialYearEnd}
                AND amount_type = ${actualBasis}
            `)
        : Promise.resolve([]),
      actualBasis
        ? this.db.$queryRaw<{ cash: string | null; ppe: string | null }[]>(Prisma.sql`
              SELECT
                SUM(CASE WHEN item_code IN ('0120', '0125') THEN value END)::text AS cash,
                SUM(CASE WHEN item_code IN ('0220', '0230') THEN value END)::text AS ppe
              FROM "reference_views"."v_financial_position_annual"
              WHERE demarcation_code = ${code}
                AND financial_year_end = ${financialYearEnd}
                AND amount_type = ${actualBasis}
            `)
        : Promise.resolve([]),
      actualBasis
        ? this.db.$queryRaw<
            { net_ops_sub: string | null; net_ops_lines: string | null; year_end: string | null }[]
          >(
            Prisma.sql`
                SELECT
                  SUM(CASE WHEN item_code = '0230' THEN value END)::text AS net_ops_sub,
                  SUM(CASE WHEN item_code IN ('0120','0130','0140','0150','0160','0170','0180','0200','0210','0220') THEN value END)::text AS net_ops_lines,
                  SUM(CASE WHEN item_code = '0430' THEN value END)::text AS year_end
                FROM "reference_views"."v_cashflow_annual"
                WHERE demarcation_code = ${code}
                  AND financial_year_end = ${financialYearEnd}
                  AND amount_type = ${actualBasis}
              `,
          )
        : Promise.resolve([]),
      this.db.$queryRaw<{ period: number; total: string | null }[]>(Prisma.sql`
          WITH latest AS (
            SELECT MAX(financial_period) AS p
            FROM "reference_views"."v_aged_debtors_monthly"
            WHERE demarcation_code = ${code}
              AND financial_year_end = ${financialYearEnd}
              AND amount_type = 'ACT'
              AND grouping = 'income_source'
          )
          SELECT l.p AS period, SUM(v.value)::text AS total
          FROM latest l
          JOIN "reference_views"."v_aged_debtors_monthly" v
            ON v.financial_period = l.p
          WHERE v.demarcation_code = ${code}
            AND v.financial_year_end = ${financialYearEnd}
            AND v.amount_type = 'ACT'
            AND v.grouping = 'income_source'
            AND v.measure = 'total_amount'
          GROUP BY l.p
        `),
      this.db.$queryRaw<{ period: number; total: string | null }[]>(Prisma.sql`
          WITH latest AS (
            SELECT MAX(financial_period) AS p
            FROM "reference_views"."v_aged_creditors_monthly"
            WHERE demarcation_code = ${code}
              AND financial_year_end = ${financialYearEnd}
              AND amount_type = 'ACT'
          )
          SELECT l.p AS period, SUM(v.value)::text AS total
          FROM latest l
          JOIN "reference_views"."v_aged_creditors_monthly" v
            ON v.financial_period = l.p
          WHERE v.demarcation_code = ${code}
            AND v.financial_year_end = ${financialYearEnd}
            AND v.amount_type = 'ACT'
            AND v.measure = 'total_amount'
          GROUP BY l.p
        `),
      this.db.$queryRaw<{ trfr: string | null; act: string | null }[]>(Prisma.sql`
          SELECT
            SUM(CASE WHEN amount_type = 'TRFR' THEN value END)::text AS trfr,
            SUM(CASE WHEN amount_type = 'ACT' THEN value END)::text AS act
          FROM "reference_views"."v_grants_annual"
          WHERE demarcation_code = ${code} AND financial_year_end = ${financialYearEnd}
        `),
      this.db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
          SELECT SUM(value)::text AS total
          FROM "reference_views"."v_uifw_annual"
          WHERE demarcation_code = ${code}
            AND financial_year_end = ${financialYearEnd}
            AND item_code IN ('unauthorised', 'irregular', 'fruitless')
        `),
    ]);

    const revAct = fmtExact(ieActual[0]?.rev);
    const expAct = fmtExact(ieActual[0]?.exp);
    const surplus =
      revAct !== null && expAct !== null ? new Decimal(revAct).minus(new Decimal(expAct)).toFixed(2) : null;

    return {
      demarcationCode: code,
      financialYearEnd,
      periodLabel,
      actualBasis,
      budgetBasis,
      operatingRevenueActual: revAct,
      operatingRevenueBudget: fmtExact(ieBudget[0]?.rev),
      operatingExpenditureActual: expAct,
      operatingExpenditureBudget: fmtExact(ieBudget[0]?.exp),
      operatingSurplusDeficit: surplus,
      capitalAcquisitionActual: fmtExact(capActual[0]?.total),
      capitalAcquisitionBudget: fmtExact(capBudget[0]?.total),
      repairsMaintenanceActual: fmtExact(rmActual[0]?.total),
      cashAndEquivalents: fmtExact(fpPos[0]?.cash),
      ppeAndInvestmentProperty: fmtExact(fpPos[0]?.ppe),
      cashflowOperatingNet: fmtExact(cfRow[0]?.net_ops_sub ?? cfRow[0]?.net_ops_lines),
      cashflowYearEndBalance: fmtExact(cfRow[0]?.year_end),
      agedDebtorsTotal: fmtExact(adRow[0]?.total),
      agedDebtorsSelectedPeriod: adRow[0]?.period ?? null,
      agedCreditorsTotal: fmtExact(acRow[0]?.total),
      agedCreditorsSelectedPeriod: acRow[0]?.period ?? null,
      grantsTransferred: fmtExact(grantsRow[0]?.trfr),
      grantsActualSpend: fmtExact(grantsRow[0]?.act),
      uifwTotal: fmtExact(uifwRow[0]?.total),
      isProvisional: actualBasis !== null && actualBasis !== 'AUDA' && actualBasis !== 'RAUD',
    };
  }

  /**
   * Refreshes all 4 Gold materialized views in `reference_views` via the narrow SECURITY DEFINER
   * procedure owned by `m360_migrator` (keeps `m360_app` strictly unprivileged).
   */
  async refreshGoldViews(concurrently = true): Promise<void> {
    await this.db.$executeRaw`SELECT "reference_views"."refresh_gold_materialized_views"(${concurrently})`;
  }

  async getNationalResearchOverview(financialYearEnd: number): Promise<NationalResearchOverview> {
    const [fpRow, totalMunis, metros, profileRows, debtRows, opinions] = await Promise.all([
      this.db.financialPeriod.findUnique({
        where: {
          financialYearEnd_periodLength_financialPeriod: {
            financialYearEnd,
            periodLength: 'year',
            financialPeriod: financialYearEnd,
          },
        },
      }),
      this.db.municipality.count({ where: { isDisestablished: false } }),
      this.db.municipality.findMany({
        where: { category: 'A', isDisestablished: false },
        orderBy: { demarcationCode: 'asc' },
      }),
      this.db.$queryRaw<
        {
          demarcation_code: string;
          amount_type: string;
          operating_revenue: string | null;
          operating_expenditure: string | null;
          operating_surplus_deficit: string | null;
          capital_acquisition_total: string | null;
          repairs_maintenance: string | null;
          uifw_total: string | null;
        }[]
      >(Prisma.sql`
        SELECT
          demarcation_code,
          amount_type,
          operating_revenue::text,
          operating_expenditure::text,
          operating_surplus_deficit::text,
          capital_acquisition_total::text,
          repairs_maintenance::text,
          uifw_total::text
        FROM "reference_views"."mv_gold_annual_financial_profile"
        WHERE financial_year_end = ${financialYearEnd}
          AND amount_type IN ('AUDA', 'RAUD', 'PAUD', 'ACT')
      `),
      this.db.$queryRaw<
        {
          demarcation_code: string;
          aged_debtors_total: string | null;
          aged_creditors_total: string | null;
        }[]
      >(Prisma.sql`
        SELECT
          demarcation_code,
          aged_debtors_total::text,
          aged_creditors_total::text
        FROM "reference_views"."mv_gold_debt_ageing_latest"
        WHERE financial_year_end = ${financialYearEnd}
      `),
      this.db.mfaAuditOpinion.findMany({
        where: { financialYearEnd },
      }),
    ]);

    const periodLabel =
      fpRow?.periodLabel ?? `FY${financialYearEnd - 1}/${String(financialYearEnd).slice(-2)} Annual`;

    const profileByMuni = new Map<string, typeof profileRows>();
    for (const r of profileRows) {
      const list = profileByMuni.get(r.demarcation_code) ?? [];
      list.push(r);
      profileByMuni.set(r.demarcation_code, list);
    }
    const debtByMuni = new Map(debtRows.map((d) => [d.demarcation_code, d]));
    const opinionByMuni = new Map(opinions.map((o) => [o.demarcationCode, o]));

    const sumNullable = (vals: (string | null)[]): string | null => {
      const present = vals.filter((v): v is string => v !== null);
      if (present.length === 0) return null;
      return present.reduce((acc, v) => acc.plus(new Decimal(v)), new Decimal(0)).toFixed(2);
    };

    const metroRows: NationalMetroOverviewRow[] = metros.map((m) => {
      const candidates = profileByMuni.get(m.demarcationCode) ?? [];
      const basis = pickBasis(
        candidates.map((c) => c.amount_type),
        ACTUAL_PRECEDENCE,
      );
      const chosen = basis ? candidates.find((c) => c.amount_type === basis) : undefined;
      const uifwRow = candidates.find((c) => c.uifw_total !== null);
      const debt = debtByMuni.get(m.demarcationCode);
      const op = opinionByMuni.get(m.demarcationCode);

      return {
        demarcationCode: m.demarcationCode,
        municipalityName: m.name,
        provinceCode: m.provinceCode,
        actualBasis: basis,
        operatingRevenue: fmtExact(chosen?.operating_revenue),
        operatingExpenditure: fmtExact(chosen?.operating_expenditure),
        operatingSurplusDeficit: fmtExact(chosen?.operating_surplus_deficit),
        capitalAcquisitionTotal: fmtExact(chosen?.capital_acquisition_total),
        repairsMaintenance: fmtExact(chosen?.repairs_maintenance),
        uifwTotal: fmtExact(chosen?.uifw_total ?? uifwRow?.uifw_total),
        agedDebtorsTotal: fmtExact(debt?.aged_debtors_total),
        agedCreditorsTotal: fmtExact(debt?.aged_creditors_total),
        auditOpinionCode: op?.opinionCode ?? null,
        auditOpinionLabel: op?.opinionLabel ?? null,
      };
    });

    const opCounts = new Map<string, { label: string; count: number }>();
    for (const m of metroRows) {
      if (!m.auditOpinionCode) continue;
      const cur = opCounts.get(m.auditOpinionCode) ?? {
        label: m.auditOpinionLabel ?? m.auditOpinionCode,
        count: 0,
      };
      cur.count += 1;
      opCounts.set(m.auditOpinionCode, cur);
    }

    return {
      financialYearEnd,
      periodLabel,
      totalMunicipalitiesCatalogued: totalMunis,
      activeMetrosCount: metros.length,
      metrosWithFinancialData: metroRows.filter((m) => m.actualBasis !== null).length,
      aggregateOperatingRevenue: sumNullable(metroRows.map((m) => m.operatingRevenue)),
      aggregateOperatingExpenditure: sumNullable(metroRows.map((m) => m.operatingExpenditure)),
      aggregateCapitalAcquisition: sumNullable(metroRows.map((m) => m.capitalAcquisitionTotal)),
      aggregateRepairsMaintenance: sumNullable(metroRows.map((m) => m.repairsMaintenance)),
      aggregateUifwTotal: sumNullable(metroRows.map((m) => m.uifwTotal)),
      aggregateAgedDebtors: sumNullable(metroRows.map((m) => m.agedDebtorsTotal)),
      auditOpinionDistribution: [...opCounts.entries()].map(([opinionCode, v]) => ({
        opinionCode,
        opinionLabel: v.label,
        count: v.count,
      })),
      metros: metroRows,
    };
  }

  async getRevenueExpenditureAnalysis(options: {
    demarcationCode: string;
    financialYearEnd: number;
    flowClass: 'revenue' | 'expenditure';
    actualAmountType?: string | null;
    budgetAmountType?: string | null;
  }): Promise<RevenueExpenditureAnalysisReport> {
    const code = options.demarcationCode.trim().toUpperCase();
    const availableRows = await this.db.$queryRaw<{ amount_type: string }[]>(Prisma.sql`
      SELECT DISTINCT amount_type
      FROM "reference_views"."mv_gold_revenue_expenditure_breakdown"
      WHERE demarcation_code = ${code}
        AND financial_year_end = ${options.financialYearEnd}
        AND flow_class = ${options.flowClass}
    `);
    const available = availableRows.map((r) => r.amount_type);
    const actualBasis = options.actualAmountType
      ? options.actualAmountType.toUpperCase()
      : pickBasis(available, ACTUAL_PRECEDENCE);
    const budgetBasis = options.budgetAmountType
      ? options.budgetAmountType.toUpperCase()
      : pickBasis(available, BUDGET_PRECEDENCE);

    const basesToQuery = [...new Set([actualBasis, budgetBasis].filter((b): b is string => b !== null))];
    const rawRows =
      basesToQuery.length > 0
        ? await this.db.$queryRaw<
            {
              amount_type: string;
              item_code: string;
              item_label: string;
              is_non_cash_opex: boolean;
              total_amount: string | null;
            }[]
          >(Prisma.sql`
            SELECT amount_type, item_code, item_label, is_non_cash_opex, total_amount::text
            FROM "reference_views"."mv_gold_revenue_expenditure_breakdown"
            WHERE demarcation_code = ${code}
              AND financial_year_end = ${options.financialYearEnd}
              AND flow_class = ${options.flowClass}
              AND amount_type IN (${Prisma.join(basesToQuery)})
            ORDER BY item_code ASC
          `)
        : [];

    const byItem = new Map<
      string,
      { label: string; isNonCash: boolean; actual: Decimal | null; budget: Decimal | null }
    >();
    for (const r of rawRows) {
      const entry = byItem.get(r.item_code) ?? {
        label: r.item_label,
        isNonCash: r.is_non_cash_opex,
        actual: null,
        budget: null,
      };
      if (r.is_non_cash_opex) entry.isNonCash = true;
      if (r.amount_type === actualBasis && r.total_amount !== null) {
        entry.actual = new Decimal(r.total_amount);
      }
      if (r.amount_type === budgetBasis && r.total_amount !== null) {
        entry.budget = new Decimal(r.total_amount);
      }
      byItem.set(r.item_code, entry);
    }

    const actualVals = [...byItem.values()].map((v) => v.actual).filter((d): d is Decimal => d !== null);
    const budgetVals = [...byItem.values()].map((v) => v.budget).filter((d): d is Decimal => d !== null);
    const nonCashVals = [...byItem.values()]
      .filter((v) => v.isNonCash && v.actual !== null)
      .map((v) => v.actual as Decimal);

    const totalActualDec =
      actualVals.length > 0 ? actualVals.reduce((a, b) => a.plus(b), new Decimal(0)) : null;
    const totalBudgetDec =
      budgetVals.length > 0 ? budgetVals.reduce((a, b) => a.plus(b), new Decimal(0)) : null;
    const nonCashDec =
      nonCashVals.length > 0 ? nonCashVals.reduce((a, b) => a.plus(b), new Decimal(0)) : null;

    const rows: RevenueExpenditureItemRow[] = [...byItem.entries()]
      .map(([itemCode, v]) => {
        const variance = v.actual !== null && v.budget !== null ? v.actual.minus(v.budget) : null;
        const variancePct =
          variance !== null && v.budget !== null && !v.budget.isZero()
            ? variance.div(v.budget).mul(100).toFixed(2)
            : null;
        const sharePct =
          v.actual !== null && totalActualDec !== null && !totalActualDec.isZero()
            ? v.actual.div(totalActualDec).mul(100).toFixed(2)
            : null;
        return {
          itemCode,
          itemLabel: v.label,
          isNonCashOpex: v.isNonCash,
          actualAmount: v.actual ? v.actual.toFixed(2) : null,
          budgetAmount: v.budget ? v.budget.toFixed(2) : null,
          varianceAmount: variance ? variance.toFixed(2) : null,
          variancePct,
          shareOfActualPct: sharePct,
        };
      })
      .sort(
        (a, b) =>
          Number(b.actualAmount ?? b.budgetAmount ?? 0) - Number(a.actualAmount ?? a.budgetAmount ?? 0),
      );

    return {
      demarcationCode: code,
      financialYearEnd: options.financialYearEnd,
      flowClass: options.flowClass,
      actualBasis,
      budgetBasis,
      totalActual: totalActualDec ? totalActualDec.toFixed(2) : null,
      totalBudget: totalBudgetDec ? totalBudgetDec.toFixed(2) : null,
      nonCashOpexTotal: options.flowClass === 'expenditure' && nonCashDec ? nonCashDec.toFixed(2) : null,
      rows,
    };
  }

  async getInfrastructureIntelligence(options: {
    demarcationCode: string;
    financialYearEnd: number;
    actualAmountType?: string | null;
    budgetAmountType?: string | null;
  }): Promise<InfrastructureIntelligenceReport> {
    const code = options.demarcationCode.trim().toUpperCase();
    const availableRows = await this.db.$queryRaw<{ amount_type: string }[]>(Prisma.sql`
      SELECT DISTINCT amount_type
      FROM "reference_views"."mv_gold_annual_financial_profile"
      WHERE demarcation_code = ${code} AND financial_year_end = ${options.financialYearEnd}
    `);
    const available = availableRows.map((r) => r.amount_type);
    const actualBasis = options.actualAmountType
      ? options.actualAmountType.toUpperCase()
      : pickBasis(available, ACTUAL_PRECEDENCE);
    const budgetBasis = options.budgetAmountType
      ? options.budgetAmountType.toUpperCase()
      : pickBasis(available, BUDGET_PRECEDENCE);

    const bases = [...new Set([actualBasis, budgetBasis].filter((b): b is string => b !== null))];

    const [profileRows, capRows, rmRows] = await Promise.all([
      bases.length > 0
        ? this.db.$queryRaw<
            {
              amount_type: string;
              capital_acquisition_total: string | null;
              capital_new: string | null;
              capital_renewal: string | null;
              capital_upgrading: string | null;
              repairs_maintenance: string | null;
              ppe_and_investment_property: string | null;
            }[]
          >(Prisma.sql`
            SELECT
              amount_type,
              capital_acquisition_total::text,
              capital_new::text,
              capital_renewal::text,
              capital_upgrading::text,
              repairs_maintenance::text,
              ppe_and_investment_property::text
            FROM "reference_views"."mv_gold_annual_financial_profile"
            WHERE demarcation_code = ${code}
              AND financial_year_end = ${options.financialYearEnd}
              AND amount_type IN (${Prisma.join(bases)})
          `)
        : Promise.resolve([]),
      actualBasis
        ? this.db.$queryRaw<
            {
              capital_type_code: string;
              function_code: string;
              function_label: string;
              total_amount: string | null;
            }[]
          >(Prisma.sql`
            SELECT capital_type_code, function_code, function_label, total_amount::text
            FROM "reference_views"."mv_gold_capital_infrastructure"
            WHERE demarcation_code = ${code}
              AND financial_year_end = ${options.financialYearEnd}
              AND amount_type = ${actualBasis}
          `)
        : Promise.resolve([]),
      bases.length > 0
        ? this.db.$queryRaw<
            {
              amount_type: string;
              item_code: string;
              item_label: string;
              total_amount: string | null;
            }[]
          >(Prisma.sql`
            SELECT amount_type, item_code, MAX(item_label) AS item_label, SUM(value)::text AS total_amount
            FROM "reference_views"."v_repmaint_annual"
            WHERE demarcation_code = ${code}
              AND financial_year_end = ${options.financialYearEnd}
              AND amount_type IN (${Prisma.join(bases)})
            GROUP BY amount_type, item_code
            ORDER BY item_code ASC
          `)
        : Promise.resolve([]),
    ]);

    const actProf = actualBasis ? profileRows.find((r) => r.amount_type === actualBasis) : undefined;
    const budProf = budgetBasis ? profileRows.find((r) => r.amount_type === budgetBasis) : undefined;

    const capTotalAct = actProf?.capital_acquisition_total
      ? new Decimal(actProf.capital_acquisition_total)
      : null;
    const capNewAct = actProf?.capital_new ? new Decimal(actProf.capital_new) : null;
    const capRenAct = actProf?.capital_renewal ? new Decimal(actProf.capital_renewal) : null;
    const capUpgAct = actProf?.capital_upgrading ? new Decimal(actProf.capital_upgrading) : null;

    const renUpgSum =
      capRenAct !== null || capUpgAct !== null
        ? (capRenAct ?? new Decimal(0)).plus(capUpgAct ?? new Decimal(0))
        : null;
    const renewalAndUpgradingSharePct =
      renUpgSum !== null && capTotalAct !== null && !capTotalAct.isZero()
        ? renUpgSum.div(capTotalAct).mul(100).toFixed(2)
        : null;

    const rmTotalDec = actProf?.repairs_maintenance ? new Decimal(actProf.repairs_maintenance) : null;
    const ppeDec = actProf?.ppe_and_investment_property
      ? new Decimal(actProf.ppe_and_investment_property)
      : null;
    const rmPctPpe =
      rmTotalDec !== null && ppeDec !== null && !ppeDec.isZero()
        ? rmTotalDec.div(ppeDec).mul(100).toFixed(2)
        : null;

    const shareOf = (val: Decimal | null, denom: Decimal | null): string | null =>
      val !== null && denom !== null && !denom.isZero() ? val.div(denom).mul(100).toFixed(2) : null;

    const capitalMix: CapitalTypeMixRow[] = [
      {
        capitalTypeCode: 'NEW',
        actualAmount: capNewAct ? capNewAct.toFixed(2) : null,
        budgetAmount: fmtExact(budProf?.capital_new),
        shareOfActualPct: shareOf(capNewAct, capTotalAct),
      },
      {
        capitalTypeCode: 'RENEWAL',
        actualAmount: capRenAct ? capRenAct.toFixed(2) : null,
        budgetAmount: fmtExact(budProf?.capital_renewal),
        shareOfActualPct: shareOf(capRenAct, capTotalAct),
      },
      {
        capitalTypeCode: 'UPGRADING',
        actualAmount: capUpgAct ? capUpgAct.toFixed(2) : null,
        budgetAmount: fmtExact(budProf?.capital_upgrading),
        shareOfActualPct: shareOf(capUpgAct, capTotalAct),
      },
    ];

    const fnMap = new Map<
      string,
      { label: string; newAmt: Decimal | null; renAmt: Decimal | null; upgAmt: Decimal | null }
    >();
    for (const r of capRows) {
      if (r.total_amount === null) continue;
      const cur = fnMap.get(r.function_code) ?? {
        label: r.function_label,
        newAmt: null,
        renAmt: null,
        upgAmt: null,
      };
      const d = new Decimal(r.total_amount);
      if (r.capital_type_code === 'NEW') cur.newAmt = (cur.newAmt ?? new Decimal(0)).plus(d);
      if (r.capital_type_code === 'RENEWAL') cur.renAmt = (cur.renAmt ?? new Decimal(0)).plus(d);
      if (r.capital_type_code === 'UPGRADING') cur.upgAmt = (cur.upgAmt ?? new Decimal(0)).plus(d);
      fnMap.set(r.function_code, cur);
    }

    const topCapitalFunctions: CapitalFunctionRow[] = [...fnMap.entries()]
      .map(([functionCode, v]) => {
        const total = (v.newAmt ?? new Decimal(0))
          .plus(v.renAmt ?? new Decimal(0))
          .plus(v.upgAmt ?? new Decimal(0));
        return {
          functionCode,
          functionLabel: v.label,
          newAmount: v.newAmt ? v.newAmt.toFixed(2) : null,
          renewalAmount: v.renAmt ? v.renAmt.toFixed(2) : null,
          upgradingAmount: v.upgAmt ? v.upgAmt.toFixed(2) : null,
          totalAmount: total.toFixed(2),
        };
      })
      .sort((a, b) => Number(b.totalAmount) - Number(a.totalAmount))
      .slice(0, 15);

    const rmMap = new Map<string, { label: string; actual: Decimal | null; budget: Decimal | null }>();
    for (const r of rmRows) {
      const cur = rmMap.get(r.item_code) ?? { label: r.item_label, actual: null, budget: null };
      if (r.amount_type === actualBasis && r.total_amount !== null) cur.actual = new Decimal(r.total_amount);
      if (r.amount_type === budgetBasis && r.total_amount !== null) cur.budget = new Decimal(r.total_amount);
      rmMap.set(r.item_code, cur);
    }

    const repairsMaintenanceItems: RepairsMaintenanceItemRow[] = [...rmMap.entries()].map(
      ([itemCode, v]) => ({
        itemCode,
        itemLabel: v.label,
        actualAmount: v.actual ? v.actual.toFixed(2) : null,
        budgetAmount: v.budget ? v.budget.toFixed(2) : null,
        shareOfActualPct: shareOf(v.actual, rmTotalDec),
      }),
    );

    return {
      demarcationCode: code,
      financialYearEnd: options.financialYearEnd,
      actualBasis,
      budgetBasis,
      capitalTotalActual: capTotalAct ? capTotalAct.toFixed(2) : null,
      capitalTotalBudget: fmtExact(budProf?.capital_acquisition_total),
      renewalAndUpgradingSharePct,
      repairsMaintenanceTotal: rmTotalDec ? rmTotalDec.toFixed(2) : null,
      ppeAndInvestmentProperty: ppeDec ? ppeDec.toFixed(2) : null,
      repairsMaintenancePctPpe: rmPctPpe,
      capitalMix,
      topCapitalFunctions,
      repairsMaintenanceItems,
    };
  }
}
