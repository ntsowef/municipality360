'use client';

import { AlertTriangle, Calculator, Info, Scale } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ResearchBenchmarksDocument,
  ResearchMunicipalityMapPointsDocument,
  TriggerBenchmarkComputationDocument,
  type BenchmarkMetricBasis,
  type ResearchBenchmarksQuery,
  type ResearchMunicipalityMapPointsQuery,
} from '@/lib/queries';
import { ResearchChart } from './ResearchChart';
import { ResearchSpatialMap } from './ResearchSpatialMap';

type BenchmarkResult = ResearchBenchmarksQuery['researchBenchmarks'];
type MapPoint = ResearchMunicipalityMapPointsQuery['researchMunicipalityMapPoints'][number];

const BENCHMARK_METRICS = [
  { code: 'finance.operating_revenue', label: 'Operating Revenue (Annual)', supportsPerCapita: true },
  { code: 'finance.operating_expenditure', label: 'Operating Expenditure (Annual)', supportsPerCapita: true },
  {
    code: 'finance.capital_acquisition',
    label: 'Capital Acquisitions (NEW/RENEWAL/UPGRADING)',
    supportsPerCapita: true,
  },
  {
    code: 'finance.repairs_maintenance',
    label: 'Repairs & Maintenance Expenditure',
    supportsPerCapita: true,
  },
  { code: 'finance.aged_debtors', label: 'Aged Debtors Total', supportsPerCapita: true },
  { code: 'finance.uifw_total', label: 'Total UIFW Expenditure', supportsPerCapita: true },
  {
    code: 'research.oprev_budget_realisation_pct',
    label: 'Operating Revenue Budget Realisation (%)',
    supportsPerCapita: false,
  },
  {
    code: 'research.opex_budget_execution_pct',
    label: 'Operating Expenditure Budget Execution (%)',
    supportsPerCapita: false,
  },
  {
    code: 'research.operating_surplus_margin_pct',
    label: 'Operating Surplus / (Deficit) Margin (%)',
    supportsPerCapita: false,
  },
  { code: 'research.capital_budget_spend_pct', label: 'Capital Budget Spend (%)', supportsPerCapita: false },
  {
    code: 'research.capital_renewal_upgrading_share_pct',
    label: 'Capital Renewal & Upgrading Share (%)',
    supportsPerCapita: false,
  },
  {
    code: 'research.repairs_maintenance_pct_ppe',
    label: 'Repairs & Maintenance % of PPE',
    supportsPerCapita: false,
  },
  {
    code: 'research.aged_debtors_over_90_pct',
    label: 'Aged Debtors > 90 Days (%)',
    supportsPerCapita: false,
  },
  {
    code: 'research.aged_creditors_over_30_pct',
    label: 'Aged Creditors > 30 Days (%)',
    supportsPerCapita: false,
  },
  { code: 'research.cash_cost_coverage_months', label: 'Cash Coverage (Months)', supportsPerCapita: false },
] as const;

const V2_YEARS = [2024, 2023, 2022, 2021, 2020] as const;

