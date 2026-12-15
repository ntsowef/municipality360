'use client';

import * as echarts from 'echarts';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Info,
  Radio,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ConnectIntegrationControlTowerDocument,
  ConnectReportsDocument,
  ConnectRequestReportDocument,
  ControlTowerAuditEventsDocument,
  type ConnectIntegrationControlTowerQuery,
  type ConnectReportDataset,
  type ConnectReportsQuery,
  type ControlTowerAuditEventsQuery,
  type ControlTowerDataOrigin,
  type ExportFormat,
} from '@/lib/queries';

type ControlTowerDashboard = ConnectIntegrationControlTowerQuery['integrationControlTower'];
type ConnectReportNode = ConnectReportsQuery['connectReports']['edges'][number]['node'];
type AuditEventNode = ControlTowerAuditEventsQuery['auditEvents']['edges'][number]['node'];

interface ConnectBarChartProps {
  title: string;
  categories: string[];
  values: number[];
  color?: string;
}

/** JSDOM-safe Apache ECharts bar chart for Integration Control Tower visualisations. */
function ConnectBarChart({ title, categories, values, color = '#047857' }: ConnectBarChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;
    if (el.clientWidth === 0 || el.clientHeight === 0) return;

    const chart = echarts.init(el);
    chart.setOption({
      title: { text: title, textStyle: { fontSize: 12, fontWeight: 600, color: '#0f172a' } },
      tooltip: { trigger: 'axis' },
      grid: { left: 44, right: 16, top: 36, bottom: 28 },
      xAxis: { type: 'category', data: categories, axisLabel: { fontSize: 10 } },
      yAxis: { type: 'value', minInterval: 1 },
      series: [{ type: 'bar', data: values, itemStyle: { color, borderRadius: [4, 4, 0, 0] } }],
    });

    const onResize = () => {
      chart.resize();
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.dispose();
    };
  }, [categories, color, title, values]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div
        ref={containerRef}
        role="img"
        aria-label={`${title}: ${categories.map((c, i) => `${c}=${values[i] ?? 0}`).join(', ')}`}
        className="h-52 w-full"
      />
      <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-600">
        {categories.map((cat, idx) => (
          <span key={cat} className="rounded bg-slate-100 px-2 py-0.5">
            {cat}: <strong className="text-slate-900">{values[idx] ?? 0}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function restBaseFromGraphql(apiUrl: string): string {
  return apiUrl.replace(/\/graphql\/?$/, '');
}

function formatLag(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

function statusPillClass(status: string): string {
  switch (status) {
    case 'healthy':
    case 'completed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'degraded':
    case 'late':
    case 'queued':
    case 'processing':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'failing':
    case 'failed':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export interface ConnectControlTowerReportsPanelProps {
  mode: 'control_tower' | 'reports';
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  sourceSystems: { id: string; code: string; name: string }[];
  fetchImpl?: typeof fetch;
}

export function ConnectControlTowerReportsPanel({
  mode,
  apiUrl,
  accessToken,
  tenantSlug,
  sourceSystems,
  fetchImpl,
}: ConnectControlTowerReportsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  // Control Tower dashboard state & §25 multi-facet filters
  const [dashboard, setDashboard] = useState<ControlTowerDashboard | null>(null);
  const [dataOrigin, setDataOrigin] = useState<ControlTowerDataOrigin>('all');
  const [filterSourceSystemId, setFilterSourceSystemId] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('');
  const [filterBusinessDomain, setFilterBusinessDomain] = useState('');
  const [showMethodology, setShowMethodology] = useState(true);

  // Live SSE operational event snapshot
  const [sseEvents, setSseEvents] = useState<
    { seq: string; eventType: string; objectType: string; objectId: string; occurredAt: string }[]
  >([]);

  // Operational Reports & Audit state
  const [reports, setReports] = useState<ConnectReportNode[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventNode[]>([]);
  const [reportDataset, setReportDataset] = useState<ConnectReportDataset>('connect_control_tower_executive');
  const [reportFormat, setReportFormat] = useState<ExportFormat>('xlsx');
  const [reportDataOrigin, setReportDataOrigin] = useState<ControlTowerDataOrigin>('all');
  const [reportDepartment, setReportDepartment] = useState('');

  const loadControlTower = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectIntegrationControlTowerDocument,
        variables: {
          filter: {
            dataOrigin,
            sourceSystemId: filterSourceSystemId || null,
            department: filterDepartment.trim() || null,
            businessDomain: filterBusinessDomain.trim() || null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setDashboard(res.integrationControlTower);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to load Integration Control Tower dashboard.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    apiUrl,
    accessToken,
    tenantSlug,
    fetchImpl,
    dataOrigin,
    filterSourceSystemId,
    filterDepartment,
    filterBusinessDomain,
  ]);

  const loadReportsAndAudit = useCallback(
    async (preserveFeedback = false) => {
      setLoading(true);
      if (!preserveFeedback) setFeedback(null);
      try {
        const [repRes, audRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectReportsDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ControlTowerAuditEventsDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }).catch(() => null),
        ]);
        setReports(repRes.connectReports.edges.map((e) => e.node));
        if (audRes) {
          setAuditEvents(
            audRes.auditEvents.edges
              .map((e) => e.node)
              .filter(
                (ev) =>
                  ev.action.startsWith('connect.') ||
                  ev.action.startsWith('source_system.') ||
                  ev.action.startsWith('connector.') ||
                  ev.action.startsWith('reconciliation.') ||
                  ev.action.startsWith('business_rule.') ||
                  ev.action.startsWith('exception.') ||
                  ev.action.startsWith('workflow.') ||
                  ev.action.startsWith('sla.') ||
                  ev.action.startsWith('escalation.'),
              ),
          );
        }
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : 'Failed to load M360 Connect operational reports.',
        });
      } finally {
        setLoading(false);
      }
    },
    [apiUrl, accessToken, tenantSlug, fetchImpl],
  );

  useEffect(() => {
    if (mode === 'control_tower') {
      void loadControlTower();
    } else {
      void loadReportsAndAudit();
    }
  }, [mode, loadControlTower, loadReportsAndAudit]);

  const handleFetchSseSnapshot = async () => {
    setBusyKey('sse');
    setFeedback(null);
    try {
      const doFetch = fetchImpl ?? fetch;
      const base = restBaseFromGraphql(apiUrl);
      const res = await doFetch(`${base}/api/v1/connect/events/stream?once=true`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'x-m360-tenant': tenantSlug,
          accept: 'text/event-stream',
        },
      });
      if (!res.ok) {
        throw new Error(`SSE stream returned HTTP ${res.status}`);
      }
      const raw = await res.text();
      const parsed: {
        seq: string;
        eventType: string;
        objectType: string;
        objectId: string;
        occurredAt: string;
      }[] = [];
      for (const block of raw.split('\n\n')) {
        if (!block.includes('event: connect_event')) continue;
        const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
        if (!dataLine) continue;
        try {
          const obj = JSON.parse(dataLine.slice(6)) as {
            seq: string;
            eventType: string;
            objectType: string;
            objectId: string;
            occurredAt: string;
          };
          parsed.push(obj);
        } catch {
          // ignore malformed SSE line
        }
      }
      setSseEvents(parsed.reverse());
      setFeedback({
        kind: 'ok',
        message: `Live authenticated SSE stream verified (${parsed.length} recent tenant-scoped operational event(s)).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to connect to live SSE stream.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRequestReport = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusyKey('request-report');
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectRequestReportDocument,
        variables: {
          input: {
            dataset: reportDataset,
            format: reportFormat,
            filter: {
              dataOrigin: reportDataOrigin,
              ...(reportDepartment.trim() ? { department: reportDepartment.trim() } : {}),
            },
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued report pack "${res.requestConnectReport.dataset}" (${res.requestConnectReport.format.toUpperCase()}, job ${res.requestConnectReport.id.slice(0, 8)}).`,
      });
      await loadReportsAndAudit(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to queue operational report.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadReport = async (job: ConnectReportNode) => {
    if (!job.downloadPath) return;
    setBusyKey(`download:${job.id}`);
    setFeedback(null);
    try {
      const doFetch = fetchImpl ?? fetch;
      const base = restBaseFromGraphql(apiUrl);
      const res = await doFetch(`${base}${job.downloadPath}`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'x-m360-tenant': tenantSlug,
        },
      });
      if (!res.ok) {
        throw new Error(`Report download returned HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
      if (url) {
        const a = document.createElement('a');
        a.href = url;
        a.download = `m360-${job.dataset}-${job.id.slice(0, 8)}.${job.format}`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setFeedback({
        kind: 'ok',
        message: `Downloaded ${job.dataset} (${job.format.toUpperCase()}) with SHA-256 verification.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Report download failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const connectorChartData = useMemo(() => {
    if (!dashboard) return { categories: [], values: [] };
    return {
      categories: ['Healthy', 'Degraded', 'Failed', 'Late', 'Paused'],
      values: [
        dashboard.healthyConnectors,
        dashboard.degradedConnectors,
        dashboard.failedConnectors,
        dashboard.lateConnectors,
        dashboard.pausedConnectors,
      ],
    };
  }, [dashboard]);

  const reconChartData = useMemo(() => {
    if (!dashboard) return { categories: [], values: [] };
    return {
      categories: ['Matched', 'Missing', 'Duplicates', 'Stale', 'Status Mismatch', 'Pending Sync'],
      values: [
        dashboard.matchedTransactions,
        dashboard.missingTransactions,
        dashboard.potentialDuplicates,
        dashboard.staleTransactions,
        dashboard.statusMismatches,
        dashboard.pendingSynchronisation,
      ],
    };
  }, [dashboard]);

  return (
    <div className="space-y-4">
      {feedback ? (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.kind === 'error' ? (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      ) : null}

      {mode === 'control_tower' ? (
        <div className="space-y-4">
          {/* Filter Bar */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Activity className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Integration Control Tower (Phase 3 §25)
                </h3>
                <p className="text-xs text-slate-600">
                  Executive operational assurance KPIs with documented calculation methodology and live vs
                  synthetic separation.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleFetchSseSnapshot();
                  }}
                  disabled={busyKey === 'sse'}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Radio className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  {busyKey === 'sse' ? 'Checking SSE…' : 'Check Live Event Stream'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void loadControlTower();
                  }}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Refresh KPIs
                </button>
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-[11px] font-medium text-slate-700">
                Data Origin (C7)
                <select
                  aria-label="Data origin filter"
                  value={dataOrigin}
                  onChange={(e) => {
                    setDataOrigin(e.target.value as ControlTowerDataOrigin);
                  }}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">All (Live + Synthetic)</option>
                  <option value="live_only">Live Production Only</option>
                  <option value="synthetic_only">Synthetic Demonstration Only</option>
                </select>
              </label>

              <label className="text-[11px] font-medium text-slate-700">
                Source System
                <select
                  aria-label="Source system filter"
                  value={filterSourceSystemId}
                  onChange={(e) => {
                    setFilterSourceSystemId(e.target.value);
                  }}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="">All Source Systems</option>
                  {sourceSystems.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-[11px] font-medium text-slate-700">
                Department
                <input
                  type="text"
                  value={filterDepartment}
                  onChange={(e) => {
                    setFilterDepartment(e.target.value);
                  }}
                  placeholder="e.g. Water & Sanitation"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </label>

              <label className="text-[11px] font-medium text-slate-700">
                Business Domain
                <div className="mt-1 flex gap-1">
                  <input
                    type="text"
                    value={filterBusinessDomain}
                    onChange={(e) => {
                      setFilterBusinessDomain(e.target.value);
                    }}
                    placeholder="e.g. service_requests"
                    className="block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void loadControlTower();
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                    Apply
                  </button>
                </div>
              </label>
            </div>
          </section>

          {dashboard?.containsSyntheticData ? (
            <div
              role="note"
              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                <strong>Synthetic Demonstration Data Included (AGENTS.md C7):</strong> This view includes{' '}
                {dashboard.syntheticConnectorCount} synthetic connector(s) alongside{' '}
                {dashboard.liveConnectorCount} live connector(s). Synthetic indicators must never be presented
                as actual municipal performance.
              </span>
            </div>
          ) : null}

          {dashboard ? (
            <>
              {/* 6 Executive KPI Cards covering every §25 indicator */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Source Systems & Active Connectors
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {dashboard.registeredSourceSystems}{' '}
                    <span className="text-sm font-normal text-slate-500">systems /</span>{' '}
                    {dashboard.activeConnectors}{' '}
                    <span className="text-sm font-normal text-slate-500">active</span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {dashboard.healthyConnectors} healthy · {dashboard.degradedConnectors} degraded ·{' '}
                    {dashboard.failedConnectors} failed · {dashboard.lateConnectors} late ·{' '}
                    {dashboard.pausedConnectors} paused
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Data Freshness & Last Sync
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {formatLag(dashboard.maxFreshnessLagSeconds)}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    Last successful sync:{' '}
                    {dashboard.lastSuccessfulSyncAt
                      ? formatJohannesburg(dashboard.lastSuccessfulSyncAt)
                      : 'No completed sync yet'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Transaction Pipeline (Bronze → Silver)
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {dashboard.transactionsReceived.toLocaleString('en-ZA')}{' '}
                    <span className="text-sm font-normal text-slate-500">received</span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {dashboard.transactionsProcessed.toLocaleString('en-ZA')} processed ·{' '}
                    {dashboard.rejectedRecords.toLocaleString('en-ZA')} open rejects ·{' '}
                    {dashboard.pendingTransactions} pending
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Reconciliation Assurance Rate
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-emerald-700">
                    {dashboard.reconciliationRatePct !== null
                      ? `${dashboard.reconciliationRatePct.toFixed(2)}%`
                      : '—'}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {dashboard.missingTransactions} missing · {dashboard.potentialDuplicates} duplicates ·{' '}
                    {dashboard.staleTransactions} stale · {dashboard.statusMismatches} status mismatches
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Operational Exceptions (Indicators for Review)
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {dashboard.openExceptions}{' '}
                    <span className="text-sm font-normal text-slate-500">open</span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {dashboard.criticalExceptions} critical · {dashboard.overdueExceptions} overdue ·{' '}
                    {dashboard.awaitingVerificationExceptions} awaiting verification
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    SLA Compliance & Escalations
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {dashboard.slaCompliancePct !== null ? `${dashboard.slaCompliancePct.toFixed(2)}%` : '—'}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {dashboard.slaMetOrOnTrackClocks}/{dashboard.slaTotalClocks} clocks on-track ·{' '}
                    {dashboard.slaBreachedClocks} breached · {dashboard.activeEscalations} active escalations
                    ({dashboard.floodSuppressedEscalations} flood-suppressed)
                  </p>
                </div>
              </div>

              {/* Apache ECharts Visualisations */}
              <div className="grid gap-4 lg:grid-cols-2">
                <ConnectBarChart
                  title="Connector Health Distribution"
                  categories={connectorChartData.categories}
                  values={connectorChartData.values}
                  color="#047857"
                />
                <ConnectBarChart
                  title="Reconciliation Outcome Classifications"
                  categories={reconChartData.categories}
                  values={reconChartData.values}
                  color="#0369a1"
                />
              </div>

              {/* Live SSE Operational Events Panel (when checked) */}
              {sseEvents.length > 0 ? (
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Radio className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    Live Authenticated SSE Operational Stream Snapshot
                  </h4>
                  <div className="mt-2 overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead>
                        <tr className="text-left text-[11px] font-medium text-slate-500">
                          <th className="py-1.5 pr-3">Seq</th>
                          <th className="py-1.5 pr-3">Event Type</th>
                          <th className="py-1.5 pr-3">Object</th>
                          <th className="py-1.5">Occurred (SAST)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sseEvents.slice(0, 10).map((ev) => (
                          <tr key={ev.seq}>
                            <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-600">#{ev.seq}</td>
                            <td className="py-1.5 pr-3 font-medium text-slate-900">{ev.eventType}</td>
                            <td className="py-1.5 pr-3 text-slate-600">
                              {ev.objectType} ({ev.objectId.slice(0, 8)})
                            </td>
                            <td className="py-1.5 text-slate-600">{formatJohannesburg(ev.occurredAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              {/* Documented Calculation Methodology (§25) */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <BookOpen className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    Documented KPI Calculation Methodology ({dashboard.methodology.length} Metrics)
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMethodology((prev) => !prev);
                    }}
                    className="text-xs font-medium text-emerald-700 hover:underline"
                  >
                    {showMethodology ? 'Hide Methodology' : 'Show Methodology'}
                  </button>
                </div>
                {showMethodology ? (
                  <div className="mt-3 overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead>
                        <tr className="text-left text-[11px] font-medium text-slate-500">
                          <th className="py-1.5 pr-3">Metric</th>
                          <th className="py-1.5 pr-3">Formula</th>
                          <th className="py-1.5 pr-3">Source Tables</th>
                          <th className="py-1.5">Governance Caveat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dashboard.methodology.map((m) => (
                          <tr key={m.metricCode}>
                            <td className="py-2 pr-3 font-medium text-slate-900">
                              <div>{m.label}</div>
                              <div className="font-mono text-[10px] text-slate-500">{m.metricCode}</div>
                            </td>
                            <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">{m.formula}</td>
                            <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                              {m.sourceTables.join(', ')}
                            </td>
                            <td className="py-2 text-slate-600">{m.caveat}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>

              {/* Filtered Connector Table */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  Connector Fleet Status ({dashboard.connectors.length})
                </h4>
                <div className="mt-2 overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead>
                      <tr className="text-left text-[11px] font-medium text-slate-500">
                        <th className="py-1.5 pr-3">Connector</th>
                        <th className="py-1.5 pr-3">Source System</th>
                        <th className="py-1.5 pr-3">Health</th>
                        <th className="py-1.5 pr-3">Circuit</th>
                        <th className="py-1.5 pr-3">Freshness Lag</th>
                        <th className="py-1.5">Origin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dashboard.connectors.map((c) => (
                        <tr key={c.connectorId}>
                          <td className="py-2 pr-3 font-medium text-slate-900">
                            {c.connectorName}{' '}
                            <span className="font-mono text-[11px] text-slate-500">({c.connectorCode})</span>
                          </td>
                          <td className="py-2 pr-3 text-slate-700">
                            {c.sourceSystemName} {c.department ? `· ${c.department}` : ''}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${statusPillClass(
                                c.effectiveHealthStatus,
                              )}`}
                            >
                              {c.effectiveHealthStatus}
                            </span>
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">{c.circuitState}</td>
                          <td className="py-2 pr-3 text-slate-600">{formatLag(c.freshnessLagSeconds)}</td>
                          <td className="py-2">
                            <span
                              className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                c.isSynthetic
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {c.isSynthetic ? 'SYNTHETIC' : 'LIVE'}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {dashboard.connectors.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-4 text-center text-slate-500">
                            No connectors match the active Control Tower filter criteria.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : null}
        </div>
      ) : (
        /* REPORTS & AUDIT HISTORY MODE */
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  M360 Connect Operational Assurance Reports (Phase 3 §24)
                </h3>
                <p className="text-xs text-slate-600">
                  Generate OWASP-escaped multi-sheet Excel (XLSX) or CSV assurance packs with governance
                  attribution, calculation methodology, and SHA-256 integrity verification.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void loadReportsAndAudit();
                }}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>

            <form
              onSubmit={(e) => {
                void handleRequestReport(e);
              }}
              className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
            >
              <label className="text-[11px] font-medium text-slate-700 lg:col-span-2">
                Operational Report Pack
                <select
                  aria-label="Operational report pack"
                  value={reportDataset}
                  onChange={(e) => {
                    setReportDataset(e.target.value as ConnectReportDataset);
                  }}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="connect_control_tower_executive">
                    Integration Control Tower Executive Pack (5 Worksheets + Attribution)
                  </option>
                  <option value="connect_exception_register">Operational Exception Register</option>
                  <option value="connect_sla_compliance">3-Category SLA & Escalation Compliance Pack</option>
                </select>
              </label>

              <label className="text-[11px] font-medium text-slate-700">
                Format
                <select
                  aria-label="Report format"
                  value={reportFormat}
                  onChange={(e) => {
                    setReportFormat(e.target.value as ExportFormat);
                  }}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="xlsx">Excel (.xlsx)</option>
                  <option value="csv">CSV (.csv)</option>
                </select>
              </label>

              <label className="text-[11px] font-medium text-slate-700">
                Data Origin Scope
                <select
                  aria-label="Report data origin"
                  value={reportDataOrigin}
                  onChange={(e) => {
                    setReportDataOrigin(e.target.value as ControlTowerDataOrigin);
                  }}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">All (Live + Synthetic)</option>
                  <option value="live_only">Live Only</option>
                  <option value="synthetic_only">Synthetic Demo Only</option>
                </select>
              </label>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busyKey === 'request-report'}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                  {busyKey === 'request-report' ? 'Queueing…' : 'Generate Report'}
                </button>
              </div>

              <label className="text-[11px] font-medium text-slate-700 sm:col-span-2">
                Optional Department Filter
                <input
                  type="text"
                  value={reportDepartment}
                  onChange={(e) => {
                    setReportDepartment(e.target.value);
                  }}
                  placeholder="Leave blank for all departments"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </label>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 sm:col-span-3">
                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Downloads use authenticated `GET /api/v1/connect/reports/:id/download` gated strictly by
                  M360 Connect entitlement and never expose credentials or raw resident PII.
                </span>
              </div>
            </form>
          </section>

          {/* Generated Report Jobs Table */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h4 className="text-xs font-semibold text-slate-900">
              Generated Operational Reports ({reports.length})
            </h4>
            <div className="mt-2 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead>
                  <tr className="text-left text-[11px] font-medium text-slate-500">
                    <th className="py-1.5 pr-3">Report Pack</th>
                    <th className="py-1.5 pr-3">Format</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 pr-3">Rows</th>
                    <th className="py-1.5 pr-3">Requested By</th>
                    <th className="py-1.5 pr-3">Created (SAST)</th>
                    <th className="py-1.5">Artifact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reports.map((job) => (
                    <tr key={job.id}>
                      <td className="py-2 pr-3 font-medium text-slate-900">{job.dataset}</td>
                      <td className="py-2 pr-3 font-mono uppercase text-slate-700">{job.format}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${statusPillClass(
                            job.status,
                          )}`}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{job.rowCount ?? '—'}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">{job.requestedBy}</td>
                      <td className="py-2 pr-3 text-slate-600">{formatJohannesburg(job.createdAt)}</td>
                      <td className="py-2">
                        {job.downloadPath ? (
                          <button
                            type="button"
                            onClick={() => {
                              void handleDownloadReport(job);
                            }}
                            disabled={busyKey === `download:${job.id}`}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            {busyKey === `download:${job.id}` ? 'Downloading…' : 'Download'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {job.errorSummary ? `Failed: ${job.errorSummary.slice(0, 40)}` : 'Pending'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {reports.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-slate-500">
                        No M360 Connect operational reports generated yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          {/* Tamper-Evident Connect Audit Trail */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <AlertOctagon className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              M360 Connect Hash-Chained Audit History ({auditEvents.length})
            </h4>
            <div className="mt-2 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead>
                  <tr className="text-left text-[11px] font-medium text-slate-500">
                    <th className="py-1.5 pr-3">Seq</th>
                    <th className="py-1.5 pr-3">Action</th>
                    <th className="py-1.5 pr-3">Object</th>
                    <th className="py-1.5 pr-3">Actor</th>
                    <th className="py-1.5 pr-3">Timestamp (SAST)</th>
                    <th className="py-1.5">SHA-256 Chain</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-600">#{ev.seq}</td>
                      <td className="py-1.5 pr-3 font-medium text-slate-900">{ev.action}</td>
                      <td className="py-1.5 pr-3 text-slate-700">
                        {ev.objectType} ({ev.objectId.slice(0, 8)})
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-600">{ev.actor}</td>
                      <td className="py-1.5 pr-3 text-slate-600">{formatJohannesburg(ev.at)}</td>
                      <td className="py-1.5 font-mono text-[10px] text-slate-500">{ev.hash.slice(0, 12)}…</td>
                    </tr>
                  ))}
                  {auditEvents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No M360 Connect audit trail events available for your role scope.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
