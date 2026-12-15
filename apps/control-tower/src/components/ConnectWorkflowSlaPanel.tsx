'use client';

import {
  BellRing,
  CheckCircle2,
  Clock,
  GitBranch,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ConnectAcknowledgeEscalationDocument,
  ConnectConfigureSlaPolicyDocument,
  ConnectEscalationHistoryDocument,
  ConnectExecuteWorkflowTransitionDocument,
  ConnectPauseSlaClockDocument,
  ConnectResumeSlaClockDocument,
  ConnectRunSlaMonitoringPassDocument,
  ConnectSlaBreachesDocument,
  ConnectSlaClocksDocument,
  ConnectSlaPoliciesDocument,
  ConnectWorkflowDefinitionsDocument,
  ConnectWorkflowInstancesDocument,
  type ConnectEscalationHistoryQuery,
  type ConnectSlaBreachesQuery,
  type ConnectSlaClocksQuery,
  type ConnectSlaPoliciesQuery,
  type ConnectWorkflowDefinitionsQuery,
  type ConnectWorkflowInstancesQuery,
  type EscalationStatus,
  type SlaCategory,
  type SlaClockMode,
  type SlaClockStatus,
} from '@/lib/queries';

type WorkflowDefNode = ConnectWorkflowDefinitionsQuery['workflowDefinitions']['edges'][number]['node'];
type WorkflowInstNode = ConnectWorkflowInstancesQuery['workflowInstances']['edges'][number]['node'];
type SlaPolicyNode = ConnectSlaPoliciesQuery['slaPolicies']['edges'][number]['node'];
type SlaClockNode = ConnectSlaClocksQuery['slaClocks']['edges'][number]['node'];
type SlaBreachNode = ConnectSlaBreachesQuery['slaBreaches']['edges'][number]['node'];
type EscalationNode = ConnectEscalationHistoryQuery['escalationHistory']['edges'][number]['node'];

export interface ConnectWorkflowSlaPanelProps {
  mode: 'workflows' | 'sla' | 'escalations';
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canSync: boolean;
  canManage: boolean;
  fetchImpl?: typeof fetch;
}

const SLA_CATEGORY_LABELS: Record<SlaCategory, string> = {
  integration_processing: 'Integration Processing SLA',
  exception_resolution: 'Exception Resolution SLA',
  service_delivery: 'Municipal Service Delivery SLA',
};

function clockStatusBadge(status: SlaClockStatus): string {
  switch (status) {
    case 'breached':
      return 'border-red-200 bg-red-50 text-red-800';
    case 'approaching':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'paused':
      return 'border-indigo-200 bg-indigo-50 text-indigo-800';
    case 'met':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    default:
      return 'border-sky-200 bg-sky-50 text-sky-800';
  }
}

