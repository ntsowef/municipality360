'use client';

import {
  AlertOctagon,
  BellRing,
  CheckCircle2,
  Clock,
  Layers,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  AcknowledgeServiceEscalationDocument,
  CaptureServiceBacklogSnapshotDocument,
  ImportSyntheticServiceWorkOrdersDocument,
  RunServiceSlaAndEscalationPassDocument,
  ServiceBacklogSnapshotsDocument,
  ServiceEscalationsDocument,
  ServiceSlaClocksDocument,
  ServiceWorkOrderReconciliationDocument,
  ServiceWorkOrdersDocument,
  TriggerServiceAssuranceJobDocument,
  type ServiceBacklogSnapshotsQuery,
  type ServiceEscalationsQuery,
  type ServiceSlaClocksQuery,
  type ServiceWorkOrderReconciliationQuery,
  type ServiceWorkOrdersQuery,
} from '@/lib/queries';

export type ServiceAssuranceSection = 'work_orders' | 'backlogs' | 'sla' | 'escalations';

export interface ServiceAssurancePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  activeSection: ServiceAssuranceSection;
  asOfOverride?: string;
  fetchImpl?: typeof fetch;
}

const FINDING_BADGES: Record<string, { label: string; className: string }> = {
  missing_work_order: {
    label: 'Missing Work Order',
    className: 'bg-red-100 text-red-900 border-red-200',
  },
  duplicate_work_order: {
    label: 'Duplicate Work Order',
    className: 'bg-amber-100 text-amber-900 border-amber-200',
  },
  status_inconsistency: {
    label: 'SR / WO Status Inconsistency',
    className: 'bg-rose-100 text-rose-900 border-rose-200',
  },
  stale_work_order: {
    label: 'Stale Work Order',
    className: 'bg-orange-100 text-orange-900 border-orange-200',
  },
  orphan_work_order: {
    label: 'Orphan Work Order',
    className: 'bg-purple-100 text-purple-900 border-purple-200',
  },
  missing_completion_evidence: {
    label: 'Missing Completion Evidence',
    className: 'bg-yellow-100 text-yellow-900 border-yellow-200',
  },
};

const SLA_STATUS_BADGES: Record<string, string> = {
  active: 'bg-sky-100 text-sky-900 border-sky-200',
  approaching: 'bg-amber-100 text-amber-900 border-amber-200',
  breached: 'bg-red-100 text-red-900 border-red-200',
  paused: 'bg-slate-100 text-slate-700 border-slate-200',
  met: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
};

const ESCALATION_STATUS_BADGES: Record<string, { label: string; className: string }> = {
  triggered: {
    label: 'Triggered',
    className: 'bg-red-100 text-red-900 border-red-200',
  },
  acknowledged: {
    label: 'Acknowledged',
    className: 'bg-sky-100 text-sky-900 border-sky-200',
  },
  resolved: {
    label: 'Resolved',
    className: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  },
  suppressed_outage_flood: {
    label: 'Outage Flood-Suppressed',
    className: 'bg-indigo-100 text-indigo-900 border-indigo-200',
  },
};

