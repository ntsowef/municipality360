'use client';

import {
  AlertOctagon,
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  MessageSquarePlus,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ConnectAddInvestigationNoteDocument,
  ConnectAssignExceptionDocument,
  ConnectBusinessRulesDocument,
  ConnectClassifyFalsePositiveDocument,
  ConnectCreateBusinessRuleDocument,
  ConnectDeactivateBusinessRuleDocument,
  ConnectEvaluateBusinessRulesDocument,
  ConnectExceptionsDocument,
  ConnectExceptionSummaryDocument,
  ConnectPublishBusinessRuleDocument,
  ConnectReopenExceptionDocument,
  ConnectResolveExceptionDocument,
  ConnectRuleSimulationResultsDocument,
  ConnectSimulateBusinessRuleDocument,
  ConnectVerifyExceptionDocument,
  type ConnectBusinessRulesQuery,
  type ConnectExceptionsQuery,
  type ConnectExceptionSummaryQuery,
  type ConnectRuleSimulationResultsQuery,
  type ExceptionStatus,
  type RuleSeverity,
} from '@/lib/queries';

type RuleNode = ConnectBusinessRulesQuery['businessRules']['edges'][number]['node'];
type SimulationNode = ConnectRuleSimulationResultsQuery['ruleSimulationResults']['edges'][number]['node'];
type ExceptionNode = ConnectExceptionsQuery['exceptions']['edges'][number]['node'];
type ExceptionSummary = ConnectExceptionSummaryQuery['exceptionSummary'];

export interface ConnectRulesExceptionsPanelProps {
  mode: 'rules' | 'exceptions';
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canSync: boolean;
  canManage: boolean;
  fetchImpl?: typeof fetch;
}

