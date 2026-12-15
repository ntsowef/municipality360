'use client';

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  GitCompare,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ConnectCreateReconciliationDefinitionDocument,
  ConnectMatchingCandidatesDocument,
  ConnectReconciliationDefinitionsDocument,
  ConnectReconciliationResultsDocument,
  ConnectReconciliationRunsDocument,
  ConnectReviewMatchCandidateDocument,
  ConnectRunReconciliationDocument,
  type CanonicalEntityType,
  type ConnectMatchingCandidatesQuery,
  type ConnectReconciliationDefinitionsQuery,
  type ConnectReconciliationResultsQuery,
  type ConnectReconciliationRunsQuery,
  type MatchCandidateStatus,
  type MatchingStrategy,
  type ReconciliationCardinality,
  type ReconciliationClassification,
} from '@/lib/queries';

type DefinitionNode =
  ConnectReconciliationDefinitionsQuery['reconciliationDefinitions']['edges'][number]['node'];
type RunNode = ConnectReconciliationRunsQuery['reconciliationRuns']['edges'][number]['node'];
type ResultNode = ConnectReconciliationResultsQuery['reconciliationResults']['edges'][number]['node'];
type CandidateNode = ConnectMatchingCandidatesQuery['matchingCandidates']['edges'][number]['node'];

export interface ReconciliationSourceOption {
  id: string;
  code: string;
  name: string;
}

export interface ConnectReconciliationPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  sourceSystems: readonly ReconciliationSourceOption[];
  canSync: boolean;
  canManage: boolean;
  fetchImpl?: typeof fetch;
}

const ALL_CLASSIFICATIONS: { value: ReconciliationClassification; label: string }[] = [
  { value: 'matched', label: 'Matched' },
  { value: 'partially_matched', label: 'Partially Matched' },
  { value: 'unmatched', label: 'Unmatched (Missing)' },
  { value: 'pending_synchronisation', label: 'Pending Synchronisation' },
  { value: 'potential_duplicate', label: 'Potential Duplicate' },
  { value: 'confirmed_duplicate', label: 'Confirmed Duplicate' },
  { value: 'status_mismatch', label: 'Status Mismatch' },
  { value: 'stale_transaction', label: 'Stale Transaction' },
  { value: 'amount_mismatch', label: 'Amount Mismatch' },
  { value: 'insufficient_data', label: 'Insufficient Data' },
  { value: 'manual_review_required', label: 'Manual Review Required' },
];

const CARDINALITIES: { value: ReconciliationCardinality; label: string }[] = [
  { value: 'one_to_one', label: 'One-to-One (1:1)' },
  { value: 'one_to_many', label: 'One-to-Many (1:N)' },
  { value: 'many_to_one', label: 'Many-to-One (N:1)' },
  { value: 'many_to_many', label: 'Many-to-Many (N:M)' },
];

const STRATEGIES: { value: MatchingStrategy; label: string }[] = [
  { value: 'exact_id', label: 'Exact Identifier' },
  { value: 'composite_key', label: 'Composite Key' },
  { value: 'timestamp_window', label: 'Timestamp Window' },
  { value: 'status_comparison', label: 'Status Comparison' },
  { value: 'amount_tolerance', label: 'Amount Tolerance (ZAR Decimal)' },
  { value: 'geographic_proximity', label: 'Geographic Proximity' },
  { value: 'aggregate', label: 'Aggregate Rollup' },
];

const ENTITIES: { value: CanonicalEntityType; label: string }[] = [
  { value: 'service_request', label: 'Service Request' },
  { value: 'work_order', label: 'Work Order' },
  { value: 'asset_reference', label: 'Asset Reference' },
];