export function ServiceAssurancePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  activeSection,
  asOfOverride = '',
  fetchImpl,
}: ServiceAssurancePanelProps) {
  const canManage = permissions.includes('service:manage');

  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [findingTypeFilter, setFindingTypeFilter] = useState<string>('');
  const [woOpenOnly, setWoOpenOnly] = useState(false);
  const [backlogScopeFilter, setBacklogScopeFilter] = useState<string>('');
  const [breachedOnly, setBreachedOnly] = useState(false);
  const [escalationStatusFilter, setEscalationStatusFilter] = useState<string>('');
  const [asOfInput, setAsOfInput] = useState<string>(asOfOverride);

  // Inline escalation acknowledgement
  const [ackTargetId, setAckTargetId] = useState<string | null>(null);
  const [ackNote, setAckNote] = useState<string>('');
  const [ackResolve, setAckResolve] = useState<boolean>(false);

  // Data
  const [workOrders, setWorkOrders] = useState<
    ServiceWorkOrdersQuery['serviceWorkOrders']['edges'][number]['node'][]
  >([]);
  const [reconciliation, setReconciliation] = useState<
    ServiceWorkOrderReconciliationQuery['serviceWorkOrderReconciliation'] | null
  >(null);
  const [snapshots, setSnapshots] = useState<ServiceBacklogSnapshotsQuery['serviceBacklogSnapshots']>([]);
  const [clocks, setClocks] = useState<ServiceSlaClocksQuery['serviceSlaClocks']>([]);
  const [escalations, setEscalations] = useState<ServiceEscalationsQuery['serviceEscalations']>([]);

  useEffect(() => {
    if (asOfOverride) {
      setAsOfInput(asOfOverride);
    }
  }, [asOfOverride]);

  const loadAssurance = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const asOfVar = asOfInput.trim() || null;
      const [wosRes, reconRes, snapRes, clocksRes, escRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ServiceWorkOrdersDocument,
          variables: { first: 50, openOnly: woOpenOnly },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceWorkOrderReconciliationDocument,
          variables: { asOf: asOfVar, syncGracePeriodMinutes: 60, limit: 500 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceBacklogSnapshotsDocument,
          variables: {
            scopeType: backlogScopeFilter || null,
            limit: 100,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceSlaClocksDocument,
          variables: { breachedOnly, limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceEscalationsDocument,
          variables: {
            status: escalationStatusFilter
              ? (escalationStatusFilter as
                  'triggered' | 'acknowledged' | 'resolved' | 'suppressed_outage_flood')
              : null,
            limit: 100,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);

      setWorkOrders(wosRes.serviceWorkOrders.edges.map((e) => e.node));
      setReconciliation(reconRes.serviceWorkOrderReconciliation);
      setSnapshots(snapRes.serviceBacklogSnapshots);
      setClocks(clocksRes.serviceSlaClocks);
      setEscalations(escRes.serviceEscalations);
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Failed to load M360 Service assurance data.',
      );
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    apiUrl,
    asOfInput,
    backlogScopeFilter,
    breachedOnly,
    escalationStatusFilter,
    fetchImpl,
    tenantSlug,
    woOpenOnly,
  ]);

  useEffect(() => {
    void loadAssurance();
  }, [loadAssurance]);

  const handleImportSyntheticWorkOrders = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ImportSyntheticServiceWorkOrdersDocument,
        variables: { input: { asOf: asOfInput.trim() || null } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.importSyntheticServiceWorkOrders;
      setAsOfInput(r.asOf);
      setNotice(
        `Synthetic work orders imported for ${r.metroCode}: ${r.workOrdersImported} work orders (${r.linkedToRequests} linked, ${r.orphanWorkOrders} orphan; is_synthetic = true).`,
      );
      await loadAssurance();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to import synthetic work orders.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleTriggerBackgroundJob = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: TriggerServiceAssuranceJobDocument,
        variables: {
          input: {
            asOf: asOfInput.trim() || null,
            captureBacklogSnapshot: true,
            evaluateSlasAndEscalations: true,
            syncGracePeriodMinutes: 60,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.triggerServiceAssuranceJob;
      setNotice(
        `Queued background service-assurance job via transactional outbox (${r.topic}, event ${r.outboxEventId}).`,
      );
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to queue background assurance job.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleCaptureBacklogSnapshot = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: CaptureServiceBacklogSnapshotDocument,
        variables: {
          input: {
            asOf: asOfInput.trim() || null,
            syncGracePeriodMinutes: 60,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const rows = res.captureServiceBacklogSnapshot;
      setNotice(
        `Captured ${rows.length} idempotent backlog snapshots for ${rows[0]?.snapshotDate ?? 'current date'}.`,
      );
      await loadAssurance();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to capture service backlog snapshots.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleRunSlaPass = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: RunServiceSlaAndEscalationPassDocument,
        variables: {
          input: { asOf: asOfInput.trim() || null },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.runServiceSlaAndEscalationPass;
      setNotice(
        `SLA & Escalation pass complete: ${r.clocksEnrolled} enrolled, ${r.clocksEvaluated} evaluated, ${r.totalBreachedClocks} breached, ${r.escalationsCreated} escalations created (${r.escalationsSuppressedFlood} outage flood-suppressed).`,
      );
      await loadAssurance();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to execute SLA & escalation pass.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleAcknowledgeEscalation = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!ackTargetId || ackNote.trim().length < 3) return;
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: AcknowledgeServiceEscalationDocument,
        variables: {
          input: {
            escalationId: ackTargetId,
            note: ackNote.trim(),
            resolve: ackResolve,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const updated = res.acknowledgeServiceEscalation;
      setNotice(`Escalation for ${updated.entityRef} (L${updated.level}) updated to ${updated.status}.`);
      setAckTargetId(null);
      setAckNote('');
      setAckResolve(false);
      await loadAssurance();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to acknowledge escalation.',
      );
    } finally {
      setMutating(false);
    }
  };

  const visibleFindings = (reconciliation?.findings ?? []).filter(
    (f) => !findingTypeFilter || f.findingType === findingTypeFilter,
  );

  return (
    <div className="space-y-4">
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

      {/* SECTION 1: WORK ORDERS & RECONCILIATION */}
      {activeSection === 'work_orders' ? (
        <div className="space-y-4">
          {/* Action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Work Order Reconciliation &amp; Field Dispatch Ledger
                </h3>
                <p className="text-xs text-slate-500">
                  Read-only cross-check between canonical CRM Service Requests and FSM Work Orders (separates
                  legitimate multi-WO dispatches from duplicate work orders).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManage ? (
                <>
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => {
                      void handleImportSyntheticWorkOrders();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Import Synthetic Work Orders
                  </button>
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => {
                      void handleTriggerBackgroundJob();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Queue Background Assurance Job
                  </button>
                </>
              ) : null}
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  void loadAssurance();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>
          </div>

          {/* KPI strip */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Matched SRs / Legitimate Multi-WO</div>
              <div className="mt-1 text-2xl font-bold text-emerald-800">
                {reconciliation?.matchedRequestCount ?? 0}{' '}
                <span className="text-sm font-medium text-indigo-700">
                  ({reconciliation?.legitimateMultiWorkOrderCount ?? 0} multi-WO)
                </span>
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {reconciliation?.totalRequestsEvaluated ?? 0} SRs ·{' '}
                {reconciliation?.totalWorkOrdersEvaluated ?? 0} WOs
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Missing / Duplicate WOs</div>
              <div className="mt-1 text-2xl font-bold text-red-800">
                {reconciliation?.missingWorkOrderCount ?? 0} / {reconciliation?.duplicateWorkOrderCount ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                Grace window: {reconciliation?.syncGracePeriodMinutes ?? 60}m
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Status Mismatch / Stale WOs</div>
              <div className="mt-1 text-2xl font-bold text-amber-800">
                {reconciliation?.statusInconsistencyCount ?? 0} / {reconciliation?.staleWorkOrderCount ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">Indicator-only review findings</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Orphan WOs / Missing Evidence</div>
              <div className="mt-1 text-2xl font-bold text-purple-800">
                {reconciliation?.orphanWorkOrderCount ?? 0} /{' '}
                {reconciliation?.missingCompletionEvidenceCount ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                Total findings: {reconciliation?.totalFindings ?? 0}
              </div>
            </div>
          </div>

          {/* Findings Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Reconciliation Findings ({visibleFindings.length}) — Indicator Only (Review Required)
                </h4>
                <p className="text-xs text-slate-500">
                  Deterministic SHA-256 fingerprints prevent duplicate alerts across replays; no CRM or FSM
                  records are modified automatically (AGENTS.md C3 &amp; C4).
                </p>
              </div>
              <select
                aria-label="Filter reconciliation findings by type"
                value={findingTypeFilter}
                onChange={(e) => {
                  setFindingTypeFilter(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="">All finding types</option>
                {Object.entries(FINDING_BADGES).map(([code, meta]) => (
                  <option key={code} value={code}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Finding Class</th>
                    <th className="pb-2 pr-3 font-medium">Severity</th>
                    <th className="pb-2 pr-3 font-medium">Service Request</th>
                    <th className="pb-2 pr-3 font-medium">Work Order(s)</th>
                    <th className="pb-2 font-medium">Indicator Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleFindings.map((f) => {
                    const meta = FINDING_BADGES[f.findingType] ?? {
                      label: f.findingType,
                      className: 'bg-slate-100 text-slate-800 border-slate-200',
                    };
                    return (
                      <tr key={f.findingFingerprint}>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-2 pr-3 capitalize font-medium text-slate-700">{f.severity}</td>
                        <td className="py-2 pr-3 font-mono text-slate-900">{f.serviceRequestRef ?? '—'}</td>
                        <td className="py-2 pr-3 font-mono text-slate-700">
                          {f.workOrderRef ??
                            (f.relatedWorkOrderRefs.length > 0 ? f.relatedWorkOrderRefs.join(', ') : '—')}
                        </td>
                        <td className="py-2 text-slate-700">
                          <p>{f.summary}</p>
                          <span className="mt-0.5 inline-block text-[10px] font-medium text-sky-700">
                            Indicator Only — Review Required
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleFindings.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No work order reconciliation findings for the selected filter.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* Canonical Work Orders Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Canonical Field Work Orders ({workOrders.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Ingested via M360 Connect (Bronze → Silver). Timestamps displayed in Africa/Johannesburg
                  (SAST).
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={woOpenOnly}
                  onChange={(e) => {
                    setWoOpenOnly(e.target.checked);
                  }}
                />
                Open work orders only
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Work Order Ref</th>
                    <th className="pb-2 pr-3 font-medium">Linked SR</th>
                    <th className="pb-2 pr-3 font-medium">Category</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">Department / Team</th>
                    <th className="pb-2 pr-3 font-medium">Evidence</th>
                    <th className="pb-2 font-medium">Last Event (SAST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workOrders.map((wo) => (
                    <tr key={wo.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                        {wo.externalWorkOrderRef}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {wo.serviceRequestRef ?? 'Unlinked (Orphan)'}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{wo.workCategory}</td>
                      <td className="py-2 pr-3 capitalize">{wo.normalisedStatus.replace(/_/g, ' ')}</td>
                      <td className="py-2 pr-3 text-slate-600">
                        {wo.responsibleDepartment ?? '—'}
                        {wo.assignedTeamRef ? ` · ${wo.assignedTeamRef}` : ''}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {wo.completionEvidenceCount} item(s)
                      </td>
                      <td className="py-2 font-mono text-slate-600">
                        {wo.lastSourceEventAt ? formatJohannesburg(wo.lastSourceEventAt) : '—'}
                      </td>
                    </tr>
                  ))}
                  {workOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No canonical work orders ingested yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* SECTION 2: BACKLOG SNAPSHOTS */}
      {activeSection === 'backlogs' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Service Delivery Backlog Snapshots ({snapshots.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Idempotent point-in-time ageing distributions (municipality-wide, per-category, and
                  per-ward) with enforced bucket-sum integrity.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter backlog snapshots by scope"
                value={backlogScopeFilter}
                onChange={(e) => {
                  setBacklogScopeFilter(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="">All scopes</option>
                <option value="municipality">Municipality-wide</option>
                <option value="service_category">By Service Category</option>
                <option value="ward">By Ward</option>
              </select>
              {canManage ? (
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => {
                    void handleCaptureBacklogSnapshot();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Capture Backlog Snapshot
                </button>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Date</th>
                    <th className="pb-2 pr-3 font-medium">Scope</th>
                    <th className="pb-2 pr-3 font-medium">Open</th>
                    <th className="pb-2 pr-3 font-medium">&lt;24h</th>
                    <th className="pb-2 pr-3 font-medium">24–72h</th>
                    <th className="pb-2 pr-3 font-medium">3–7d</th>
                    <th className="pb-2 pr-3 font-medium">7–30d</th>
                    <th className="pb-2 pr-3 font-medium">&gt;30d</th>
                    <th className="pb-2 pr-3 font-medium">Missing WO</th>
                    <th className="pb-2 pr-3 font-medium">Overdue / Stale</th>
                    <th className="pb-2 pr-3 font-medium">SLA Breached / Esc</th>
                    <th className="pb-2 font-medium">Standards</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {snapshots.map((snap) => (
                    <tr key={snap.id}>
                      <td className="py-2 pr-3 font-mono text-slate-800">{snap.snapshotDate}</td>
                      <td className="py-2 pr-3">
                        <div className="font-medium text-slate-900">{snap.scopeLabel}</div>
                        <div className="text-[10px] uppercase text-slate-500">{snap.scopeType}</div>
                      </td>
                      <td className="py-2 pr-3 font-mono font-bold text-slate-900">{snap.totalOpenCount}</td>
                      <td className="py-2 pr-3 font-mono">{snap.lt24hCount}</td>
                      <td className="py-2 pr-3 font-mono">{snap.h24To72hCount}</td>
                      <td className="py-2 pr-3 font-mono">{snap.d3To7dCount}</td>
                      <td className="py-2 pr-3 font-mono">{snap.d7To30dCount}</td>
                      <td className="py-2 pr-3 font-mono text-red-700">{snap.gt30dCount}</td>
                      <td className="py-2 pr-3 font-mono text-amber-800">{snap.missingWorkOrderCount}</td>
                      <td className="py-2 pr-3 font-mono">
                        {snap.overdueCount} / {snap.staleCount}
                      </td>
                      <td className="py-2 pr-3 font-mono text-rose-800">
                        {snap.breachedSlaCount} / {snap.escalatedCount}
                      </td>
                      <td className="py-2">
                        {snap.isDemonstrationStandards ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                            Demo Standards
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                            Approved
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {snapshots.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-6 text-center text-slate-500">
                        No service backlog snapshots recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* SECTION 3: SLA MONITORING */}
      {activeSection === 'sla' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Service Delivery SLA Clocks ({clocks.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Powered by the shared Phase 3 SLA engine (SA calendar &amp; business-hours calculation in
                  Africa/Johannesburg).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={breachedOnly}
                  onChange={(e) => {
                    setBreachedOnly(e.target.checked);
                  }}
                />
                Breached clocks only
              </label>
              {canManage ? (
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => {
                    void handleRunSlaPass();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Run SLA &amp; Escalation Pass
                </button>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Service Request</th>
                    <th className="pb-2 pr-3 font-medium">Policy / Clock Mode</th>
                    <th className="pb-2 pr-3 font-medium">Priority</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">% Elapsed</th>
                    <th className="pb-2 pr-3 font-medium">Resolution Due (SAST)</th>
                    <th className="pb-2 font-medium">Target Basis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {clocks.map((c) => {
                    const cls = SLA_STATUS_BADGES[c.status] ?? 'bg-slate-100 text-slate-800 border-slate-200';
                    return (
                      <tr key={c.id}>
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">{c.entityRef}</td>
                        <td className="py-2 pr-3">
                          <div className="font-mono text-slate-800">{c.policyCode}</div>
                          <div className="text-[10px] text-slate-500">{c.clockMode.replace(/_/g, ' ')}</div>
                        </td>
                        <td className="py-2 pr-3 capitalize">{c.severityOrPriority}</td>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium capitalize ${cls}`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono font-medium text-slate-800">
                          {Math.round(c.percentElapsed)}% ({c.elapsedMinutes}m)
                        </td>
                        <td className="py-2 pr-3 font-mono text-slate-600">
                          {formatJohannesburg(c.resolutionDueAt)}
                        </td>
                        <td className="py-2">
                          {c.isDemonstrationTarget ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                              Demonstration Target
                            </span>
                          ) : (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                              Council Approved
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {clocks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No service-delivery SLA clocks enrolled yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* SECTION 4: ESCALATIONS */}
      {activeSection === 'escalations' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Service Delivery SLA Escalations ({escalations.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Multi-level operational escalations with outage-group flood suppression and audited human
                  acknowledgement.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter escalations by status"
                value={escalationStatusFilter}
                onChange={(e) => {
                  setEscalationStatusFilter(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="">All statuses</option>
                <option value="triggered">Triggered</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="resolved">Resolved</option>
                <option value="suppressed_outage_flood">Outage Flood-Suppressed</option>
              </select>
              {canManage ? (
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => {
                    void handleRunSlaPass();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
                >
                  <AlertOctagon className="h-3.5 w-3.5" aria-hidden="true" />
                  Evaluate Escalations
                </button>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Service Request</th>
                    <th className="pb-2 pr-3 font-medium">Level / Target</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">Summary</th>
                    <th className="pb-2 pr-3 font-medium">Triggered (SAST)</th>
                    <th className="pb-2 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {escalations.map((esc) => {
                    const meta = ESCALATION_STATUS_BADGES[esc.status] ?? {
                      label: esc.status,
                      className: 'bg-slate-100 text-slate-700 border-slate-200',
                    };
                    const canAck = canManage && (esc.status === 'triggered' || esc.status === 'acknowledged');
                    return (
                      <tr key={esc.id}>
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">{esc.entityRef}</td>
                        <td className="py-2 pr-3">
                          <div className="font-medium text-slate-800">
                            L{esc.level} · {esc.targetGroup}
                          </div>
                          <div className="text-[10px] text-slate-500">Role: {esc.targetRole}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          <p>{esc.summary}</p>
                          {esc.acknowledgementNote ? (
                            <p className="mt-0.5 text-[11px] text-sky-800">
                              Ack ({esc.acknowledgedBy ?? 'operator'}): {esc.acknowledgementNote}
                            </p>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 font-mono text-slate-600">
                          {formatJohannesburg(esc.triggeredAt)}
                        </td>
                        <td className="py-2">
                          {canAck ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAckTargetId(esc.id);
                                setAckNote('');
                                setAckResolve(false);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                            >
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Acknowledge
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {escalations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No service-delivery escalations recorded for the selected status.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            {ackTargetId && canManage ? (
              <form
                onSubmit={(e) => {
                  void handleAcknowledgeEscalation(e);
                }}
                className="mt-4 space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-emerald-950">
                    Acknowledge Escalation ({ackTargetId.slice(0, 8)}…)
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setAckTargetId(null);
                    }}
                    className="text-xs text-slate-600 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
                <textarea
                  aria-label="Acknowledgement note"
                  required
                  minLength={3}
                  rows={2}
                  value={ackNote}
                  onChange={(e) => {
                    setAckNote(e.target.value);
                  }}
                  placeholder="Record operational review action taken (audited, zero PII)…"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={ackResolve}
                      onChange={(e) => {
                        setAckResolve(e.target.checked);
                      }}
                    />
                    Mark escalation as resolved
                  </label>
                  <button
                    type="submit"
                    disabled={mutating || ackNote.trim().length < 3}
                    className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Submit Audited Acknowledgement
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