function formatBenchValue(val: string | null | undefined, unit: string): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  if (unit === '%') return `${n.toFixed(2)}%`;
  if (unit === 'months') return `${n.toFixed(2)} mo`;
  if (unit === 'ZAR') {
    return Math.abs(n) >= 1_000_000_000
      ? `R ${(n / 1_000_000_000).toFixed(2)} bn`
      : `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
  }
  if (unit === 'ZAR/capita' || unit === 'ZAR/household') {
    return `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 2 })}`;
  }
  return n.toFixed(2);
}

export interface ResearchBenchmarkingPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canManagePipeline: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Phase 2 Sprint 4 — Municipal Benchmarking & Spatial Comparison Dashboard.
 * Supports multi-municipality peer quartiles (min/Q1/median/Q3/max/mean), per-capita & per-household
 * normalisation with Stats SA Census 2022 denominators, boundary-change warnings, and MapLibre GL JS map.
 */
export function ResearchBenchmarkingPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  canManagePipeline,
  fetchImpl,
}: ResearchBenchmarkingPanelProps) {
  const [metricCode, setMetricCode] = useState<string>('finance.operating_revenue');
  const [financialYearEnd, setFinancialYearEnd] = useState<number>(2023);
  const [peerGroupCode, setPeerGroupCode] = useState<string>('A');
  const [metricBasis, setMetricBasis] = useState<BenchmarkMetricBasis>('per_capita');
  const [selectedCode, setSelectedCode] = useState<string | null>('JHB');
  const [loading, setLoading] = useState(false);
  const [computeBusy, setComputeBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [benchmark, setBenchmark] = useState<BenchmarkResult | null>(null);
  const [mapPoints, setMapPoints] = useState<MapPoint[]>([]);

  const selectedSpec = BENCHMARK_METRICS.find((m) => m.code === metricCode);
  const effectiveBasis: BenchmarkMetricBasis = selectedSpec?.supportsPerCapita ? metricBasis : 'raw';

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [bRes, mRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ResearchBenchmarksDocument,
          variables: {
            metricCode,
            financialYearEnd,
            peerGroupCode,
            metricBasis: effectiveBasis,
            demographicYear: 2022,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ResearchMunicipalityMapPointsDocument,
          variables: {
            financialYearEnd,
            metricCode,
            metricBasis: effectiveBasis,
            peerGroupCode,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);
      setBenchmark(bRes.researchBenchmarks);
      setMapPoints(mRes.researchMunicipalityMapPoints);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load municipal benchmarking data.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    apiUrl,
    effectiveBasis,
    fetchImpl,
    financialYearEnd,
    metricCode,
    peerGroupCode,
    tenantSlug,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleComputeBenchmarks = async () => {
    setComputeBusy(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: TriggerBenchmarkComputationDocument,
        variables: {
          input: {
            financialYears: [2022, 2023, 2024],
            peerGroupCodes: [peerGroupCode],
            demographicYear: 2022,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued benchmark distribution computation (${res.triggerBenchmarkComputation.jobId} on ${res.triggerBenchmarkComputation.queue}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to queue benchmark computation.',
      });
    } finally {
      setComputeBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-900">
              Municipal Peer Benchmarking &amp; Spatial Comparison
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span>Metric</span>
              <select
                aria-label="Benchmark Metric"
                value={metricCode}
                onChange={(e) => {
                  setMetricCode(e.target.value);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {BENCHMARK_METRICS.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span>FY</span>
              <select
                aria-label="Benchmark Financial Year"
                value={financialYearEnd}
                onChange={(e) => {
                  setFinancialYearEnd(Number(e.target.value));
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {V2_YEARS.map((yr) => (
                  <option key={yr} value={yr}>
                    FY{yr - 1}/{String(yr).slice(-2)}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span>Peer Group</span>
              <select
                aria-label="Benchmark Peer Group"
                value={peerGroupCode}
                onChange={(e) => {
                  setPeerGroupCode(e.target.value);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="A">Category A (Metros)</option>
                <option value="B1">MIIF B1 (Secondary Cities)</option>
                <option value="ALL">All Active Municipalities</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span>Normalisation</span>
              <select
                aria-label="Benchmark Normalisation Basis"
                value={effectiveBasis}
                disabled={!selectedSpec?.supportsPerCapita}
                onChange={(e) => {
                  setMetricBasis(e.target.value as BenchmarkMetricBasis);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
              >
                <option value="raw">Raw (Total / Ratio)</option>
                <option value="per_capita">Per Capita (Stats SA 2022)</option>
                <option value="per_household">Per Household (Stats SA)</option>
              </select>
            </label>

            {canManagePipeline ? (
              <button
                type="button"
                disabled={computeBusy}
                onClick={() => {
                  void handleComputeBenchmarks();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                {computeBusy ? 'Queueing…' : 'Recompute Benchmarks'}
              </button>
            ) : null}
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-4 rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-600 shadow-sm">
          Computing peer-group benchmark distributions…
        </div>
      ) : null}

      {!loading && benchmark ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-950">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
              <div className="space-y-1">
                <p>{benchmark.distribution.methodologyNote}</p>
                <p className="text-[11px] text-sky-900">{benchmark.disclaimer}</p>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                Sample Size
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                {benchmark.distribution.sampleSize}
              </div>
              <div className="text-[10px] text-slate-600">
                {benchmark.distribution.nonComparableCount} flagged non-comparable
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Minimum</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                {formatBenchValue(benchmark.distribution.minValue, benchmark.distribution.unit)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Q1 (P25)</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                {formatBenchValue(benchmark.distribution.p25Value, benchmark.distribution.unit)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 shadow-sm">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-900">
                Peer Median (P50)
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-emerald-950">
                {formatBenchValue(benchmark.distribution.medianValue, benchmark.distribution.unit)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Q3 (P75)</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                {formatBenchValue(benchmark.distribution.p75Value, benchmark.distribution.unit)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Maximum</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                {formatBenchValue(benchmark.distribution.maxValue, benchmark.distribution.unit)}
              </div>
            </div>
          </div>

          <ResearchSpatialMap
            points={mapPoints}
            selectedCode={selectedCode}
            onSelectMunicipality={setSelectedCode}
          />

          <ResearchChart
            title={`${benchmark.distribution.metricLabel} (${benchmark.distribution.unit}) — Peer Group ${benchmark.distribution.peerGroupCode} FY${benchmark.distribution.financialYearEnd}`}
            unit={benchmark.distribution.unit}
            categories={benchmark.entries.map((e) => e.demarcationCode)}
            series={[
              {
                name: `${benchmark.distribution.metricLabel} (${benchmark.distribution.unit})`,
                values: benchmark.entries.map((e) => (e.value ? Number(e.value) : null)),
              },
            ]}
          />

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Municipality Benchmark Breakdown ({benchmark.distribution.unit})
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Municipality</th>
                    <th className="py-2 pr-3">Basis</th>
                    <th className="py-2 pr-3 text-right">Benchmarked Value</th>
                    <th className="py-2 pr-3 text-right">Raw Figure</th>
                    <th className="py-2 pr-3">Demographic Denominator</th>
                    <th className="py-2">Comparability / Boundary Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {benchmark.entries.map((e) => (
                    <tr
                      key={e.demarcationCode}
                      className={
                        selectedCode === e.demarcationCode ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
                      }
                    >
                      <td className="py-2 pr-3">
                        <span className="font-mono font-semibold text-slate-900">{e.demarcationCode}</span>{' '}
                        <span className="text-slate-700">{e.municipalityName}</span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{e.valueBasis ?? '—'}</td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold text-slate-900">
                        {formatBenchValue(e.value, benchmark.distribution.unit)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-700">
                        {formatBenchValue(
                          e.rawValue,
                          benchmark.distribution.unit.startsWith('ZAR') ? 'ZAR' : benchmark.distribution.unit,
                        )}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {e.denominatorValue !== null ? (
                          <span>
                            <span className="font-mono">{e.denominatorValue.toLocaleString('en-ZA')}</span> ·{' '}
                            {e.denominatorLabel}
                          </span>
                        ) : (
                          <span className="text-slate-500">{e.denominatorLabel ?? '—'}</span>
                        )}
                      </td>
                      <td className="py-2">
                        {e.comparabilityWarning ? (
                          <span className="inline-flex items-start gap-1 rounded bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{e.comparabilityWarning}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-emerald-800">Comparable</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-slate-600">{benchmark.attributionNotice}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
