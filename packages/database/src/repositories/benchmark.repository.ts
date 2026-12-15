import Decimal from 'decimal.js';

import type { PlatformClient } from '../client.js';
import { Prisma } from '../generated/prisma/client.js';
import { BenchmarkMetricBasis } from '../generated/prisma/enums.js';

export interface BenchmarkMetricSpec {
  code: string;
  label: string;
  unit: string;
  supportsPerCapita: boolean;
  sourceColumn?:
    | 'operating_revenue'
    | 'operating_expenditure'
    | 'capital_acquisition_total'
    | 'repairs_maintenance'
    | 'uifw_total'
    | 'aged_debtors_total';
}

export const BENCHMARK_FINANCIAL_METRICS: readonly BenchmarkMetricSpec[] = [
  {
    code: 'finance.operating_revenue',
    label: 'Operating Revenue (Annual)',
    unit: 'ZAR',
    supportsPerCapita: true,
    sourceColumn: 'operating_revenue',
  },
  {
    code: 'finance.operating_expenditure',
    label: 'Operating Expenditure (Annual)',
    unit: 'ZAR',
    supportsPerCapita: true,
    sourceColumn: 'operating_expenditure',
  },
  {
    code: 'finance.capital_acquisition',
    label: 'Capital Acquisitions (NEW + RENEWAL + UPGRADING)',
    unit: 'ZAR',
    supportsPerCapita: true,
    sourceColumn: 'capital_acquisition_total',
  },
  {
    code: 'finance.repairs_maintenance',
    label: 'Repairs & Maintenance Expenditure',
    unit: 'ZAR',
    supportsPerCapita: true,
    sourceColumn: 'repairs_maintenance',
  },
  {
    code: 'finance.aged_debtors',
    label: 'Aged Debtors Total (Latest Period)',
    unit: 'ZAR',
    supportsPerCapita: true,
    sourceColumn: 'aged_debtors_total',
  },
  {
    code: 'finance.uifw_total',
    label: 'Total UIFW Expenditure',
    unit: 'ZAR',
    supportsPerCapita: true,
    sourceColumn: 'uifw_total',
  },
];

export interface BenchmarkMunicipalityEntry {
  demarcationCode: string;
  municipalityName: string;
  provinceCode: string;
  peerGroupCode: string;
  value: string | null;
  rawValue: string | null;
  denominatorValue: number | null;
  denominatorLabel: string | null;
  demographicYear: number | null;
  demographicSource: string | null;
  valueBasis: string | null;
  isProvisional: boolean;
  boundaryChangeFlag: boolean;
  comparabilityWarning: string | null;
}

export interface BenchmarkDistributionSummary {
  metricCode: string;
  metricLabel: string;
  unit: string;
  financialYearEnd: number;
  peerGroupCode: string;
  metricBasis: BenchmarkMetricBasis;
  demographicYear: number | null;
  sampleSize: number;
  minValue: string | null;
  p25Value: string | null;
  medianValue: string | null;
  p75Value: string | null;
  maxValue: string | null;
  meanValue: string | null;
  nonComparableCount: number;
  methodologyNote: string;
  computedAt: Date;
}

export interface BenchmarkComparisonResult {
  distribution: BenchmarkDistributionSummary;
  entries: BenchmarkMunicipalityEntry[];
}

export interface MunicipalityMapPoint {
  demarcationCode: string;
  municipalityName: string;
  provinceCode: string;
  category: string;
  miifCategory: string | null;
  centroidLat: number;
  centroidLng: number;
  population: number | null;
  households: number | null;
  demographicYear: number | null;
  boundaryChangeFlag: boolean;
  metricCode: string;
  metricLabel: string;
  metricUnit: string;
  metricValue: string | null;
  valueBasis: string | null;
  auditOpinionCode: string | null;
  auditOpinionLabel: string | null;
}

const ACTUAL_PRECEDENCE = ['AUDA', 'RAUD', 'PAUD', 'ACT'] as const;

function pickBasis(available: readonly string[]): string | null {
  const set = new Set(available);
  return ACTUAL_PRECEDENCE.find((b) => set.has(b)) ?? null;
}

