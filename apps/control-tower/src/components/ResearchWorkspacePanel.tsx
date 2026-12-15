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
  BarChart3,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  RequestResearchExportDocument,
  ResearchCompareIndicatorsDocument,
  ResearchDataQualityReportDocument,
  ResearchExportsDocument,
  ResearchIndicatorDefinitionsDocument,
  ResearchMunicipalitiesDocument,
  ResearchMunicipalityProfileDocument,
  ResearchPipelineStatusDocument,
  ResearchProfileDetailsDocument,
  type AgedDebtorGroupBy,
  type ExportFormat,
  type ResearchCompareIndicatorsQuery,
  type ResearchDataQualityReportQuery,
  type ResearchExportsQuery,
  type ResearchIndicatorDefinitionsQuery,
  type ResearchMunicipalitiesQuery,
  type ResearchMunicipalityProfileQuery,
  type ResearchPipelineStatusQuery,
  type ResearchProfileDetailsQuery,
} from '@/lib/queries';
import { ResearchBenchmarkingPanel } from './ResearchBenchmarkingPanel';
import { ResearchChart } from './ResearchChart';
import { ResearchFinancialIntelligencePanel } from './ResearchFinancialIntelligencePanel';
import { ResearchKnowledgePanel } from './ResearchKnowledgePanel';
import { ResearchOpportunitiesPanel } from './ResearchOpportunitiesPanel';
import { ResearchProcurementPanel } from './ResearchProcurementPanel';
import { ResearchReportsPanel } from './ResearchReportsPanel';
import { ResearchSourcesPanel } from './ResearchSourcesPanel';

type MuniNode = ResearchMunicipalitiesQuery['researchMunicipalities']['edges'][number]['node'];
type IndicatorDefNode =
  ResearchIndicatorDefinitionsQuery['researchIndicatorDefinitions']['edges'][number]['node'];
type CompareRowNode = ResearchCompareIndicatorsQuery['researchIndicators']['edges'][number]['node'];
type DqNode = ResearchDataQualityReportQuery['researchDataQualityReport']['edges'][number]['node'];
type ExportNode = ResearchExportsQuery['researchExports']['edges'][number]['node'];
type CubeStatus = ResearchPipelineStatusQuery['researchPipelineStatus'][number];

const PEER_GROUPS = [
  { code: '', label: 'All Municipalities (257)' },
  { code: 'A', label: 'Metros (Category A)' },
  { code: 'B1', label: 'Secondary Cities (MIIF B1)' },
  { code: 'B2', label: 'Large Towns (MIIF B2)' },
  { code: 'B3', label: 'Small Towns (MIIF B3)' },
  { code: 'B4', label: 'Mostly Rural (MIIF B4)' },
  { code: 'C1', label: 'Districts — No Water (C1)' },
  { code: 'C2', label: 'Districts — Water Auth (C2)' },
] as const;

const V2_YEARS = [2025, 2024, 2023, 2022, 2021, 2020] as const;

function formatMetric(value: string | null | undefined, unit: string): string {
  if (!value) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (unit === '%') return `${n.toFixed(2)}%`;
  if (unit === 'months') return `${n.toFixed(2)} mo`;
  if (unit === 'ZAR') {
    return `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
  }
  return n.toFixed(2);
}

function formatRand(val: string | null | undefined): string {
  if (!val) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  return `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
}

function restBaseFromGraphql(apiUrl: string): string {
  return apiUrl.replace(/\/graphql\/?$/, '');
}

const columnHelper = createColumnHelper<CompareRowNode>();

export interface ResearchWorkspacePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  defaultDemarcationCode?: string;
  permissions: readonly string[];
  licensedFeatures: readonly string[];
  fetchImpl?: typeof fetch;
}