function severityBadge(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'bg-red-100 text-red-900 border-red-300';
    case 'high':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    case 'medium':
      return 'bg-sky-50 text-sky-900 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function exceptionStatusBadge(status: string): string {
  switch (status) {
    case 'verified':
    case 'closed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'resolved':
    case 'assigned':
    case 'under_investigation':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'action_required':
    case 'reopened':
    case 'detected':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'false_positive':
    case 'dismissed':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

const DEFAULT_RULE_JSON = JSON.stringify(
  {
    targetFactType: 'reconciliation_result',
    severity: 'high',
    priority: 25,
    departmentScope: null,
    suppressionWindowMinutes: 1440,
    conditions: {
      all: [
        { field: 'classification', operator: 'EQUALS', value: 'unmatched' },
        { field: 'destinationSyncComplete', operator: 'EQUALS', value: true },
      ],
    },
    action: {
      type: 'create_exception',
      category: 'reconciliation_gap',
      assignmentGroup: 'SERVICE_ASSURANCE',
      investigationDeadlineHours: 48,
      requireIndependentVerification: true,
    },
  },
  null,
  2,
);

export function ConnectRulesExceptionsPanel({
  mode,
  apiUrl,
  accessToken,
  tenantSlug,
  canSync,
  canManage,
  fetchImpl,
}: ConnectRulesExceptionsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  // Rules state
  const [rules, setRules] = useState<RuleNode[]>([]);
  const [simulations, setSimulations] = useState<SimulationNode[]>([]);
  const [showBuilder, setShowBuilder] = useState(false);
  const [ruleCode, setRuleCode] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleDesc, setRuleDesc] = useState('');
  const [ruleConfigText, setRuleConfigText] = useState(DEFAULT_RULE_JSON);
  const [publishNow, setPublishNow] = useState(false);

  // Exceptions state
  const [summary, setSummary] = useState<ExceptionSummary | null>(null);
  const [exceptions, setExceptions] = useState<ExceptionNode[]>([]);
  const [selectedExceptionId, setSelectedExceptionId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ExceptionStatus | ''>('');
  const [severityFilter, setSeverityFilter] = useState<RuleSeverity | ''>('');
  const [searchText, setSearchText] = useState('');

  // Investigation workspace form states
  const [assigneeInput, setAssigneeInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [resolutionReason, setResolutionReason] = useState('');
  const [correctiveAction, setCorrectiveAction] = useState('');
  const [evidenceRefInput, setEvidenceRefInput] = useState('');
  const [verifyNote, setVerifyNote] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [fpReason, setFpReason] = useState('');

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, simsRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ConnectBusinessRulesDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ConnectRuleSimulationResultsDocument,
          variables: { first: 10 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);
      setRules(rulesRes.businessRules.edges.map((e) => e.node));
      setSimulations(simsRes.ruleSimulationResults.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to load business rules.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, tenantSlug]);

  const loadExceptions = useCallback(
    async (opts?: { status?: ExceptionStatus | ''; severity?: RuleSeverity | '' }) => {
      setLoading(true);
      try {
        const effStatus = opts?.status !== undefined ? opts.status : statusFilter;
        const effSev = opts?.severity !== undefined ? opts.severity : severityFilter;

        const [sumRes, excRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectExceptionSummaryDocument,
            variables: {},
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectExceptionsDocument,
            variables: {
              ...(effStatus ? { status: effStatus } : {}),
              ...(effSev ? { severity: effSev } : {}),
              ...(searchText.trim() ? { search: searchText.trim() } : {}),
              first: 50,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setSummary(sumRes.exceptionSummary);
        const nodes = excRes.exceptions.edges.map((e) => e.node);
        setExceptions(nodes);
        if (!selectedExceptionId && nodes[0]) {
          setSelectedExceptionId(nodes[0].id);
        }
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : 'Failed to load operational exceptions.',
        });
      } finally {
        setLoading(false);
      }
    },
    [
      accessToken,
      apiUrl,
      fetchImpl,
      searchText,
      selectedExceptionId,
      severityFilter,
      statusFilter,
      tenantSlug,
    ],
  );

  useEffect(() => {
    if (mode === 'rules') {
      void loadRules();
    } else {
      void loadExceptions();
    }
  }, [loadExceptions, loadRules, mode]);

  const selectedException = exceptions.find((e) => e.id === selectedExceptionId) ?? exceptions[0] ?? null;

  const runAction = async (key: string, fn: () => Promise<string>, reload: () => Promise<void>) => {
    setBusyKey(key);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback({ kind: 'ok', message: msg });
      await reload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Operation failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateRule = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    await runAction(
      'create-rule',
      async () => {
        const parsedJson = JSON.parse(ruleConfigText) as Record<string, unknown>;
        const res = await graphqlRequest({
          apiUrl,
          document: ConnectCreateBusinessRuleDocument,
          variables: {
            input: {
              code: ruleCode.trim(),
              name: ruleName.trim(),
              ...(ruleDesc.trim() ? { description: ruleDesc.trim() } : {}),
              ruleConfigJson: parsedJson,
              publishImmediately: publishNow,
            },
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setRuleCode('');
        setRuleName('');
        setRuleDesc('');
        setShowBuilder(false);
        return `Created declarative rule ${res.createBusinessRule.code} (${res.createBusinessRule.name}).`;
      },
      loadRules,
    );
  };

  if (mode === 'rules') {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <BookOpenCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Declarative Business Rules Engine &amp; Simulation
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Closed-grammar JSON rules (zero executable user code) generating deduplicated indicators for
                review. Simulate any rule against historical tenant facts before publication.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canSync ? (
                <button
                  type="button"
                  disabled={busyKey === 'eval-all'}
                  onClick={() => {
                    void runAction(
                      'eval-all',
                      async () => {
                        const res = await graphqlRequest({
                          apiUrl,
                          document: ConnectEvaluateBusinessRulesDocument,
                          variables: { input: {} },
                          accessToken,
                          tenantSlug,
                          fetchImpl,
                        });
                        return res.evaluateBusinessRules.message;
                      },
                      loadRules,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Evaluate Active Rules
                </button>
              ) : null}
              {canManage ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowBuilder((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Rule Builder
                </button>
              ) : null}
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  void loadRules();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>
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

          {showBuilder && canManage ? (
            <form
              onSubmit={(e) => {
                void handleCreateRule(e);
              }}
              className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">Rule Code</span>
                  <input
                    required
                    value={ruleCode}
                    onChange={(e) => {
                      setRuleCode(e.target.value);
                    }}
                    placeholder="M360-R101"
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block text-xs sm:col-span-2">
                  <span className="font-medium text-slate-700">Rule Name</span>
                  <input
                    required
                    value={ruleName}
                    onChange={(e) => {
                      setRuleName(e.target.value);
                    }}
                    placeholder="Unmatched High-Priority Service Requests"
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Description</span>
                <input
                  value={ruleDesc}
                  onChange={(e) => {
                    setRuleDesc(e.target.value);
                  }}
                  placeholder="Optional governance basis and operational rationale"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-slate-700">
                  Declarative JSON Condition &amp; Action Definition (max depth 6, max 40 predicates)
                </span>
                <textarea
                  required
                  rows={10}
                  value={ruleConfigText}
                  onChange={(e) => {
                    setRuleConfigText(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white p-2 font-mono text-[11px]"
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={publishNow}
                    onChange={(e) => {
                      setPublishNow(e.target.checked);
                    }}
                  />
                  Publish immediately as active v1 (otherwise save as draft for simulation first)
                </label>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={busyKey === 'create-rule'}
                    className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {busyKey === 'create-rule' ? 'Validating…' : 'Create Rule v1'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBuilder(false);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </form>
          ) : null}
        </section>

        {/* Rules Catalogue */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h4 className="mb-3 text-sm font-semibold text-slate-900">
            Configured Business Rules ({rules.length})
          </h4>
          <div className="space-y-2.5">
            {rules.map((rule) => {
              const latestVer = rule.versions[0];
              return (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-200 p-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">{rule.code}</span>
                      <span className="font-medium text-slate-900">{rule.name}</span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium ${severityBadge(rule.severity)}`}
                      >
                        {rule.severity}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                          rule.isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {rule.isActive ? 'active' : 'inactive'}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {rule.targetFactType}
                      </span>
                    </div>
                    {rule.description ? <p className="text-slate-600">{rule.description}</p> : null}
                    {latestVer ? (
                      <p className="font-mono text-[10px] text-slate-500">
                        v{latestVer.versionNumber} ({latestVer.status}) · SHA-256:{' '}
                        {latestVer.ruleConfigSha256.slice(0, 16)}… · Suppression:{' '}
                        {rule.suppressionWindowMinutes}m
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {latestVer ? (
                      <button
                        type="button"
                        disabled={busyKey === `sim-${latestVer.id}`}
                        onClick={() => {
                          void runAction(
                            `sim-${latestVer.id}`,
                            async () => {
                              const res = await graphqlRequest({
                                apiUrl,
                                document: ConnectSimulateBusinessRuleDocument,
                                variables: { input: { ruleVersionId: latestVer.id } },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              const s = res.simulateBusinessRule;
                              return `Simulated ${rule.code}: ${s.triggeredCount}/${s.totalFactsEvaluated} facts triggered (${s.deduplicatedExceptionCount} deduplicated, 0 exceptions written).`;
                            },
                            loadRules,
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                      >
                        <FlaskConical className="h-3 w-3" aria-hidden="true" />
                        Simulate
                      </button>
                    ) : null}
                    {canManage && latestVer && !rule.isActive ? (
                      <button
                        type="button"
                        disabled={busyKey === `pub-${latestVer.id}`}
                        onClick={() => {
                          void runAction(
                            `pub-${latestVer.id}`,
                            async () => {
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectPublishBusinessRuleDocument,
                                variables: { input: { ruleVersionId: latestVer.id } },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              return `Published rule ${rule.code} v${latestVer.versionNumber}.`;
                            },
                            loadRules,
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Publish
                      </button>
                    ) : null}
                    {canManage && rule.isActive ? (
                      <button
                        type="button"
                        disabled={busyKey === `deact-${rule.id}`}
                        onClick={() => {
                          void runAction(
                            `deact-${rule.id}`,
                            async () => {
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectDeactivateBusinessRuleDocument,
                                variables: { businessRuleId: rule.id },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              return `Deactivated rule ${rule.code}.`;
                            },
                            loadRules,
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Power className="h-3 w-3" aria-hidden="true" />
                        Deactivate
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Recent Historical Simulation Reports */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h4 className="mb-3 text-sm font-semibold text-slate-900">
            Historical Rule Simulations ({simulations.length})
          </h4>
          {simulations.length === 0 ? (
            <p className="text-xs text-slate-500">
              No simulations recorded yet. Click &ldquo;Simulate&rdquo; on any rule to preview impact safely.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Simulated At (SAST)</th>
                    <th className="py-2 pr-3">Facts Evaluated</th>
                    <th className="py-2 pr-3">Triggered</th>
                    <th className="py-2 pr-3">Est. Deduplicated</th>
                    <th className="py-2 pr-3">Duration</th>
                    <th className="py-2">Simulated By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {simulations.map((sim) => (
                    <tr key={sim.id}>
                      <td className="py-2 pr-3 text-slate-700">
                        {formatJohannesburg(sim.simulatedAt, true)}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{sim.totalFactsEvaluated}</td>
                      <td className="py-2 pr-3 font-medium text-amber-700">{sim.triggeredCount}</td>
                      <td className="py-2 pr-3 font-medium text-emerald-700">
                        {sim.deduplicatedExceptionCount}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">{sim.durationMs} ms</td>
                      <td className="py-2 font-mono text-[11px] text-slate-600">{sim.simulatedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  // MODE === 'exceptions': Exception Management & Investigation Workspace
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <AlertOctagon className="h-4 w-4 text-amber-700" aria-hidden="true" />
              Exception Management &amp; Investigation Workspace
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Deduplicated indicators for review with full lifecycle audit trail and Separation-of-Duties
              verification. Municipal source records are never automatically modified (AGENTS.md C3, C4).
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void loadExceptions();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>

        {summary ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium uppercase text-slate-500">Open Exceptions</p>
              <p className="mt-1 text-xl font-semibold text-slate-900">{summary.openCount}</p>
              <p className="text-[11px] text-slate-500">of {summary.totalCount} total recorded</p>
            </div>
            <div className="rounded-lg border border-red-200 bg-red-50/50 p-3">
              <p className="text-[11px] font-medium uppercase text-red-700">Critical &amp; High</p>
              <p className="mt-1 text-xl font-semibold text-red-800">
                {summary.criticalCount} <span className="text-xs font-normal text-red-700">critical</span>
              </p>
              <p className="text-[11px] text-red-700">
                {summary.highCount} high · {summary.overdueCount} overdue
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
              <p className="text-[11px] font-medium uppercase text-amber-800">Awaiting Verification</p>
              <p className="mt-1 text-xl font-semibold text-amber-900">{summary.awaitingVerificationCount}</p>
              <p className="text-[11px] text-amber-800">
                {summary.resolvedCount} resolved · {summary.closedCount} closed
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium uppercase text-slate-500">Open Ageing</p>
              <p className="mt-1 text-xs font-medium text-slate-800">
                &lt;24h: {summary.ageingUnder24h} · 24–72h: {summary.ageing24To72h}
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                3–7d: {summary.ageing3To7d} · &gt;7d: {summary.ageingOver7d} · FP:{' '}
                {summary.falsePositiveCount}
              </p>
            </div>
          </div>
        ) : null}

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

      {/* Filters + Split Pane: Exception Queue & Investigation Workspace */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter exceptions by status"
              value={statusFilter}
              onChange={(e) => {
                const next = e.target.value as ExceptionStatus | '';
                setStatusFilter(next);
                void loadExceptions({ status: next });
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="detected">Detected</option>
              <option value="assigned">Assigned</option>
              <option value="under_investigation">Under Investigation</option>
              <option value="action_required">Action Required</option>
              <option value="resolved">Resolved</option>
              <option value="verified">Verified</option>
              <option value="closed">Closed</option>
              <option value="reopened">Reopened</option>
              <option value="false_positive">False Positive</option>
              <option value="dismissed">Dismissed</option>
            </select>
            <select
              aria-label="Filter exceptions by severity"
              value={severityFilter}
              onChange={(e) => {
                const next = e.target.value as RuleSeverity | '';
                setSeverityFilter(next);
                void loadExceptions({ severity: next });
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              <option value="">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <div className="relative flex-1 min-w-[140px]">
              <Search
                className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadExceptions();
                }}
                placeholder="Search ref or rule…"
                className="w-full rounded border border-slate-300 bg-white py-1.5 pl-7 pr-2 text-xs"
              />
            </div>
          </div>

          <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
            {exceptions.map((exc) => {
              const isSelected = selectedException?.id === exc.id;
              return (
                <button
                  key={exc.id}
                  type="button"
                  onClick={() => {
                    setSelectedExceptionId(exc.id);
                  }}
                  className={`w-full rounded-lg border p-3 text-left text-xs transition ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50/40 ring-1 ring-emerald-600'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-mono text-[11px] font-semibold text-slate-900">
                      {exc.exceptionRef}
                    </span>
                    <div className="flex gap-1">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${severityBadge(exc.severity)}`}
                      >
                        {exc.severity}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${exceptionStatusBadge(exc.status)}`}
                      >
                        {exc.status}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1 font-medium text-slate-800">{exc.title}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {exc.ruleCode} · Recurrence ×{exc.recurrenceCount} ·{' '}
                    {exc.assignedTo ? `Assigned: ${exc.assignedTo}` : 'Unassigned'}
                  </p>
                </button>
              );
            })}
            {exceptions.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No exceptions match the current filters.
              </p>
            ) : null}
          </div>
        </section>

        {/* Investigation Detail Workspace */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7">
          {selectedException ? (
            <>
              <div className="border-b border-slate-100 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-900">
                    {selectedException.exceptionRef}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-medium ${severityBadge(selectedException.severity)}`}
                  >
                    {selectedException.severity}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-medium ${exceptionStatusBadge(selectedException.status)}`}
                  >
                    {selectedException.status}
                  </span>
                  {selectedException.requireIndependentVerification ? (
                    <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] text-indigo-800">
                      SoD Independent Verification Required
                    </span>
                  ) : null}
                </div>
                <h4 className="mt-1.5 text-sm font-semibold text-slate-900">{selectedException.title}</h4>
                <p className="mt-1 text-xs text-slate-600">{selectedException.summary}</p>
                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500">
                  <span>Rule: {selectedException.ruleCode}</span>
                  <span>Systems: {selectedException.sourceSystems.join(', ') || '—'}</span>
                  <span>Records: {selectedException.relatedRecordRefs.join(', ') || '—'}</span>
                  <span>Detected: {formatJohannesburg(selectedException.detectedAt, true)}</span>
                </div>
              </div>

              {canManage ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Assign */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <p className="flex items-center gap-1.5 font-semibold text-slate-800">
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Assign Investigator
                    </p>
                    <div className="mt-2 flex gap-1.5">
                      <input
                        value={assigneeInput}
                        onChange={(e) => {
                          setAssigneeInput(e.target.value);
                        }}
                        placeholder="Investigator subject ID…"
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={!assigneeInput.trim() || busyKey === 'assign'}
                        onClick={() => {
                          void runAction(
                            'assign',
                            async () => {
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectAssignExceptionDocument,
                                variables: {
                                  input: {
                                    exceptionId: selectedException.id,
                                    assignedTo: assigneeInput.trim(),
                                  },
                                },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              setAssigneeInput('');
                              return `Assigned ${selectedException.exceptionRef} to ${assigneeInput.trim()}.`;
                            },
                            loadExceptions,
                          );
                        }}
                        className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Assign
                      </button>
                    </div>
                  </div>

                  {/* Investigation Note */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <p className="flex items-center gap-1.5 font-semibold text-slate-800">
                      <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add Investigation Note
                    </p>
                    <div className="mt-2 flex gap-1.5">
                      <input
                        value={noteInput}
                        onChange={(e) => {
                          setNoteInput(e.target.value);
                        }}
                        placeholder="Record findings…"
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={noteInput.trim().length < 3 || busyKey === 'note'}
                        onClick={() => {
                          void runAction(
                            'note',
                            async () => {
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectAddInvestigationNoteDocument,
                                variables: {
                                  input: {
                                    exceptionId: selectedException.id,
                                    note: noteInput.trim(),
                                    moveToUnderInvestigation: true,
                                  },
                                },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              setNoteInput('');
                              return `Investigation note recorded on ${selectedException.exceptionRef}.`;
                            },
                            loadExceptions,
                          );
                        }}
                        className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Save
                      </button>
                    </div>
                  </div>

                  {/* Resolve */}
                  {['assigned', 'under_investigation', 'action_required', 'reopened'].includes(
                    selectedException.status,
                  ) ? (
                    <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 text-xs sm:col-span-2">
                      <p className="flex items-center gap-1.5 font-semibold text-emerald-900">
                        <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Record Resolution &amp; Corrective Action
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          value={resolutionReason}
                          onChange={(e) => {
                            setResolutionReason(e.target.value);
                          }}
                          placeholder="Resolution reason (min 5 chars)…"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                        <input
                          value={evidenceRefInput}
                          onChange={(e) => {
                            setEvidenceRefInput(e.target.value);
                          }}
                          placeholder="Evidence refs (comma-separated)…"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                      </div>
                      <input
                        value={correctiveAction}
                        onChange={(e) => {
                          setCorrectiveAction(e.target.value);
                        }}
                        placeholder="Corrective action taken in municipal process…"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={
                          resolutionReason.trim().length < 5 ||
                          correctiveAction.trim().length < 5 ||
                          busyKey === 'resolve'
                        }
                        onClick={() => {
                          void runAction(
                            'resolve',
                            async () => {
                              const refs = evidenceRefInput
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectResolveExceptionDocument,
                                variables: {
                                  input: {
                                    exceptionId: selectedException.id,
                                    resolutionReason: resolutionReason.trim(),
                                    correctiveAction: correctiveAction.trim(),
                                    evidenceRefs: refs,
                                  },
                                },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              setResolutionReason('');
                              setCorrectiveAction('');
                              setEvidenceRefInput('');
                              return `Marked ${selectedException.exceptionRef} as resolved.`;
                            },
                            loadExceptions,
                          );
                        }}
                        className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Resolve Exception
                      </button>
                    </div>
                  ) : null}

                  {/* Independent Verification */}
                  {selectedException.status === 'resolved' ? (
                    <div className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 text-xs sm:col-span-2">
                      <p className="flex items-center gap-1.5 font-semibold text-indigo-900">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Independent Verification (Separation of Duties: verifier ≠ resolver)
                      </p>
                      <div className="flex gap-2">
                        <input
                          value={verifyNote}
                          onChange={(e) => {
                            setVerifyNote(e.target.value);
                          }}
                          placeholder="Verification basis (min 5 chars)…"
                          className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={verifyNote.trim().length < 5 || busyKey === 'verify'}
                          onClick={() => {
                            void runAction(
                              'verify',
                              async () => {
                                await graphqlRequest({
                                  apiUrl,
                                  document: ConnectVerifyExceptionDocument,
                                  variables: {
                                    input: {
                                      exceptionId: selectedException.id,
                                      approved: true,
                                      verificationNote: verifyNote.trim(),
                                      closeAfterVerification: true,
                                    },
                                  },
                                  accessToken,
                                  tenantSlug,
                                  fetchImpl,
                                });
                                setVerifyNote('');
                                return `Independently verified and closed ${selectedException.exceptionRef}.`;
                              },
                              loadExceptions,
                            );
                          }}
                          className="rounded bg-indigo-700 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
                        >
                          Verify &amp; Close
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* False Positive / Reopen */}
                  {['closed', 'verified', 'false_positive', 'dismissed'].includes(
                    selectedException.status,
                  ) ? (
                    <div className="flex gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:col-span-2">
                      <input
                        value={reopenReason}
                        onChange={(e) => {
                          setReopenReason(e.target.value);
                        }}
                        placeholder="Reason to reopen exception (min 5 chars)…"
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={reopenReason.trim().length < 5 || busyKey === 'reopen'}
                        onClick={() => {
                          void runAction(
                            'reopen',
                            async () => {
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectReopenExceptionDocument,
                                variables: {
                                  input: {
                                    exceptionId: selectedException.id,
                                    reason: reopenReason.trim(),
                                  },
                                },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              setReopenReason('');
                              return `Reopened ${selectedException.exceptionRef}.`;
                            },
                            loadExceptions,
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Reopen
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:col-span-2">
                      <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                      <input
                        value={fpReason}
                        onChange={(e) => {
                          setFpReason(e.target.value);
                        }}
                        placeholder="False-positive classification rationale (min 5 chars)…"
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={fpReason.trim().length < 5 || busyKey === 'fp'}
                        onClick={() => {
                          void runAction(
                            'fp',
                            async () => {
                              await graphqlRequest({
                                apiUrl,
                                document: ConnectClassifyFalsePositiveDocument,
                                variables: {
                                  input: {
                                    exceptionId: selectedException.id,
                                    reason: fpReason.trim(),
                                    dismissWithApproval: false,
                                  },
                                },
                                accessToken,
                                tenantSlug,
                                fetchImpl,
                              });
                              setFpReason('');
                              return `Classified ${selectedException.exceptionRef} as false_positive.`;
                            },
                            loadExceptions,
                          );
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        False Positive
                      </button>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Audit & Status History Timeline */}
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <h5 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Lifecycle &amp; Investigation Trail ({selectedException.statusHistory.length} transitions ·{' '}
                  {selectedException.comments.length} notes)
                </h5>
                <ul className="space-y-1.5 text-xs">
                  {selectedException.statusHistory.map((h) => (
                    <li
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5"
                    >
                      <span>
                        <strong>
                          {h.fromStatus ?? 'new'} → {h.toStatus}
                        </strong>{' '}
                        by <span className="font-mono text-[11px]">{h.changedBy}</span>
                        {h.reason ? ` — ${h.reason}` : ''}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {formatJohannesburg(h.changedAt, true)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <p className="py-8 text-center text-xs text-slate-500">
              Select an operational exception to inspect its evidence, notes, and audit history.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
