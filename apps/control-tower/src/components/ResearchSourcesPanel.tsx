'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  CancelResearchImportJobDocument,
  ResearchDataSourcesDocument,
  ResearchDatasetVersionsDocument,
  ResearchDatasetsDocument,
  ResearchFinancialPeriodsDocument,
  ResearchImportJobsDocument,
  ResearchIngestionMetricsDocument,
  ResearchRejectedRecordsDocument,
  RetryResearchImportJobDocument,
  StartResearchImportDocument,
  SyncDataSourceMetadataDocument,
  TriageRejectedRecordDocument,
  TriggerIncrementalSyncDocument,
  UpdateDataSourceDocument,
  type IngestionImportMode,
  type RejectedRecordStatus,
  type ResearchDataSourcesQuery,
  type ResearchDatasetVersionsQuery,
  type ResearchDatasetsQuery,
  type ResearchFinancialPeriodsQuery,
  type ResearchImportJobsQuery,
  type ResearchIngestionMetricsQuery,
  type ResearchRejectedRecordsQuery,
} from '@/lib/queries';

type SourceNode = ResearchDataSourcesQuery['researchDataSources']['edges'][number]['node'];
type DatasetNode = ResearchDatasetsQuery['researchDatasets']['edges'][number]['node'];
type DatasetVersionNode = ResearchDatasetVersionsQuery['researchDatasetVersions'][number];
type ImportJobNode = ResearchImportJobsQuery['researchImportJobs']['edges'][number]['node'];
type RejectedNode = ResearchRejectedRecordsQuery['researchRejectedRecords']['edges'][number]['node'];
type FinancialPeriodNode = ResearchFinancialPeriodsQuery['researchFinancialPeriods'][number];
type IngestionMetrics = ResearchIngestionMetricsQuery['researchIngestionMetrics'];

const EIGHT_METROS = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;

export interface ResearchSourcesPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug?: string;
  canManagePipeline: boolean;
  fetchImpl?: typeof fetch;
}