function percentileExact(sorted: readonly Decimal[], p: number): Decimal | null {
  const first = sorted[0];
  if (!first) return null;
  if (sorted.length === 1) return first;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const lowVal = sorted[lo] ?? first;
  const highVal = sorted[hi] ?? lowVal;
  if (lo === hi) return lowVal;
  const weight = new Decimal(idx - lo);
  return lowVal.plus(highVal.minus(lowVal).mul(weight));
}

function computeStats(values: readonly Decimal[]): {
  min: string | null;
  p25: string | null;
  median: string | null;
  p75: string | null;
  max: string | null;
  mean: string | null;
} {
  if (values.length === 0) {
    return { min: null, p25: null, median: null, p75: null, max: null, mean: null };
  }
  const sorted = [...values].sort((a, b) => a.comparedTo(b));
  const minVal = sorted[0] ?? null;
  const maxVal = sorted[sorted.length - 1] ?? null;
  const p25Val = percentileExact(sorted, 0.25);
  const medVal = percentileExact(sorted, 0.5);
  const p75Val = percentileExact(sorted, 0.75);
  const sum = sorted.reduce((acc, v) => acc.plus(v), new Decimal(0));
  const mean = sum.div(sorted.length);
  return {
    min: minVal ? minVal.toFixed(4) : null,
    p25: p25Val ? p25Val.toFixed(4) : null,
    median: medVal ? medVal.toFixed(4) : null,
    p75: p75Val ? p75Val.toFixed(4) : null,
    max: maxVal ? maxVal.toFixed(4) : null,
    mean: mean.toFixed(4),
  };
}

function unitForBasis(baseUnit: string, basis: BenchmarkMetricBasis): string {
  if (basis === BenchmarkMetricBasis.per_capita && baseUnit === 'ZAR') return 'ZAR/capita';
  if (basis === BenchmarkMetricBasis.per_household && baseUnit === 'ZAR') return 'ZAR/household';
  return baseUnit;
}

/**
 * Municipal benchmarking, verified demographic denominators, peer-group distributions (no composite scores),
 * and WGS 84 spatial comparison queries for MapLibre GL JS (Phase 2 Sprint 4).
 */
export class BenchmarkRepository {
  constructor(private readonly db: PlatformClient) {}

  async upsertDemographicMetric(input: {
    demarcationCode: string;
    sourceYear: number;
    population?: number | null;
    households?: number | null;
    sourceName: string;
    sourceUrl: string;
    isOfficialCensus?: boolean;
    boundaryChangeFlag?: boolean;
    comparabilityNote?: string | null;
  }) {
    const code = input.demarcationCode.trim().toUpperCase();
    if (input.population !== undefined && input.population !== null && input.population <= 0) {
      throw new Error('Demographic population must be a positive integer or null.');
    }
    if (input.households !== undefined && input.households !== null && input.households <= 0) {
      throw new Error('Demographic households must be a positive integer or null.');
    }
    return this.db.demographicMetric.upsert({
      where: {
        demarcationCode_sourceYear: { demarcationCode: code, sourceYear: input.sourceYear },
      },
      create: {
        demarcationCode: code,
        sourceYear: input.sourceYear,
        population: input.population ?? null,
        households: input.households ?? null,
        sourceName: input.sourceName,
        sourceUrl: input.sourceUrl,
        isOfficialCensus: input.isOfficialCensus ?? true,
        boundaryChangeFlag: input.boundaryChangeFlag ?? false,
        comparabilityNote: input.comparabilityNote ?? null,
      },
      update: {
        ...(input.population !== undefined ? { population: input.population } : {}),
        ...(input.households !== undefined ? { households: input.households } : {}),
        sourceName: input.sourceName,
        sourceUrl: input.sourceUrl,
        isOfficialCensus: input.isOfficialCensus ?? true,
        boundaryChangeFlag: input.boundaryChangeFlag ?? false,
        comparabilityNote: input.comparabilityNote ?? null,
        retrievedAt: new Date(),
      },
    });
  }

