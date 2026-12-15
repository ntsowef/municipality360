'use client';

import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  Building2,
  Hammer,
  Info,
  Landmark,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  RefreshResearchViewsDocument,
  ResearchInfrastructureIntelligenceDocument,
  ResearchNationalOverviewDocument,
  ResearchRevenueExpenditureAnalysisDocument,
  type ResearchFlowClass,
  type ResearchInfrastructureIntelligenceQuery,
  type ResearchNationalOverviewQuery,
  type ResearchRevenueExpenditureAnalysisQuery,
} from '@/lib/queries';
import { ResearchChart } from './ResearchChart';

type NationalOverview = ResearchNationalOverviewQuery['researchNationalOverview'];
type RevExpReport = ResearchRevenueExpenditureAnalysisQuery['researchRevenueExpenditureAnalysis'];
type RevExpRow = RevExpReport['rows'][number];
type InfraReport = ResearchInfrastructureIntelligenceQuery['researchInfrastructureIntelligence'];

type IntelView = 'overview' | 'revenue' | 'expenditure' | 'capital' | 'maintenance';

const V2_YEARS = [2025, 2024, 2023, 2022, 2021, 2020] as const;

const METROS = [
  { code: 'JHB', name: 'City of Johannesburg' },
  { code: 'CPT', name: 'City of Cape Town' },
  { code: 'EKU', name: 'City of Ekurhuleni' },
  { code: 'ETH', name: 'eThekwini' },
  { code: 'TSH', name: 'City of Tshwane' },
  { code: 'NMA', name: 'Nelson Mandela Bay' },
  { code: 'BUF', name: 'Buffalo City' },
  { code: 'MAN', name: 'Mangaung' },
] as const;

function formatRand(val: string | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  return `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
}

function formatRandCompact(val: string | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `R ${(n / 1_000_000_000).toFixed(2)} bn`;
  if (abs >= 1_000_000) return `R ${(n / 1_000_000).toFixed(1)} m`;
  return `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
}

function formatPct(val: string | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  return `${n.toFixed(2)}%`;
}

function toBillions(val: string | null | undefined): number | null {
  if (!val) return null;
  const n = Number(val);
  return Number.isFinite(n) ? Number((n / 1_000_000_000).toFixed(2)) : null;
}

function toMillions(val: string | null | undefined): number | null {
  if (!val) return null;
  const n = Number(val);
  return Number.isFinite(n) ? Number((n / 1_000_000).toFixed(2)) : null;
}

function auditBadgeClass(code: string | null): string {
  if (!code) return 'bg-slate-100 text-slate-700';
  if (code === 'unqualified') return 'bg-emerald-100 text-emerald-900';
  if (code === 'unqualified_emphasis_of_matter') return 'bg-sky-100 text-sky-900';
  if (code === 'qualified') return 'bg-amber-100 text-amber-900';
  return 'bg-red-100 text-red-900';
}

const revExpColHelper = createColumnHelper<RevExpRow>();

export interface ResearchFinancialIntelligencePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  defaultDemarcationCode?: string;
  canManagePipeline: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Phase 2 Sprint 3 — Financial & Infrastructure Intelligence Dashboards backed by Gold materialized views:
 * National Research Overview, Revenue Analysis, Expenditure Analysis, Capital & Infrastructure, Maintenance Analysis.
 */
export function ResearchFinancialIntelligencePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  defaultDemarcationCode = 'JHB',
  canManagePipeline,
  fetchImpl,
}: ResearchFinancialIntelligencePanelProps) {
  const [view, setView] = useState<IntelView>('overview');
  const [financialYearEnd, setFinancialYearEnd] = useState<number>(2023);
  const [demarcationCode, setDemarcationCode] = useState<string>(defaultDemarcationCode);
  const [loading, setLoading] = useState(false);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [overview, setOverview] = useState<NationalOverview | null>(null);
  const [revExp, setRevExp] = useState<RevExpReport | null>(null);
  const [infra, setInfra] = useState<InfraReport | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);

  const loadView = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      if (view === 'overview') {
        const res = await graphqlRequest({
          apiUrl,
          document: ResearchNationalOverviewDocument,
          variables: { financialYearEnd },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setOverview(res.researchNationalOverview);
      } else if (view === 'revenue' || view === 'expenditure') {
        const flowClass: ResearchFlowClass = view === 'revenue' ? 'revenue' : 'expenditure';
        const res = await graphqlRequest({
          apiUrl,
          document: ResearchRevenueExpenditureAnalysisDocument,
          variables: { demarcationCode, financialYearEnd, flowClass },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setRevExp(res.researchRevenueExpenditureAnalysis);
      } else {
        const res = await graphqlRequest({
          apiUrl,
          document: ResearchInfrastructureIntelligenceDocument,
          variables: { demarcationCode, financialYearEnd },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setInfra(res.researchInfrastructureIntelligence);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load financial intelligence analytics.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, demarcationCode, fetchImpl, financialYearEnd, tenantSlug, view]);

  useEffect(() => {
    void loadView();
  }, [loadView]);

  const handleRefreshViews = async () => {
    setRefreshBusy(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: RefreshResearchViewsDocument,
        variables: { concurrently: true },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued concurrent Gold materialized view refresh (${res.refreshResearchViews.jobId} on ${res.refreshResearchViews.queue}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to enqueue Gold view refresh.',
      });
    } finally {
      setRefreshBusy(false);
    }
  };

  const revExpColumns = useMemo(
    () => [
      revExpColHelper.accessor('itemCode', {
        header: 'Code',
        cell: (info) => <span className="font-mono text-slate-700">{info.getValue()}</span>,
      }),
      revExpColHelper.accessor('itemLabel', {
        header: 'mSCOA Line Item',
        cell: (info) => (
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-900">{info.getValue()}</span>
            {info.row.original.isNonCashOpex ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                Non-Cash
              </span>
            ) : null}
          </div>
        ),
      }),
      revExpColHelper.accessor('actualAmount', {
        header: 'Actual (ZAR)',
        cell: (info) => <span className="font-mono">{formatRand(info.getValue())}</span>,
      }),
      revExpColHelper.accessor('budgetAmount', {
        header: 'Budget (ZAR)',
        cell: (info) => <span className="font-mono text-slate-700">{formatRand(info.getValue())}</span>,
      }),
      revExpColHelper.accessor('varianceAmount', {
        header: 'Variance (ZAR)',
        cell: (info) => <span className="font-mono">{formatRand(info.getValue())}</span>,
      }),
      revExpColHelper.accessor('variancePct', {
        header: 'Variance %',
        cell: (info) => <span className="font-mono">{formatPct(info.getValue())}</span>,
      }),
      revExpColHelper.accessor('shareOfActualPct', {
        header: 'Share %',
        cell: (info) => <span className="font-mono font-semibold">{formatPct(info.getValue())}</span>,
      }),
    ],
    [],
  );

  const revExpTable = useReactTable({
    data: revExp?.rows ?? [],
    columns: revExpColumns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const topRevExpRows = useMemo(() => (revExp?.rows ?? []).slice(0, 8), [revExp]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Financial and Infrastructure Intelligence views"
            className="flex flex-wrap gap-1.5"
          >
            {(
              [
                ['overview', 'National Overview', Landmark],
                ['revenue', 'Revenue Analysis', TrendingUp],
                ['expenditure', 'Expenditure Analysis', TrendingDown],
                ['capital', 'Capital & Infrastructure', Hammer],
                ['maintenance', 'Maintenance Analysis', Wrench],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => {
                  setView(id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  view === id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span>Financial Year</span>
              <select
                aria-label="Financial Year"
                value={financialYearEnd}
                onChange={(e) => {
                  setFinancialYearEnd(Number(e.target.value));
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {V2_YEARS.map((yr) => (
                  <option key={yr} value={yr}>
                    FY{yr - 1}/{String(yr).slice(-2)} ({yr})
                  </option>
                ))}
              </select>
            </label>

            {view !== 'overview' ? (
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <span>Metro</span>
                <select
                  aria-label="Target Municipality"
                  value={demarcationCode}
                  onChange={(e) => {
                    setDemarcationCode(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {METROS.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.code} — {m.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {canManagePipeline ? (
              <button
                type="button"
                disabled={refreshBusy}
                onClick={() => {
                  void handleRefreshViews();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {refreshBusy ? 'Queueing…' : 'Refresh Gold Views'}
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
          Loading Gold financial intelligence from National Treasury mSCOA v2 views…
        </div>
      ) : null}

      {!loading && view === 'overview' && overview ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-950">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
              <div className="space-y-1">
                <p>
                  <strong>{overview.periodLabel}:</strong> {overview.periodicDataNotice}
                </p>
                <p className="text-[11px] text-sky-900">{overview.disclaimer}</p>
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Metro Financial Coverage
              </div>
              <div className="mt-1 text-2xl font-semibold text-slate-900">
                {overview.metrosWithFinancialData} / {overview.activeMetrosCount}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                {overview.totalMunicipalitiesCatalogued} South African municipalities catalogued
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                8-Metro Operating Revenue
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-900">
                {formatRandCompact(overview.aggregateOperatingRevenue)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(overview.aggregateOperatingRevenue)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                8-Metro Operating Expenditure
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-900">
                {formatRandCompact(overview.aggregateOperatingExpenditure)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(overview.aggregateOperatingExpenditure)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                8-Metro Capital Acquisitions
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-900">
                {formatRandCompact(overview.aggregateCapitalAcquisition)}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                NEW + RENEWAL + UPGRADING (published LGDB returns)
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                8-Metro Repairs & Maintenance
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-900">
                {formatRandCompact(overview.aggregateRepairsMaintenance)}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                UIFW Total: {formatRandCompact(overview.aggregateUifwTotal)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                8-Metro Aged Debtors (Latest Period)
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-900">
                {formatRandCompact(overview.aggregateAgedDebtors)}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                Income-source rows only (no customer-group double-counting)
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <ResearchChart
              title={`Operating Revenue vs Expenditure by Metro (${overview.periodLabel}, R bn)`}
              unit="R bn"
              categories={overview.metros.map((m) => m.demarcationCode)}
              series={[
                {
                  name: 'Operating Revenue (R bn)',
                  values: overview.metros.map((m) => toBillions(m.operatingRevenue)),
                },
                {
                  name: 'Operating Expenditure (R bn)',
                  values: overview.metros.map((m) => toBillions(m.operatingExpenditure)),
                },
              ]}
            />
            <ResearchChart
              title={`AGSA Audit Opinion Distribution (${overview.periodLabel})`}
              unit="metros"
              categories={overview.auditOpinionDistribution.map((b) => b.opinionLabel)}
              series={[
                {
                  name: 'Metros',
                  values: overview.auditOpinionDistribution.map((b) => b.count),
                },
              ]}
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Building2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Eight Metropolitan Municipalities — {overview.periodLabel}
              </h4>
              <span className="text-[11px] text-slate-600">
                Retrieved {formatJohannesburg(overview.source.retrievedAt)} · Missing values shown as —
              </span>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Metro</th>
                    <th className="py-2 pr-3">Basis</th>
                    <th className="py-2 pr-3 text-right">Operating Revenue</th>
                    <th className="py-2 pr-3 text-right">Operating Expenditure</th>
                    <th className="py-2 pr-3 text-right">Surplus / (Deficit)</th>
                    <th className="py-2 pr-3 text-right">Capital Spend</th>
                    <th className="py-2 pr-3 text-right">R&amp;M</th>
                    <th className="py-2 pr-3 text-right">Aged Debtors</th>
                    <th className="py-2 pr-3">AGSA Audit Opinion</th>
                    <th className="py-2 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.metros.map((m) => (
                    <tr key={m.demarcationCode} className="hover:bg-slate-50">
                      <td className="py-2 pr-3">
                        <span className="font-mono font-semibold text-slate-900">{m.demarcationCode}</span>{' '}
                        <span className="text-slate-700">{m.municipalityName}</span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{m.actualBasis ?? '—'}</td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {formatRandCompact(m.operatingRevenue)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {formatRandCompact(m.operatingExpenditure)}
                      </td>
                      <td
                        className={`py-2 pr-3 text-right font-mono font-medium ${
                          m.operatingSurplusDeficit && Number(m.operatingSurplusDeficit) < 0
                            ? 'text-red-800'
                            : 'text-emerald-800'
                        }`}
                      >
                        {formatRandCompact(m.operatingSurplusDeficit)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {formatRandCompact(m.capitalAcquisitionTotal)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {formatRandCompact(m.repairsMaintenance)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {formatRandCompact(m.agedDebtorsTotal)}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${auditBadgeClass(
                            m.auditOpinionCode,
                          )}`}
                        >
                          {m.auditOpinionLabel ?? 'Unavailable'}
                        </span>
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setDemarcationCode(m.demarcationCode);
                            setView('revenue');
                          }}
                          className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Analyse
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-slate-600">{overview.attributionNotice}</p>
          </div>
        </div>
      ) : null}

      {!loading && (view === 'revenue' || view === 'expenditure') && revExp ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total {view === 'revenue' ? 'Revenue' : 'Expenditure'} Actual ({revExp.actualBasis ?? '—'})
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatRandCompact(revExp.totalActual)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(revExp.totalActual)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total Budget ({revExp.budgetBasis ?? '—'})
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatRandCompact(revExp.totalBudget)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(revExp.totalBudget)}
              </div>
            </div>
            {view === 'expenditure' ? (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Non-Cash Opex (Excluded from Cash Coverage)
                </div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                  {formatRandCompact(revExp.nonCashOpexTotal)}
                </div>
                <div className="mt-1 text-[11px] text-slate-600">Items 3000, 3500, 3600, 4000, 4200</div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Budget Realisation
                </div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                  {revExp.totalActual && revExp.totalBudget && Number(revExp.totalBudget) !== 0
                    ? `${((Number(revExp.totalActual) / Number(revExp.totalBudget)) * 100).toFixed(2)}%`
                    : '—'}
                </div>
                <div className="mt-1 text-[11px] text-slate-600">mSCOA v2 line_item rows only</div>
              </div>
            )}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Reported Line Items
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">{revExp.rows.length}</div>
              <div className="mt-1 text-[11px] text-slate-600">
                {revExp.demarcationCode} · FY{revExp.financialYearEnd - 1}/
                {String(revExp.financialYearEnd).slice(-2)}
              </div>
            </div>
          </div>

          {topRevExpRows.length > 0 ? (
            <ResearchChart
              title={`Top ${view === 'revenue' ? 'Operating Revenue Streams' : 'Operating Expenditure Categories'} — ${revExp.demarcationCode} FY${revExp.financialYearEnd} (R m)`}
              unit="R m"
              categories={topRevExpRows.map((r) => `${r.itemCode} ${r.itemLabel.slice(0, 18)}`)}
              series={[
                {
                  name: `Actual (${revExp.actualBasis ?? '—'})`,
                  values: topRevExpRows.map((r) => toMillions(r.actualAmount)),
                },
                {
                  name: `Budget (${revExp.budgetBasis ?? '—'})`,
                  values: topRevExpRows.map((r) => toMillions(r.budgetAmount)),
                },
              ]}
            />
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              {view === 'revenue' ? 'Operating Revenue' : 'Operating Expenditure'} Line-Item Breakdown (
              {revExp.demarcationCode}, FY{revExp.financialYearEnd})
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  {revExpTable.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      {hg.headers.map((header) => (
                        <th
                          key={header.id}
                          onClick={header.column.getToggleSortingHandler()}
                          className="cursor-pointer select-none py-2 pr-3 font-medium hover:text-slate-900"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {revExpTable.getRowModel().rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="py-2 pr-3">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {revExp.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-600">
                        No {view} line-item records available for {revExp.demarcationCode} in FY
                        {revExp.financialYearEnd}.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-slate-600">{revExp.attributionNotice}</p>
          </div>
        </div>
      ) : null}

      {!loading && view === 'capital' && infra ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>{infra.methodologyNotice}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Capital Acquisitions Actual ({infra.actualBasis ?? '—'})
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatRandCompact(infra.capitalTotalActual)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(infra.capitalTotalActual)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Capital Budget ({infra.budgetBasis ?? '—'})
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatRandCompact(infra.capitalTotalBudget)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(infra.capitalTotalBudget)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Renewal &amp; Upgrading Share (M360)
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatPct(infra.renewalAndUpgradingSharePct)}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                (RENEWAL + UPGRADING) ÷ (NEW + RENEWAL + UPGRADING)
              </div>
            </div>
          </div>

          <ResearchChart
            title={`Capital Expenditure Mix — ${infra.demarcationCode} FY${infra.financialYearEnd} (R m)`}
            unit="R m"
            categories={infra.capitalMix.map((c) => c.capitalTypeCode)}
            series={[
              {
                name: `Actual (${infra.actualBasis ?? '—'})`,
                values: infra.capitalMix.map((c) => toMillions(c.actualAmount)),
              },
              {
                name: `Budget (${infra.budgetBasis ?? '—'})`,
                values: infra.capitalMix.map((c) => toMillions(c.budgetAmount)),
              },
            ]}
          />

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Capital Acquisition Mix (NEW vs RENEWAL vs UPGRADING)
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Capital Type</th>
                    <th className="py-2 pr-3 text-right">Actual (ZAR)</th>
                    <th className="py-2 pr-3 text-right">Budget (ZAR)</th>
                    <th className="py-2 text-right">Share of Actual %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {infra.capitalMix.map((c) => (
                    <tr key={c.capitalTypeCode}>
                      <td className="py-2 pr-3 font-mono font-semibold text-slate-900">
                        {c.capitalTypeCode}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{formatRand(c.actualAmount)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-700">
                        {formatRand(c.budgetAmount)}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {formatPct(c.shareOfActualPct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Top Capital Functions — {infra.demarcationCode} (FY{infra.financialYearEnd})
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Function</th>
                    <th className="py-2 pr-3 text-right">NEW</th>
                    <th className="py-2 pr-3 text-right">RENEWAL</th>
                    <th className="py-2 pr-3 text-right">UPGRADING</th>
                    <th className="py-2 text-right">Total Capex</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {infra.topCapitalFunctions.map((fn) => (
                    <tr key={fn.functionCode} className="hover:bg-slate-50">
                      <td className="py-2 pr-3">
                        <span className="font-mono text-slate-600">{fn.functionCode}</span>{' '}
                        <span className="font-medium text-slate-900">{fn.functionLabel}</span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{formatRand(fn.newAmount)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{formatRand(fn.renewalAmount)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{formatRand(fn.upgradingAmount)}</td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {formatRand(fn.totalAmount)}
                      </td>
                    </tr>
                  ))}
                  {infra.topCapitalFunctions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-600">
                        No capital expenditure function records available for {infra.demarcationCode} in FY
                        {infra.financialYearEnd}.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-slate-600">{infra.attributionNotice}</p>
          </div>
        </div>
      ) : null}

      {!loading && view === 'maintenance' && infra ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>{infra.methodologyNotice}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total Repairs &amp; Maintenance ({infra.actualBasis ?? '—'})
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatRandCompact(infra.repairsMaintenanceTotal)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(infra.repairsMaintenanceTotal)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                PPE &amp; Investment Property (0220 + 0230)
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatRandCompact(infra.ppeAndInvestmentProperty)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-600">
                {formatRand(infra.ppeAndInvestmentProperty)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                R&amp;M as % of PPE &amp; Inv. Property (M360)
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900">
                {formatPct(infra.repairsMaintenancePctPpe)}
              </div>
              <div className="mt-1 text-[11px] text-slate-600">
                Analytical indicator (not an official Circular 71 norm)
              </div>
            </div>
          </div>

          {infra.repairsMaintenanceItems.length > 0 ? (
            <ResearchChart
              title={`Repairs & Maintenance Breakdown — ${infra.demarcationCode} FY${infra.financialYearEnd} (R m)`}
              unit="R m"
              categories={infra.repairsMaintenanceItems.map((i) => `${i.itemCode} ${i.itemLabel}`)}
              series={[
                {
                  name: `Actual (${infra.actualBasis ?? '—'})`,
                  values: infra.repairsMaintenanceItems.map((i) => toMillions(i.actualAmount)),
                },
                {
                  name: `Budget (${infra.budgetBasis ?? '—'})`,
                  values: infra.repairsMaintenanceItems.map((i) => toMillions(i.budgetAmount)),
                },
              ]}
            />
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Repairs &amp; Maintenance by Cost Category (`repmaint_v2`, line_item only)
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Maintenance Category</th>
                    <th className="py-2 pr-3 text-right">Actual (ZAR)</th>
                    <th className="py-2 pr-3 text-right">Budget (ZAR)</th>
                    <th className="py-2 text-right">Share of R&amp;M %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {infra.repairsMaintenanceItems.map((rm) => (
                    <tr key={rm.itemCode} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-mono text-slate-600">{rm.itemCode}</td>
                      <td className="py-2 pr-3 font-medium text-slate-900">{rm.itemLabel}</td>
                      <td className="py-2 pr-3 text-right font-mono">{formatRand(rm.actualAmount)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-700">
                        {formatRand(rm.budgetAmount)}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {formatPct(rm.shareOfActualPct)}
                      </td>
                    </tr>
                  ))}
                  {infra.repairsMaintenanceItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-600">
                        No repairs and maintenance records available for {infra.demarcationCode} in FY
                        {infra.financialYearEnd}.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-slate-600">{infra.attributionNotice}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
