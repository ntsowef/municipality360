'use client';

import { Activity, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerDeadLetterJobsDocument,
  ControlTowerJobExecutionsDocument,
  ControlTowerReplayDeadLetterJobDocument,
  type ControlTowerDeadLetterJobsQuery,
  type ControlTowerJobExecutionsQuery,
  type DeadLetterQueue,
} from '@/lib/queries';

type JobExecutionNode = ControlTowerJobExecutionsQuery['jobExecutions']['edges'][number]['node'];
type DeadLetterNode = ControlTowerDeadLetterJobsQuery['deadLetterJobs']['edges'][number]['node'];

export interface JobsPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  licensedFeatures: readonly string[];
  fetchImpl?: typeof fetch;
}

export function JobsPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  licensedFeatures,
  fetchImpl,
}: JobsPanelProps) {
  const [executions, setExecutions] = useState<JobExecutionNode[]>([]);
  const [dlqQueue, setDlqQueue] = useState<DeadLetterQueue>('domain_events');
  const [deadLetters, setDeadLetters] = useState<DeadLetterNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const canReadJobs = permissions.includes('job:read');
  const canManageDlq =
    permissions.includes('dead_letter:replay') && licensedFeatures.includes('connect.connector_health');

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      if (canReadJobs) {
        const execData = await graphqlRequest({
          apiUrl,
          document: ControlTowerJobExecutionsDocument,
          variables: { first: 30 },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setExecutions(execData.jobExecutions.edges.map((e) => e.node));
      }
      if (canManageDlq) {
        const dlqData = await graphqlRequest({
          apiUrl,
          document: ControlTowerDeadLetterJobsDocument,
          variables: { queue: dlqQueue, first: 20 },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setDeadLetters(dlqData.deadLetterJobs.edges.map((e) => e.node));
      } else {
        setDeadLetters([]);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load job history.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, canManageDlq, canReadJobs, dlqQueue, fetchImpl, tenantSlug]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleReplay = async (job: DeadLetterNode) => {
    setBusy(`replay:${job.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerReplayDeadLetterJobDocument,
        variables: { input: { queue: job.queue, jobId: job.id } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Replayed job ${job.id} (audit recorded).` });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Replay failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Activity className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <div>
            <h3 className="text-base font-semibold text-slate-900">Background Job Execution History</h3>
            <p className="text-xs text-slate-500">
              Tenant-isolated BullMQ job history with attempts, duration, and correlation IDs (SAST).
            </p>
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mb-4 rounded border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3 font-medium">Started (SAST)</th>
                <th className="pb-2 pr-3 font-medium">Queue / Job</th>
                <th className="pb-2 pr-3 font-medium">Status</th>
                <th className="pb-2 pr-3 font-medium">Attempts</th>
                <th className="pb-2 pr-3 font-medium">Duration</th>
                <th className="pb-2 font-medium">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {executions.map((ex) => (
                <tr key={ex.id}>
                  <td className="py-2 pr-3 font-mono text-xs text-slate-600">
                    {formatJohannesburg(ex.startedAt, true)}
                  </td>
                  <td className="py-2 pr-3">
                    <div className="font-mono text-xs font-semibold text-slate-900">{ex.jobName}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {ex.queueName} · {ex.jobId}
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-xs">
                    <span
                      className={`rounded px-2 py-0.5 font-medium capitalize ${
                        ex.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-900'
                          : ex.status === 'failed'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-sky-100 text-sky-900'
                      }`}
                    >
                      {ex.status}
                    </span>
                  </td>
                  <td className="py-2 pr-3 font-mono text-xs text-slate-600">{ex.attempts}</td>
                  <td className="py-2 pr-3 font-mono text-xs text-slate-600">
                    {ex.durationMs !== null ? `${ex.durationMs} ms` : '—'}
                  </td>
                  <td className="py-2 text-xs text-red-700">{ex.errorSummary ?? '—'}</td>
                </tr>
              ))}
              {executions.length === 0 && !loading ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                    No job executions recorded yet for this tenant.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {canManageDlq ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Dead-Letter Queue (Audited Replay)</h4>
              <p className="text-xs text-slate-500">
                Requires `dead_letter:replay` permission and M360 Connect `connect.connector_health` feature.
              </p>
            </div>
            <select
              aria-label="Dead-letter queue"
              value={dlqQueue}
              onChange={(e) => {
                setDlqQueue(e.target.value as DeadLetterQueue);
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="domain_events">domain-events</option>
              <option value="notifications">notifications</option>
              <option value="platform">platform</option>
            </select>
          </div>
          <ul className="divide-y divide-slate-100 text-xs">
            {deadLetters.map((j) => (
              <li key={j.id} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-mono font-semibold text-slate-900">{j.name}</span> ({j.id})
                  <div className="text-red-700">{j.failedReason ?? 'Unknown failure'}</div>
                </div>
                <button
                  type="button"
                  disabled={busy === `replay:${j.id}`}
                  onClick={() => {
                    void handleReplay(j);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Replay
                </button>
              </li>
            ))}
            {deadLetters.length === 0 ? (
              <li className="py-4 text-center text-slate-500">No dead-letter jobs in {dlqQueue}.</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