  async listDemographics(sourceYear?: number | null) {
    return this.db.demographicMetric.findMany({
      where: sourceYear ? { sourceYear } : {},
      orderBy: [{ sourceYear: 'desc' }, { demarcationCode: 'asc' }],
    });
  }

  async computeAndStoreBenchmarks(
    options: {
      financialYears?: readonly number[];
      peerGroupCodes?: readonly string[];
      demographicYear?: number;
    } = {},
  ): Promise<{ benchmarksUpserted: number }> {
    const years = options.financialYears?.length ? [...options.financialYears] : [2022, 2023, 2024];
    const peerGroups = options.peerGroupCodes?.length ? [...options.peerGroupCodes] : ['A'];
    const demographicYear = options.demographicYear ?? 2022;

    const indicatorDefs = await this.db.indicatorDefinition.findMany({
      orderBy: { code: 'asc' },
    });

    let upserted = 0;

    for (const fy of years) {
      if (fy < 2020) continue;
      for (const peerGroupCode of peerGroups) {
        // 1. All 10 versioned indicators (raw basis — ratios/months/ZAR)
        for (const def of indicatorDefs) {
          const cmp = await this.queryBenchmarkComparison({
            metricCode: def.code,
            financialYearEnd: fy,
            peerGroupCode,
            metricBasis: BenchmarkMetricBasis.raw,
            demographicYear,
            persist: true,
          });
          if (cmp.distribution.sampleSize > 0) upserted += 1;
        }

        // 2. Core financial totals (raw, per_capita, per_household)
        for (const fm of BENCHMARK_FINANCIAL_METRICS) {
          for (const basis of [
            BenchmarkMetricBasis.raw,
            BenchmarkMetricBasis.per_capita,
            BenchmarkMetricBasis.per_household,
          ]) {
            const cmp = await this.queryBenchmarkComparison({
              metricCode: fm.code,
              financialYearEnd: fy,
              peerGroupCode,
              metricBasis: basis,
              demographicYear,
              persist: true,
            });
            if (cmp.distribution.sampleSize > 0) upserted += 1;
          }
        }
      }
    }

    return { benchmarksUpserted: upserted };
  }

