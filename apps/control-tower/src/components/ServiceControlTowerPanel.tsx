'use client';

import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  MapPin,
  MessageSquare,
  RefreshCw,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ComputeServicePerformanceRollupsDocument,
  DetectServiceRepeatFailuresDocument,
  RequestServiceReportDocument,
  ReviewServiceCompletionEvidenceDocument,
  ServiceCitizenFeedbackDocument,
  ServiceControlTowerDocument,
  ServiceReportsDocument,
  ServiceResolutionsDocument,
  UpdateServiceRepeatFailureStatusDocument,
  VerifyServiceResolutionDocument,
  type ExportFormat,
  type RepeatFailureStatus,
  type ResolutionVerificationStatus,
  type ServiceCitizenFeedbackQuery,
  type ServiceControlTowerQuery,
  type ServiceReportDataset,
  type ServiceReportsQuery,
  type ServiceResolutionsQuery,
} from '@/lib/queries';
import { ServiceSpatialMap } from './ServiceSpatialMap';

export type ServiceControlTowerSection = 'control_tower' | 'verification' | 'service_map' | 'reports';

export interface ServiceControlTowerPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  activeSection: ServiceControlTowerSection;
  asOfOverride?: string;
  fetchImpl?: typeof fetch;
}

type LeaderboardTab = 'ward' | 'region' | 'department' | 'contractor' | 'category';

const VERIFICATION_BADGES: Record<string, { label: string; className: string }> = {
  pending_verification: {
    label: 'Pending Independent Verification',
    className: 'border-amber-200 bg-amber-100 text-amber-900',
  },
  verified: {
    label: 'Independently Verified',
    className: 'border-emerald-200 bg-emerald-100 text-emerald-900',
  },
  rejected_insufficient_evidence: {
    label: 'Rejected — Insufficient Evidence',
    className: 'border-red-200 bg-red-100 text-red-900',
  },
  reopened_after_verification: {
    label: 'Reopened After Verification',
    className: 'border-purple-200 bg-purple-100 text-purple-900',
  },
};

const REPEAT_STATUS_BADGES: Record<string, string> = {
  open: 'border-rose-200 bg-rose-100 text-rose-900',
  under_review: 'border-sky-200 bg-sky-100 text-sky-900',
  capital_intervention_recommended: 'border-indigo-200 bg-indigo-100 text-indigo-900',
  resolved: 'border-emerald-200 bg-emerald-100 text-emerald-900',
  dismissed: 'border-slate-200 bg-slate-100 text-slate-700',
};

function fmtPct(val: string | null | undefined): string {
  return val === null || val === undefined || val === '' ? '—' : `${val}%`;
}

function fmtNum(val: string | null | undefined, suffix = ''): string {
  return val === null || val === undefined || val === '' ? '—' : `${val}${suffix}`;
}

