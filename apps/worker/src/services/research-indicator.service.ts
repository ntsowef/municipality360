import { Inject, Injectable } from '@nestjs/common';
import { BenchmarkRepository, FinancialViewRepository, METROS, Prisma } from '@m360/database';
import { withSpan } from '@m360/telemetry';
import Decimal from 'decimal.js';

import { MunicipalFinanceApiClient, PUBLIC_MFA_CLIENT } from '../adapters/public-mfa.client.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export interface ComputeIndicatorsResult {
  municipalitiesProcessed: number;
  yearsProcessed: number;
  valuesUpserted: number;
  goldViewsRefreshed: boolean;
}

export interface RefreshGoldViewsResult {
  concurrently: boolean;
  refreshedAt: string;
  views: readonly string[];
}

export interface MetroReconciliationEntry {
  demarcationCode: string;
  financialYearEnd: number;
  cube: string;
  metric: string;
  m360Amount: string;
  sourceAmount: string;
  diffAmount: string;
  withinTolerance: boolean;
}

export interface MetroReconciliationReport {
  financialYearEnd: number;
  toleranceRand: string;
  passed: boolean;
  entries: MetroReconciliationEntry[];
}

function dec(val: string | null | undefined): Decimal {
  if (!val) return new Decimal(0);
  return new Decimal(val);
}

/**
 * Computes versioned Gold M360 Research indicator values from Silver `reference.mfa_fact` (E8-2)
 * using exact `decimal.js` arithmetic, explicit value-basis precedence (`AUDA > RAUD > PAUD > ACT`),
 * and verifies metro Gold totals against published National Treasury figures (`E7-7`, `RES-R6`).
 */
