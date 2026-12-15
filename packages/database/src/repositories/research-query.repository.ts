import type { PlatformClient } from '../client.js';
import {
  Prisma,
  type IndicatorDefinition,
  type IndicatorVersion,
  type MfaAuditOpinion,
  type MfaCube,
  type Municipality,
  type PublicDqResult,
  type PublicIngestBatch,
  type ResearchIndicatorValue,
} from '../generated/prisma/client.js';
import type { MunicipalCategory } from '../generated/prisma/enums.js';

export const RESEARCH_PEER_GROUPS = {
  A: { code: 'A', label: 'Metropolitan Municipalities (Category A)', miifCodes: ['A'] },
  B1: { code: 'B1', label: 'Secondary Cities (MIIF B1)', miifCodes: ['B1'] },
  B2: { code: 'B2', label: 'Large Towns (MIIF B2)', miifCodes: ['B2'] },
  B3: { code: 'B3', label: 'Small Towns (MIIF B3)', miifCodes: ['B3'] },
  B4: { code: 'B4', label: 'Mostly Rural Municipalities (MIIF B4)', miifCodes: ['B4'] },
  C1: { code: 'C1', label: 'Districts without Water Authority (MIIF C1)', miifCodes: ['C1'] },
  C2: { code: 'C2', label: 'Districts with Water Authority (MIIF C2)', miifCodes: ['C2'] },
} as const;
export type ResearchPeerGroupCode = keyof typeof RESEARCH_PEER_GROUPS;

export function peerGroupLabelFor(miifCategory: string | null, category: MunicipalCategory): string {
  const key = (miifCategory ?? category) as ResearchPeerGroupCode;
  if (key in RESEARCH_PEER_GROUPS) {
    return RESEARCH_PEER_GROUPS[key].label;
  }
  return `Category ${category}`;
}

export interface ListResearchMunicipalitiesOptions {
  category?: MunicipalCategory | null;
  miifCategory?: string | null;
  provinceCode?: string | null;
  search?: string | null;
  includeDisestablished?: boolean;
  first: number;
  afterDemarcationCode?: string | null;
}

export interface BudgetVsActualFunctionRow {
  functionCode: string;
  functionLabel: string;
  categoryLabel: string | null;
  revenueBudget: string;
  revenueActual: string;
  revenueVariancePct: string | null;
  expenditureBudget: string;
  expenditureActual: string;
  expenditureVariancePct: string | null;
}

export interface AgedAccountRow {
  itemCode: string;
  itemLabel: string;
  returnFormStructure: string;
  l30: string;
  l60: string;
  l90: string;
  l120: string;
  l150: string;
  l180: string;
  l1: string;
  g1: string;
  total: string;
  badDebt: string;
  impairment: string;
}

export interface ResearchTrendYearRow {
  financialYearEnd: number;
  valueBasis: string;
  repairsMaintenance: string | null;
  capitalSpend: string | null;
  capitalBudget: string | null;
  grantsTransferred: string | null;
  grantsActualSpend: string | null;
  uifwUnauthorised: string | null;
  uifwIrregular: string | null;
  uifwFruitless: string | null;
  uifwTotal: string | null;
  auditOpinionCode: string | null;
  auditOpinionLabel: string | null;
}

export type IndicatorDefinitionWithLatest = IndicatorDefinition & { versions: IndicatorVersion[] };
export type ResearchIndicatorValueWithDef = ResearchIndicatorValue & {
  indicatorVersion: IndicatorVersion & { definition: IndicatorDefinition };
};
export type MfaCubeWithLatest = MfaCube & {
  batches: PublicIngestBatch[];
};

/**
 * Read-only query repository for M360 Research against `m360_platform` (`reference.*`).
 * Enforces mandatory Municipal Finance API rules Q1 (line_item vs subtotal), Q2 (non-aggregatable dimensions),
 * Q6 (no unmapped v1/v2 joins), and anti-double-counting filters on capital_v2, aged_debtor_v2, and aged_creditor_v2.
 */
