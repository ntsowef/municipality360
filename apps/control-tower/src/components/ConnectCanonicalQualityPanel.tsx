'use client';

import {
  AlertOctagon,
  CheckCircle2,
  Database,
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
  ConnectCanonicalAssetReferencesDocument,
  ConnectCanonicalServiceEventsDocument,
  ConnectCanonicalServiceRequestsDocument,
  ConnectCanonicalWorkOrdersDocument,
  ConnectDataQualitySummaryDocument,
  ConnectDismissRejectedRecordDocument,
  ConnectRejectedRecordsDocument,
  ConnectReprocessRejectedRecordDocument,
  ConnectValidationRulesDocument,
  type ConnectCanonicalAssetReferencesQuery,
  type ConnectCanonicalServiceEventsQuery,
  type ConnectCanonicalServiceRequestsQuery,
  type ConnectCanonicalWorkOrdersQuery,
  type ConnectDataQualitySummaryQuery,
  type ConnectRejectedRecordsQuery,
  type ConnectValidationRulesQuery,
  type TenantRejectedRecordStatus,
} from '@/lib/queries';

type SrNode = ConnectCanonicalServiceRequestsQuery['canonicalServiceRequests']['edges'][number]['node'];
type WoNode = ConnectCanonicalWorkOrdersQuery['canonicalWorkOrders']['edges'][number]['node'];
type AssetNode = ConnectCanonicalAssetReferencesQuery['canonicalAssetReferences']['edges'][number]['node'];
type EventNode = ConnectCanonicalServiceEventsQuery['canonicalServiceEvents']['edges'][number]['node'];
type DqSummary = ConnectDataQualitySummaryQuery['dataQualitySummary'];
type RuleNode = ConnectValidationRulesQuery['validationRules']['edges'][number]['node'];
type RejectedNode = ConnectRejectedRecordsQuery['rejectedRecords']['edges'][number]['node'];

export interface ConnectCanonicalQualityPanelProps {
  mode: 'canonical' | 'quality';
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canSync: boolean;
  canManage: boolean;
  fetchImpl?: typeof fetch;
}