  async queryBenchmarkComparison(options: {
    metricCode: string;
    financialYearEnd: number;
    peerGroupCode?: string | null;
    metricBasis?: BenchmarkMetricBasis;
    demarcationCodes?: readonly string[] | null;
    demographicYear?: number;
    persist?: boolean;
  }): Promise<BenchmarkComparisonResult> {
    const peerGroupCode = options.peerGroupCode?.trim().toUpperCase() || 'A';
    const metricBasis = options.metricBasis ?? BenchmarkMetricBasis.raw;
    const demographicYear = options.demographicYear ?? 2022;
    const filterCodes = options.demarcationCodes?.length
      ? new Set(options.demarcationCodes.map((c) => c.trim().toUpperCase()))
      : null;

    // Fetch municipalities in peer group (active only)
    const muniWhere =
      peerGroupCode === 'ALL'
        ? { isDisestablished: false }
        : peerGroupCode === 'A'
          ? { isDisestablished: false, category: 'A' as const }
          : { isDisestablished: false, miifCategory: peerGroupCode };

    const [munis, demographics, demarcationChanges] = await Promise.all([
      this.db.municipality.findMany({
        where: muniWhere,
        orderBy: { demarcationCode: 'asc' },
      }),
      this.db.demographicMetric.findMany({
        where: { sourceYear: demographicYear },
      }),
      this.db.demarcationChange.findMany({
        select: { newDemarcationCode: true, oldDemarcationCode: true },
      }),
    ]);

    const demoByCode = new Map(demographics.map((d) => [d.demarcationCode, d]));
    const changedCodes = new Set<string>();
    for (const ch of demarcationChanges) {
      changedCodes.add(ch.newDemarcationCode);
      changedCodes.add(ch.oldDemarcationCode);
    }

    const finSpec = BENCHMARK_FINANCIAL_METRICS.find((m) => m.code === options.metricCode);
    const indicatorDef = finSpec
      ? null
      : await this.db.indicatorDefinition.findUnique({
          where: { code: options.metricCode },
          include: { versions: { where: { schemaVersion: 'v2' }, orderBy: { version: 'desc' }, take: 1 } },
        });

    if (!finSpec && !indicatorDef) {
      throw new Error(`Unknown benchmark metric code "${options.metricCode}".`);
    }

    const metricLabel = finSpec ? finSpec.label : (indicatorDef?.name ?? options.metricCode);
    const baseUnit = finSpec ? finSpec.unit : (indicatorDef?.unit ?? '');
    const effectiveBasis = !finSpec && baseUnit !== 'ZAR' ? BenchmarkMetricBasis.raw : metricBasis;
    const effectiveUnit = unitForBasis(baseUnit, effectiveBasis);

    // Load raw values for all municipalities in the peer group
    const rawByMuni = new Map<string, { val: Decimal; basis: string; isProvisional: boolean }>();

    if (finSpec) {
      if (finSpec.sourceColumn === 'aged_debtors_total') {
        const rows = await this.db.$queryRaw<
          {
            demarcation_code: string;
            aged_debtors_total: string | null;
            aged_debtors_period: number | null;
          }[]
        >(Prisma.sql`
          SELECT demarcation_code, aged_debtors_total::text, aged_debtors_period
          FROM "reference_views"."mv_gold_debt_ageing_latest"
          WHERE financial_year_end = ${options.financialYearEnd}
        `);
        for (const r of rows) {
          if (r.aged_debtors_total !== null) {
            rawByMuni.set(r.demarcation_code, {
              val: new Decimal(r.aged_debtors_total),
              basis: 'ACT',
              isProvisional: (r.aged_debtors_period ?? 12) < 12,
            });
          }
        }
      } else {
        const profileRows = await this.db.$queryRaw<
          {
            demarcation_code: string;
            amount_type: string;
            operating_revenue: string | null;
            operating_expenditure: string | null;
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
            capital_acquisition_total::text,
            repairs_maintenance::text,
            uifw_total::text
          FROM "reference_views"."mv_gold_annual_financial_profile"
          WHERE financial_year_end = ${options.financialYearEnd}
        `);
        const byCode = new Map<string, typeof profileRows>();
        for (const r of profileRows) {
          const list = byCode.get(r.demarcation_code) ?? [];
          list.push(r);
          byCode.set(r.demarcation_code, list);
        }
        const col = finSpec.sourceColumn;
        if (col) {
          for (const [code, list] of byCode.entries()) {
            if (col === 'uifw_total') {
              const hit = list.find((x) => x.uifw_total !== null);
              if (hit?.uifw_total) {
                rawByMuni.set(code, {
                  val: new Decimal(hit.uifw_total),
                  basis: 'AUDA',
                  isProvisional: false,
                });
              }
              continue;
            }
            const chosenBasis = pickBasis(list.filter((x) => x[col] !== null).map((x) => x.amount_type));
            if (!chosenBasis) continue;
            const row = list.find((x) => x.amount_type === chosenBasis);
            const rawStr = row?.[col] ?? null;
            if (rawStr !== null) {
              rawByMuni.set(code, {
                val: new Decimal(rawStr),
                basis: chosenBasis,
                isProvisional: chosenBasis !== 'AUDA' && chosenBasis !== 'RAUD',
              });
            }
          }
        }
      }
    } else if (indicatorDef?.versions[0]) {
      const vals = await this.db.researchIndicatorValue.findMany({
        where: {
          indicatorVersionId: indicatorDef.versions[0].id,
          financialYearEnd: options.financialYearEnd,
        },
      });
      for (const v of vals) {
        if (v.value !== null) {
          rawByMuni.set(v.demarcationCode, {
            val: new Decimal(v.value.toString()),
            basis: v.valueBasis,
            isProvisional: v.isProvisional,
          });
        }
      }
    }

    const entries: BenchmarkMunicipalityEntry[] = [];
    const numericPool: Decimal[] = [];
    let nonComparableCount = 0;

    for (const m of munis) {
      const demo = demoByCode.get(m.demarcationCode);
      const boundaryFlag = Boolean(demo?.boundaryChangeFlag) || changedCodes.has(m.demarcationCode);
      const rawHit = rawByMuni.get(m.demarcationCode);

      let computedVal: Decimal | null = null;
      let denomVal: number | null = null;
      let denomLabel: string | null = null;
      const warnings: string[] = [];

      if (!rawHit) {
        warnings.push(`No published FY${options.financialYearEnd} financial data for this metric.`);
      } else if (effectiveBasis === BenchmarkMetricBasis.raw) {
        computedVal = rawHit.val;
      } else if (effectiveBasis === BenchmarkMetricBasis.per_capita) {
        const pop = demo?.population ?? m.population ?? null;
        denomVal = pop;
        denomLabel =
          pop !== null ? `Population (${demo ? demo.sourceYear : 'API'})` : 'Population unavailable';
        if (pop !== null && pop > 0) {
          computedVal = rawHit.val.div(pop);
        } else {
          warnings.push('Population denominator unavailable; per-capita value not calculated.');
        }
      } else {
        const hh = demo?.households ?? null;
        denomVal = hh;
        denomLabel = hh !== null && demo ? `Households (${demo.sourceYear})` : 'Households unavailable (C9)';
        if (hh !== null && hh > 0) {
          computedVal = rawHit.val.div(hh);
        } else {
          warnings.push(
            'Verified Stats SA household count not yet loaded; per-household metric returns unavailable rather than zero (AGENTS.md C9).',
          );
        }
      }

      if (rawHit?.isProvisional) {
        warnings.push(
          `Provisional reporting basis (${rawHit.basis}); compare cautiously against audited peers.`,
        );
      }
      if (boundaryFlag) {
        warnings.push(
          demo?.comparabilityNote ??
            'Historical MDB demarcation boundary change recorded; multi-year comparisons may be non-comparable.',
        );
      }

      const isNonComparable = (rawHit?.isProvisional ?? false) || boundaryFlag;
      if (isNonComparable) nonComparableCount += 1;
      if (computedVal !== null) numericPool.push(computedVal);

      if (!filterCodes || filterCodes.has(m.demarcationCode)) {
        entries.push({
          demarcationCode: m.demarcationCode,
          municipalityName: m.name,
          provinceCode: m.provinceCode,
          peerGroupCode: m.miifCategory ?? m.category,
          value: computedVal ? computedVal.toFixed(effectiveUnit === 'ZAR' ? 2 : 4) : null,
          rawValue: rawHit ? rawHit.val.toFixed(2) : null,
          denominatorValue: denomVal,
          denominatorLabel: denomLabel,
          demographicYear: demo?.sourceYear ?? null,
          demographicSource: demo?.sourceName ?? null,
          valueBasis: rawHit?.basis ?? null,
          isProvisional: rawHit?.isProvisional ?? false,
          boundaryChangeFlag: boundaryFlag,
          comparabilityWarning: warnings.length > 0 ? warnings.join(' ') : null,
        });
      }
    }

    const stats = computeStats(numericPool);
    const methodologyNote =
      `Peer-group distribution (${peerGroupCode}, FY${options.financialYearEnd - 1}/${String(options.financialYearEnd).slice(-2)}, basis: ${effectiveBasis}) computed with exact decimal arithmetic. ` +
      'Excludes missing values from distribution quartiles (NULL != 0). No unsupported composite performance scores are calculated (Phase 2 §13).';

    const now = new Date();
    if (options.persist) {
      await this.db.benchmark.upsert({
        where: {
          metricCode_financialYearEnd_peerGroupCode_metricBasis: {
            metricCode: options.metricCode,
            financialYearEnd: options.financialYearEnd,
            peerGroupCode,
            metricBasis: effectiveBasis,
          },
        },
        create: {
          metricCode: options.metricCode,
          metricLabel,
          unit: effectiveUnit,
          financialYearEnd: options.financialYearEnd,
          peerGroupCode,
          metricBasis: effectiveBasis,
          demographicYear: effectiveBasis === BenchmarkMetricBasis.raw ? null : demographicYear,
          sampleSize: numericPool.length,
          minValue: stats.min,
          p25Value: stats.p25,
          medianValue: stats.median,
          p75Value: stats.p75,
          maxValue: stats.max,
          meanValue: stats.mean,
          nonComparableCount,
          methodologyNote,
          computedAt: now,
        },
        update: {
          metricLabel,
          unit: effectiveUnit,
          demographicYear: effectiveBasis === BenchmarkMetricBasis.raw ? null : demographicYear,
          sampleSize: numericPool.length,
          minValue: stats.min,
          p25Value: stats.p25,
          medianValue: stats.median,
          p75Value: stats.p75,
          maxValue: stats.max,
          meanValue: stats.mean,
          nonComparableCount,
          methodologyNote,
          computedAt: now,
        },
      });
    }

    return {
      distribution: {
        metricCode: options.metricCode,
        metricLabel,
        unit: effectiveUnit,
        financialYearEnd: options.financialYearEnd,
        peerGroupCode,
        metricBasis: effectiveBasis,
        demographicYear: effectiveBasis === BenchmarkMetricBasis.raw ? null : demographicYear,
        sampleSize: numericPool.length,
        minValue: stats.min,
        p25Value: stats.p25,
        medianValue: stats.median,
        p75Value: stats.p75,
        maxValue: stats.max,
        meanValue: stats.mean,
        nonComparableCount,
        methodologyNote,
        computedAt: now,
      },
      entries,
    };
  }

  async getMunicipalityMapPoints(options: {
    financialYearEnd: number;
    metricCode?: string | null;
    metricBasis?: BenchmarkMetricBasis;
    peerGroupCode?: string | null;
  }): Promise<MunicipalityMapPoint[]> {
    const metricCode = options.metricCode?.trim() || 'finance.operating_revenue';
    const metricBasis = options.metricBasis ?? BenchmarkMetricBasis.per_capita;
    const peerGroupCode = options.peerGroupCode?.trim().toUpperCase() || 'A';

    const [comparison, munis, opinions, demographics] = await Promise.all([
      this.queryBenchmarkComparison({
        metricCode,
        financialYearEnd: options.financialYearEnd,
        peerGroupCode,
        metricBasis,
      }),
      this.db.municipality.findMany({
        where: {
          isDisestablished: false,
          centroidLat: { not: null },
          centroidLng: { not: null },
        },
        orderBy: { demarcationCode: 'asc' },
      }),
      this.db.mfaAuditOpinion.findMany({
        where: { financialYearEnd: options.financialYearEnd },
      }),
      this.db.demographicMetric.findMany({ where: { sourceYear: 2022 } }),
    ]);

    const entryByCode = new Map(comparison.entries.map((e) => [e.demarcationCode, e]));
    const opByCode = new Map(opinions.map((o) => [o.demarcationCode, o]));
    const demoByCode = new Map(demographics.map((d) => [d.demarcationCode, d]));

    return munis
      .filter((m) => peerGroupCode === 'ALL' || (m.miifCategory ?? m.category) === peerGroupCode)
      .map((m) => {
        const entry = entryByCode.get(m.demarcationCode);
        const op = opByCode.get(m.demarcationCode);
        const demo = demoByCode.get(m.demarcationCode);
        return {
          demarcationCode: m.demarcationCode,
          municipalityName: m.name,
          provinceCode: m.provinceCode,
          category: m.category,
          miifCategory: m.miifCategory,
          centroidLat: Number(m.centroidLat),
          centroidLng: Number(m.centroidLng),
          population: demo?.population ?? m.population ?? null,
          households: demo?.households ?? null,
          demographicYear: demo?.sourceYear ?? null,
          boundaryChangeFlag: entry?.boundaryChangeFlag ?? Boolean(demo?.boundaryChangeFlag),
          metricCode: comparison.distribution.metricCode,
          metricLabel: comparison.distribution.metricLabel,
          metricUnit: comparison.distribution.unit,
          metricValue: entry?.value ?? null,
          valueBasis: entry?.valueBasis ?? null,
          auditOpinionCode: op?.opinionCode ?? null,
          auditOpinionLabel: op?.opinionLabel ?? null,
        };
      });
  }
}