export class ResearchQueryRepository {
  constructor(private readonly db: PlatformClient) {}

  async listMunicipalities(
    options: ListResearchMunicipalitiesOptions,
  ): Promise<{ items: Municipality[]; hasNextPage: boolean }> {
    const take = options.first + 1;
    const where: Prisma.MunicipalityWhereInput = {
      ...(options.includeDisestablished ? {} : { isDisestablished: false }),
      ...(options.category ? { category: options.category } : {}),
      ...(options.miifCategory ? { miifCategory: options.miifCategory } : {}),
      ...(options.provinceCode ? { provinceCode: options.provinceCode.toUpperCase() } : {}),
      ...(options.search
        ? {
            OR: [
              { demarcationCode: { contains: options.search.trim(), mode: 'insensitive' } },
              { name: { contains: options.search.trim(), mode: 'insensitive' } },
              { provinceName: { contains: options.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(options.afterDemarcationCode ? { demarcationCode: { gt: options.afterDemarcationCode } } : {}),
    };

    const rows = await this.db.municipality.findMany({
      where,
      orderBy: { demarcationCode: 'asc' },
      take,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findMunicipalityByCode(demarcationCode: string): Promise<Municipality | null> {
    return this.db.municipality.findUnique({ where: { demarcationCode: demarcationCode.toUpperCase() } });
  }

  async listAvailableYears(demarcationCode?: string | null): Promise<number[]> {
    const rows = demarcationCode
      ? await this.db.$queryRaw<{ financial_year_end: number }[]>(Prisma.sql`
          SELECT DISTINCT financial_year_end
          FROM "reference"."mfa_fact"
          WHERE superseded_at IS NULL
            AND demarcation_code = ${demarcationCode.toUpperCase()}
            AND is_comparative_restatement = false
          ORDER BY financial_year_end DESC
        `)
      : await this.db.$queryRaw<{ financial_year_end: number }[]>(Prisma.sql`
          SELECT DISTINCT financial_year_end
          FROM "reference"."mfa_fact"
          WHERE superseded_at IS NULL
            AND is_comparative_restatement = false
          ORDER BY financial_year_end DESC
        `);
    return rows.map((r) => r.financial_year_end);
  }

  async listIndicatorDefinitions(options: {
    category?: string | null;
    first: number;
    afterCode?: string | null;
  }): Promise<{ items: IndicatorDefinitionWithLatest[]; hasNextPage: boolean }> {
    const take = options.first + 1;
    const rows = await this.db.indicatorDefinition.findMany({
      where: {
        ...(options.category ? { category: options.category } : {}),
        ...(options.afterCode ? { code: { gt: options.afterCode } } : {}),
      },
      include: {
        versions: { orderBy: { version: 'desc' }, take: 5 },
      },
      orderBy: { code: 'asc' },
      take,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async queryIndicatorValues(options: {
    demarcationCodes?: readonly string[];
    miifCategory?: string | null;
    financialYears?: readonly number[];
    indicatorCodes?: readonly string[];
    first: number;
    afterId?: bigint | null;
  }): Promise<{ items: ResearchIndicatorValueWithDef[]; hasNextPage: boolean }> {
    let targetCodes = options.demarcationCodes?.map((c) => c.toUpperCase());
    if (options.miifCategory && (!targetCodes || targetCodes.length === 0)) {
      const peers = await this.db.municipality.findMany({
        where: { miifCategory: options.miifCategory, isDisestablished: false },
        select: { demarcationCode: true },
      });
      targetCodes = peers.map((p) => p.demarcationCode);
    }

    const take = options.first + 1;
    const rows = await this.db.researchIndicatorValue.findMany({
      where: {
        ...(targetCodes && targetCodes.length > 0 ? { demarcationCode: { in: targetCodes } } : {}),
        ...(options.financialYears && options.financialYears.length > 0
          ? { financialYearEnd: { in: [...options.financialYears] } }
          : {}),
        ...(options.indicatorCodes && options.indicatorCodes.length > 0
          ? { indicatorVersion: { definition: { code: { in: [...options.indicatorCodes] } } } }
          : {}),
        ...(options.afterId !== null && options.afterId !== undefined ? { id: { gt: options.afterId } } : {}),
      },
      include: {
        indicatorVersion: { include: { definition: true } },
      },
      orderBy: { id: 'asc' },
      take,
    });

    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  /**
   * Budget vs Actual per mSCOA function for a municipality & financial year (`incexp_v2`).
   * Strictly filters `return_form_structure = 'line_item'` (Q1) and fixes single `amount_type` per column (Q2).
   */
  async queryBudgetVsActual(options: {
    demarcationCode: string;
    financialYearEnd: number;
    budgetAmountType: string;
    actualAmountType: string;
    first: number;
    afterFunctionCode?: string | null;
  }): Promise<{
    rows: BudgetVsActualFunctionRow[];
    hasNextPage: boolean;
    cube: MfaCube | null;
  }> {
    const code = options.demarcationCode.toUpperCase();
    const take = options.first + 1;
    const afterClause = options.afterFunctionCode
      ? Prisma.sql`AND f.function_code > ${options.afterFunctionCode}`
      : Prisma.empty;

    const raw = await this.db.$queryRaw<
      {
        function_code: string;
        function_label: string;
        category_label: string | null;
        rev_budget: string;
        rev_actual: string;
        exp_budget: string;
        exp_actual: string;
      }[]
    >(Prisma.sql`
      SELECT
        f.function_code,
        COALESCE(fn.label, f.function_code) AS function_label,
        fn.category_label,
        COALESCE(SUM(CASE WHEN f.amount_type = ${options.budgetAmountType} AND f.item_code >= '0300' AND f.item_code <= '2800' THEN f.value ELSE 0 END), 0)::text AS rev_budget,
        COALESCE(SUM(CASE WHEN f.amount_type = ${options.actualAmountType} AND f.item_code >= '0300' AND f.item_code <= '2800' THEN f.value ELSE 0 END), 0)::text AS rev_actual,
        COALESCE(SUM(CASE WHEN f.amount_type = ${options.budgetAmountType} AND f.item_code >= '3000' AND f.item_code <= '4300' THEN f.value ELSE 0 END), 0)::text AS exp_budget,
        COALESCE(SUM(CASE WHEN f.amount_type = ${options.actualAmountType} AND f.item_code >= '3000' AND f.item_code <= '4300' THEN f.value ELSE 0 END), 0)::text AS exp_actual
      FROM "reference"."mfa_fact" f
      LEFT JOIN "reference"."mfa_function" fn
        ON fn.cube = f.cube AND fn.code = f.function_code
      WHERE f.cube = 'incexp_v2'
        AND f.superseded_at IS NULL
        AND f.demarcation_code = ${code}
        AND f.financial_year_end = ${options.financialYearEnd}
        AND f.period_length = 'year'
        AND f.return_form_structure = 'line_item'
        AND f.measure = 'amount'
        AND f.amount_type IN (${options.budgetAmountType}, ${options.actualAmountType})
        AND f.function_code <> ''
        ${afterClause}
      GROUP BY f.function_code, fn.label, fn.category_label
      ORDER BY f.function_code ASC
      LIMIT ${take}
    `);

    const hasNextPage = raw.length > options.first;
    const slice = hasNextPage ? raw.slice(0, options.first) : raw;
    const cube = await this.db.mfaCube.findUnique({ where: { name: 'incexp_v2' } });

    const pct = (actual: string, budget: string): string | null => {
      const b = Number(budget);
      if (!Number.isFinite(b) || b === 0) return null;
      const a = Number(actual);
      return (((a - b) / Math.abs(b)) * 100).toFixed(2);
    };

    return {
      rows: slice.map((r) => ({
        functionCode: r.function_code,
        functionLabel: r.function_label,
        categoryLabel: r.category_label,
        revenueBudget: r.rev_budget,
        revenueActual: r.rev_actual,
        revenueVariancePct: pct(r.rev_actual, r.rev_budget),
        expenditureBudget: r.exp_budget,
        expenditureActual: r.exp_actual,
        expenditureVariancePct: pct(r.exp_actual, r.exp_budget),
      })),
      hasNextPage,
      cube,
    };
  }

  /**
   * Aged Debtors (`aged_debtor_v2`) for a municipality, financial year & period (defaults to latest reported month, e.g. 12).
   * Strictly filters `extra_dim_code = ''` (aggregate customer_group) so Income Source (`1200..1900`) and
   * Customer Group (`2200..2500`) never double-count customer sub-codes!
   */
  async queryAgedDebtors(options: {
    demarcationCode: string;
    financialYearEnd: number;
    amountType: string;
    financialPeriod?: number | null;
    groupBy: 'income_source' | 'customer_group';
  }): Promise<{
    rows: AgedAccountRow[];
    selectedPeriod: number | null;
    cube: MfaCube | null;
  }> {
    const code = options.demarcationCode.toUpperCase();
    let period = options.financialPeriod ?? null;
    if (period === null) {
      const latest = await this.db.$queryRaw<{ max_p: number | null }[]>(Prisma.sql`
        SELECT MAX(financial_period) AS max_p
        FROM "reference"."mfa_fact"
        WHERE cube = 'aged_debtor_v2'
          AND superseded_at IS NULL
          AND demarcation_code = ${code}
          AND financial_year_end = ${options.financialYearEnd}
          AND period_length = 'month'
          AND amount_type = ${options.amountType}
      `);
      period = latest[0]?.max_p ?? null;
    }

    const cube = await this.db.mfaCube.findUnique({ where: { name: 'aged_debtor_v2' } });
    if (period === null) {
      return { rows: [], selectedPeriod: null, cube };
    }

    const itemRange =
      options.groupBy === 'income_source'
        ? Prisma.sql`AND f.item_code >= '1200' AND f.item_code <= '1999'`
        : Prisma.sql`AND f.item_code >= '2200' AND f.item_code <= '2599'`;

    const raw = await this.db.$queryRaw<
      {
        item_code: string;
        item_label: string;
        return_form_structure: string;
        l30: string;
        l60: string;
        l90: string;
        l120: string;
        l150: string;
        l180: string;
        l1: string;
        g1: string;
        total: string;
        bad: string;
        badi: string;
      }[]
    >(Prisma.sql`
      SELECT
        f.item_code,
        COALESCE(i.label, f.item_code) AS item_label,
        MAX(f.return_form_structure) AS return_form_structure,
        COALESCE(SUM(CASE WHEN f.measure = 'l30_amount' THEN f.value ELSE 0 END), 0)::text AS l30,
        COALESCE(SUM(CASE WHEN f.measure = 'l60_amount' THEN f.value ELSE 0 END), 0)::text AS l60,
        COALESCE(SUM(CASE WHEN f.measure = 'l90_amount' THEN f.value ELSE 0 END), 0)::text AS l90,
        COALESCE(SUM(CASE WHEN f.measure = 'l120_amount' THEN f.value ELSE 0 END), 0)::text AS l120,
        COALESCE(SUM(CASE WHEN f.measure = 'l150_amount' THEN f.value ELSE 0 END), 0)::text AS l150,
        COALESCE(SUM(CASE WHEN f.measure = 'l180_amount' THEN f.value ELSE 0 END), 0)::text AS l180,
        COALESCE(SUM(CASE WHEN f.measure = 'l1_amount' THEN f.value ELSE 0 END), 0)::text AS l1,
        COALESCE(SUM(CASE WHEN f.measure = 'g1_amount' THEN f.value ELSE 0 END), 0)::text AS g1,
        COALESCE(SUM(CASE WHEN f.measure = 'total_amount' THEN f.value ELSE 0 END), 0)::text AS total,
        COALESCE(SUM(CASE WHEN f.measure = 'bad_amount' THEN f.value ELSE 0 END), 0)::text AS bad,
        COALESCE(SUM(CASE WHEN f.measure = 'badi_amount' THEN f.value ELSE 0 END), 0)::text AS badi
      FROM "reference"."mfa_fact" f
      LEFT JOIN "reference"."mfa_item" i
        ON i.cube = f.cube AND i.code = f.item_code
      WHERE f.cube = 'aged_debtor_v2'
        AND f.superseded_at IS NULL
        AND f.demarcation_code = ${code}
        AND f.financial_year_end = ${options.financialYearEnd}
        AND f.period_length = 'month'
        AND f.financial_period = ${period}
        AND f.amount_type = ${options.amountType}
        AND f.extra_dim_code = ''
        AND f.return_form_structure = 'line_item'
        ${itemRange}
      GROUP BY f.item_code, i.label
      ORDER BY f.item_code ASC
    `);

    return {
      selectedPeriod: period,
      cube,
      rows: raw.map((r) => ({
        itemCode: r.item_code,
        itemLabel: r.item_label,
        returnFormStructure: r.return_form_structure,
        l30: r.l30,
        l60: r.l60,
        l90: r.l90,
        l120: r.l120,
        l150: r.l150,
        l180: r.l180,
        l1: r.l1,
        g1: r.g1,
        total: r.total,
        badDebt: r.bad,
        impairment: r.badi,
      })),
    };
  }

  /**
   * Aged Creditors (`aged_creditor_v2`) excluding `TP01..TP10` top-creditor duplicates (verified live 2026-12-13).
   */
  async queryAgedCreditors(options: {
    demarcationCode: string;
    financialYearEnd: number;
    amountType: string;
    financialPeriod?: number | null;
  }): Promise<{
    rows: AgedAccountRow[];
    selectedPeriod: number | null;
    cube: MfaCube | null;
  }> {
    const code = options.demarcationCode.toUpperCase();
    let period = options.financialPeriod ?? null;
    if (period === null) {
      const latest = await this.db.$queryRaw<{ max_p: number | null }[]>(Prisma.sql`
        SELECT MAX(financial_period) AS max_p
        FROM "reference"."mfa_fact"
        WHERE cube = 'aged_creditor_v2'
          AND superseded_at IS NULL
          AND demarcation_code = ${code}
          AND financial_year_end = ${options.financialYearEnd}
          AND period_length = 'month'
          AND amount_type = ${options.amountType}
      `);
      period = latest[0]?.max_p ?? null;
    }

    const cube = await this.db.mfaCube.findUnique({ where: { name: 'aged_creditor_v2' } });
    if (period === null) {
      return { rows: [], selectedPeriod: null, cube };
    }

    const raw = await this.db.$queryRaw<
      {
        item_code: string;
        item_label: string;
        return_form_structure: string;
        l30: string;
        l60: string;
        l90: string;
        l120: string;
        l150: string;
        l180: string;
        l1: string;
        g1: string;
        total: string;
      }[]
    >(Prisma.sql`
      SELECT
        f.item_code,
        COALESCE(i.label, f.item_code) AS item_label,
        MAX(f.return_form_structure) AS return_form_structure,
        COALESCE(SUM(CASE WHEN f.measure = 'l30_amount' THEN f.value ELSE 0 END), 0)::text AS l30,
        COALESCE(SUM(CASE WHEN f.measure = 'l60_amount' THEN f.value ELSE 0 END), 0)::text AS l60,
        COALESCE(SUM(CASE WHEN f.measure = 'l90_amount' THEN f.value ELSE 0 END), 0)::text AS l90,
        COALESCE(SUM(CASE WHEN f.measure = 'l120_amount' THEN f.value ELSE 0 END), 0)::text AS l120,
        COALESCE(SUM(CASE WHEN f.measure = 'l150_amount' THEN f.value ELSE 0 END), 0)::text AS l150,
        COALESCE(SUM(CASE WHEN f.measure = 'l180_amount' THEN f.value ELSE 0 END), 0)::text AS l180,
        COALESCE(SUM(CASE WHEN f.measure = 'l1_amount' THEN f.value ELSE 0 END), 0)::text AS l1,
        COALESCE(SUM(CASE WHEN f.measure = 'g1_amount' THEN f.value ELSE 0 END), 0)::text AS g1,
        COALESCE(SUM(CASE WHEN f.measure = 'total_amount' THEN f.value ELSE 0 END), 0)::text AS total
      FROM "reference"."mfa_fact" f
      LEFT JOIN "reference"."mfa_item" i
        ON i.cube = f.cube AND i.code = f.item_code
      WHERE f.cube = 'aged_creditor_v2'
        AND f.superseded_at IS NULL
        AND f.demarcation_code = ${code}
        AND f.financial_year_end = ${options.financialYearEnd}
        AND f.period_length = 'month'
        AND f.financial_period = ${period}
        AND f.amount_type = ${options.amountType}
        AND f.return_form_structure = 'line_item'
        AND f.item_code NOT LIKE 'TP%'
      GROUP BY f.item_code, i.label
      ORDER BY f.item_code ASC
    `);

    return {
      selectedPeriod: period,
      cube,
      rows: raw.map((r) => ({
        itemCode: r.item_code,
        itemLabel: r.item_label,
        returnFormStructure: r.return_form_structure,
        l30: r.l30,
        l60: r.l60,
        l90: r.l90,
        l120: r.l120,
        l150: r.l150,
        l180: r.l180,
        l1: r.l1,
        g1: r.g1,
        total: r.total,
        badDebt: '0',
        impairment: '0',
      })),
    };
  }

  async queryTrends(options: {
    demarcationCode: string;
    fromYear: number;
    toYear: number;
  }): Promise<ResearchTrendYearRow[]> {
    const code = options.demarcationCode.toUpperCase();
    const years: number[] = [];
    for (let y = Math.max(2020, options.fromYear); y <= options.toYear; y += 1) {
      years.push(y);
    }
    if (years.length === 0) return [];

    const opinions = await this.db.mfaAuditOpinion.findMany({
      where: { demarcationCode: code, financialYearEnd: { in: years } },
    });
    const opinionByYear = new Map<number, MfaAuditOpinion>(opinions.map((o) => [o.financialYearEnd, o]));

    const results: ResearchTrendYearRow[] = [];
    for (const fy of years) {
      // Resolve preferred actual basis for this municipality & year (AUDA > RAUD > PAUD > ACT)
      const avail = await this.db.$queryRaw<{ amount_type: string }[]>(Prisma.sql`
        SELECT DISTINCT amount_type
        FROM "reference"."mfa_fact"
        WHERE cube IN ('repmaint_v2', 'capital_v2', 'incexp_v2')
          AND superseded_at IS NULL
          AND demarcation_code = ${code}
          AND financial_year_end = ${fy}
          AND period_length = 'year'
      `);
      const availSet = new Set(avail.map((a) => a.amount_type));
      const basis = ['AUDA', 'RAUD', 'PAUD', 'ACT'].find((b) => availSet.has(b)) ?? 'AUDA';
      const budgetBasis = availSet.has('ADJB') ? 'ADJB' : 'ORGB';

      const [rmRow, capRow, grantRow, uifwRows] = await Promise.all([
        this.db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
          SELECT SUM(value)::text AS total
          FROM "reference"."mfa_fact"
          WHERE cube = 'repmaint_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${code}
            AND financial_year_end = ${fy}
            AND period_length = 'year'
            AND amount_type = ${basis}
            AND return_form_structure = 'line_item'
            AND measure = 'amount'
        `),
        this.db.$queryRaw<{ actual: string | null; budget: string | null }[]>(Prisma.sql`
          SELECT
            SUM(CASE WHEN amount_type = ${basis} THEN value END)::text AS actual,
            SUM(CASE WHEN amount_type = ${budgetBasis} THEN value END)::text AS budget
          FROM "reference"."mfa_fact"
          WHERE cube = 'capital_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${code}
            AND financial_year_end = ${fy}
            AND period_length = 'year'
            AND extra_dim_code IN ('NEW', 'RENEWAL', 'UPGRADING')
            AND measure = 'amount'
        `),
        this.db.$queryRaw<{ trfr: string | null; act: string | null }[]>(Prisma.sql`
          SELECT
            SUM(CASE WHEN period_length = 'year' AND amount_type = 'TRFR' THEN value END)::text AS trfr,
            SUM(CASE WHEN period_length = 'month' AND amount_type = 'ACT' THEN value END)::text AS act
          FROM "reference"."mfa_fact"
          WHERE cube = 'grants_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${code}
            AND financial_year_end = ${fy}
            AND measure = 'amount'
        `),
        this.db.$queryRaw<{ item_code: string; total: string | null }[]>(Prisma.sql`
          SELECT item_code, SUM(value)::text AS total
          FROM "reference"."mfa_fact"
          WHERE cube = 'uifwexp'
            AND superseded_at IS NULL
            AND demarcation_code = ${code}
            AND financial_year_end = ${fy}
            AND measure = 'amount'
          GROUP BY item_code
        `),
      ]);

      const uifwMap = new Map(uifwRows.map((u) => [u.item_code, u.total]));
      const uUnauth = uifwMap.get('unauthorised') ?? null;
      const uIrreg = uifwMap.get('irregular') ?? null;
      const uFruit = uifwMap.get('fruitless') ?? null;
      const uTotal =
        uUnauth !== null || uIrreg !== null || uFruit !== null
          ? (Number(uUnauth ?? 0) + Number(uIrreg ?? 0) + Number(uFruit ?? 0)).toFixed(2)
          : null;
      const op = opinionByYear.get(fy);

      results.push({
        financialYearEnd: fy,
        valueBasis: basis,
        repairsMaintenance: rmRow[0]?.total ?? null,
        capitalSpend: capRow[0]?.actual ?? null,
        capitalBudget: capRow[0]?.budget ?? null,
        grantsTransferred: grantRow[0]?.trfr ?? null,
        grantsActualSpend: grantRow[0]?.act ?? null,
        uifwUnauthorised: uUnauth,
        uifwIrregular: uIrreg,
        uifwFruitless: uFruit,
        uifwTotal: uTotal,
        auditOpinionCode: op?.opinionCode ?? null,
        auditOpinionLabel: op?.opinionLabel ?? null,
      });
    }

    return results;
  }

  async listAuditOpinions(demarcationCode: string): Promise<MfaAuditOpinion[]> {
    return this.db.mfaAuditOpinion.findMany({
      where: { demarcationCode: demarcationCode.toUpperCase() },
      orderBy: { financialYearEnd: 'desc' },
    });
  }

  async queryDataQualityReport(options: {
    demarcationCode?: string | null;
    financialYearEnd?: number | null;
    cube?: string | null;
    first: number;
    afterId?: string | null;
  }): Promise<{ items: PublicDqResult[]; hasNextPage: boolean }> {
    const take = options.first + 1;
    const rows = await this.db.publicDqResult.findMany({
      where: {
        ...(options.demarcationCode ? { demarcationCode: options.demarcationCode.toUpperCase() } : {}),
        ...(options.financialYearEnd ? { financialYearEnd: options.financialYearEnd } : {}),
        ...(options.cube ? { cube: options.cube } : {}),
        ...(options.afterId ? { id: { lt: options.afterId } } : {}),
      },
      orderBy: [{ evaluatedAt: 'desc' }, { id: 'desc' }],
      take,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async listPipelineStatus(first = 30): Promise<MfaCubeWithLatest[]> {
    return this.db.mfaCube.findMany({
      include: {
        batches: {
          orderBy: { startedAt: 'desc' },
          take: 3,
        },
      },
      orderBy: { name: 'asc' },
      take: first,
    });
  }
}