export function ConnectCanonicalQualityPanel({
  mode,
  apiUrl,
  accessToken,
  tenantSlug,
  canSync,
  canManage,
  fetchImpl,
}: ConnectCanonicalQualityPanelProps) {
  const [entityTab, setEntityTab] = useState<'sr' | 'wo' | 'asset' | 'event'>('sr');
  const [srs, setSrs] = useState<SrNode[]>([]);
  const [wos, setWos] = useState<WoNode[]>([]);
  const [assets, setAssets] = useState<AssetNode[]>([]);
  const [events, setEvents] = useState<EventNode[]>([]);

  const [dqSummary, setDqSummary] = useState<DqSummary | null>(null);
  const [rules, setRules] = useState<RuleNode[]>([]);
  const [rejected, setRejected] = useState<RejectedNode[]>([]);
  const [rejectedFilter, setRejectedFilter] = useState<TenantRejectedRecordStatus>('open');

  // Inline remediation state
  const [editingRejectedId, setEditingRejectedId] = useState<string | null>(null);
  const [correctedJsonText, setCorrectedJsonText] = useState('');
  const [correctionNote, setCorrectionNote] = useState('');
  const [dismissReason, setDismissReason] = useState('');

  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (mode === 'canonical') {
        const [srRes, woRes, assetRes, evRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectCanonicalServiceRequestsDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectCanonicalWorkOrdersDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectCanonicalAssetReferencesDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectCanonicalServiceEventsDocument,
            variables: { first: 30 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setSrs(srRes.canonicalServiceRequests.edges.map((e) => e.node));
        setWos(woRes.canonicalWorkOrders.edges.map((e) => e.node));
        setAssets(assetRes.canonicalAssetReferences.edges.map((e) => e.node));
        setEvents(evRes.canonicalServiceEvents.edges.map((e) => e.node));
      } else {
        const [sumRes, rulesRes, rejRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectDataQualitySummaryDocument,
            variables: {},
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectValidationRulesDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectRejectedRecordsDocument,
            variables: { status: rejectedFilter, first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setDqSummary(sumRes.dataQualitySummary);
        setRules(rulesRes.validationRules.edges.map((e) => e.node));
        setRejected(rejRes.rejectedRecords.edges.map((e) => e.node));
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to load Silver / Data Quality data.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, mode, rejectedFilter, tenantSlug]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleReprocess = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!editingRejectedId) return;
    setBusyKey(`reprocess:${editingRejectedId}`);
    setFeedback(null);
    try {
      const correctedPayloadJson = JSON.parse(correctedJsonText) as Record<string, unknown>;
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectReprocessRejectedRecordDocument,
        variables: {
          input: {
            rejectedRecordId: editingRejectedId,
            correctedPayloadJson,
            correctionNote: correctionNote.trim() || null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.reprocessRejectedRecord;
      if (r.succeeded) {
        setFeedback({
          kind: 'ok',
          message: `Record reprocessed cleanly into Canonical Silver entity ${r.canonicalEntityId ?? ''}.`,
        });
        setEditingRejectedId(null);
        setCorrectionNote('');
      } else {
        setFeedback({
          kind: 'error',
          message: `Reprocessing attempt #${r.record.attemptCount} still failed DQ: ${r.diagnostics.join(' | ')}`,
        });
      }
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Reprocessing failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDismiss = async (rejectedRecordId: string) => {
    if (dismissReason.trim().length < 10) {
      setFeedback({ kind: 'error', message: 'Dismissal requires a rationale of at least 10 characters.' });
      return;
    }
    setBusyKey(`dismiss:${rejectedRecordId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ConnectDismissRejectedRecordDocument,
        variables: { input: { rejectedRecordId, reason: dismissReason.trim() } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Rejected record dismissed with audited rationale.' });
      setEditingRejectedId(null);
      setDismissReason('');
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to dismiss rejected record.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          {mode === 'canonical' ? (
            <>
              <Database className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Canonical Silver Municipal Records &amp; Event Lineage
            </>
          ) : (
            <>
              <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              8-Dimension Data Quality Engine &amp; Quarantined Records
            </>
          )}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            void loadData();
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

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

      {/* CANONICAL SILVER VIEW */}
      {mode === 'canonical' ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
            {(
              [
                { id: 'sr', label: `Service Requests (${srs.length})` },
                { id: 'wo', label: `Work Orders (${wos.length})` },
                { id: 'asset', label: `Asset References (${assets.length})` },
                { id: 'event', label: `Service Events (${events.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setEntityTab(t.id);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  entityTab === t.id
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {entityTab === 'sr' ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">External Ref</th>
                    <th className="py-2 pr-3">Category / Dept</th>
                    <th className="py-2 pr-3">Status (Source)</th>
                    <th className="py-2 pr-3">Priority</th>
                    <th className="py-2 pr-3">Coords / Ward</th>
                    <th className="py-2 pr-3">Reported (SAST)</th>
                    <th className="py-2">Ver</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {srs.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                        {r.externalReference}
                        {r.isSynthetic ? (
                          <span className="ml-1.5 rounded bg-amber-50 px-1 py-0.5 text-[9px] text-amber-800">
                            SYN
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        <div>{r.serviceCategory}</div>
                        <div className="text-[10px] text-slate-400">{r.department ?? '—'}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-900">
                          {r.normalisedStatus}
                        </span>
                        {r.originalSourceStatus ? (
                          <span className="ml-1 text-[10px] text-slate-400">({r.originalSourceStatus})</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{r.priority}</td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-600">
                        {r.latitude != null && r.longitude != null
                          ? `${r.latitude.toFixed(4)}, ${r.longitude.toFixed(4)}`
                          : '—'}{' '}
                        {r.ward ? `· ${r.ward}` : ''}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">{formatJohannesburg(r.reportedAt, true)}</td>
                      <td className="py-2 font-mono text-slate-500">v{r.recordVersion}</td>
                    </tr>
                  ))}
                  {srs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No canonical service requests landed yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {entityTab === 'wo' ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Work Order Ref</th>
                    <th className="py-2 pr-3">Related SR(s)</th>
                    <th className="py-2 pr-3">Work Category</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Started / Completed (SAST)</th>
                    <th className="py-2">Ver</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {wos.map((w) => (
                    <tr key={w.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                        {w.externalWorkOrderRef}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                        {w.relatedServiceRequestRefs.join(', ') || '—'}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{w.workCategory}</td>
                      <td className="py-2 pr-3">
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                          {w.normalisedStatus}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-600">
                        {w.startedAt ? formatJohannesburg(w.startedAt, true) : '—'} →{' '}
                        {w.completedAt ? formatJohannesburg(w.completedAt, true) : '—'}
                      </td>
                      <td className="py-2 font-mono text-slate-500">v{w.recordVersion}</td>
                    </tr>
                  ))}
                  {wos.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No canonical work orders landed yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {entityTab === 'asset' ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Asset Ref</th>
                    <th className="py-2 pr-3">Name / Category</th>
                    <th className="py-2 pr-3">Operational Status</th>
                    <th className="py-2 pr-3">Department / Ward</th>
                    <th className="py-2">Ver</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assets.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{a.externalAssetRef}</td>
                      <td className="py-2 pr-3 text-slate-700">
                        {a.assetName} <span className="text-slate-400">({a.assetCategory})</span>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{a.operationalStatus}</td>
                      <td className="py-2 pr-3 text-slate-600">
                        {a.responsibleDepartment ?? '—'} {a.ward ? `· ${a.ward}` : ''}
                      </td>
                      <td className="py-2 font-mono text-slate-500">v{a.recordVersion}</td>
                    </tr>
                  ))}
                  {assets.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No canonical asset references landed yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {entityTab === 'event' ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Entity / Ref</th>
                    <th className="py-2 pr-3">Transition</th>
                    <th className="py-2 pr-3">Temporal Flags</th>
                    <th className="py-2 pr-3">Source Event (SAST)</th>
                    <th className="py-2">Processed (SAST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-800">
                        {ev.entityType} · {ev.sourceReference}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {ev.previousStatus ?? 'new'} → <strong>{ev.newStatus}</strong>
                      </td>
                      <td className="py-2 pr-3 space-x-1">
                        {ev.outOfOrderIgnored ? (
                          <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            Out-of-Order Ignored
                          </span>
                        ) : null}
                        {ev.isReopening ? (
                          <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800">
                            Legitimate Reopening
                          </span>
                        ) : null}
                        {!ev.outOfOrderIgnored && !ev.isReopening ? (
                          <span className="text-slate-400">Applied</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">
                        {formatJohannesburg(ev.sourceEventAt, true)}
                      </td>
                      <td className="py-2 text-slate-600">{formatJohannesburg(ev.processedAt, true)}</td>
                    </tr>
                  ))}
                  {events.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No canonical service events recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* DATA QUALITY & REJECTED RECORDS VIEW */}
      {mode === 'quality' ? (
        <div className="space-y-4">
          {dqSummary ? (
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  8-Dimension Operational Data Quality Scorecard
                </h4>
                <span className="text-xs text-slate-500">
                  {dqSummary.totalRecordsEvaluated} record(s) across {dqSummary.totalReports} report(s) ·{' '}
                  <strong className="text-red-700">
                    {dqSummary.openRejectedRecords} open quarantined/rejected
                  </strong>
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    { label: 'Completeness', val: dqSummary.completenessScore },
                    { label: 'Validity', val: dqSummary.validityScore },
                    { label: 'Consistency', val: dqSummary.consistencyScore },
                    { label: 'Uniqueness', val: dqSummary.uniquenessScore },
                    { label: 'Timeliness', val: dqSummary.timelinessScore },
                    { label: 'Referential Integrity', val: dqSummary.referentialIntegrityScore },
                    { label: 'Geographic Validity', val: dqSummary.geographicValidityScore },
                    { label: 'Accuracy (Verified Ref)', val: dqSummary.accuracyScore, isAccuracy: true },
                  ] as const
                ).map((d) => (
                  <div key={d.label} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                      {d.label}
                    </div>
                    <div className="mt-1 text-lg font-semibold text-slate-900">
                      {d.val != null ? `${d.val}%` : 'isAccuracy' in d ? 'N/A (unverified)' : '—'}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-3 pt-1 text-xs text-slate-600">
                <span>
                  Valid: <strong>{dqSummary.validCount}</strong>
                </span>
                <span>
                  Valid w/ Warnings: <strong>{dqSummary.validWithWarningsCount}</strong>
                </span>
                <span>
                  Quarantined: <strong className="text-amber-800">{dqSummary.quarantinedCount}</strong>
                </span>
                <span>
                  Rejected: <strong className="text-red-700">{dqSummary.rejectedCount}</strong>
                </span>
                <span>
                  Pending Verification: <strong>{dqSummary.pendingVerificationCount}</strong>
                </span>
              </div>
            </section>
          ) : null}

          {/* Rejected / Quarantined Records Remediation */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertOctagon className="h-4 w-4 text-amber-700" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-slate-900">
                  Rejected &amp; Quarantined Records ({rejected.length})
                </h4>
              </div>
              <select
                aria-label="Filter rejected record status"
                value={rejectedFilter}
                onChange={(e) => {
                  setRejectedFilter(e.target.value as TenantRejectedRecordStatus);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="open">Open Quarantine</option>
                <option value="reprocessed">Reprocessed to Silver</option>
                <option value="dismissed">Dismissed (Audited)</option>
              </select>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Record Ref / Entity</th>
                    <th className="py-2 pr-3">Classification</th>
                    <th className="py-2 pr-3">Reason Codes</th>
                    <th className="py-2 pr-3">Status / Attempts</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rejected.map((rec) => (
                    <tr key={rec.id}>
                      <td className="py-2 pr-3 font-mono text-slate-900">
                        <div>{rec.sourceRecordRef}</div>
                        <div className="text-[10px] text-slate-400">{rec.targetEntity}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                          {rec.classification}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-red-700">
                        {rec.reasonCodes.join(', ')}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {rec.status} · #{rec.attemptCount}
                      </td>
                      <td className="py-2">
                        {rec.status === 'open' && (canSync || canManage) ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRejectedId(rec.id);
                              setCorrectedJsonText(
                                JSON.stringify(rec.correctedPayloadJson ?? rec.rawPayloadJson, null, 2),
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Correct &amp; Reprocess
                          </button>
                        ) : (
                          <span className="text-slate-400">
                            {rec.reprocessedCanonicalId
                              ? `Silver ${rec.reprocessedCanonicalId.slice(0, 8)}…`
                              : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {rejected.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No {rejectedFilter} rejected/quarantined records found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            {editingRejectedId ? (
              <form
                onSubmit={(e) => {
                  void handleReprocess(e);
                }}
                className="mt-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-4"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  Authorised Correction &amp; Controlled Reprocessing
                </div>
                <textarea
                  aria-label="Corrected Payload JSON"
                  rows={8}
                  value={correctedJsonText}
                  onChange={(e) => {
                    setCorrectedJsonText(e.target.value);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-[11px]"
                />
                <input
                  type="text"
                  aria-label="Correction Note"
                  placeholder="Optional audit note explaining correction…"
                  value={correctionNote}
                  onChange={(e) => {
                    setCorrectionNote(e.target.value);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {canSync ? (
                    <button
                      type="submit"
                      disabled={busyKey === `reprocess:${editingRejectedId}`}
                      className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      Reprocess to Silver
                    </button>
                  ) : null}
                  {canManage ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        aria-label="Dismissal Rationale"
                        placeholder="Dismissal reason (min 10 chars)…"
                        value={dismissReason}
                        onChange={(e) => {
                          setDismissReason(e.target.value);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyKey === `dismiss:${editingRejectedId}`}
                        onClick={() => {
                          void handleDismiss(editingRejectedId);
                        }}
                        className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRejectedId(null);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}
          </section>

          {/* Active Validation Rule Catalogue */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Configured Data Quality Rules ({rules.length})
            </h4>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-3">Code</th>
                    <th className="py-1.5 pr-3">Rule</th>
                    <th className="py-1.5 pr-3">Entity</th>
                    <th className="py-1.5 pr-3">Dimension</th>
                    <th className="py-1.5">Failure Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rules.map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 pr-3 font-mono font-medium text-slate-900">{r.code}</td>
                      <td className="py-1.5 pr-3 text-slate-700">{r.name}</td>
                      <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-600">{r.targetEntity}</td>
                      <td className="py-1.5 pr-3 text-slate-600">{r.dimension}</td>
                      <td className="py-1.5 text-slate-700">{r.failureOutcome}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