export function ResearchSourcesPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  canManagePipeline,
  fetchImpl,
}: ResearchSourcesPanelProps) {
  const [section, setSection] = useState<'sources' | 'datasets' | 'jobs' | 'quarantine' | 'periods'>(
    'sources',
  );
  const [sources, setSources] = useState<SourceNode[]>([]);
  const [datasets, setDatasets] = useState<DatasetNode[]>([]);
  const [jobs, setJobs] = useState<ImportJobNode[]>([]);
  const [metrics, setMetrics] = useState<IngestionMetrics | null>(null);
  const [quarantineRows, setQuarantineRows] = useState<RejectedNode[]>([]);
  const [quarantineStatusFilter, setQuarantineStatusFilter] = useState<RejectedRecordStatus | ''>('open');
  const [periods, setPeriods] = useState<FinancialPeriodNode[]>([]);
  const [versionsByDataset, setVersionsByDataset] = useState<Record<string, DatasetVersionNode[]>>({});
  const [expandedDatasetId, setExpandedDatasetId] = useState<string | null>(null);
  const [rejectedByJob, setRejectedByJob] = useState<Record<string, RejectedNode[]>>({});
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  // Start bounded import form state
  const [importDatasetCode, setImportDatasetCode] = useState<string>('repmaint_v2');
  const [importMode, setImportMode] = useState<IngestionImportMode>('bulk_csv');
  const [importYear, setImportYear] = useState<number>(2023);
  const [importMunisText, setImportMunisText] = useState<string>(EIGHT_METROS.join(','));

  const loadAll = useCallback(
    async (preserveFeedback = false) => {
      setLoading(true);
      if (!preserveFeedback) setFeedback(null);
      try {
        const [srcRes, dsRes, jobRes, metRes, rejRes, perRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ResearchDataSourcesDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchDatasetsDocument,
            variables: { dataSourceCode: 'nt_municipal_finance_api', includeBlocked: true, first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchImportJobsDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchIngestionMetricsDocument,
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchRejectedRecordsDocument,
            variables: {
              ...(quarantineStatusFilter ? { status: quarantineStatusFilter } : {}),
              first: 50,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ResearchFinancialPeriodsDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setSources(srcRes.researchDataSources.edges.map((e) => e.node));
        setDatasets(dsRes.researchDatasets.edges.map((e) => e.node));
        setJobs(jobRes.researchImportJobs.edges.map((e) => e.node));
        setMetrics(metRes.researchIngestionMetrics);
        setQuarantineRows(rejRes.researchRejectedRecords.edges.map((e) => e.node));
        setPeriods(perRes.researchFinancialPeriods);
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError
              ? `${err.code}: ${err.message}`
              : 'Failed to load data sources.',
        });
      } finally {
        setLoading(false);
      }
    },
    [accessToken, apiUrl, fetchImpl, quarantineStatusFilter, tenantSlug],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleSource = async (src: SourceNode) => {
    setBusyKey(`toggle:${src.id}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: UpdateDataSourceDocument,
        variables: { input: { id: src.id, enabled: !src.enabled } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `${src.enabled ? 'Disabled' : 'Enabled'} data source "${src.code}".`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Update failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncMetadata = async (code: string) => {
    setBusyKey(`sync:${code}`);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: SyncDataSourceMetadataDocument,
        variables: { input: { dataSourceCode: code, discoverPeriods: true, syncMunicipalities: true } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued metadata & period discovery for "${code}" (job ${res.syncDataSourceMetadata.jobId}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Metadata sync failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTriggerDeltaSync = async (code: string) => {
    setBusyKey(`delta:${code}`);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: TriggerIncrementalSyncDocument,
        variables: { input: { dataSourceCode: code } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued incremental delta sync for "${code}" (job ${res.triggerIncrementalSync.jobId}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Delta sync failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTriageRejected = async (id: string, status: RejectedRecordStatus) => {
    setBusyKey(`triage:${id}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: TriageRejectedRecordDocument,
        variables: {
          input: {
            id,
            status,
            triageNotes:
              status === 'dismissed'
                ? 'Dismissed after upstream source data quality review.'
                : 'Marked reprocessed after corrective import.',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Quarantined record marked as ${status}.` });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Triage failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleInspectVersions = async (datasetId: string) => {
    if (expandedDatasetId === datasetId) {
      setExpandedDatasetId(null);
      return;
    }
    setExpandedDatasetId(datasetId);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchDatasetVersionsDocument,
        variables: { datasetId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setVersionsByDataset((prev) => ({ ...prev, [datasetId]: res.researchDatasetVersions }));
    } catch {
      // Keep UI responsive
    }
  };

  const handleStartImport = async () => {
    const demarcationCodes = importMunisText
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (demarcationCodes.length === 0) {
      setFeedback({ kind: 'error', message: 'Provide at least one municipal demarcation code.' });
      return;
    }
    setBusyKey('start-import');
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: StartResearchImportDocument,
        variables: {
          input: {
            dataSourceCode: 'nt_municipal_finance_api',
            datasetCode: importDatasetCode,
            importMode,
            demarcationCodes,
            financialYears: [importYear],
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued ${importMode} import job (${res.startResearchImport.id.slice(0, 8)}…) for ${importDatasetCode} FY${importYear}.`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to start import.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setBusyKey(`cancel:${jobId}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: CancelResearchImportJobDocument,
        variables: { jobId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Cancellation requested for job ${jobId.slice(0, 8)}….` });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Cancel failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    setBusyKey(`retry:${jobId}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: RetryResearchImportJobDocument,
        variables: { jobId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Re-queued job ${jobId.slice(0, 8)}… to resume from its last checkpoint.`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Retry failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleInspectRejected = async (jobId: string) => {
    if (expandedJobId === jobId) {
      setExpandedJobId(null);
      return;
    }
    setExpandedJobId(jobId);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchRejectedRecordsDocument,
        variables: { jobId, first: 25 },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setRejectedByJob((prev) => ({
        ...prev,
        [jobId]: res.researchRejectedRecords.edges.map((e) => e.node),
      }));
    } catch {
      // Keep UI responsive
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h4 className="text-sm font-semibold text-slate-900">
                Public Data Source Registry, Datasets &amp; Checkpointed Imports
              </h4>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              All outbound connectors enforce SSRF host allowlists and secret-reference-only credentials. The{' '}
              <code className="rounded bg-slate-100 px-1">officials</code> cube is permanently blocked under
              POPIA.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Ingestion sections">
            {(
              [
                ['sources', `Data Sources (${sources.length})`],
                ['datasets', `Datasets (${datasets.length})`],
                ['jobs', `Import Jobs (${jobs.length})`],
                ['quarantine', `Quarantine (${metrics?.openRejectedRecords ?? quarantineRows.length})`],
                ['periods', `Periods (${periods.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={section === id}
                onClick={() => {
                  setSection(id);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  section === id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                void loadAll();
              }}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {metrics ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-600">Active Silver Facts</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                {Number(metrics.totalSilverRows).toLocaleString('en-ZA')}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-600">Healthy / Enabled Sources</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-emerald-800">
                {metrics.healthySources} / {metrics.enabledSources}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-600">Active / POPIA-Blocked Datasets</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                {metrics.activeDatasets} / {metrics.blockedDatasets}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-600">Completed / Failed Jobs</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                {metrics.completedImportJobs} / {metrics.failedImportJobs}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium text-slate-600">Open Quarantine Records</div>
              <div
                className={`mt-0.5 font-mono text-base font-semibold ${
                  metrics.openRejectedRecords > 0 ? 'text-amber-800' : 'text-emerald-800'
                }`}
              >
                {metrics.openRejectedRecords}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {section === 'sources' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium">Channel &amp; Format</th>
                  <th className="py-2 pr-3 font-medium">SSRF Allowed Hosts</th>
                  <th className="py-2 pr-3 font-medium">Health &amp; Last Sync (SAST)</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  {canManagePipeline ? <th className="py-2 font-medium">Actions</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sources.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-slate-900">{s.name}</div>
                      <div className="font-mono text-[11px] text-slate-600">
                        {s.code} · {s.publishingOrganisation}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-600">{s.usageTerms}</div>
                      {s.dataQualityNotes ? (
                        <div className="mt-1 text-[11px] text-amber-900">Note: {s.dataQualityNotes}</div>
                      ) : null}
                    </td>
                    <td className="py-3 pr-3 text-slate-700">
                      <div className="font-mono">{s.integrationType}</div>
                      <div className="text-[11px] text-slate-600">{s.dataFormat}</div>
                      <div className="text-[11px] text-slate-500">
                        Auth: {s.authType} · {s.ownershipClass}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex flex-wrap gap-1">
                        {s.allowedHosts.map((h) => (
                          <span
                            key={h}
                            className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
                          >
                            <ShieldCheck className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                            {h}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-slate-700">
                      <div>Latest period: {s.lastAvailablePeriod ?? '—'}</div>
                      <div className="font-mono text-[11px] text-slate-600">
                        OK:{' '}
                        {s.lastSuccessfulImportAt ? formatJohannesburg(s.lastSuccessfulImportAt) : 'never'}
                      </div>
                      {s.consecutiveFailures > 0 ? (
                        <div className="mt-1 text-[11px] text-red-700">
                          {s.consecutiveFailures} consecutive failure(s)
                        </div>
                      ) : null}
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          s.enabled ? 'bg-emerald-50 text-emerald-900' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {s.enabled ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        )}
                        {s.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </td>
                    {canManagePipeline ? (
                      <td className="py-3">
                        <div className="flex flex-col gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `toggle:${s.id}`}
                            onClick={() => {
                              void handleToggleSource(s);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                          >
                            {s.enabled ? 'Disable' : 'Enable'}
                          </button>
                          {s.enabled && s.integrationType === 'rest_api' ? (
                            <>
                              <button
                                type="button"
                                disabled={busyKey === `sync:${s.code}`}
                                onClick={() => {
                                  void handleSyncMetadata(s.code);
                                }}
                                className="rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                              >
                                Sync Metadata
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `delta:${s.code}`}
                                onClick={() => {
                                  void handleTriggerDeltaSync(s.code);
                                }}
                                className="rounded border border-emerald-700 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                              >
                                Incremental Delta Sync
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {section === 'datasets' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 pr-3 font-medium">Dataset</th>
                  <th className="py-2 pr-3 font-medium">Schema &amp; Cycle</th>
                  <th className="py-2 pr-3 font-medium">Latest Period</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium">Versions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {datasets.map((d) => (
                  <tr key={d.id} className="align-top">
                    <td className="py-2.5 pr-3">
                      <div className="font-mono font-semibold text-slate-900">{d.code}</div>
                      <div className="text-slate-700">{d.name}</div>
                      {d.isBlocked && d.blockReason ? (
                        <div className="mt-1 inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-[11px] text-red-900">
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          {d.blockReason}
                        </div>
                      ) : null}
                      {expandedDatasetId === d.id && versionsByDataset[d.id] ? (
                        <div className="mt-2 rounded border border-slate-200 bg-slate-50 p-2 text-[11px]">
                          <div className="font-medium text-slate-800">Metadata Version History</div>
                          <ul className="mt-1 space-y-1">
                            {(versionsByDataset[d.id] ?? []).map((v) => (
                              <li key={v.id} className="font-mono text-slate-700">
                                {v.versionLabel} · sha256={v.schemaHash.slice(0, 12)}…{' '}
                                {v.schemaDriftDetected ? '· DRIFT DETECTED' : '· no drift'}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700">
                      {d.schemaVersion} · {d.updateCycle}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{d.lastAvailablePeriod ?? '—'}</td>
                    <td className="py-2.5 pr-3">
                      {d.isBlocked ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-900">
                          POPIA Blocked
                        </span>
                      ) : d.enabled ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900">
                          Active
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          Disabled
                        </span>
                      )}
                    </td>
                    <td className="py-2.5">
                      {!d.isBlocked ? (
                        <button
                          type="button"
                          onClick={() => {
                            void handleInspectVersions(d.id);
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {expandedDatasetId === d.id ? 'Hide Versions' : 'Versions'}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
                {datasets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-600">
                      No datasets discovered yet. Run Sync Metadata on National Treasury Municipal Finance
                      Data API.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {section === 'jobs' ? (
        <div className="space-y-4">
          {canManagePipeline ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Start Bounded Municipal Import (Sprint 1)
              </h5>
              <div className="mt-3 grid gap-3 md:grid-cols-4">
                <label className="block text-xs font-medium text-slate-700">
                  Dataset
                  <select
                    aria-label="Import dataset"
                    value={importDatasetCode}
                    onChange={(e) => {
                      setImportDatasetCode(e.target.value);
                    }}
                    className="mt-1 block w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {datasets
                      .filter((d) => !d.isBlocked && d.enabled)
                      .map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.code} ({d.name})
                        </option>
                      ))}
                    {datasets.length === 0 ? <option value="repmaint_v2">repmaint_v2</option> : null}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Transport Mode
                  <select
                    aria-label="Import transport mode"
                    value={importMode}
                    onChange={(e) => {
                      setImportMode(e.target.value as IngestionImportMode);
                    }}
                    className="mt-1 block w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="bulk_csv">Bulk CSV Stream (csv-parse + COPY)</option>
                    <option value="paginated_json">Paginated JSON (checkpointed pages)</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Financial Year End
                  <input
                    aria-label="Import financial year"
                    type="number"
                    min={2020}
                    max={2030}
                    value={importYear}
                    onChange={(e) => {
                      setImportYear(Number(e.target.value));
                    }}
                    className="mt-1 block w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Municipalities (comma-separated)
                  <input
                    aria-label="Import municipalities"
                    type="text"
                    value={importMunisText}
                    onChange={(e) => {
                      setImportMunisText(e.target.value);
                    }}
                    className="mt-1 block w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
              </div>
              <div className="mt-3">
                <button
                  type="button"
                  disabled={busyKey === 'start-import'}
                  onClick={() => {
                    void handleStartImport();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Start Bounded Import
                </button>
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="py-2 pr-3 font-medium">Dataset &amp; Mode</th>
                    <th className="py-2 pr-3 font-medium">Scope</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Counts (Ext / Load / Rej)</th>
                    <th className="py-2 pr-3 font-medium">Created (SAST)</th>
                    <th className="py-2 font-medium">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jobs.map((j) => (
                    <tr key={j.id} className="align-top">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-semibold text-slate-900">{j.datasetCode}</div>
                        <div className="text-[11px] text-slate-600">
                          {j.importMode} · attempt #{j.attemptCount}
                        </div>
                        {j.errorMessage ? (
                          <div className="mt-1 text-[11px] text-red-700">{j.errorMessage}</div>
                        ) : null}
                        {expandedJobId === j.id && rejectedByJob[j.id] ? (
                          <div className="mt-2 rounded border border-amber-200 bg-amber-50 p-2 text-[11px]">
                            <div className="font-medium text-amber-900">
                              Quarantined Records ({(rejectedByJob[j.id] ?? []).length})
                            </div>
                            {(rejectedByJob[j.id] ?? []).map((r) => (
                              <div key={r.id} className="mt-1 font-mono text-amber-900">
                                {r.rowRef} [{r.reasonCode}]: {r.reasonDetail}
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                        <div>FY: {j.financialYears.join(', ')}</div>
                        <div>Munis: {j.demarcationCodes.join(', ')}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-800">
                          {j.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-800">
                        {j.recordsExtracted} / {j.recordsLoaded} /{' '}
                        <span className={j.recordsRejected > 0 ? 'font-semibold text-amber-900' : ''}>
                          {j.recordsRejected}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                        {formatJohannesburg(j.createdAt)}
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {j.recordsRejected > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                void handleInspectRejected(j.id);
                              }}
                              className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900"
                            >
                              Rejected ({j.recordsRejected})
                            </button>
                          ) : null}
                          {canManagePipeline && (j.status === 'queued' || j.status === 'running') ? (
                            <button
                              type="button"
                              disabled={busyKey === `cancel:${j.id}`}
                              onClick={() => {
                                void handleCancelJob(j.id);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-900"
                            >
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                              Cancel
                            </button>
                          ) : null}
                          {canManagePipeline && (j.status === 'failed' || j.status === 'cancelled') ? (
                            <button
                              type="button"
                              disabled={busyKey === `retry:${j.id}`}
                              onClick={() => {
                                void handleRetryJob(j.id);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              Resume / Retry
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {jobs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-600">
                        No import jobs recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {section === 'quarantine' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Rejected Record Quarantine &amp; Triage
              </h5>
              <p className="mt-0.5 text-xs text-slate-600">
                Malformed source records quarantined with Bronze batch lineage (missing values stay NULL and
                are never quarantined).
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <span>Status</span>
              <select
                aria-label="Filter quarantine status"
                value={quarantineStatusFilter}
                onChange={(e) => {
                  setQuarantineStatusFilter(e.target.value as RejectedRecordStatus | '');
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="open">Open</option>
                <option value="dismissed">Dismissed</option>
                <option value="reprocessed">Reprocessed</option>
                <option value="">All</option>
              </select>
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 pr-3 font-medium">Cube &amp; Ref</th>
                  <th className="py-2 pr-3 font-medium">Reason</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Quarantined (SAST)</th>
                  {canManagePipeline ? <th className="py-2 font-medium">Triage</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quarantineRows.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="py-2.5 pr-3 font-mono text-slate-800">
                      <div>{r.cube}</div>
                      <div className="text-[11px] text-slate-600">{r.rowRef}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-mono font-semibold text-amber-900">{r.reasonCode}</div>
                      <div className="text-slate-700">{r.reasonDetail}</div>
                      {r.triageNotes ? (
                        <div className="mt-1 text-[11px] text-slate-600">
                          Triage ({r.triagedBy ?? 'operator'}): {r.triageNotes}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700">{r.status}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                      {formatJohannesburg(r.quarantinedAt)}
                    </td>
                    {canManagePipeline ? (
                      <td className="py-2.5">
                        {r.status === 'open' ? (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              disabled={busyKey === `triage:${r.id}`}
                              onClick={() => {
                                void handleTriageRejected(r.id, 'dismissed');
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                            >
                              Dismiss
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `triage:${r.id}`}
                              onClick={() => {
                                void handleTriageRejected(r.id, 'reprocessed');
                              }}
                              className="rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                            >
                              Mark Reprocessed
                            </button>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
                {quarantineRows.length === 0 ? (
                  <tr>
                    <td colSpan={canManagePipeline ? 5 : 4} className="py-6 text-center text-slate-600">
                      No quarantined records matching this status filter.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {section === 'periods' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Conformed South African Municipal Financial Calendar (1 July → 30 June)
          </h5>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 pr-3 font-medium">Label</th>
                  <th className="py-2 pr-3 font-medium">FY End</th>
                  <th className="py-2 pr-3 font-medium">Granularity</th>
                  <th className="py-2 pr-3 font-medium">Period #</th>
                  <th className="py-2 font-medium">Date Range</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {periods.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-medium text-slate-900">{p.periodLabel}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">{p.financialYearEnd}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">{p.periodLength}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">{p.financialPeriod}</td>
                    <td className="py-2 font-mono text-[11px] text-slate-600">
                      {p.startDate.slice(0, 10)} → {p.endDate.slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