@Injectable()
export class ResearchIndicatorService {
  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(PUBLIC_MFA_CLIENT) private readonly apiClient: MunicipalFinanceApiClient,
  ) {}

  async computeIndicators(
    options: {
      demarcationCodes?: readonly string[];
      financialYears?: readonly number[];
      refreshViews?: boolean;
    } = {},
  ): Promise<ComputeIndicatorsResult> {
    const db = this.workerDb.getPlatformClient();

    // Load latest v2 indicator versions by definition code
    const defs = await db.indicatorDefinition.findMany({
      include: { versions: { where: { schemaVersion: 'v2' }, orderBy: { version: 'desc' }, take: 1 } },
    });
    const versionByCode = new Map<string, string>();
    for (const d of defs) {
      const v = d.versions[0];
      if (v) versionByCode.set(d.code, v.id);
    }

    // Cube snapshot provenance map
    const cubes = await db.mfaCube.findMany({
      include: { snapshots: { orderBy: { detectedAt: 'desc' }, take: 1 } },
    });
    const cubeMeta = new Map(
      cubes.map((c) => [
        c.name,
        {
          snapshotId: c.snapshots[0]?.id ?? null,
          publishedAt: c.lastUpdatedAt,
          retrievedAt: c.lastCheckedAt,
        },
      ]),
    );

    // Discover target (demarcationCode, financialYearEnd) pairs from Silver v2 facts
    const muniFilter =
      options.demarcationCodes && options.demarcationCodes.length > 0
        ? Prisma.sql`AND demarcation_code = ANY(${options.demarcationCodes.map((c) => c.toUpperCase())}::varchar[])`
        : Prisma.empty;
    const fyFilter =
      options.financialYears && options.financialYears.length > 0
        ? Prisma.sql`AND financial_year_end = ANY(${[...options.financialYears]}::int[])`
        : Prisma.empty;

    const pairs = await db.$queryRaw<{ demarcation_code: string; financial_year_end: number }[]>(Prisma.sql`
      SELECT DISTINCT demarcation_code, financial_year_end
      FROM "reference"."mfa_fact"
      WHERE superseded_at IS NULL
        AND is_comparative_restatement = false
        AND financial_year_end >= 2020
        ${muniFilter}
        ${fyFilter}
      ORDER BY demarcation_code ASC, financial_year_end DESC
    `);

    const uniqueMunis = new Set<string>();
    const uniqueYears = new Set<number>();
    let valuesUpserted = 0;

    const upsertValue = async (
      code: string,
      demarcationCode: string,
      fy: number,
      payload: {
        value: Decimal | null;
        numerator: Decimal | null;
        denominator: Decimal | null;
        valueBasis: string;
        budgetBasis?: string | null;
        primaryCube: string;
        isProvisional: boolean;
        inputsRef: Record<string, unknown>;
      },
    ) => {
      const versionId = versionByCode.get(code);
      if (!versionId) return;
      const meta = cubeMeta.get(payload.primaryCube);
      await db.researchIndicatorValue.upsert({
        where: {
          demarcationCode_financialYearEnd_indicatorVersionId: {
            demarcationCode,
            financialYearEnd: fy,
            indicatorVersionId: versionId,
          },
        },
        create: {
          demarcationCode,
          financialYearEnd: fy,
          indicatorVersionId: versionId,
          value: payload.value ? payload.value.toFixed(4) : null,
          numerator: payload.numerator ? payload.numerator.toFixed(2) : null,
          denominator: payload.denominator ? payload.denominator.toFixed(2) : null,
          valueBasis: payload.valueBasis,
          budgetBasis: payload.budgetBasis ?? null,
          primaryCube: payload.primaryCube,
          snapshotId: meta?.snapshotId ?? null,
          sourcePublishedAt: meta?.publishedAt ?? null,
          sourceRetrievedAt: meta?.retrievedAt ?? new Date(),
          isProvisional: payload.isProvisional,
          inputsRef: payload.inputsRef as Prisma.InputJsonValue,
        },
        update: {
          value: payload.value ? payload.value.toFixed(4) : null,
          numerator: payload.numerator ? payload.numerator.toFixed(2) : null,
          denominator: payload.denominator ? payload.denominator.toFixed(2) : null,
          valueBasis: payload.valueBasis,
          budgetBasis: payload.budgetBasis ?? null,
          primaryCube: payload.primaryCube,
          snapshotId: meta?.snapshotId ?? null,
          sourcePublishedAt: meta?.publishedAt ?? null,
          sourceRetrievedAt: meta?.retrievedAt ?? new Date(),
          isProvisional: payload.isProvisional,
          inputsRef: payload.inputsRef as Prisma.InputJsonValue,
          computedAt: new Date(),
        },
      });
      valuesUpserted += 1;
    };

    for (const pair of pairs) {
      const muni = pair.demarcation_code;
      const fy = pair.financial_year_end;
      uniqueMunis.add(muni);
      uniqueYears.add(fy);

      // Resolve available annual amount_types per cube
      const availRows = await db.$queryRaw<{ cube: string; amount_type: string }[]>(Prisma.sql`
        SELECT DISTINCT cube, amount_type
        FROM "reference"."mfa_fact"
        WHERE superseded_at IS NULL
          AND demarcation_code = ${muni}
          AND financial_year_end = ${fy}
          AND period_length = 'year'
      `);
      const availByCube = new Map<string, Set<string>>();
      for (const r of availRows) {
        const s = availByCube.get(r.cube) ?? new Set<string>();
        s.add(r.amount_type);
        availByCube.set(r.cube, s);
      }

      const pickActual = (cubeName: string): string | null => {
        const set = availByCube.get(cubeName);
        if (!set) return null;
        return ['AUDA', 'RAUD', 'PAUD', 'ACT'].find((a) => set.has(a)) ?? null;
      };
      const pickBudget = (cubeName: string): string | null => {
        const set = availByCube.get(cubeName);
        if (!set) return null;
        return ['ADJB', 'ORGB'].find((b) => set.has(b)) ?? null;
      };

      // 1 & 2. Operating Expenditure & Operating Revenue Budget vs Actual (incexp_v2, line_item only!)
      const ieActualBasis = pickActual('incexp_v2');
      const ieBudgetBasis = pickBudget('incexp_v2');
      let cashOpexAnnual: Decimal | null = null;

      if (ieActualBasis) {
        const ieRows = await db.$queryRaw<
          {
            rev_act: string | null;
            rev_bud: string | null;
            exp_act: string | null;
            exp_bud: string | null;
            non_cash_act: string | null;
          }[]
        >(Prisma.sql`
          SELECT
            SUM(CASE WHEN amount_type = ${ieActualBasis} AND item_code >= '0300' AND item_code <= '2800' THEN value END)::text AS rev_act,
            SUM(CASE WHEN amount_type = ${ieBudgetBasis ?? '__NONE__'} AND item_code >= '0300' AND item_code <= '2800' THEN value END)::text AS rev_bud,
            SUM(CASE WHEN amount_type = ${ieActualBasis} AND item_code >= '3000' AND item_code <= '4300' THEN value END)::text AS exp_act,
            SUM(CASE WHEN amount_type = ${ieBudgetBasis ?? '__NONE__'} AND item_code >= '3000' AND item_code <= '4300' THEN value END)::text AS exp_bud,
            SUM(CASE WHEN amount_type = ${ieActualBasis} AND item_code IN ('3000', '3500', '3600', '4000', '4200') THEN value END)::text AS non_cash_act
          FROM "reference"."mfa_fact"
          WHERE cube = 'incexp_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${muni}
            AND financial_year_end = ${fy}
            AND period_length = 'year'
            AND return_form_structure = 'line_item'
            AND measure = 'amount'
        `);
        const r = ieRows[0];
        const isProv = ieActualBasis !== 'AUDA' && ieActualBasis !== 'RAUD';

        if (r?.exp_act) {
          const expAct = dec(r.exp_act);
          const nonCash = dec(r.non_cash_act);
          cashOpexAnnual = expAct.minus(nonCash);
          if (ieBudgetBasis && r.exp_bud && !dec(r.exp_bud).isZero()) {
            const expBud = dec(r.exp_bud);
            await upsertValue('research.opex_budget_execution_pct', muni, fy, {
              value: expAct.div(expBud).mul(100),
              numerator: expAct,
              denominator: expBud,
              valueBasis: ieActualBasis,
              budgetBasis: ieBudgetBasis,
              primaryCube: 'incexp_v2',
              isProvisional: isProv,
              inputsRef: { cube: 'incexp_v2', itemRange: '3000..4300', rfs: 'line_item' },
            });
          }
        }
        if (r?.rev_act && ieBudgetBasis && r.rev_bud && !dec(r.rev_bud).isZero()) {
          const revAct = dec(r.rev_act);
          const revBud = dec(r.rev_bud);
          await upsertValue('research.oprev_budget_realisation_pct', muni, fy, {
            value: revAct.div(revBud).mul(100),
            numerator: revAct,
            denominator: revBud,
            valueBasis: ieActualBasis,
            budgetBasis: ieBudgetBasis,
            primaryCube: 'incexp_v2',
            isProvisional: isProv,
            inputsRef: { cube: 'incexp_v2', itemRange: '0300..2800', rfs: 'line_item' },
          });
        }

        // 10. Operating Surplus / (Deficit) Margin % (incexp_v2, line_item only!)
        if (r?.rev_act && r.exp_act && !dec(r.rev_act).isZero()) {
          const revAct = dec(r.rev_act);
          const expAct = dec(r.exp_act);
          const surplus = revAct.minus(expAct);
          await upsertValue('research.operating_surplus_margin_pct', muni, fy, {
            value: surplus.div(revAct).mul(100),
            numerator: surplus,
            denominator: revAct,
            valueBasis: ieActualBasis,
            primaryCube: 'incexp_v2',
            isProvisional: isProv,
            inputsRef: {
              cube: 'incexp_v2',
              revenueRange: '0300..2800',
              expenditureRange: '3000..4300',
              rfs: 'line_item',
            },
          });
        }
      }

      // 3 & 9. Capital Budget Spend % & Capital Renewal and Upgrading Share % (capital_v2, excluding DEPRECIATION & REPAIR_MNT!)
      const capActualBasis = pickActual('capital_v2');
      const capBudgetBasis = pickBudget('capital_v2');
      if (capActualBasis) {
        const capRows = await db.$queryRaw<
          {
            act: string | null;
            bud: string | null;
            renewal_upgrading: string | null;
          }[]
        >(Prisma.sql`
          SELECT
            SUM(CASE WHEN amount_type = ${capActualBasis} THEN value END)::text AS act,
            SUM(CASE WHEN amount_type = ${capBudgetBasis ?? '__NONE__'} THEN value END)::text AS bud,
            SUM(
              CASE
                WHEN amount_type = ${capActualBasis} AND extra_dim_code IN ('RENEWAL', 'UPGRADING') THEN value
              END
            )::text AS renewal_upgrading
          FROM "reference"."mfa_fact"
          WHERE cube = 'capital_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${muni}
            AND financial_year_end = ${fy}
            AND period_length = 'year'
            AND extra_dim_code IN ('NEW', 'RENEWAL', 'UPGRADING')
            AND measure = 'amount'
        `);
        const c = capRows[0];
        const capIsProv = capActualBasis !== 'AUDA' && capActualBasis !== 'RAUD';
        if (capBudgetBasis && c?.act && c.bud && !dec(c.bud).isZero()) {
          const capAct = dec(c.act);
          const capBud = dec(c.bud);
          await upsertValue('research.capital_budget_spend_pct', muni, fy, {
            value: capAct.div(capBud).mul(100),
            numerator: capAct,
            denominator: capBud,
            valueBasis: capActualBasis,
            budgetBasis: capBudgetBasis,
            primaryCube: 'capital_v2',
            isProvisional: capIsProv,
            inputsRef: { cube: 'capital_v2', capitalTypes: ['NEW', 'RENEWAL', 'UPGRADING'] },
          });
        }

        // 9. Capital Renewal & Upgrading Share % (zero-safe when municipality has capital spend but 0 renewal/upgrading)
        if (c?.act && !dec(c.act).isZero()) {
          const capAct = dec(c.act);
          const renUpg = c.renewal_upgrading !== null ? dec(c.renewal_upgrading) : new Decimal(0);
          await upsertValue('research.capital_renewal_upgrading_share_pct', muni, fy, {
            value: renUpg.div(capAct).mul(100),
            numerator: renUpg,
            denominator: capAct,
            valueBasis: capActualBasis,
            primaryCube: 'capital_v2',
            isProvisional: capIsProv,
            inputsRef: {
              cube: 'capital_v2',
              numeratorCapitalTypes: ['RENEWAL', 'UPGRADING'],
              denominatorCapitalTypes: ['NEW', 'RENEWAL', 'UPGRADING'],
            },
          });
        }
      }

      // 4. Repairs & Maintenance as % of PPE & Investment Property
      const rmBasis = pickActual('repmaint_v2');
      const fpBasis = pickActual('financial_position_v2');
      if (rmBasis && fpBasis) {
        const [rmRes, fpRes] = await Promise.all([
          db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
            SELECT SUM(value)::text AS total
            FROM "reference"."mfa_fact"
            WHERE cube = 'repmaint_v2'
              AND superseded_at IS NULL
              AND demarcation_code = ${muni}
              AND financial_year_end = ${fy}
              AND period_length = 'year'
              AND amount_type = ${rmBasis}
              AND return_form_structure = 'line_item'
              AND measure = 'amount'
          `),
          db.$queryRaw<{ ppe: string | null; cash: string | null; overdraft: string | null }[]>(Prisma.sql`
            SELECT
              SUM(CASE WHEN item_code IN ('0220', '0230') THEN value END)::text AS ppe,
              SUM(CASE WHEN item_code IN ('0120', '0125') THEN value END)::text AS cash,
              SUM(CASE WHEN item_code IN ('0330', '0350') THEN value END)::text AS overdraft
            FROM "reference"."mfa_fact"
            WHERE cube = 'financial_position_v2'
              AND superseded_at IS NULL
              AND demarcation_code = ${muni}
              AND financial_year_end = ${fy}
              AND period_length = 'year'
              AND amount_type = ${fpBasis}
              AND measure = 'amount'
          `),
        ]);

        const rmTot = rmRes[0]?.total ? dec(rmRes[0].total) : null;
        const ppeTot = fpRes[0]?.ppe ? dec(fpRes[0].ppe) : null;
        if (rmTot && ppeTot && !ppeTot.isZero()) {
          await upsertValue('research.repairs_maintenance_pct_ppe', muni, fy, {
            value: rmTot.div(ppeTot).mul(100),
            numerator: rmTot,
            denominator: ppeTot,
            valueBasis: rmBasis,
            primaryCube: 'repmaint_v2',
            isProvisional: rmBasis !== 'AUDA' && rmBasis !== 'RAUD',
            inputsRef: {
              numeratorCube: 'repmaint_v2',
              denominatorCube: 'financial_position_v2',
              denominatorItems: ['0220', '0230'],
              fpBasis,
            },
          });
        }

        // 7. Cash Cost Coverage (months)
        if (fpRes[0]?.cash && cashOpexAnnual && cashOpexAnnual.gt(0)) {
          const netCash = dec(fpRes[0].cash).minus(dec(fpRes[0].overdraft));
          const monthlyCashOpex = cashOpexAnnual.div(12);
          await upsertValue('research.cash_cost_coverage_months', muni, fy, {
            value: netCash.div(monthlyCashOpex),
            numerator: netCash,
            denominator: monthlyCashOpex,
            valueBasis: fpBasis,
            primaryCube: 'financial_position_v2',
            isProvisional: fpBasis !== 'AUDA' && fpBasis !== 'RAUD',
            inputsRef: {
              cashItems: ['0120', '0125'],
              overdraftItems: ['0330', '0350'],
              nonCashExcluded: ['3000', '3500', '3600', '4000', '4200'],
              ieBasis: ieActualBasis,
            },
          });
        }
      }

      // 5. Aged Debtors > 90 Days % (aged_debtor_v2, latest monthly period ACT, extra_dim_code = '')
      const adLatest = await db.$queryRaw<{ max_p: number | null }[]>(Prisma.sql`
        SELECT MAX(financial_period) AS max_p
        FROM "reference"."mfa_fact"
        WHERE cube = 'aged_debtor_v2'
          AND superseded_at IS NULL
          AND demarcation_code = ${muni}
          AND financial_year_end = ${fy}
          AND period_length = 'month'
          AND amount_type = 'ACT'
      `);
      const adPeriod = adLatest[0]?.max_p ?? null;
      if (adPeriod !== null) {
        const adRes = await db.$queryRaw<{ over90: string | null; total: string | null }[]>(Prisma.sql`
          SELECT
            SUM(CASE WHEN measure IN ('l120_amount','l150_amount','l180_amount','l1_amount','g1_amount') THEN value END)::text AS over90,
            SUM(CASE WHEN measure = 'total_amount' THEN value END)::text AS total
          FROM "reference"."mfa_fact"
          WHERE cube = 'aged_debtor_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${muni}
            AND financial_year_end = ${fy}
            AND period_length = 'month'
            AND financial_period = ${adPeriod}
            AND amount_type = 'ACT'
            AND extra_dim_code = ''
            AND return_form_structure = 'line_item'
            AND item_code >= '1200' AND item_code <= '1999'
        `);
        if (adRes[0]?.total && !dec(adRes[0].total).isZero()) {
          const over90 = dec(adRes[0].over90);
          const total = dec(adRes[0].total);
          await upsertValue('research.aged_debtors_over_90_pct', muni, fy, {
            value: over90.div(total).mul(100),
            numerator: over90,
            denominator: total,
            valueBasis: 'ACT',
            primaryCube: 'aged_debtor_v2',
            isProvisional: adPeriod < 12,
            inputsRef: { cube: 'aged_debtor_v2', financialPeriod: adPeriod, extraDimCode: '' },
          });
        }
      }

      // 6. Aged Creditors > 30 Days % (aged_creditor_v2, excluding TP01..TP10)
      const acLatest = await db.$queryRaw<{ max_p: number | null }[]>(Prisma.sql`
        SELECT MAX(financial_period) AS max_p
        FROM "reference"."mfa_fact"
        WHERE cube = 'aged_creditor_v2'
          AND superseded_at IS NULL
          AND demarcation_code = ${muni}
          AND financial_year_end = ${fy}
          AND period_length = 'month'
          AND amount_type = 'ACT'
      `);
      const acPeriod = acLatest[0]?.max_p ?? null;
      if (acPeriod !== null) {
        const acRes = await db.$queryRaw<{ l30: string | null; total: string | null }[]>(Prisma.sql`
          SELECT
            SUM(CASE WHEN measure = 'l30_amount' THEN value END)::text AS l30,
            SUM(CASE WHEN measure = 'total_amount' THEN value END)::text AS total
          FROM "reference"."mfa_fact"
          WHERE cube = 'aged_creditor_v2'
            AND superseded_at IS NULL
            AND demarcation_code = ${muni}
            AND financial_year_end = ${fy}
            AND period_length = 'month'
            AND financial_period = ${acPeriod}
            AND amount_type = 'ACT'
            AND return_form_structure = 'line_item'
            AND item_code NOT LIKE 'TP%'
        `);
        if (acRes[0]?.total && !dec(acRes[0].total).isZero()) {
          const total = dec(acRes[0].total);
          const over30 = total.minus(dec(acRes[0].l30));
          await upsertValue('research.aged_creditors_over_30_pct', muni, fy, {
            value: over30.div(total).mul(100),
            numerator: over30,
            denominator: total,
            valueBasis: 'ACT',
            primaryCube: 'aged_creditor_v2',
            isProvisional: acPeriod < 12,
            inputsRef: { cube: 'aged_creditor_v2', financialPeriod: acPeriod, excludedPrefix: 'TP' },
          });
        }
      }

      // 8. Total UIFW Expenditure (uifwexp)
      const uifwRes = await db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
        SELECT SUM(value)::text AS total
        FROM "reference"."mfa_fact"
        WHERE cube = 'uifwexp'
          AND superseded_at IS NULL
          AND demarcation_code = ${muni}
          AND financial_year_end = ${fy}
          AND measure = 'amount'
      `);
      if (uifwRes[0]?.total !== null && uifwRes[0]?.total !== undefined) {
        const uifwTot = dec(uifwRes[0].total);
        await upsertValue('research.uifw_expenditure_total', muni, fy, {
          value: uifwTot,
          numerator: uifwTot,
          denominator: null,
          valueBasis: 'AUDA',
          primaryCube: 'uifwexp',
          isProvisional: false,
          inputsRef: { cube: 'uifwexp', items: ['unauthorised', 'irregular', 'fruitless'] },
        });
      }
    }

    let goldViewsRefreshed = false;
    if (options.refreshViews ?? true) {
      await this.refreshGoldViews(true);
      goldViewsRefreshed = true;
    }

    return {
      municipalitiesProcessed: uniqueMunis.size,
      yearsProcessed: uniqueYears.size,
      valuesUpserted,
      goldViewsRefreshed,
    };
  }

  /**
   * Refreshes all Sprint 3 Gold PostgreSQL materialized views in `reference_views` via the narrow
   * `SECURITY DEFINER` RPC owned by `m360_migrator` (safe for unprivileged `m360_app` worker sessions).
   */
  async refreshGoldViews(concurrently = true): Promise<RefreshGoldViewsResult> {
    return withSpan(
      'm360-worker',
      'research.gold_views.refresh',
      { 'm360.refresh.concurrently': concurrently },
      async () => {
        const viewRepo = new FinancialViewRepository(this.workerDb.getPlatformClient());
        await viewRepo.refreshGoldViews(concurrently);
        return {
          concurrently,
          refreshedAt: new Date().toISOString(),
          views: [
            'reference_views.mv_gold_annual_financial_profile',
            'reference_views.mv_gold_revenue_expenditure_breakdown',
            'reference_views.mv_gold_capital_infrastructure',
            'reference_views.mv_gold_debt_ageing_latest',
          ],
        };
      },
    );
  }

  /**
   * Computes and persists peer-group benchmark distributions (raw, per-capita, per-household)
   * without unsupported composite scores (Phase 2 Sprint 4).
   */
  async computeBenchmarks(
    options: {
      financialYears?: readonly number[];
      peerGroupCodes?: readonly string[];
      demographicYear?: number;
    } = {},
  ): Promise<{ benchmarksUpserted: number }> {
    return withSpan(
      'm360-worker',
      'research.benchmarks.compute',
      { 'm360.demographic_year': options.demographicYear ?? 2022 },
      async () => {
        const repo = new BenchmarkRepository(this.workerDb.getPlatformClient());
        return repo.computeAndStoreBenchmarks(options);
      },
    );
  }

  /**
   * Reconciles stored M360 totals for the 8 metros against National Treasury Municipal Finance API `/aggregate`
   * within `toleranceRand` (E7-7, RES-R6). Throws when any metro breaches tolerance if `throwOnBreach = true`.
   */
  async reconcileMetrosAgainstSource(options: {
    financialYearEnd: number;
    demarcationCodes?: readonly string[];
    toleranceRand?: number;
    throwOnBreach?: boolean;
  }): Promise<MetroReconciliationReport> {
    const db = this.workerDb.getPlatformClient();
    const tolerance = new Decimal(options.toleranceRand ?? 1);
    const codes = options.demarcationCodes?.length
      ? options.demarcationCodes.map((c) => c.toUpperCase())
      : METROS.map((m) => m.demarcationCode);

    const entries: MetroReconciliationEntry[] = [];

    for (const code of codes) {
      // Check stored incexp_v2 AUDA line_item sum vs National Treasury /aggregate
      const localRes = await db.$queryRaw<{ total: string | null }[]>(Prisma.sql`
        SELECT SUM(value)::text AS total
        FROM "reference"."mfa_fact"
        WHERE cube = 'incexp_v2'
          AND superseded_at IS NULL
          AND demarcation_code = ${code}
          AND financial_year_end = ${options.financialYearEnd}
          AND period_length = 'year'
          AND amount_type = 'AUDA'
          AND return_form_structure = 'line_item'
          AND measure = 'amount'
      `);
      if (localRes[0]?.total === null || localRes[0]?.total === undefined) continue;

      const remote = await this.apiClient.aggregate('incexp_v2', {
        cut: `demarcation.code:"${code}"|financial_year_end.year:${options.financialYearEnd}|amount_type.code:"AUDA"|period_length.length:"year"|item.return_form_structure:"line_item"`,
        aggregates: 'amount.sum',
      });
      const remoteVal = remote.summary['amount.sum'];
      const m360Dec = dec(localRes[0].total);
      const sourceDec = new Decimal(
        typeof remoteVal === 'number' || typeof remoteVal === 'string' ? remoteVal : 0,
      );
      const diff = m360Dec.minus(sourceDec).abs();
      entries.push({
        demarcationCode: code,
        financialYearEnd: options.financialYearEnd,
        cube: 'incexp_v2',
        metric: 'AUDA_line_item_sum',
        m360Amount: m360Dec.toFixed(2),
        sourceAmount: sourceDec.toFixed(2),
        diffAmount: diff.toFixed(2),
        withinTolerance: diff.lte(tolerance),
      });
    }

    const passed = entries.every((e) => e.withinTolerance);
    if (!passed && (options.throwOnBreach ?? true)) {
      const breached = entries.filter((e) => !e.withinTolerance);
      throw new Error(
        `Municipal Money reconciliation tolerance breach (> R${tolerance.toFixed(2)}): ${JSON.stringify(breached)}`,
      );
    }

    return {
      financialYearEnd: options.financialYearEnd,
      toleranceRand: tolerance.toFixed(2),
      passed,
      entries,
    };
  }
}
