'use client';

import { CheckCircle2, Download, FileSpreadsheet, FileText, Info, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  RequestResearchExportDocument,
  ResearchExportsDocument,
  type ExportFormat,
  type ResearchExportsQuery,
} from '@/lib/queries';

type ExportJobNode = ResearchExportsQuery['researchExports']['edges'][number]['node'];

type ReportDatasetKey =
  | 'research_municipal_dossier'
  | 'research_indicators'
  | 'research_budget_vs_actual'
  | 'research_benchmarks'
  | 'research_procurement'
  | 'research_dq_report';

const REPORT_PACKS: readonly {
  key: ReportDatasetKey;
  title: string;
  description: string;
  sheetsHint: string;
}[] = [
  {
    key: 'research_municipal_dossier',
    title: 'Municipal Intelligence Executive Dossier',
    description:
      '7-sheet attributed executive workbook covering Executive Summary, 10 Financial Indicators, Peer Benchmarks, OCDS Procurement & Suppliers, Technology Landscape, Page-Referenced Findings, and Attribution & Provenance.',
    sheetsHint: '7 XLSX sheets / sectioned CSV',
  },
  {
    key: 'research_indicators',
    title: 'Financial Indicators Comparison Pack',
    description:
      'All versioned Gold municipal financial indicators across selected metros and financial years with methodology origin and value basis.',
    sheetsHint: 'Data + Attribution tab',
  },
  {
    key: 'research_budget_vs_actual',
    title: 'Budget vs Actual Variance Pack',
    description:
      'mSCOA functional revenue and expenditure budget-to-actual variances (ADJB vs AUDA) without subtotal double-counting.',
    sheetsHint: 'Data + Attribution tab',
  },
  {
    key: 'research_benchmarks',
    title: 'Municipal Peer Benchmarks Pack',
    description:
      'Peer-group comparative indicators (per-capita, per-household, raw) with Census 2022 denominators and boundary warnings (no composite scores).',
    sheetsHint: 'Data + Attribution tab',
  },
  {
    key: 'research_procurement',
    title: 'Procurement Intelligence Pack (OCDS)',
    description:
      'Public OCDS tenders, ICT categories, awards, and coverage limitation notes (undisclosed values left blank, never inferred).',
    sheetsHint: 'Data + Attribution tab',
  },
  {
    key: 'research_dq_report',
    title: 'Data Quality & Completeness Audit (Q1–Q9)',
    description:
      'Automated validation results across all National Treasury cubes verifying reconciliation, schema integrity, and completeness.',
    sheetsHint: 'Data + Attribution tab',
  },
];

const METROS = ['JHB', 'EKU', 'TSH', 'BUF', 'NMA', 'CPT', 'ETH', 'MAN'] as const;
const YEARS = [2025, 2024, 2023, 2022] as const;

function restBaseFromGraphql(apiUrl: string): string {
  return apiUrl.replace(/\/graphql\/?$/, '');
}

function statusBadgeClass(status: string): string {
  if (status === 'completed') return 'bg-emerald-100 text-emerald-900';
  if (status === 'failed') return 'bg-red-100 text-red-900';
  return 'bg-amber-100 text-amber-900';
}

export interface ResearchReportsPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  defaultDemarcationCode?: string;
  canExport: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Phase 2 Sprint 6 — Research Reporting & Multi-Section Executive Dossier Builder (§19).
 * Generates asynchronous attributed XLSX/CSV reports with OWASP formula-injection escaping,
 * SAST timestamps, and mandatory National Treasury / AGSA / Stats SA non-endorsement headers.
 */