export function ServiceControlTowerPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  activeSection,
  asOfOverride = '',
  fetchImpl,
}: ServiceControlTowerPanelProps) {
  const canManage = permissions.includes('service:manage');
  const canVerify = permissions.includes('service:verify');
  const canToggleSuppression = canManage || canVerify;

  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [controlTower, setControlTower] = useState<ServiceControlTowerQuery['serviceControlTower'] | null>(
    null,
  );
  const [resolutions, setResolutions] = useState<ServiceResolutionsQuery['serviceResolutions']>([]);
  const [feedback, setFeedback] = useState<ServiceCitizenFeedbackQuery['serviceCitizenFeedback']>([]);
  const [reports, setReports] = useState<ServiceReportsQuery['serviceReports']['edges'][number]['node'][]>(
    [],
  );

  // View controls
  const [leaderboardTab, setLeaderboardTab] = useState<LeaderboardTab>('ward');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [applySmallCountSuppression, setApplySmallCountSuppression] = useState(true);
  const [selectedWard, setSelectedWard] = useState<string | null>(null);

  // Independent verification inline form
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyTarget, setVerifyTarget] = useState<
    'verified' | 'rejected_insufficient_evidence' | 'reopened_after_verification'
  >('verified');
  const [verifyNote, setVerifyNote] = useState('');

  // Report generation form
  const [reportDataset, setReportDataset] = useState<ServiceReportDataset>('service_control_tower_executive');
  const [reportFormat, setReportFormat] = useState<ExportFormat>('xlsx');

  const apiBaseOrigin = apiUrl.replace(/\/graphql\/?$/, '');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ctRes, resRes, fbRes, repRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ServiceControlTowerDocument,
          variables: {
            applySmallCountSuppression: canToggleSuppression ? applySmallCountSuppression : true,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceResolutionsDocument,
          variables: {
            verificationStatus: statusFilter ? (statusFilter as ResolutionVerificationStatus) : null,
            limit: 100,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceCitizenFeedbackDocument,
          variables: { limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceReportsDocument,
          variables: { first: 25 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);

      setControlTower(ctRes.serviceControlTower);
      setResolutions(resRes.serviceResolutions);
      setFeedback(fbRes.serviceCitizenFeedback);
      setReports(repRes.serviceReports.edges.map((e) => e.node));
    } catch (err) {
      if (err instanceof GraphqlClientError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load Service Delivery Control Tower.');
      }
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    apiUrl,
    applySmallCountSuppression,
    canToggleSuppression,
    fetchImpl,
    statusFilter,
    tenantSlug,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleComputeRollups = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ComputeServicePerformanceRollupsDocument,
        variables: {
          input: {
            periodCode: controlTower?.periodCode ?? null,
            asOf: asOfOverride.trim() || null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Recomputed ${res.computeServicePerformanceRollups.length} performance rollup rows across municipality, region, ward, department, contractor, and category dimensions.`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to compute rollups.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleDetectRepeatFailures = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: DetectServiceRepeatFailuresDocument,
        variables: {},
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Repeat failure scan completed: ${res.detectServiceRepeatFailures.length} recurring infrastructure cluster indicator(s) persisted (open duplicates excluded).`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to scan repeat infrastructure failures.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleReviewEvidence = async (evidenceId: string, reviewStatus: 'accepted' | 'rejected') => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ReviewServiceCompletionEvidenceDocument,
        variables: {
          input: {
            evidenceId,
            reviewStatus,
            reviewNote:
              reviewStatus === 'accepted'
                ? 'Completion evidence reviewed and accepted by QA verifier.'
                : 'Completion evidence rejected pending clearer proof.',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Completion evidence ${res.reviewServiceCompletionEvidence.id.slice(0, 8)}… marked ${res.reviewServiceCompletionEvidence.reviewStatus}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Evidence review failed.');
    } finally {
      setMutating(false);
    }
  };

  const handleVerifyResolution = async (
    resolutionId: string,
    expectedVersion: number,
    event: SyntheticEvent,
  ) => {
    event.preventDefault();
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: VerifyServiceResolutionDocument,
        variables: {
          input: {
            resolutionId,
            expectedVersion,
            targetStatus: verifyTarget,
            verificationNote: verifyNote.trim() || 'Independent resolution assurance verification recorded.',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const out = res.verifyServiceResolution;
      setVerifyingId(null);
      setVerifyNote('');
      setNotice(
        `Resolution ${out.resolutionRef} updated to ${out.verificationStatus} (independently verified: ${out.isVerifiedResolution ? 'YES' : 'NO'}).`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Independent resolution verification failed.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleUpdateRepeatStatus = async (
    repeatFailureId: string,
    expectedVersion: number,
    status: RepeatFailureStatus,
  ) => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpdateServiceRepeatFailureStatusDocument,
        variables: {
          input: {
            repeatFailureId,
            expectedVersion,
            status,
            reviewNote: `Engineering review disposition updated to ${status}.`,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Repeat failure indicator ${res.updateServiceRepeatFailureStatus.clusterKey} marked ${res.updateServiceRepeatFailureStatus.status}.`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to update repeat failure status.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleRequestReport = async (event: SyntheticEvent) => {
    event.preventDefault();
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: RequestServiceReportDocument,
        variables: {
          input: {
            dataset: reportDataset,
            format: reportFormat,
            periodCode: controlTower?.periodCode ?? null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const job = res.requestServiceReport;
      setNotice(
        `Queued ${job.format.toUpperCase()} service report pack (${job.dataset}, job ${job.id.slice(0, 8)}…).`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to queue report pack.',
      );
    } finally {
      setMutating(false);
    }
  };

  const activeLeaderboardRows =
    leaderboardTab === 'ward'
      ? (controlTower?.wardPerformance ?? [])
      : leaderboardTab === 'region'
        ? (controlTower?.regionalPerformance ?? [])
        : leaderboardTab === 'department'
          ? (controlTower?.departmentalPerformance ?? [])
          : leaderboardTab === 'contractor'
            ? (controlTower?.contractorPerformance ?? [])
            : (controlTower?.categoryPerformance ?? []);

  return (
    <div className="space-y-5">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900"
        >
          {notice}
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 1: SERVICE DELIVERY CONTROL TOWER                           */}
      {/* =================================================================== */}
      {activeSection === 'control_tower' ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Activity className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Service Delivery Control Tower · Period {controlTower?.periodCode ?? '—'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Executive assurance across wards, regions, departments, and contractors. Reported CRM
                  closures are tracked strictly separately from independently verified physical resolutions
                  (Segregation of Duties enforced).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManage ? (
                  <button
                    type="button"
                    disabled={mutating || loading}
                    onClick={() => {
                      void handleComputeRollups();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                  >
                    <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                    Recompute Performance Rollups
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    void loadData();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Refresh
                </button>
              </div>
            </div>

            {controlTower?.usesDemonstrationStandards ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  <strong>Demonstration SLA Targets Active (AGENTS.md C9):</strong> SLA compliance percentages
                  reflect demonstration targets until replaced with council-approved municipal service
                  standards citing a council resolution.
                </span>
              </div>
            ) : null}

            {/* KPI Cards */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-medium text-slate-600">Reported vs Verified Resolutions</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-emerald-800">
                    {controlTower?.verifiedResolvedCount ?? 0}
                  </span>
                  <span className="text-xs text-slate-500">
                    verified / {controlTower?.reportedResolvedCount ?? 0} reported
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-600">
                  Rate: <strong className="font-mono">{fmtPct(controlTower?.verificationRatePct)}</strong> ·{' '}
                  {controlTower?.pendingVerificationCount ?? 0} pending ·{' '}
                  {controlTower?.missingEvidenceCount ?? 0} missing evidence
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-medium text-slate-600">SLA Compliance Rate</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  {fmtPct(controlTower?.slaCompliancePct)}
                </div>
                <div className="mt-1 text-[11px] text-slate-600">
                  {controlTower?.slaMetCount ?? 0}/{controlTower?.slaEvaluatedCount ?? 0} met ·{' '}
                  <span className="font-medium text-rose-700">
                    {controlTower?.slaBreachedCount ?? 0} breached
                  </span>{' '}
                  · {controlTower?.activeEscalationCount ?? 0} escalations
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-medium text-slate-600">MTTR &amp; Reopen Rate</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">
                  {fmtNum(controlTower?.avgResolutionMinutes, ' min')}
                </div>
                <div className="mt-1 text-[11px] text-slate-600">
                  Reopen Rate: <strong className="font-mono">{fmtPct(controlTower?.reopenRatePct)}</strong> (
                  {controlTower?.reopenedCount ?? 0} reopened ·{' '}
                  {controlTower?.reopenedAfterVerificationCount ?? 0} post-verify)
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-medium text-slate-600">
                  Repeat Failures &amp; Citizen Feedback
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-rose-800">
                    {controlTower?.activeRepeatFailureCount ?? 0}
                  </span>
                  <span className="text-xs text-slate-500">active repeat clusters</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-600">
                  Citizen Rating:{' '}
                  <strong className="font-mono">{fmtNum(controlTower?.avgCitizenRating, '/5')}</strong> (
                  {controlTower?.citizenFeedbackCount ?? 0} zero-PII ·{' '}
                  {fmtPct(controlTower?.citizenConfirmationRatePct)} confirmed)
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Dimensional Performance Leaderboards */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Multi-Dimensional Service Performance &amp; Contractor Completion Assurance
                </h3>
                <p className="text-xs text-slate-500">
                  Exact Decimal.js rollups preserving NULL rates when denominators are zero (never coerced to
                  0%).
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Performance scope tabs">
                {(
                  [
                    { id: 'ward', label: `Wards (${controlTower?.wardPerformance.length ?? 0})` },
                    { id: 'region', label: `Regions (${controlTower?.regionalPerformance.length ?? 0})` },
                    {
                      id: 'department',
                      label: `Departments (${controlTower?.departmentalPerformance.length ?? 0})`,
                    },
                    {
                      id: 'contractor',
                      label: `Contractors (${controlTower?.contractorPerformance.length ?? 0})`,
                    },
                    {
                      id: 'category',
                      label: `Categories (${controlTower?.categoryPerformance.length ?? 0})`,
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={leaderboardTab === t.id}
                    onClick={() => {
                      setLeaderboardTab(t.id);
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      leaderboardTab === t.id
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Scope</th>
                    <th className="pb-2 pr-3 text-right font-medium">Total</th>
                    <th className="pb-2 pr-3 text-right font-medium">Backlog</th>
                    <th className="pb-2 pr-3 text-right font-medium">Reported / Verified</th>
                    <th className="pb-2 pr-3 text-right font-medium">Verify %</th>
                    <th className="pb-2 pr-3 text-right font-medium">SLA %</th>
                    <th className="pb-2 pr-3 text-right font-medium">MTTR (m)</th>
                    <th className="pb-2 pr-3 text-right font-medium">Repeats</th>
                    <th className="pb-2 pr-3 text-right font-medium">No Evidence</th>
                    <th className="pb-2 text-right font-medium">Rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeLeaderboardRows.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3">
                        <div className="font-medium text-slate-900">{row.scopeLabel}</div>
                        {'contractorRef' in row &&
                        typeof row.contractorRef === 'string' &&
                        row.contractorRef ? (
                          <div className="font-mono text-[10px] text-slate-500">{row.contractorRef}</div>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{row.totalRequests}</td>
                      <td className="py-2 pr-3 text-right font-mono text-amber-800">
                        {row.openBacklogCount}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {row.reportedResolvedCount} /{' '}
                        <span className="font-semibold text-emerald-800">{row.verifiedResolvedCount}</span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtPct(row.verificationRatePct)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtPct(row.slaCompliancePct)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtNum(row.avgResolutionMinutes)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-rose-700">
                        {row.repeatFailureCount}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-orange-700">
                        {row.missingEvidenceCount}
                      </td>
                      <td className="py-2 text-right font-mono">{fmtNum(row.avgCitizenRating, '/5')}</td>
                    </tr>
                  ))}
                  {activeLeaderboardRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-slate-500">
                        No persisted performance rollups for this dimension yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* Documented Indicator Methodology Register */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <BookOpen className="h-4 w-4 text-slate-700" aria-hidden="true" />
              Documented Service Delivery Indicator Methodology (AGENTS.md C9)
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Code</th>
                    <th className="pb-2 pr-3 font-medium">Indicator</th>
                    <th className="pb-2 pr-3 font-medium">Formula</th>
                    <th className="pb-2 pr-3 font-medium">Exclusions &amp; NULL Rule</th>
                    <th className="pb-2 font-medium">Governance Notice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(controlTower?.methodology ?? []).map((m) => (
                    <tr key={m.code}>
                      <td className="py-2 pr-3 font-mono font-semibold text-slate-900">{m.code}</td>
                      <td className="py-2 pr-3 font-medium text-slate-800">{m.name}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">{m.formula}</td>
                      <td className="py-2 pr-3 text-slate-600">{m.exclusionsAndNullRule}</td>
                      <td className="py-2 text-slate-600">{m.c9Notice}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 2: INDEPENDENT VERIFICATION, REPEAT FAILURES & FEEDBACK     */}
      {/* =================================================================== */}
      {activeSection === 'verification' ? (
        <div className="space-y-5">
          {/* Resolution Verification Queue */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Independent Resolution Verification &amp; Completion Evidence
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Reported CRM closures require independent QA verification (
                  <code className="font-mono">verifiedBy ≠ reportedBy</code> Segregation of Duties) and at
                  least one accepted completion evidence item before being counted as verified.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter resolutions by verification status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="">All verification states</option>
                  <option value="pending_verification">Pending Verification</option>
                  <option value="verified">Independently Verified</option>
                  <option value="rejected_insufficient_evidence">Rejected — Insufficient Evidence</option>
                  <option value="reopened_after_verification">Reopened After Verification</option>
                </select>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {resolutions.map((res) => {
                const badge = VERIFICATION_BADGES[res.verificationStatus] ?? {
                  label: res.verificationStatus,
                  className: 'border-slate-200 bg-slate-100 text-slate-700',
                };
                const isEditing = verifyingId === res.id;
                return (
                  <div key={res.id} className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">{res.resolutionRef}</span>
                          <span className="font-mono text-slate-600">
                            SR: {res.serviceRequestRef}
                            {res.workOrderRef ? ` · WO: ${res.workOrderRef}` : ''}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                              res.isVerifiedResolution
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : 'border-slate-300 bg-white text-slate-700'
                            }`}
                          >
                            {res.isVerifiedResolution ? 'Verified Resolution' : 'Reported Only (Unverified)'}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-700">{res.reportedSummary}</p>
                        <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-500">
                          <span>
                            Reported by:{' '}
                            <strong className="font-mono text-slate-700">{res.reportedBy}</strong> (
                            {formatJohannesburg(res.reportedResolutionAt)})
                          </span>
                          {res.contractorName ? (
                            <span>
                              Contractor: <strong className="text-slate-700">{res.contractorName}</strong> (
                              {res.contractorRef})
                            </span>
                          ) : null}
                          {res.verifiedBy ? (
                            <span>
                              Verified by (SoD):{' '}
                              <strong className="font-mono text-emerald-800">{res.verifiedBy}</strong>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {canVerify ? (
                        <button
                          type="button"
                          onClick={() => {
                            setVerifyingId(isEditing ? null : res.id);
                            setVerifyTarget('verified');
                            setVerifyNote('');
                          }}
                          className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                        >
                          {isEditing ? 'Cancel' : 'Verify / Decide'}
                        </button>
                      ) : null}
                    </div>

                    {/* Completion Evidence List */}
                    <div className="mt-3 border-t border-slate-200 pt-2.5">
                      <div className="text-[11px] font-medium text-slate-700">
                        Completion Evidence ({res.acceptedEvidenceCount} accepted / {res.totalEvidenceCount}{' '}
                        attached)
                      </div>
                      {res.evidence.length === 0 ? (
                        <p className="mt-1 text-[11px] italic text-rose-700">
                          No completion evidence attached — cannot be independently verified until proof is
                          uploaded and accepted.
                        </p>
                      ) : (
                        <ul className="mt-1.5 space-y-1.5">
                          {res.evidence.map((ev) => (
                            <li
                              key={ev.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5"
                            >
                              <div>
                                <span className="font-medium text-slate-900">{ev.title}</span>{' '}
                                <span className="font-mono text-[10px] text-slate-500">
                                  ({ev.evidenceType.replace(/_/g, ' ')})
                                </span>
                                {ev.documentFilename ? (
                                  <span className="ml-2 text-[10px] text-sky-700">
                                    File: {ev.documentFilename}
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] capitalize text-slate-700">
                                  {ev.reviewStatus}
                                </span>
                                {canVerify && ev.reviewStatus === 'pending' ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={mutating}
                                      onClick={() => {
                                        void handleReviewEvidence(ev.id, 'accepted');
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-900 hover:bg-emerald-100"
                                    >
                                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                      Accept
                                    </button>
                                    <button
                                      type="button"
                                      disabled={mutating}
                                      onClick={() => {
                                        void handleReviewEvidence(ev.id, 'rejected');
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-900 hover:bg-red-100"
                                    >
                                      <XCircle className="h-3 w-3" aria-hidden="true" />
                                      Reject
                                    </button>
                                  </>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Inline Verification Decision Form */}
                    {isEditing && canVerify ? (
                      <form
                        onSubmit={(e) => {
                          void handleVerifyResolution(res.id, res.version, e);
                        }}
                        className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-950">
                          <ShieldAlert className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                          Segregation of Duties Enforced: verifier subject must differ from reporter (
                          <code className="font-mono">{res.reportedBy}</code>).
                        </div>
                        <div className="flex flex-wrap items-end gap-2">
                          <div>
                            <label
                              htmlFor={`verify-status-${res.id}`}
                              className="block text-[10px] font-medium text-slate-700"
                            >
                              Decision
                            </label>
                            <select
                              id={`verify-status-${res.id}`}
                              value={verifyTarget}
                              onChange={(e) => {
                                setVerifyTarget(
                                  e.target.value as
                                    | 'verified'
                                    | 'rejected_insufficient_evidence'
                                    | 'reopened_after_verification',
                                );
                              }}
                              className="mt-0.5 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="verified">Approve — Independently Verified</option>
                              <option value="rejected_insufficient_evidence">
                                Reject — Insufficient Evidence
                              </option>
                              <option value="reopened_after_verification">Reopen After Verification</option>
                            </select>
                          </div>
                          <div className="min-w-[240px] flex-1">
                            <label
                              htmlFor={`verify-note-${res.id}`}
                              className="block text-[10px] font-medium text-slate-700"
                            >
                              Verification Note
                            </label>
                            <input
                              id={`verify-note-${res.id}`}
                              type="text"
                              required
                              minLength={3}
                              value={verifyNote}
                              onChange={(e) => {
                                setVerifyNote(e.target.value);
                              }}
                              placeholder="Site inspection / evidence QA rationale…"
                              className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={mutating}
                            className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                          >
                            Submit Verification
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </div>
                );
              })}

              {resolutions.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No service resolutions found for the selected filter.
                </p>
              ) : null}
            </div>
          </div>

          {/* Repeat Infrastructure Failure Clusters */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Repeat className="h-4 w-4 text-rose-700" aria-hidden="true" />
                  Repeat Infrastructure Failure Clusters ({controlTower?.repeatFailures.length ?? 0})
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Recurring faults on the same infrastructure asset or spatial radius separated by ≥ 24h
                  (strictly separated from concurrent open duplicate complaint clusters; indicator-only for
                  engineering review — AGENTS.md C4).
                </p>
              </div>
              {canManage ? (
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => {
                    void handleDetectRepeatFailures();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-900 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                  Scan Repeat Failures
                </button>
              ) : null}
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Category &amp; Ward</th>
                    <th className="pb-2 pr-3 font-medium">Occurrences</th>
                    <th className="pb-2 pr-3 font-medium">Related Tickets</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">Summary</th>
                    {canManage ? <th className="pb-2 text-right font-medium">Review Action</th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(controlTower?.repeatFailures ?? []).map((rf) => (
                    <tr key={rf.id}>
                      <td className="py-2 pr-3">
                        <div className="font-mono font-semibold text-slate-900">{rf.serviceCategoryCode}</div>
                        <div className="text-[11px] text-slate-500">
                          {rf.ward ?? 'Unassigned'} · {rf.region ?? '—'}
                        </div>
                      </td>
                      <td className="py-2 pr-3 font-mono font-semibold text-rose-800">
                        {rf.occurrenceCount}×
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">
                        {rf.relatedRequestRefs.join(', ')}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${
                            REPEAT_STATUS_BADGES[rf.status] ?? 'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        >
                          {rf.status.replace(/_/g, ' ')}
                        </span>
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          Indicator Only — Review Required
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{rf.summary}</td>
                      {canManage ? (
                        <td className="py-2 text-right">
                          {rf.status === 'open' ? (
                            <button
                              type="button"
                              disabled={mutating}
                              onClick={() => {
                                void handleUpdateRepeatStatus(rf.id, rf.version, 'under_review');
                              }}
                              className="rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-900 hover:bg-sky-100"
                            >
                              Start Review
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">Reviewed</span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  {(controlTower?.repeatFailures.length ?? 0) === 0 ? (
                    <tr>
                      <td colSpan={canManage ? 6 : 5} className="py-6 text-center text-slate-500">
                        No repeat infrastructure failure clusters detected yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* Zero-PII Citizen Feedback */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MessageSquare className="h-4 w-4 text-sky-700" aria-hidden="true" />
              Zero-PII Citizen Feedback ({feedback.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Post-service citizen ratings and resolution confirmation stored strictly without complainant
              names, phone numbers, email addresses, ID numbers, or street addresses (AGENTS.md C8).
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Feedback Ref</th>
                    <th className="pb-2 pr-3 font-medium">Request</th>
                    <th className="pb-2 pr-3 font-medium">Channel</th>
                    <th className="pb-2 pr-3 font-medium">Rating</th>
                    <th className="pb-2 pr-3 font-medium">Confirmed Fixed</th>
                    <th className="pb-2 pr-3 font-medium">Redacted Comment</th>
                    <th className="pb-2 font-medium">Submitted (SAST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {feedback.map((fb) => (
                    <tr key={fb.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{fb.feedbackRef}</td>
                      <td className="py-2 pr-3 font-mono text-slate-700">{fb.serviceRequestRef}</td>
                      <td className="py-2 pr-3 capitalize text-slate-600">{fb.channel.replace(/_/g, ' ')}</td>
                      <td className="py-2 pr-3 font-mono font-semibold text-slate-900">{fb.rating}/5</td>
                      <td className="py-2 pr-3">
                        {fb.resolutionConfirmedByCitizen === true
                          ? 'Yes'
                          : fb.resolutionConfirmedByCitizen === false
                            ? 'No'
                            : '—'}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{fb.commentRedacted ?? '—'}</td>
                      <td className="py-2 font-mono text-slate-600">{formatJohannesburg(fb.submittedAt)}</td>
                    </tr>
                  ))}
                  {feedback.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No post-service citizen feedback submissions recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 3: GEOGRAPHIC SERVICE DELIVERY INTELLIGENCE & MAP           */}
      {/* =================================================================== */}
      {activeSection === 'service_map' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
            <div className="flex items-center gap-2 text-xs text-slate-700">
              <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>
                Executive maps default to small-count suppression (<strong>n &lt; 5</strong>) and ~1 km ward
                centroid rounding. Individual residential coordinates are never plotted.
              </span>
            </div>
            {canToggleSuppression ? (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={applySmallCountSuppression}
                  onChange={(e) => {
                    setApplySmallCountSuppression(e.target.checked);
                  }}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700"
                />
                Apply Small-Count Suppression (&lt; 5)
              </label>
            ) : (
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                Small-Count Suppression Locked On
              </span>
            )}
          </div>

          {controlTower?.geographicIntelligence ? (
            <ServiceSpatialMap
              intelligence={controlTower.geographicIntelligence}
              selectedWard={selectedWard}
              onSelectWard={setSelectedWard}
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 shadow-sm">
              Loading ward geographic service delivery intelligence…
            </div>
          )}
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 4: SERVICE ASSURANCE REPORTS (CSV / XLSX)                   */}
      {/* =================================================================== */}
      {activeSection === 'reports' ? (
        <div className="space-y-5">
          <form
            onSubmit={(e) => {
              void handleRequestReport(e);
            }}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="mb-3 flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                Generate OWASP-Safe M360 Service Delivery Assurance Report Pack
              </h3>
            </div>
            <p className="mb-3 text-xs text-slate-600">
              Exports are generated asynchronously via the transactional outbox with formula-injection
              escaping, SHA-256 verification, and mandatory Attribution &amp; Governance Provenance sheets.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="svc-rep-dataset" className="block text-[11px] font-medium text-slate-700">
                  Report Pack
                </label>
                <select
                  id="svc-rep-dataset"
                  value={reportDataset}
                  onChange={(e) => {
                    setReportDataset(e.target.value as ServiceReportDataset);
                  }}
                  className="mt-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="service_control_tower_executive">
                    Service Delivery Control Tower Executive Pack (5 sheets)
                  </option>
                  <option value="service_ward_performance">
                    Ward, Regional &amp; Departmental Performance Rollup
                  </option>
                  <option value="service_verification_audit">
                    Independent Resolution Verification &amp; Evidence Audit
                  </option>
                </select>
              </div>
              <div>
                <label htmlFor="svc-rep-format" className="block text-[11px] font-medium text-slate-700">
                  Format
                </label>
                <select
                  id="svc-rep-format"
                  value={reportFormat}
                  onChange={(e) => {
                    setReportFormat(e.target.value as ExportFormat);
                  }}
                  className="mt-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="xlsx">Excel (.xlsx)</option>
                  <option value="csv">CSV (.csv)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={mutating}
                className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Queue Service Report
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">
              Generated Service Assurance Reports ({reports.length})
            </h3>
            {reports.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                No service delivery assurance reports generated yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Dataset</th>
                      <th className="py-2 pr-3">Format</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3 text-right">Rows</th>
                      <th className="py-2 pr-3">Created (SAST)</th>
                      <th className="py-2 text-right">Download</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reports.map((rep) => (
                      <tr key={rep.id}>
                        <td className="py-2 pr-3 font-mono text-slate-800">{rep.dataset}</td>
                        <td className="py-2 pr-3 uppercase text-slate-700">{rep.format}</td>
                        <td className="py-2 pr-3 capitalize text-slate-700">{rep.status}</td>
                        <td className="py-2 pr-3 text-right font-mono text-slate-700">
                          {rep.rowCount ?? '—'}
                        </td>
                        <td className="py-2 pr-3 font-mono text-slate-600">
                          {formatJohannesburg(rep.createdAt)}
                        </td>
                        <td className="py-2 text-right">
                          {rep.downloadPath ? (
                            <a
                              href={`${apiBaseOrigin}${rep.downloadPath}`}
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Download
                            </a>
                          ) : (
                            <span className="text-slate-400">Pending</span>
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
      ) : null}
    </div>
  );
}