function escalationStatusBadge(status: EscalationStatus): string {
  switch (status) {
    case 'triggered':
      return 'border-red-200 bg-red-50 text-red-800';
    case 'suppressed_outage_flood':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'acknowledged':
      return 'border-sky-200 bg-sky-50 text-sky-800';
    default:
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
}

export function ConnectWorkflowSlaPanel({
  mode,
  apiUrl,
  accessToken,
  tenantSlug,
  canSync,
  canManage,
  fetchImpl,
}: ConnectWorkflowSlaPanelProps) {
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  // Workflows state
  const [definitions, setDefinitions] = useState<WorkflowDefNode[]>([]);
  const [instances, setInstances] = useState<WorkflowInstNode[]>([]);
  const [selectedInstance, setSelectedInstance] = useState<WorkflowInstNode | null>(null);
  const [transitionAction, setTransitionAction] = useState('');
  const [transitionNote, setTransitionNote] = useState('');
  const [transitionEvidence, setTransitionEvidence] = useState('');
  const [transitionApproval, setTransitionApproval] = useState(false);

  // SLA state
  const [slaPolicies, setSlaPolicies] = useState<SlaPolicyNode[]>([]);
  const [slaClocks, setSlaClocks] = useState<SlaClockNode[]>([]);
  const [slaBreaches, setSlaBreaches] = useState<SlaBreachNode[]>([]);
  const [slaCategoryFilter, setSlaCategoryFilter] = useState<SlaCategory | ''>('');
  const [showNewSlaForm, setShowNewSlaForm] = useState(false);
  const [slaCode, setSlaCode] = useState('');
  const [slaName, setSlaName] = useState('');
  const [slaCategory, setSlaCategory] = useState<SlaCategory>('exception_resolution');
  const [slaClockMode, setSlaClockMode] = useState<SlaClockMode>('business_hours');
  const [slaRespMins, setSlaRespMins] = useState(120);
  const [slaResMins, setSlaResMins] = useState(510);
  const [slaGraceMins, setSlaGraceMins] = useState(0);

  // Escalations state
  const [escalations, setEscalations] = useState<EscalationNode[]>([]);
  const [escStatusFilter, setEscStatusFilter] = useState<EscalationStatus | ''>('');
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (mode === 'workflows') {
        const [defsRes, instRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectWorkflowDefinitionsDocument,
            variables: { first: 25 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectWorkflowInstancesDocument,
            variables: { first: 30 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setDefinitions(defsRes.workflowDefinitions.edges.map((e) => e.node));
        const loadedInsts = instRes.workflowInstances.edges.map((e) => e.node);
        setInstances(loadedInsts);
        setSelectedInstance((prev) =>
          prev
            ? (loadedInsts.find((i) => i.id === prev.id) ?? loadedInsts[0] ?? null)
            : (loadedInsts[0] ?? null),
        );
      } else if (mode === 'sla') {
        const [polRes, clkRes, brRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            document: ConnectSlaPoliciesDocument,
            variables: {
              ...(slaCategoryFilter ? { category: slaCategoryFilter } : {}),
              first: 25,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectSlaClocksDocument,
            variables: {
              ...(slaCategoryFilter ? { slaCategory: slaCategoryFilter } : {}),
              first: 40,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectSlaBreachesDocument,
            variables: {
              ...(slaCategoryFilter ? { slaCategory: slaCategoryFilter } : {}),
              first: 40,
            },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);
        setSlaPolicies(polRes.slaPolicies.edges.map((e) => e.node));
        setSlaClocks(clkRes.slaClocks.edges.map((e) => e.node));
        setSlaBreaches(brRes.slaBreaches.edges.map((e) => e.node));
      } else {
        const escRes = await graphqlRequest({
          apiUrl,
          document: ConnectEscalationHistoryDocument,
          variables: {
            ...(escStatusFilter ? { status: escStatusFilter } : {}),
            first: 50,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setEscalations(escRes.escalationHistory.edges.map((e) => e.node));
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to load Workflow / SLA / Escalation data.',
      });
    } finally {
      setLoading(false);
    }
  }, [apiUrl, accessToken, tenantSlug, mode, slaCategoryFilter, escStatusFilter, fetchImpl]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleExecuteTransition = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!selectedInstance || !transitionAction) return;
    setBusyKey(`tr:${selectedInstance.id}`);
    setFeedback(null);
    try {
      const evidenceRefs = transitionEvidence
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectExecuteWorkflowTransitionDocument,
        variables: {
          input: {
            workflowInstanceId: selectedInstance.id,
            actionCode: transitionAction,
            expectedVersion: selectedInstance.version,
            ...(transitionNote.trim() ? { note: transitionNote.trim() } : {}),
            ...(evidenceRefs.length > 0 ? { evidenceRefs } : {}),
            approvalConfirmed: transitionApproval,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Transition '${transitionAction}' applied — workflow now in '${res.executeWorkflowTransition.currentStateCode}' (pinned v${res.executeWorkflowTransition.pinnedVersionNumber}).`,
      });
      setTransitionAction('');
      setTransitionNote('');
      setTransitionEvidence('');
      setTransitionApproval(false);
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Workflow transition rejected by backend.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfigureSlaPolicy = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusyKey('configure-sla');
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectConfigureSlaPolicyDocument,
        variables: {
          input: {
            code: slaCode.trim(),
            name: slaName.trim(),
            category: slaCategory,
            configJson: {
              clockMode: slaClockMode,
              isDemonstrationTarget: true,
              calendar: {
                timezone: 'Africa/Johannesburg',
                workingDays: [1, 2, 3, 4, 5],
                businessStartHhmm: '08:00',
                businessEndHhmm: '16:30',
                useSouthAfricanPublicHolidays: true,
                customHolidays: [],
                pauseOnStates: ['action_required'],
              },
              targets: [
                {
                  severityOrPriority: 'high',
                  responseTargetMinutes: slaRespMins,
                  resolutionTargetMinutes: slaResMins,
                  warningThresholdPercent: 80,
                  syncGracePeriodMinutes: slaGraceMins,
                },
              ],
            },
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Configured SLA Policy ${res.configureSLAPolicy.code} (v${res.configureSLAPolicy.version}).`,
      });
      setSlaCode('');
      setSlaName('');
      setShowNewSlaForm(false);
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to configure SLA policy.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePauseClock = async (clockId: string) => {
    setBusyKey(`pause:${clockId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ConnectPauseSlaClockDocument,
        variables: {
          input: {
            slaClockId: clockId,
            reason: 'Paused via Control Tower under approved pause condition',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'SLA clock paused.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to pause SLA clock.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleResumeClock = async (clockId: string) => {
    setBusyKey(`resume:${clockId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ConnectResumeSlaClockDocument,
        variables: {
          input: {
            slaClockId: clockId,
            reason: 'Resumed via Control Tower',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'SLA clock resumed and deadlines adjusted.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to resume SLA clock.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTriggerSlaPass = async () => {
    setBusyKey('run-sla');
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectRunSlaMonitoringPassDocument,
        variables: {
          input: slaCategoryFilter ? { slaCategory: slaCategoryFilter } : {},
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: res.runSlaMonitoringPass.message });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to queue SLA monitoring pass.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAckEscalation = async (escalationId: string) => {
    const note = (ackNotes[escalationId] ?? 'Acknowledged by operations team via Control Tower').trim();
    setBusyKey(`ack:${escalationId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ConnectAcknowledgeEscalationDocument,
        variables: {
          input: {
            escalationId,
            note: note.length >= 3 ? note : 'Acknowledged via Control Tower',
            resolve: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Escalation acknowledged and recorded in audit trail.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to acknowledge escalation.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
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

      {/* =================================================================== */}
      {/* MODE 1: WORKFLOW MANAGEMENT                                         */}
      {/* =================================================================== */}
      {mode === 'workflows' ? (
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <GitBranch className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <h4 className="text-sm font-semibold text-slate-900">
                    Workflow Management — Version-Pinned State Machines
                  </h4>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Every transition is validated on the backend with optimistic concurrency, mandatory
                  evidence, explicit approval gates, and Separation of Duties. Active instances stay pinned to
                  their starting version.
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh Workflows
              </button>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {definitions.map((def) => {
                const latest = def.versions[0];
                return (
                  <div key={def.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-semibold text-emerald-800">{def.code}</span>
                        <h5 className="text-sm font-semibold text-slate-900">{def.name}</h5>
                      </div>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        v{latest?.versionNumber ?? def.version} · {def.entityType}
                      </span>
                    </div>
                    {def.description ? (
                      <p className="mt-1 text-xs text-slate-600">{def.description}</p>
                    ) : null}
                    {latest ? (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {latest.states.map((st) => (
                          <span
                            key={st.id}
                            className={`rounded border px-2 py-0.5 text-[11px] ${
                              st.slaPause
                                ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                                : st.isTerminal
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {st.stateCode}
                            {st.slaPause ? ' (SLA Pause)' : ''}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h5 className="text-sm font-semibold text-slate-900">
                Active &amp; Historical Workflow Instances ({instances.length})
              </h5>
              {instances.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  No workflow instances recorded yet for this municipality.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {instances.map((inst) => (
                    <button
                      key={inst.id}
                      type="button"
                      onClick={() => {
                        setSelectedInstance(inst);
                        setTransitionAction(inst.availableActions[0] ?? '');
                      }}
                      className={`w-full rounded-lg border p-3 text-left transition ${
                        selectedInstance?.id === inst.id
                          ? 'border-emerald-600 bg-emerald-50/40'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {inst.entityRef}
                        </span>
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {inst.currentStateCode} · v{inst.pinnedVersionNumber}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600">
                        {inst.workflowName} · Status: <strong>{inst.status}</strong> · Started{' '}
                        {formatJohannesburg(inst.startedAt)}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h5 className="text-sm font-semibold text-slate-900">Transition &amp; Execution History</h5>
              {selectedInstance ? (
                <div className="mt-3 space-y-4">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <p>
                      <strong>Entity:</strong> {selectedInstance.entityRef} ({selectedInstance.entityType})
                    </p>
                    <p>
                      <strong>Current State:</strong> {selectedInstance.currentStateCode} (Pinned v
                      {selectedInstance.pinnedVersionNumber}, Optimistic rev #{selectedInstance.version})
                    </p>
                    <p>
                      <strong>Allowed Actions for You:</strong>{' '}
                      {selectedInstance.availableActions.length > 0
                        ? selectedInstance.availableActions.join(', ')
                        : 'None (terminal state or SoD restricted)'}
                    </p>
                  </div>

                  {canSync && selectedInstance.availableActions.length > 0 ? (
                    <form onSubmit={(e) => void handleExecuteTransition(e)} className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Transition Action</label>
                        <select
                          aria-label="Workflow transition action"
                          value={transitionAction}
                          onChange={(e) => {
                            setTransitionAction(e.target.value);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Select allowed action...</option>
                          {selectedInstance.availableActions.map((act) => (
                            <option key={act} value={act}>
                              {act}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Audit Note</label>
                        <input
                          type="text"
                          value={transitionNote}
                          onChange={(e) => {
                            setTransitionNote(e.target.value);
                          }}
                          placeholder="Reason / investigation evidence summary"
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Evidence References (comma-separated)
                        </label>
                        <input
                          type="text"
                          value={transitionEvidence}
                          onChange={(e) => {
                            setTransitionEvidence(e.target.value);
                          }}
                          placeholder="EVD-2026-001, EVD-2026-002"
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={transitionApproval}
                          onChange={(e) => {
                            setTransitionApproval(e.target.checked);
                          }}
                        />
                        Confirm independent approval (enforces Segregation of Duties)
                      </label>
                      <div>
                        <button
                          type="submit"
                          disabled={!transitionAction || busyKey !== null}
                          className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Execute Backend-Validated Transition
                        </button>
                      </div>
                    </form>
                  ) : null}

                  <div>
                    <h6 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Execution History ({selectedInstance.history.length})
                    </h6>
                    <ul className="mt-2 space-y-1.5 text-xs">
                      {selectedInstance.history.map((h) => (
                        <li key={h.id} className="rounded border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                          <span className="font-mono font-semibold text-slate-900">{h.actionCode}</span>:{' '}
                          {h.fromStateCode ?? '[start]'} → <strong>{h.toStateCode}</strong> by{' '}
                          <span className="font-mono">{h.actorSubject}</span> (
                          {formatJohannesburg(h.transitionedAt)})
                          {h.note ? <p className="text-slate-600">{h.note}</p> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-500">Select an instance to inspect its history.</p>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* MODE 2: SLA MONITORING (3 INDEPENDENT CATEGORIES + SA HOLIDAYS)     */}
      {/* =================================================================== */}
      {mode === 'sla' ? (
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <h4 className="text-sm font-semibold text-slate-900">
                    SLA Monitoring — 3 Independent Categories &amp; South African Business-Hour Clocks
                  </h4>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Tracks Integration Processing, Exception Resolution, and Municipal Service Delivery SLAs
                  independently with South African public holidays, pause intervals, and sync grace periods.
                  Seeded targets are explicitly labelled as Demonstration Targets (AGENTS.md C9).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter SLA category"
                  value={slaCategoryFilter}
                  onChange={(e) => {
                    setSlaCategoryFilter(e.target.value as SlaCategory | '');
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">All 3 SLA Categories</option>
                  <option value="integration_processing">Integration Processing</option>
                  <option value="exception_resolution">Exception Resolution</option>
                  <option value="service_delivery">Municipal Service Delivery</option>
                </select>
                {canSync ? (
                  <button
                    type="button"
                    disabled={busyKey === 'run-sla'}
                    onClick={() => void handleTriggerSlaPass()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Run SLA Check
                  </button>
                ) : null}
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewSlaForm((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Configure SLA Policy
                  </button>
                ) : null}
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Configured Policies</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">{slaPolicies.length}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Tracked Clocks</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">{slaClocks.length}</p>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50/60 p-3">
                <p className="text-[11px] uppercase tracking-wider text-red-700">Active Breaches</p>
                <p className="mt-1 text-2xl font-semibold text-red-900">{slaBreaches.length}</p>
              </div>
            </div>

            {showNewSlaForm ? (
              <form
                onSubmit={(e) => void handleConfigureSlaPolicy(e)}
                className="mt-4 grid gap-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 sm:grid-cols-3"
              >
                <input
                  required
                  value={slaCode}
                  onChange={(e) => {
                    setSlaCode(e.target.value);
                  }}
                  placeholder="Policy code (e.g. SLA-WATER-001)"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  value={slaName}
                  onChange={(e) => {
                    setSlaName(e.target.value);
                  }}
                  placeholder="Policy display name"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={slaCategory}
                  onChange={(e) => {
                    setSlaCategory(e.target.value as SlaCategory);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="integration_processing">Integration Processing</option>
                  <option value="exception_resolution">Exception Resolution</option>
                  <option value="service_delivery">Municipal Service Delivery</option>
                </select>
                <select
                  value={slaClockMode}
                  onChange={(e) => {
                    setSlaClockMode(e.target.value as SlaClockMode);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="business_hours">Business Hours (SA Public Holidays)</option>
                  <option value="calendar_hours">Calendar Hours (24×7)</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={slaRespMins}
                  onChange={(e) => {
                    setSlaRespMins(Number(e.target.value));
                  }}
                  placeholder="Response target (mins)"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  value={slaResMins}
                  onChange={(e) => {
                    setSlaResMins(Number(e.target.value));
                  }}
                  placeholder="Resolution target (mins)"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  value={slaGraceMins}
                  onChange={(e) => {
                    setSlaGraceMins(Number(e.target.value));
                  }}
                  placeholder="Sync grace period (mins)"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="sm:col-span-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewSlaForm(false);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyKey === 'configure-sla'}
                    className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                  >
                    Save Policy Version
                  </button>
                </div>
              </form>
            ) : null}

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              {slaPolicies.map((pol) => {
                const ver = pol.versions[0];
                return (
                  <div key={pol.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-mono text-xs font-semibold text-emerald-800">{pol.code}</span>
                      {pol.isDemonstrationTarget ? (
                        <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          Demo Target (Non-Official)
                        </span>
                      ) : null}
                    </div>
                    <h5 className="mt-1 text-sm font-semibold text-slate-900">{pol.name}</h5>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      {SLA_CATEGORY_LABELS[pol.category]} · {ver?.clockMode ?? 'business_hours'}
                    </p>
                    {ver ? (
                      <ul className="mt-2 space-y-1 text-[11px] text-slate-700">
                        {ver.targets.map((t) => (
                          <li key={t.id} className="flex justify-between">
                            <span className="uppercase">{t.severityOrPriority}</span>
                            <span>
                              Resp {t.responseTargetMinutes}m / Res {t.resolutionTargetMinutes}m
                              {t.syncGracePeriodMinutes > 0 ? ` (+${t.syncGracePeriodMinutes}m grace)` : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h5 className="text-sm font-semibold text-slate-900">SLA Clocks &amp; Breaches</h5>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="px-3 py-2">Entity</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Elapsed / %</th>
                    <th className="px-3 py-2">Resolution Due (SAST)</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slaClocks.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                        No SLA clocks recorded yet. Click &ldquo;Run SLA Check&rdquo; to enrol active records.
                      </td>
                    </tr>
                  ) : (
                    slaClocks.map((clk) => (
                      <tr key={clk.id}>
                        <td className="px-3 py-2 font-mono font-medium text-slate-900">
                          {clk.entityRef}
                          <div className="font-sans text-[11px] font-normal text-slate-500">
                            {clk.slaPolicyCode} · {clk.severityOrPriority}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-slate-700">{SLA_CATEGORY_LABELS[clk.slaCategory]}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${clockStatusBadge(clk.status)}`}
                          >
                            {clk.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {clk.elapsedMinutes}m ({clk.percentElapsed}%)
                          {clk.totalPausedMinutes > 0 ? (
                            <span className="ml-1 text-[10px] text-indigo-700">
                              [paused {clk.totalPausedMinutes}m]
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {formatJohannesburg(clk.resolutionDueAt)}
                        </td>
                        <td className="px-3 py-2">
                          {canSync && !clk.resolvedAt ? (
                            clk.status === 'paused' ? (
                              <button
                                type="button"
                                disabled={busyKey === `resume:${clk.id}`}
                                onClick={() => void handleResumeClock(clk.id)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                              >
                                <PlayCircle className="h-3 w-3" aria-hidden="true" />
                                Resume
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey === `pause:${clk.id}`}
                                onClick={() => void handlePauseClock(clk.id)}
                                className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100"
                              >
                                <PauseCircle className="h-3 w-3" aria-hidden="true" />
                                Pause
                              </button>
                            )
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* MODE 3: ESCALATIONS & OUTAGE FLOOD SUPPRESSION                      */}
      {/* =================================================================== */}
      {mode === 'escalations' ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-slate-900">
                  Escalation History &amp; Outage Flood Suppression
                </h4>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Multi-level SLA and outage escalations delivered via Phase 1 in-app &amp; email notifications.
                During major source-system outages, clustered alerts are consolidated to prevent inbox
                flooding while preserving full auditability.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter escalation status"
                value={escStatusFilter}
                onChange={(e) => {
                  setEscStatusFilter(e.target.value as EscalationStatus | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Statuses</option>
                <option value="triggered">Triggered</option>
                <option value="suppressed_outage_flood">Suppressed (Outage Flood)</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="resolved">Resolved</option>
              </select>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="px-3 py-2">Level / Entity</th>
                  <th className="px-3 py-2">Target Group</th>
                  <th className="px-3 py-2">Status / Cluster</th>
                  <th className="px-3 py-2">Summary</th>
                  <th className="px-3 py-2">Triggered (SAST)</th>
                  <th className="px-3 py-2">Acknowledge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {escalations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                      No escalations recorded yet.
                    </td>
                  </tr>
                ) : (
                  escalations.map((esc) => (
                    <tr key={esc.id}>
                      <td className="px-3 py-2">
                        <span className="font-semibold text-slate-900">L{esc.level}</span> ·{' '}
                        <span className="font-mono">{esc.entityRef}</span>
                        <div className="text-[11px] text-slate-500">
                          {esc.escalationPolicyCode} ({esc.channels.join(', ')})
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-700">
                        {esc.targetGroup}
                        <div className="text-[11px] text-slate-500">role: {esc.targetRole}</div>
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${escalationStatusBadge(esc.status)}`}
                        >
                          {esc.status === 'suppressed_outage_flood' ? (
                            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          ) : null}
                          {esc.status}
                        </span>
                        {esc.outageAggregateCount > 1 ? (
                          <div className="mt-0.5 text-[10px] text-amber-800">
                            Outage cluster: {esc.outageAggregateCount} events
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 max-w-xs text-slate-700">{esc.summary}</td>
                      <td className="px-3 py-2 text-slate-600">{formatJohannesburg(esc.triggeredAt)}</td>
                      <td className="px-3 py-2">
                        {canSync && esc.status === 'triggered' ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              aria-label={`Acknowledge note for ${esc.entityRef}`}
                              value={ackNotes[esc.id] ?? ''}
                              onChange={(e) => {
                                setAckNotes((prev) => ({ ...prev, [esc.id]: e.target.value }));
                              }}
                              placeholder="Ack note..."
                              className="w-28 rounded border border-slate-300 px-2 py-1 text-[11px]"
                            />
                            <button
                              type="button"
                              disabled={busyKey === `ack:${esc.id}`}
                              onClick={() => void handleAckEscalation(esc.id)}
                              className="rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                            >
                              Acknowledge
                            </button>
                          </div>
                        ) : esc.acknowledgedBy ? (
                          <span className="text-[11px] text-slate-600">By {esc.acknowledgedBy}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