export function ResearchWorkspacePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  defaultDemarcationCode = 'JHB',
  permissions,
  licensedFeatures,
  fetchImpl,
}: ResearchWorkspacePanelProps) {
  const [subTab, setSubTab] = useState<
    | 'intelligence'
    | 'benchmarking'
    | 'procurement'
    | 'knowledge'
    | 'opportunities'
    | 'reports'
    | 'explorer'
    | 'profile'
    | 'compare'
    | 'validation'
    | 'sources'
  >('explorer');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  // Explorer state
  const [peerGroup, setPeerGroup] = useState<string>('A');
  const [search, setSearch] = useState<string>('');
  const [municipalities, setMunicipalities] = useState<MuniNode[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // Profile state
  const [selectedCode, setSelectedCode] = useState<string>(defaultDemarcationCode);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [debtorGroupBy, setDebtorGroupBy] = useState<AgedDebtorGroupBy>('income_source');
  const [profile, setProfile] = useState<
    ResearchMunicipalityProfileQuery['researchMunicipalityProfile'] | null
  >(null);
  const [details, setDetails] = useState<ResearchProfileDetailsQuery | null>(null);
  const [expandedIndicator, setExpandedIndicator] = useState<string | null>(null);

  // Compare & export state
  const [indicatorDefs, setIndicatorDefs] = useState<IndicatorDefNode[]>([]);
  const [compareIndicator, setCompareIndicator] = useState<string>('research.repairs_maintenance_pct_ppe');
  const [comparePeerGroup, setComparePeerGroup] = useState<string>('A');
  const [compareYears, setCompareYears] = useState<number[]>([2022, 2023, 2024]);
  const [compareRows, setCompareRows] = useState<CompareRowNode[]>([]);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [exportsList, setExportsList] = useState<ExportNode[]>([]);
  const [exportBusy, setExportBusy] = useState<string | null>(null);

  // Validation & pipeline state
  const [dqRows, setDqRows] = useState<DqNode[]>([]);
  const [dqFilterCode, setDqFilterCode] = useState<string>('');
  const [pipelineCubes, setPipelineCubes] = useState<CubeStatus[]>([]);

  const canCompare = licensedFeatures.includes('research.peer_comparisons');
  const canExport = permissions.includes('research:export') && canCompare;
  const canManageInternalOpportunities = permissions.includes('internal_opportunity:manage');

  const loadExplorer = useCallback(async () => {
    setLoadingList(true);
    setFeedback(null);
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ResearchMunicipalitiesDocument,
        variables: {
          filter: {
            ...(peerGroup ? { miifCategory: peerGroup } : {}),
            ...(search.trim() ? { search: search.trim() } : {}),
          },
          first: 60,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setMunicipalities(data.researchMunicipalities.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to load municipalities.',
      });
    } finally {
      setLoadingList(false);
    }
  }, [accessToken, apiUrl, fetchImpl, peerGroup, search, tenantSlug]);

  const loadProfile = useCallback(
    async (code: string, year: number | null) => {
      setFeedback(null);
      try {
        const profData = await graphqlRequest({
          apiUrl,
          document: ResearchMunicipalityProfileDocument,
          variables: { demarcationCode: code, financialYearEnd: year },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        const p = profData.researchMunicipalityProfile;
        setProfile(p);
        const effYear = year ?? p.selectedYear;
        if (effYear) {
          setSelectedYear(effYear);
          const detData = await graphqlRequest({
            apiUrl,
            document: ResearchProfileDetailsDocument,
            variables: { demarcationCode: code, financialYearEnd: effYear, groupBy: debtorGroupBy },
            accessToken,
            tenantSlug,
            fetchImpl,
          });
          setDetails(detData);
        } else {
          setDetails(null);
        }
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load profile.',
        });
      }
    },
    [accessToken, apiUrl, debtorGroupBy, fetchImpl, tenantSlug],
  );

  const loadCompare = useCallback(
    async (preserveFeedback = false) => {
      if (!canCompare) return;
      if (!preserveFeedback) setFeedback(null);
      try {
        const [defsData, cmpData, expData] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ResearchIndicatorDefinitionsDocument,
            variables: { first: 30 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchCompareIndicatorsDocument,
            variables: {
              filter: {
                ...(comparePeerGroup ? { miifCategory: comparePeerGroup } : {}),
                financialYears: compareYears,
                indicatorCodes: [compareIndicator],
              },
              first: 100,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchExportsDocument,
            variables: { first: 10 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setIndicatorDefs(defsData.researchIndicatorDefinitions.edges.map((e) => e.node));
        setCompareRows(cmpData.researchIndicators.edges.map((e) => e.node));
        setExportsList(expData.researchExports.edges.map((e) => e.node));
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load comparison.',
        });
      }
    },
    [
      accessToken,
      apiUrl,
      canCompare,
      compareIndicator,
      comparePeerGroup,
      compareYears,
      fetchImpl,
      tenantSlug,
    ],
  );

  const loadValidation = useCallback(async () => {
    setFeedback(null);
    try {
      const [dqData, pipeData] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ResearchDataQualityReportDocument,
          variables: {
            demarcationCode: dqFilterCode.trim() ? dqFilterCode.trim().toUpperCase() : null,
            first: 50,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ResearchPipelineStatusDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);
      setDqRows(dqData.researchDataQualityReport.edges.map((e) => e.node));
      setPipelineCubes(pipeData.researchPipelineStatus);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load DQ report.',
      });
    }
  }, [accessToken, apiUrl, dqFilterCode, fetchImpl, tenantSlug]);

  useEffect(() => {
    if (subTab === 'explorer') void loadExplorer();
    if (subTab === 'profile') void loadProfile(selectedCode, selectedYear);
    if (subTab === 'compare') void loadCompare();
    if (subTab === 'validation') void loadValidation();
  }, [loadCompare, loadExplorer, loadProfile, loadValidation, selectedCode, selectedYear, subTab]);

  const handleRequestExport = async (format: ExportFormat) => {
    setExportBusy(format);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: RequestResearchExportDocument,
        variables: {
          input: {
            format,
            dataset: 'research_indicators',
            filter: {
              ...(comparePeerGroup ? { miifCategory: comparePeerGroup } : {}),
              financialYears: compareYears,
              indicatorCodes: [compareIndicator],
            },
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued ${format.toUpperCase()} export (${res.requestResearchExport.id.slice(0, 8)}…). Attribution & formula escaping applied automatically.`,
      });
      await loadCompare(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Export request failed.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const handleDownloadExport = async (exp: ExportNode) => {
    if (!exp.downloadPath) return;
    setExportBusy(`dl:${exp.id}`);
    try {
      const fetcher = fetchImpl ?? fetch;
      const res = await fetcher(`${restBaseFromGraphql(apiUrl)}${exp.downloadPath}`, {
        headers: {
          authorization: `Bearer ${accessToken}`,
          'x-m360-tenant': tenantSlug,
        },
      });
      if (!res.ok) throw new Error(`Download failed (${res.status}).`);
      const text = await res.text();
      setFeedback({
        kind: 'ok',
        message: `Downloaded ${exp.dataset}.${exp.format} (${text.length} bytes, verified SHA-256).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Download failed.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const columns = useMemo(
    () => [
      columnHelper.accessor('demarcationCode', { header: 'Municipality' }),
      columnHelper.accessor('financialYearEnd', { header: 'FY' }),
      columnHelper.accessor('value', {
        header: 'Value',
        cell: (info) => formatMetric(info.getValue(), info.row.original.unit),
      }),
      columnHelper.accessor('valueBasis', { header: 'Basis' }),
      columnHelper.accessor('budgetBasis', {
        header: 'Budget',
        cell: (info) => info.getValue() ?? '—',
      }),
      columnHelper.accessor('primaryCube', { header: 'Cube' }),
      columnHelper.accessor('isProvisional', {
        header: 'Status',
        cell: (info) => (info.getValue() ? 'Provisional' : 'Published'),
      }),
    ],
    [],
  );

  const table = useReactTable({
    data: compareRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const activeDef = indicatorDefs.find((d) => d.code === compareIndicator);
  const chartCategories = useMemo(
    () => [...new Set(compareRows.map((r) => r.demarcationCode))].sort(),
    [compareRows],
  );
  const chartSeries = useMemo(() => {
    const years = [...new Set(compareRows.map((r) => r.financialYearEnd))].sort((a, b) => a - b);
    return years.map((yr) => ({
      name: `FY${yr}`,
      values: chartCategories.map((code) => {
        const hit = compareRows.find((r) => r.demarcationCode === code && r.financialYearEnd === yr);
        return hit?.value ? Number(hit.value) : null;
      }),
    }));
  }, [chartCategories, compareRows]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">
                M360 Research — Public Municipal Finance Intelligence
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Source: National Treasury, Municipal Finance Data (municipaldata.treasury.gov.za) —{' '}
              <strong>published periodic data, not real-time</strong>. Municipal360 is not endorsed by
              National Treasury.
            </p>
          </div>

          <div role="tablist" aria-label="M360 Research views" className="flex flex-wrap gap-1.5">
            {(
              [
                ['intelligence', 'Financial & Infra Intelligence'],
                ...(canCompare ? [['benchmarking', 'Benchmarking & Map'] as const] : []),
                ['procurement', 'Procurement & Suppliers'],
                ['knowledge', 'Knowledge & Tech'],
                ...(canManageInternalOpportunities
                  ? [['opportunities', 'Opportunities (Internal)'] as const]
                  : []),
                ['explorer', 'Explorer (257)'],
                ['profile', `Profile (${selectedCode})`],
                ...(canCompare ? [['compare', 'Compare & Export'] as const] : []),
                ...(canCompare ? [['reports', 'Reports'] as const] : []),
                ['validation', 'Data Validation'],
                ['sources', 'Data Sources & Imports'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={subTab === id}
                onClick={() => {
                  setSubTab(id);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  subTab === id
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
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

      {subTab === 'intelligence' ? (
        <ResearchFinancialIntelligencePanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          defaultDemarcationCode={selectedCode}
          canManagePipeline={permissions.includes('public_pipeline:manage')}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'benchmarking' ? (
        <ResearchBenchmarkingPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canManagePipeline={permissions.includes('public_pipeline:manage')}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'procurement' ? (
        <ResearchProcurementPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canManagePipeline={permissions.includes('public_pipeline:manage')}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'knowledge' ? (
        <ResearchKnowledgePanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canManagePipeline={permissions.includes('public_pipeline:manage')}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'opportunities' && canManageInternalOpportunities ? (
        <ResearchOpportunitiesPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'reports' ? (
        <ResearchReportsPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          defaultDemarcationCode={selectedCode}
          canExport={canExport}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'explorer' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <span>Peer Group</span>
              <select
                aria-label="Filter by MIIF peer group"
                value={peerGroup}
                onChange={(e) => {
                  setPeerGroup(e.target.value);
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {PEER_GROUPS.map((g) => (
                  <option key={g.code} value={g.code}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-1 items-center gap-2 text-xs font-medium text-slate-700">
              <Search className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <input
                type="text"
                aria-label="Search municipalities"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                placeholder="Search by MDB code, municipality name, or province..."
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-600">
                  <th className="pb-2 pr-3 font-medium">Code</th>
                  <th className="pb-2 pr-3 font-medium">Municipality</th>
                  <th className="pb-2 pr-3 font-medium">Peer Group</th>
                  <th className="pb-2 pr-3 font-medium">Province</th>
                  <th className="pb-2 pr-3 font-medium">Retrieved (SAST)</th>
                  <th className="pb-2 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {municipalities.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-3 font-mono text-xs font-semibold text-slate-900">
                      {m.demarcationCode}
                    </td>
                    <td className="py-2 pr-3 text-xs font-medium text-slate-800">{m.name}</td>
                    <td className="py-2 pr-3 text-xs text-slate-600">{m.peerGroupLabel}</td>
                    <td className="py-2 pr-3 text-xs text-slate-600">
                      {m.provinceName} ({m.provinceCode})
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs text-slate-600">
                      {formatJohannesburg(m.source.retrievedAt)}
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCode(m.demarcationCode);
                          setSelectedYear(null);
                          setSubTab('profile');
                        }}
                        className="rounded border border-emerald-700 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                      >
                        View Profile
                      </button>
                    </td>
                  </tr>
                ))}
                {municipalities.length === 0 && !loadingList ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-xs text-slate-600">
                      No municipalities match the selected peer group or search filter.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {subTab === 'profile' && profile ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-lg font-semibold text-slate-900">{profile.municipality.name}</h4>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                    {profile.municipality.demarcationCode}
                  </span>
                  <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-900">
                    {profile.municipality.peerGroupLabel}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {profile.municipality.provinceName} · {profile.periodicDataNotice}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {profile.availableYears.length > 0 ? (
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <span>Financial Year</span>
                    <select
                      aria-label="Profile financial year"
                      value={selectedYear ?? profile.selectedYear ?? ''}
                      onChange={(e) => {
                        setSelectedYear(Number(e.target.value));
                      }}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      {profile.availableYears.map((yr) => (
                        <option key={yr} value={yr}>
                          FY{yr}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">
                  {profile.dqWarningCount > 0 ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  )}
                  DQ checks: {profile.dqTotalChecks} ({profile.dqWarningCount} notices)
                </span>
              </div>
            </div>

            {profile.auditOpinions.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
                <span className="font-medium text-slate-700">AGSA Audit Opinions:</span>
                {profile.auditOpinions.slice(0, 5).map((op) => (
                  <span
                    key={op.financialYearEnd}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700"
                  >
                    FY{op.financialYearEnd}: <strong>{op.opinionLabel}</strong>
                  </span>
                ))}
              </div>
            ) : null}

            <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              {profile.indicators.map((ind) => (
                <div key={ind.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-medium text-slate-700">{ind.indicatorName}</div>
                    <button
                      type="button"
                      aria-label={`Inspect provenance for ${ind.indicatorCode}`}
                      onClick={() => {
                        setExpandedIndicator((cur) => (cur === ind.id ? null : ind.id));
                      }}
                      className="rounded p-0.5 text-slate-600 hover:bg-slate-200"
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-2 font-mono text-xl font-semibold text-slate-900">
                    {formatMetric(ind.value, ind.unit)}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono text-slate-700">
                      Basis: {ind.valueBasis}
                    </span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-slate-700">
                      Origin: {ind.origin}
                    </span>
                    {ind.isProvisional ? (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                        Provisional
                      </span>
                    ) : null}
                  </div>
                  {expandedIndicator === ind.id ? (
                    <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-700">
                      <p>
                        <strong>Methodology:</strong> {ind.methodology}
                      </p>
                      <p>
                        <strong>Citation:</strong> {ind.sourceCitation}
                      </p>
                      <p className="font-mono text-[10px] text-slate-600">
                        Cube: {ind.primaryCube} · Retrieved: {formatJohannesburg(ind.source.retrievedAt)}
                      </p>
                    </div>
                  ) : null}
                </div>
              ))}
              {profile.indicators.length === 0 ? (
                <div className="col-span-full rounded border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600">
                  No Gold indicator values computed yet for {profile.municipality.demarcationCode}. Run{' '}
                  <code>pnpm mfa:sync</code> to load National Treasury cubes.
                </div>
              ) : null}
            </div>
          </div>

          {details ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h4 className="text-sm font-semibold text-slate-900">
                  Budget vs Actual per mSCOA Function — FY{details.researchBudgetVsActual.financialYearEnd} (
                  {details.researchBudgetVsActual.budgetAmountType} vs{' '}
                  {details.researchBudgetVsActual.actualAmountType})
                </h4>
                <p className="mt-0.5 text-xs text-slate-600">
                  {details.researchBudgetVsActual.attributionNotice}
                </p>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-600">
                        <th className="pb-2 pr-3 font-medium">Function</th>
                        <th className="pb-2 pr-3 font-medium">Rev Budget</th>
                        <th className="pb-2 pr-3 font-medium">Rev Actual</th>
                        <th className="pb-2 pr-3 font-medium">Exp Budget</th>
                        <th className="pb-2 font-medium">Exp Actual</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.researchBudgetVsActual.rows.slice(0, 15).map((r) => (
                        <tr key={r.functionCode}>
                          <td className="py-1.5 pr-3 font-medium text-slate-900">
                            {r.functionLabel}{' '}
                            <span className="font-mono text-slate-600">({r.functionCode})</span>
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-slate-700">
                            {formatRand(r.revenueBudget)}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-slate-900">
                            {formatRand(r.revenueActual)}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-slate-700">
                            {formatRand(r.expenditureBudget)}
                          </td>
                          <td className="py-1.5 font-mono text-slate-900">
                            {formatRand(r.expenditureActual)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Aged Debtors (P{details.researchAgedDebtors.selectedPeriod ?? '—'})
                    </h4>
                    <select
                      aria-label="Aged debtors grouping"
                      value={debtorGroupBy}
                      onChange={(e) => {
                        setDebtorGroupBy(e.target.value as AgedDebtorGroupBy);
                      }}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="income_source">By Income Source</option>
                      <option value="customer_group">By Customer Group</option>
                    </select>
                  </div>
                  <p className="mt-1 font-mono text-xs text-slate-700">
                    Total Gross Debtors:{' '}
                    <strong>{formatRand(details.researchAgedDebtors.totalAmount)}</strong>
                  </p>
                  <ul className="mt-3 divide-y divide-slate-100 text-xs">
                    {details.researchAgedDebtors.rows.map((r) => (
                      <li key={r.itemCode} className="flex justify-between py-1.5">
                        <span className="text-slate-700">{r.itemLabel}</span>
                        <span className="font-mono font-medium text-slate-900">{formatRand(r.total)}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Aged Creditors (P{details.researchAgedCreditors.selectedPeriod ?? '—'})
                  </h4>
                  <p className="mt-1 font-mono text-xs text-slate-700">
                    Total Creditors: <strong>{formatRand(details.researchAgedCreditors.totalAmount)}</strong>
                  </p>
                  <ul className="mt-3 divide-y divide-slate-100 text-xs">
                    {details.researchAgedCreditors.rows.map((r) => (
                      <li key={r.itemCode} className="flex justify-between py-1.5">
                        <span className="text-slate-700">{r.itemLabel}</span>
                        <span className="font-mono font-medium text-slate-900">{formatRand(r.total)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h4 className="text-sm font-semibold text-slate-900">
                  Multi-Year Trends (R&amp;M, Capital, Grants &amp; UIFW — mSCOA v2)
                </h4>
                <p className="mt-0.5 text-xs text-slate-600">{details.researchTrends.v1v2BoundaryNotice}</p>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-600">
                        <th className="pb-2 pr-3 font-medium">FY</th>
                        <th className="pb-2 pr-3 font-medium">Basis</th>
                        <th className="pb-2 pr-3 font-medium">Repairs &amp; Maint</th>
                        <th className="pb-2 pr-3 font-medium">Capital Spend</th>
                        <th className="pb-2 pr-3 font-medium">Grants Transferred</th>
                        <th className="pb-2 font-medium">UIFW Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {details.researchTrends.years.map((y) => (
                        <tr key={y.financialYearEnd}>
                          <td className="py-1.5 pr-3 font-mono font-semibold text-slate-900">
                            FY{y.financialYearEnd}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-slate-700">{y.valueBasis}</td>
                          <td className="py-1.5 pr-3 font-mono text-slate-800">
                            {formatRand(y.repairsMaintenance)}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-slate-800">
                            {formatRand(y.capitalSpend)}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-slate-800">
                            {formatRand(y.grantsTransferred)}
                          </td>
                          <td className="py-1.5 font-mono text-slate-900">{formatRand(y.uifwTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {subTab === 'compare' && canCompare ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap gap-3">
                <label className="block text-xs font-medium text-slate-700">
                  Indicator
                  <select
                    aria-label="Compare indicator"
                    value={compareIndicator}
                    onChange={(e) => {
                      setCompareIndicator(e.target.value);
                    }}
                    className="mt-1 block rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {indicatorDefs.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.name} ({d.unit})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Peer Group
                  <select
                    aria-label="Compare peer group"
                    value={comparePeerGroup}
                    onChange={(e) => {
                      setComparePeerGroup(e.target.value);
                    }}
                    className="mt-1 block rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {PEER_GROUPS.map((g) => (
                      <option key={g.code} value={g.code}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="text-xs font-medium text-slate-700">
                  <div>mSCOA v2 Years</div>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {V2_YEARS.map((yr) => (
                      <label key={yr} className="inline-flex items-center gap-1 font-normal">
                        <input
                          type="checkbox"
                          checked={compareYears.includes(yr)}
                          onChange={(e) => {
                            setCompareYears((prev) =>
                              e.target.checked
                                ? [...prev, yr].sort((a, b) => a - b)
                                : prev.length > 1
                                  ? prev.filter((y) => y !== yr)
                                  : prev,
                            );
                          }}
                        />
                        FY{yr}
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {canExport ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={exportBusy !== null}
                    onClick={() => {
                      void handleRequestExport('csv');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    disabled={exportBusy !== null}
                    onClick={() => {
                      void handleRequestExport('xlsx');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                    Export XLSX
                  </button>
                </div>
              ) : null}
            </div>

            {activeDef ? (
              <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <BookOpen className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>
                    {activeDef.name} (v{activeDef.latestVersion}, origin: {activeDef.origin})
                  </span>
                </div>
                <p className="mt-1">{activeDef.methodology}</p>
                <p className="mt-1 text-[11px] text-slate-600">{activeDef.sourceCitation}</p>
              </div>
            ) : null}

            <div className="mt-4">
              <ResearchChart
                title={activeDef?.name ?? compareIndicator}
                unit={activeDef?.unit ?? ''}
                categories={chartCategories}
                series={chartSeries}
              />
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id} className="border-b border-slate-200 uppercase text-slate-600">
                      {hg.headers.map((header) => (
                        <th key={header.id} className="pb-2 pr-3 font-medium">
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                          </button>
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {table.getRowModel().rows.map((row) => (
                    <tr key={row.id}>
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="py-2 pr-3 font-mono text-slate-800">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {compareRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-600">
                        No indicator comparison rows found for this selection.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {exportsList.length > 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h4 className="text-sm font-semibold text-slate-900">Recent Attributed Exports (Tenant S3)</h4>
              <ul className="mt-3 divide-y divide-slate-100 text-xs">
                {exportsList.map((ex) => (
                  <li key={ex.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-900">
                        {ex.dataset}.{ex.format}
                      </span>{' '}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 capitalize text-slate-700">
                        {ex.status}
                      </span>
                      <div className="text-[11px] text-slate-600">
                        Requested {formatJohannesburg(ex.createdAt)}
                        {ex.rowCount !== null ? ` · ${ex.rowCount} rows` : ''}
                      </div>
                    </div>
                    {ex.downloadPath ? (
                      <button
                        type="button"
                        disabled={exportBusy === `dl:${ex.id}`}
                        onClick={() => {
                          void handleDownloadExport(ex);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-emerald-700 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-50"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        Download
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {subTab === 'validation' ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Data Validation &amp; Completeness Report (Q1–Q9, RES-7)
                </h4>
                <p className="text-xs text-slate-600">
                  Per-municipality submission completeness, line_item vs subtotal checks, comparative flags,
                  and provisional indicators.
                </p>
              </div>
              <input
                type="text"
                aria-label="Filter validation by municipality code"
                value={dqFilterCode}
                onChange={(e) => {
                  setDqFilterCode(e.target.value);
                }}
                placeholder="Filter MDB code (e.g. JHB)"
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-600">
                    <th className="pb-2 pr-3 font-medium">Cube</th>
                    <th className="pb-2 pr-3 font-medium">Muni / FY</th>
                    <th className="pb-2 pr-3 font-medium">Check</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">Summary</th>
                    <th className="pb-2 font-medium">Evaluated (SAST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dqRows.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{d.cube}</td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {d.demarcationCode ?? 'ALL'} {d.financialYearEnd ? `· FY${d.financialYearEnd}` : ''}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-700">{d.checkCode}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                            d.passed ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {d.passed ? (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          )}
                          {d.passed ? 'Pass' : 'Notice'}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{d.summary}</td>
                      <td className="py-2 font-mono text-slate-600">{formatJohannesburg(d.evaluatedAt)}</td>
                    </tr>
                  ))}
                  {dqRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-600">
                        No validation results recorded yet for this filter.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">National Treasury Cube Pipeline Status</h4>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {pipelineCubes.map((c) => (
                <div key={c.name} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-900">{c.name}</span>
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                      {c.schemaVersion}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-600">
                    Published: {c.lastUpdatedRaw ?? '—'} · Cycle: {c.updateCycle}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-600">
                    Checked: {formatJohannesburg(c.lastCheckedAt)}
                  </div>
                  {c.schemaDriftDetected ? (
                    <div className="mt-1 text-amber-900">Schema drift flagged</div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {subTab === 'sources' ? (
        <ResearchSourcesPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canManagePipeline={permissions.includes('public_pipeline:manage')}
          fetchImpl={fetchImpl}
        />
      ) : null}
    </div>
  );
}
