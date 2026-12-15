'use client';

import { ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerSecurityEventsDocument,
  type ControlTowerSecurityEventsQuery,
  type SecurityEventCategory,
  type SecurityEventSeverity,
} from '@/lib/queries';

type SecurityEventNode = ControlTowerSecurityEventsQuery['securityEvents']['edges'][number]['node'];

export interface SecurityEventsPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  fetchImpl?: typeof fetch;
}

export function SecurityEventsPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  fetchImpl,
}: SecurityEventsPanelProps) {
  const [events, setEvents] = useState<SecurityEventNode[]>([]);
  const [category, setCategory] = useState<SecurityEventCategory | 'all'>('all');
  const [severity, setSeverity] = useState<SecurityEventSeverity | 'all'>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerSecurityEventsDocument,
        variables: {
          category: category === 'all' ? null : category,
          severity: severity === 'all' ? null : severity,
          first: 50,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setEvents(data.securityEvents.edges.map((e) => e.node));
    } catch (err) {
      setError(
        err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load security events.',
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, category, fetchImpl, severity, tenantSlug]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900">Security Event Log (Append-Only)</h3>
          </div>
          <p className="text-xs text-slate-500">
            Dedicated record of RBAC denials, entitlement enforcement blocks, and audited PII unmasking
            (displayed in Africa/Johannesburg SAST; credentials &amp; raw PII scrubbed).
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <select
            aria-label="Filter security event category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as SecurityEventCategory | 'all');
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="all">All categories</option>
            <option value="authorisation">Authorisation</option>
            <option value="entitlement">Entitlement</option>
            <option value="pii_access">PII Access</option>
            <option value="privilege">Privilege</option>
            <option value="auth">Auth</option>
            <option value="tenancy">Tenancy</option>
          </select>
          <select
            aria-label="Filter security event severity"
            value={severity}
            onChange={(e) => {
              setSeverity(e.target.value as SecurityEventSeverity | 'all');
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="warning">Warning</option>
            <option value="info">Info</option>
          </select>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
        >
          {error}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
              <th className="pb-2 pr-3 font-medium">Time (SAST)</th>
              <th className="pb-2 pr-3 font-medium">Severity</th>
              <th className="pb-2 pr-3 font-medium">Category</th>
              <th className="pb-2 pr-3 font-medium">Event</th>
              <th className="pb-2 pr-3 font-medium">Outcome</th>
              <th className="pb-2 pr-3 font-medium">Actor</th>
              <th className="pb-2 font-medium">Resource</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {events.map((ev) => (
              <tr key={ev.id}>
                <td className="py-2 pr-3 font-mono text-xs text-slate-600">
                  {formatJohannesburg(ev.at, true)}
                </td>
                <td className="py-2 pr-3 text-xs">
                  <span
                    className={`rounded px-2 py-0.5 font-medium capitalize ${
                      ev.severity === 'critical'
                        ? 'bg-red-100 text-red-900'
                        : ev.severity === 'warning'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {ev.severity}
                  </span>
                </td>
                <td className="py-2 pr-3 text-xs capitalize text-slate-600">
                  {ev.category.replace('_', ' ')}
                </td>
                <td className="py-2 pr-3 font-mono text-xs font-medium text-slate-900">{ev.eventType}</td>
                <td className="py-2 pr-3 text-xs capitalize text-slate-700">{ev.outcome}</td>
                <td className="py-2 pr-3 text-xs text-slate-700">{ev.actor}</td>
                <td className="py-2 font-mono text-xs text-slate-500">{ev.resource ?? '—'}</td>
              </tr>
            ))}
            {events.length === 0 && !loading ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                  No security events recorded for this filter.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