export function ResearchReportsPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  defaultDemarcationCode = 'JHB',
  canExport,
  fetchImpl,
}: ResearchReportsPanelProps) {
  const [selectedPack, setSelectedPack] = useState<ReportDatasetKey>('research_municipal_dossier');
  const [demarcationCode, setDemarcationCode] = useState(defaultDemarcationCode);
  const [financialYearEnd, setFinancialYearEnd] = useState<number>(2023);
  const [includeSynthetic, setIncludeSynthetic] = useState(false);

  const [jobs, setJobs] = useState<ExportJobNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyFormat, setBusyFormat] = useState<ExportFormat | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchExportsDocument,
        variables: { first: 25 },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setJobs(res.researchExports.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load report generation history.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, tenantSlug]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  async function handleGenerate(format: ExportFormat) {
    setBusyFormat(format);
    setFeedback(null);
    try {
      const filter: Record<string, unknown> = {
        demarcationCode,
        demarcationCodes: [demarcationCode],
        financialYearEnd,
        financialYears: [financialYearEnd],
        peerGroupCode: 'A',
        metricCode: 'finance.operating_revenue',
        metricBasis: 'per_capita',
        includeSynthetic,
      };
      const res = await graphqlRequest({
        apiUrl,
        document: RequestResearchExportDocument,
        variables: {
          input: {
            dataset: selectedPack,
            format,
            filter,
          },
        },
        accessToken,
        tenantSlug,
        idempotencyKey: `report-${selectedPack}-${demarcationCode}-${financialYearEnd}-${format}-${Date.now()}`,
        fetchImpl,
      });
      await loadJobs();
      setFeedback({
        kind: 'ok',
        message: `Queued ${format.toUpperCase()} report "${selectedPack}" for ${demarcationCode} FY${financialYearEnd} (Job ${res.requestResearchExport.id.slice(0, 8)}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to queue report generation job.',
      });
    } finally {
      setBusyFormat(null);
    }
  }

  async function handleDownload(job: ExportJobNode) {
    if (!job.downloadPath) return;
    setFeedback(null);
    try {
      const url = `${restBaseFromGraphql(apiUrl)}${job.downloadPath}`;
      const res = await (fetchImpl ?? fetch)(url, {
        headers: {
          authorization: `Bearer ${accessToken}`,
          'x-m360-tenant': tenantSlug,
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `m360-${job.dataset}-${job.id.slice(0, 8)}.${job.format}`;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch {
      setFeedback({
        kind: 'error',
        message: 'Download failed — verify the report job has completed and your session is active.',
      });
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              M360 Research Reporting — Attributed Executive Dossiers &amp; Analytical Packs
            </h4>
            <p className="mt-1 text-xs text-slate-600">
              Generate asynchronous, formula-injection-safe CSV and multi-sheet XLSX reports stored securely
              in tenant object storage with full National Treasury, Stats SA, AGSA, and OCDS provenance.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadJobs();
            }}
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh Jobs
          </button>
        </div>

        <div
          role="note"
          className="mt-4 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <p>
            <strong>Mandatory Attribution &amp; Non-Endorsement Header (AGENTS.md C6, C10):</strong> Every
            generated report includes an <em>Attribution &amp; Provenance</em> worksheet/footer stating that
            figures are published periodic municipal data (not real-time), that missing values are left blank
            (never coerced to zero), and that Municipal360 is not endorsed or certified by National Treasury
            or AGSA.
          </p>
        </div>

        {/* Report Pack Grid */}
        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {REPORT_PACKS.map((pack) => (
            <button
              key={pack.key}
              type="button"
              onClick={() => {
                setSelectedPack(pack.key);
              }}
              aria-pressed={selectedPack === pack.key}
              className={`rounded-lg border p-3.5 text-left transition ${
                selectedPack === pack.key
                  ? 'border-emerald-600 bg-emerald-50/50 ring-1 ring-emerald-600'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">{pack.title}</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  {pack.sheetsHint}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">{pack.description}</p>
            </button>
          ))}
        </div>

        {/* Parameters & Generate Actions */}
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex flex-col gap-1 text-xs text-slate-700">
              <span className="font-medium">Municipality</span>
              <select
                aria-label="Report municipality"
                value={demarcationCode}
                onChange={(e) => {
                  setDemarcationCode(e.target.value);
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {METROS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-700">
              <span className="font-medium">Financial Year</span>
              <select
                aria-label="Report financial year"
                value={financialYearEnd}
                onChange={(e) => {
                  setFinancialYearEnd(Number(e.target.value));
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    FY{y - 1}/{String(y).slice(-2)}
                  </option>
                ))}
              </select>
            </label>

            <label className="mt-5 flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeSynthetic}
                onChange={(e) => {
                  setIncludeSynthetic(e.target.checked);
                }}
              />
              <span>Include synthetic demonstration records</span>
            </label>
          </div>

          {canExport ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyFormat !== null}
                onClick={() => {
                  void handleGenerate('xlsx');
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                {busyFormat === 'xlsx' ? 'Queueing XLSX...' : 'Generate Multi-Sheet XLSX'}
              </button>
              <button
                type="button"
                disabled={busyFormat !== null}
                onClick={() => {
                  void handleGenerate('csv');
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                {busyFormat === 'csv' ? 'Queueing CSV...' : 'Generate Attributed CSV'}
              </button>
            </div>
          ) : (
            <p className="text-xs text-amber-800">
              Export permission (`research:export` + `research.peer_comparisons`) is required to generate
              reports.
            </p>
          )}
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

      {/* Report Export Job Queue */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          Generated Reports &amp; Export History ({jobs.length})
        </h5>
        {loading ? (
          <p className="mt-3 text-xs text-slate-500">Loading export jobs...</p>
        ) : jobs.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            No reports generated yet. Select a report pack above and click Generate.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 pr-3 font-semibold">Report Pack</th>
                  <th className="py-2 pr-3 font-semibold">Format</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Rows</th>
                  <th className="py-2 pr-3 font-semibold">Requested (SAST)</th>
                  <th className="py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{job.dataset}</td>
                    <td className="py-2.5 pr-3 uppercase text-slate-700">{job.format}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass(
                          job.status,
                        )}`}
                      >
                        {job.status === 'completed' ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : null}
                        {job.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{job.rowCount ?? '—'}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{formatJohannesburg(job.createdAt)}</td>
                    <td className="py-2.5">
                      {job.status === 'completed' && job.downloadPath ? (
                        <button
                          type="button"
                          onClick={() => {
                            void handleDownload(job);
                          }}
                          className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          Download
                        </button>
                      ) : job.errorSummary ? (
                        <span className="text-[11px] text-red-700">{job.errorSummary}</span>
                      ) : (
                        <span className="text-[11px] text-slate-400">Processing...</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