function classificationBadge(classification: string): string {
  switch (classification) {
    case 'matched':
    case 'approved_match':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'partially_matched':
    case 'pending_synchronisation':
    case 'linked_repeat_incident':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'potential_duplicate':
    case 'stale_transaction':
    case 'manual_review_required':
    case 'insufficient_data':
    case 'pending_review':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'unmatched':
    case 'confirmed_duplicate':
    case 'status_mismatch':
    case 'amount_mismatch':
    case 'rejected':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function ConnectReconciliationPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  sourceSystems,
  canSync,
  canManage,
  fetchImpl,
}: ConnectReconciliationPanelProps) {
  const [view, setView] = useState<'dashboard' | 'definitions' | 'results' | 'candidates'>('dashboard');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [definitions, setDefinitions] = useState<DefinitionNode[]>([]);
  const [runs, setRuns] = useState<RunNode[]>([]);
  const [results, setResults] = useState<ResultNode[]>([]);
  const [candidates, setCandidates] = useState<CandidateNode[]>([]);

  // Filters
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [classificationFilter, setClassificationFilter] = useState<ReconciliationClassification | ''>('');
  const [refSearch, setRefSearch] = useState('');
  const [candidateStatusFilter, setCandidateStatusFilter] = useState<MatchCandidateStatus | ''>(
    'pending_review',
  );
  const [expandedResultId, setExpandedResultId] = useState<string | null>(null);

  // Create definition form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [defCode, setDefCode] = useState('');
  const [defName, setDefName] = useState('');
  const [defSourceId, setDefSourceId] = useState('');
  const [defDestId, setDefDestId] = useState('');
  const [defDomain, setDefDomain] = useState('service_delivery');
  const [defSrcEntity, setDefSrcEntity] = useState<CanonicalEntityType>('service_request');
  const [defDstEntity, setDefDstEntity] = useState<CanonicalEntityType>('work_order');
  const [defCardinality, setDefCardinality] = useState<ReconciliationCardinality>('one_to_many');
  const [defStrategy, setDefStrategy] = useState<MatchingStrategy>('exact_id');
  const [defWindowHours, setDefWindowHours] = useState(168);
  const [defGraceMinutes, setDefGraceMinutes] = useState(60);

  // Candidate review state
  const [reviewingCandidateId, setReviewingCandidateId] = useState<string | null>(null);
  const [reviewDecision, setReviewDecision] = useState<MatchCandidateStatus>('confirmed_duplicate');
  const [reviewNote, setReviewNote] = useState('');

  const loadData = useCallback(
    async (opts?: {
      runId?: string;
      classification?: ReconciliationClassification | '';
      candStatus?: MatchCandidateStatus | '';
    }) => {
      setLoading(true);
      try {
        const activeRunId = opts?.runId !== undefined ? opts.runId : selectedRunId;
        const activeClass = opts?.classification !== undefined ? opts.classification : classificationFilter;
        const activeCandStatus = opts?.candStatus !== undefined ? opts.candStatus : candidateStatusFilter;

        const [defsRes, runsRes, resultsRes, candsRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectReconciliationDefinitionsDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectReconciliationRunsDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectReconciliationResultsDocument,
            variables: {
              ...(activeRunId ? { reconciliationRunId: activeRunId } : {}),
              ...(activeClass ? { classification: activeClass } : {}),
              ...(refSearch.trim() ? { sourceExternalRef: refSearch.trim() } : {}),
              first: 50,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectMatchingCandidatesDocument,
            variables: {
              ...(activeRunId ? { reconciliationRunId: activeRunId } : {}),
              ...(activeCandStatus ? { status: activeCandStatus } : {}),
              first: 50,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);

        const defNodes = defsRes.reconciliationDefinitions.edges.map((e) => e.node);
        const runNodes = runsRes.reconciliationRuns.edges.map((e) => e.node);
        setDefinitions(defNodes);
        setRuns(runNodes);
        setResults(resultsRes.reconciliationResults.edges.map((e) => e.node));
        setCandidates(candsRes.matchingCandidates.edges.map((e) => e.node));

        if (!defSourceId && sourceSystems[0]) setDefSourceId(sourceSystems[0].id);
        if (!defDestId && sourceSystems[1]) setDefDestId(sourceSystems[1].id);
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : 'Failed to load reconciliation data.',
        });
      } finally {
        setLoading(false);
      }
    },
    [
      accessToken,
      apiUrl,
      candidateStatusFilter,
      classificationFilter,
      defDestId,
      defSourceId,
      fetchImpl,
      refSearch,
      selectedRunId,
      sourceSystems,
      tenantSlug,
    ],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const latestRun = selectedRunId ? (runs.find((r) => r.id === selectedRunId) ?? runs[0]) : runs[0];

  const handleRunReconciliation = async (definitionId: string, code: string) => {
    setBusyKey(`run-${definitionId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectRunReconciliationDocument,
        variables: {
          input: { reconciliationDefinitionId: definitionId },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued reconciliation run ${res.runReconciliation.id.slice(0, 8)}… for "${code}" via transactional outbox.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to trigger reconciliation run.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateDefinition = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusyKey('create-def');
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectCreateReconciliationDefinitionDocument,
        variables: {
          input: {
            code: defCode.trim(),
            name: defName.trim(),
            sourceSystemId: defSourceId,
            destinationSystemId: defDestId,
            businessDomain: defDomain.trim(),
            sourceEntityType: defSrcEntity,
            destinationEntityType: defDstEntity,
            cardinality: defCardinality,
            matchingStrategy: defStrategy,
            reconciliationWindowHours: defWindowHours,
            syncGracePeriodMinutes: defGraceMinutes,
            requireDestinationSyncComplete: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Created reconciliation definition "${res.createReconciliationDefinition.name}" (${res.createReconciliationDefinition.code}).`,
      });
      setDefCode('');
      setDefName('');
      setShowCreateForm(false);
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to create reconciliation definition.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleReviewCandidate = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!reviewingCandidateId) return;
    setBusyKey(`review-${reviewingCandidateId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectReviewMatchCandidateDocument,
        variables: {
          input: {
            candidateId: reviewingCandidateId,
            decision: reviewDecision,
            reviewNote: reviewNote.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Recorded decision "${res.reviewMatchCandidate.status}" for ${res.reviewMatchCandidate.sourceExternalRef} ↔ ${res.reviewMatchCandidate.targetExternalRef} (source systems unmodified).`,
      });
      setReviewingCandidateId(null);
      setReviewNote('');
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to record review decision.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const pendingCandidateCount = candidates.filter((c) => c.status === 'pending_review').length;

  return (
    <div className="space-y-4">
      {/* Header & Sub-Navigation */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <GitCompare className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Enterprise Reconciliation Engine
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Cross-system transaction assurance (1:1, 1:N, N:1, N:M) with synchronisation grace periods,
              completeness gating, and non-destructive candidate review. Municipal source records are never
              automatically merged or altered.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3" role="tablist">
          {(
            [
              { id: 'dashboard', label: `Dashboard & Runs (${runs.length})`, icon: Scale },
              { id: 'definitions', label: `Definitions (${definitions.length})`, icon: GitCompare },
              { id: 'results', label: `Results & Evidence (${results.length})`, icon: Eye },
              {
                id: 'candidates',
                label: `Match Review Queue (${pendingCandidateCount} pending)`,
                icon: ShieldAlert,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={view === tab.id}
                onClick={() => {
                  setView(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  view === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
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
      </section>

      {/* VIEW 1: RECONCILIATION DASHBOARD & RUN HISTORY */}
      {view === 'dashboard' ? (
        <div className="space-y-4">
          {latestRun ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Latest Match Rate
                </p>
                <p className="mt-1 text-2xl font-semibold text-emerald-700">
                  {latestRun.matchRatePct ?? '0.00'}%
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {latestRun.matchedCount} matched · {latestRun.partiallyMatchedCount} partial ·{' '}
                  {latestRun.sourceRecordCount} source / {latestRun.destinationRecordCount} dest
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Missing &amp; Pending Sync
                </p>
                <p className="mt-1 text-2xl font-semibold text-red-700">
                  {latestRun.unmatchedCount}{' '}
                  <span className="text-xs font-normal text-slate-500">unmatched</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {latestRun.pendingSyncCount} inside grace window · {latestRun.insufficientDataCount}{' '}
                  insufficient data
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Duplicates &amp; Mismatches
                </p>
                <p className="mt-1 text-2xl font-semibold text-amber-700">
                  {latestRun.potentialDuplicateCount + latestRun.confirmedDuplicateCount}{' '}
                  <span className="text-xs font-normal text-slate-500">duplicates</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {latestRun.statusMismatchCount} status mismatch · {latestRun.staleTransactionCount} stale ·{' '}
                  {latestRun.amountMismatchCount} amount
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Completeness &amp; Latency
                </p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">
                  {latestRun.durationMs != null ? `${latestRun.durationMs} ms` : 'Queued'}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Dest sync: {latestRun.destinationSyncComplete ? 'Complete' : 'Incomplete (gated)'}
                  {latestRun.isSynthetic ? ' · Synthetic' : ''}
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              No reconciliation runs executed yet. Trigger a run from a definition below.
            </div>
          )}

          {/* Run History Table */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900">Reconciliation Run History</h4>
              <span className="text-[11px] text-slate-500">
                Click &ldquo;Inspect Results&rdquo; to drill down into evidence &amp; candidates
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Run / Status</th>
                    <th className="py-2 pr-3">Records (Src / Dst)</th>
                    <th className="py-2 pr-3">Match Rate</th>
                    <th className="py-2 pr-3">Anomalies</th>
                    <th className="py-2 pr-3">Completed (SAST)</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {runs.map((run) => (
                    <tr key={run.id} className="align-top">
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[10px] font-medium ${classificationBadge(run.status)}`}
                          >
                            {run.status}
                          </span>
                          {run.isSynthetic ? (
                            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                              synthetic
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-slate-500">{run.idempotencyKey}</div>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {run.sourceRecordCount} / {run.destinationRecordCount}
                      </td>
                      <td className="py-2 pr-3 font-medium text-emerald-700">
                        {run.matchRatePct != null ? `${run.matchRatePct}%` : '—'}
                      </td>
                      <td className="py-2 pr-3 text-[11px] text-slate-600">
                        {run.unmatchedCount} miss ·{' '}
                        {run.potentialDuplicateCount + run.confirmedDuplicateCount} dup ·{' '}
                        {run.statusMismatchCount} status · {run.staleTransactionCount} stale
                      </td>
                      <td className="py-2 pr-3 text-slate-600">
                        {run.completedAt ? formatJohannesburg(run.completedAt, true) : 'Pending'}
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRunId(run.id);
                            setView('results');
                            void loadData({ runId: run.id });
                          }}
                          className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Inspect Results
                        </button>
                      </td>
                    </tr>
                  ))}
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-5 text-center text-slate-500">
                        No reconciliation runs recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* VIEW 2: RECONCILIATION DEFINITIONS */}
      {view === 'definitions' ? (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Configured Reconciliation Definitions</h4>
              <p className="text-xs text-slate-500">
                Each definition pins an immutable SHA-256 versioned matching rule and sync completeness gate.
              </p>
            </div>
            {canManage ? (
              <button
                type="button"
                onClick={() => {
                  setShowCreateForm((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Definition
              </button>
            ) : null}
          </div>

          {showCreateForm && canManage ? (
            <form
              onSubmit={(e) => void handleCreateDefinition(e)}
              className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-3"
            >
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Code</span>
                <input
                  required
                  value={defCode}
                  onChange={(e) => {
                    setDefCode(e.target.value);
                  }}
                  placeholder="crm-fsm-water-1to1"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Name</span>
                <input
                  required
                  value={defName}
                  onChange={(e) => {
                    setDefName(e.target.value);
                  }}
                  placeholder="Water Service Requests vs Work Orders"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Business Domain</span>
                <input
                  required
                  value={defDomain}
                  onChange={(e) => {
                    setDefDomain(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Source System</span>
                <select
                  required
                  value={defSourceId}
                  onChange={(e) => {
                    setDefSourceId(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Select source system…</option>
                  {sourceSystems.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Destination System</span>
                <select
                  required
                  value={defDestId}
                  onChange={(e) => {
                    setDefDestId(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Select destination system…</option>
                  {sourceSystems.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Cardinality</span>
                <select
                  value={defCardinality}
                  onChange={(e) => {
                    setDefCardinality(e.target.value as ReconciliationCardinality);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {CARDINALITIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Matching Strategy</span>
                <select
                  value={defStrategy}
                  onChange={(e) => {
                    setDefStrategy(e.target.value as MatchingStrategy);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {STRATEGIES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Source / Dest Entity</span>
                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  <select
                    value={defSrcEntity}
                    onChange={(e) => {
                      setDefSrcEntity(e.target.value as CanonicalEntityType);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    {ENTITIES.map((ent) => (
                      <option key={ent.value} value={ent.value}>
                        {ent.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={defDstEntity}
                    onChange={(e) => {
                      setDefDstEntity(e.target.value as CanonicalEntityType);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    {ENTITIES.map((ent) => (
                      <option key={ent.value} value={ent.value}>
                        {ent.label}
                      </option>
                    ))}
                  </select>
                </div>
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Window (h) / Grace (min)</span>
                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={8760}
                    value={defWindowHours}
                    onChange={(e) => {
                      setDefWindowHours(Number(e.target.value));
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min={0}
                    max={43200}
                    value={defGraceMinutes}
                    onChange={(e) => {
                      setDefGraceMinutes(Number(e.target.value));
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
              </label>
              <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
                <button
                  type="submit"
                  disabled={busyKey === 'create-def'}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {busyKey === 'create-def' ? 'Saving…' : 'Create Definition & Rule v1'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateForm(false);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-y-3">
            {definitions.map((def) => {
              const latestRuleVer = def.matchingRules[0]?.versions[0];
              return (
                <div
                  key={def.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-200 p-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{def.name}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                        {def.code}
                      </span>
                      <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                        {def.cardinality} · {def.matchingStrategy}
                      </span>
                      {def.isSynthetic ? (
                        <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                          synthetic
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-600">
                      {def.sourceSystemName} ({def.sourceEntityType}) → {def.destinationSystemName} (
                      {def.destinationEntityType}) · Window {def.reconciliationWindowHours}h · Grace{' '}
                      {def.syncGracePeriodMinutes}m
                    </p>
                    {latestRuleVer ? (
                      <p className="font-mono text-[10px] text-slate-500">
                        Rule v{latestRuleVer.versionNumber} · SHA-256:{' '}
                        {latestRuleVer.ruleConfigSha256.slice(0, 16)}…
                      </p>
                    ) : null}
                  </div>
                  {canSync ? (
                    <button
                      type="button"
                      disabled={busyKey === `run-${def.id}`}
                      onClick={() => void handleRunReconciliation(def.id, def.code)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      {busyKey === `run-${def.id}` ? 'Queueing…' : 'Run Reconciliation'}
                    </button>
                  ) : null}
                </div>
              );
            })}
            {definitions.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                No reconciliation definitions configured for this municipality.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* VIEW 3: RECONCILIATION RESULTS & EVIDENCE */}
      {view === 'results' ? (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by reconciliation run"
              value={selectedRunId}
              onChange={(e) => {
                setSelectedRunId(e.target.value);
                void loadData({ runId: e.target.value });
              }}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Runs</option>
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.idempotencyKey} ({r.status})
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by classification"
              value={classificationFilter}
              onChange={(e) => {
                const next = e.target.value as ReconciliationClassification | '';
                setClassificationFilter(next);
                void loadData({ classification: next });
              }}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All 11 Classifications</option>
              {ALL_CLASSIFICATIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>

            <div className="relative flex-1 min-w-[180px]">
              <Search
                className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={refSearch}
                onChange={(e) => {
                  setRefSearch(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadData();
                }}
                placeholder="Search source external ref…"
                className="w-full rounded border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Classification</th>
                  <th className="py-2 pr-3">Source Ref</th>
                  <th className="py-2 pr-3">Destination Refs</th>
                  <th className="py-2 pr-3">Summary</th>
                  <th className="py-2">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {results.map((res) => {
                  const isExpanded = expandedResultId === res.id;
                  return (
                    <tr key={res.id} className="align-top">
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[10px] font-medium ${classificationBadge(res.classification)}`}
                        >
                          {res.classification}
                        </span>
                        {res.confidenceScore ? (
                          <div className="mt-0.5 text-[10px] text-slate-500">conf {res.confidenceScore}</div>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-900">
                        {res.sourceExternalRef}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">
                        {res.destinationExternalRefs.length > 0
                          ? res.destinationExternalRefs.join(', ')
                          : '—'}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        <div>{res.summaryMessage}</div>
                        {isExpanded && res.evidence[0] ? (
                          <pre className="mt-2 max-h-48 overflow-auto rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[10px] text-slate-700">
                            {JSON.stringify(
                              {
                                evidenceType: res.evidence[0].evidenceType,
                                sourceSnapshot: res.evidence[0].sourceSnapshotJson,
                                destinationSnapshot: res.evidence[0].destinationSnapshotJson,
                                comparison: res.evidence[0].comparisonDetailsJson,
                              },
                              null,
                              2,
                            )}
                          </pre>
                        ) : null}
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedResultId(isExpanded ? null : res.id);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {isExpanded ? (
                            <>
                              Hide <ChevronUp className="h-3 w-3" aria-hidden="true" />
                            </>
                          ) : (
                            <>
                              Evidence ({res.evidence.length}){' '}
                              <ChevronDown className="h-3 w-3" aria-hidden="true" />
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {results.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-5 text-center text-slate-500">
                      No reconciliation results match the current filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* VIEW 4: MATCHING CANDIDATES REVIEW WORKSPACE */}
      {view === 'candidates' ? (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                Fuzzy matches, potential duplicates, and repeat citizen complaints are{' '}
                <strong>never automatically merged</strong>. Decisions recorded here update Municipal360
                assurance classifications only and never modify municipal source systems (AGENTS.md C3, C4).
              </span>
            </div>

            <select
              aria-label="Filter candidates by review status"
              value={candidateStatusFilter}
              onChange={(e) => {
                const next = e.target.value as MatchCandidateStatus | '';
                setCandidateStatusFilter(next);
                void loadData({ candStatus: next });
              }}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="pending_review">Pending Review</option>
              <option value="approved_match">Approved Match</option>
              <option value="confirmed_duplicate">Confirmed Duplicate</option>
              <option value="linked_repeat_incident">Linked Repeat Incident</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          <div className="space-y-3">
            {candidates.map((cand) => (
              <div key={cand.id} className="rounded-lg border border-slate-200 p-3.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium ${classificationBadge(cand.status)}`}
                      >
                        {cand.status}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                        {cand.candidateType}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-slate-900">
                        {cand.sourceExternalRef} ↔ {cand.targetExternalRef}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Confidence: {(Number(cand.confidenceScore) * 100).toFixed(1)}%
                      </span>
                    </div>
                    <p className="text-slate-700">{cand.rationale}</p>
                    {cand.reviewedBy ? (
                      <p className="text-[11px] text-slate-500">
                        Reviewed by <strong>{cand.reviewedBy}</strong>
                        {cand.reviewedAt ? ` at ${formatJohannesburg(cand.reviewedAt, true)}` : ''} —{' '}
                        {cand.reviewNote}
                      </p>
                    ) : null}
                  </div>

                  {canManage && cand.status === 'pending_review' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewingCandidateId(cand.id);
                        setReviewDecision(
                          cand.candidateType === 'potential_duplicate'
                            ? 'confirmed_duplicate'
                            : cand.candidateType === 'repeat_complaint'
                              ? 'linked_repeat_incident'
                              : 'approved_match',
                        );
                        setReviewNote('');
                      }}
                      className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      Review Candidate
                    </button>
                  ) : null}
                </div>

                {reviewingCandidateId === cand.id ? (
                  <form
                    onSubmit={(e) => void handleReviewCandidate(e)}
                    className="mt-3 space-y-2 rounded border border-emerald-200 bg-emerald-50/40 p-3"
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Decision</span>
                        <select
                          aria-label="Review decision"
                          value={reviewDecision}
                          onChange={(e) => {
                            setReviewDecision(e.target.value as MatchCandidateStatus);
                          }}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="approved_match">Approve Match</option>
                          <option value="confirmed_duplicate">Confirm Duplicate</option>
                          <option value="linked_repeat_incident">Link Repeat Citizen Incident</option>
                          <option value="rejected">Reject Candidate</option>
                        </select>
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Audit Review Note (mandatory)</span>
                        <input
                          required
                          minLength={5}
                          value={reviewNote}
                          onChange={(e) => {
                            setReviewNote(e.target.value);
                          }}
                          placeholder="State verification basis for audit trail…"
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={busyKey === `review-${cand.id}`}
                        className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        {busyKey === `review-${cand.id}` ? 'Recording…' : 'Record Decision'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReviewingCandidateId(null);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}
              </div>
            ))}
            {candidates.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                No match candidates match the selected status filter.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
