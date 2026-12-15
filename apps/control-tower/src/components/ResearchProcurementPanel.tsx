'use client';

import { AlertTriangle, Briefcase, Building2, FileText, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ResearchProcurementProcessesDocument,
  ResearchSupplierProfileDocument,
  ResearchSuppliersDocument,
  TriggerOcdsProcurementSyncDocument,
  type IctProcurementCategory,
  type ProcurementProcessStatus,
  type ResearchProcurementProcessesQuery,
  type ResearchSupplierProfileQuery,
  type ResearchSuppliersQuery,
} from '@/lib/queries';

type ProcNode = ResearchProcurementProcessesQuery['researchProcurementProcesses']['edges'][number]['node'];
type SupplierNode = ResearchSuppliersQuery['researchSuppliers']['edges'][number]['node'];
type SupplierProfile = ResearchSupplierProfileQuery['researchSupplierProfile'];

const ICT_CATEGORIES: readonly { code: IctProcurementCategory; label: string }[] = [
  { code: 'erp', label: 'ERP / Financial Systems' },
  { code: 'billing', label: 'Billing & Revenue' },
  { code: 'crm', label: 'CRM & Contact Centre' },
  { code: 'gis', label: 'GIS & Spatial' },
  { code: 'field_services', label: 'Field Services & Dispatch' },
  { code: 'asset_management', label: 'Asset Management' },
  { code: 'fleet_management', label: 'Fleet & Telematics' },
  { code: 'procurement', label: 'e-Procurement / SCM' },
  { code: 'cybersecurity', label: 'Cybersecurity & SOC' },
  { code: 'cloud_infrastructure', label: 'Cloud & Data Centre' },
  { code: 'network_telecoms', label: 'Network & Telecoms' },
  { code: 'general_ict', label: 'General ICT' },
];

function formatMoney(val: string | null | undefined, currency?: string | null): string {
  if (val === null || val === undefined || val === '') return 'Undisclosed (—)';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  return `${currency ?? 'ZAR'} ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
}

export interface ResearchProcurementPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canManagePipeline: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Phase 2 Sprint 4 — Procurement Intelligence & Supplier Intelligence (OCDS 1.1).
 * Surfaces coverage limitations prominently, never infers undisclosed values/expiry dates,
 * and distinguishes synthetic demo records cleanly (AGENTS.md C7, Phase 2 §14).
 */
export function ResearchProcurementPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  canManagePipeline,
  fetchImpl,
}: ResearchProcurementPanelProps) {
  const [subTab, setSubTab] = useState<'processes' | 'suppliers'>('processes');
  const [search, setSearch] = useState('');
  const [demarcationCode, setDemarcationCode] = useState('');
  const [status, setStatus] = useState<ProcurementProcessStatus | ''>('');
  const [ictOnly, setIctOnly] = useState(false);
  const [ictCategory, setIctCategory] = useState<IctProcurementCategory | ''>('');
  const [closingWithinDays, setClosingWithinDays] = useState<string>('');
  const [includeSynthetic, setIncludeSynthetic] = useState(false);

  const [loading, setLoading] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [processes, setProcesses] = useState<ProcNode[]>([]);
  const [expandedOcid, setExpandedOcid] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierNode[]>([]);
  const [selectedSupplier, setSelectedSupplier] = useState<SupplierProfile | null>(null);

  const loadProcesses = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchProcurementProcessesDocument,
        variables: {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(demarcationCode ? { demarcationCode } : {}),
          ...(status ? { status } : {}),
          ...(ictOnly ? { isIctRelated: true } : {}),
          ...(ictCategory ? { ictCategory } : {}),
          ...(closingWithinDays ? { closingWithinDays: Number(closingWithinDays) } : {}),
          includeSynthetic,
          first: 25,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setProcesses(res.researchProcurementProcesses.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load procurement intelligence records.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    apiUrl,
    closingWithinDays,
    demarcationCode,
    fetchImpl,
    ictCategory,
    ictOnly,
    includeSynthetic,
    search,
    status,
    tenantSlug,
  ]);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchSuppliersDocument,
        variables: {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(demarcationCode ? { demarcationCode } : {}),
          ...(ictOnly ? { isIctOnly: true } : {}),
          includeSynthetic,
          first: 25,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setSuppliers(res.researchSuppliers.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load supplier intelligence records.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, demarcationCode, fetchImpl, ictOnly, includeSynthetic, search, tenantSlug]);

  useEffect(() => {
    if (subTab === 'processes') void loadProcesses();
    else void loadSuppliers();
  }, [loadProcesses, loadSuppliers, subTab]);

  const handleInspectSupplier = async (id: string) => {
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchSupplierProfileDocument,
        variables: { id },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setSelectedSupplier(res.researchSupplierProfile);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load supplier profile.',
      });
    }
  };

  const handleTriggerOcdsSync = async () => {
    setSyncBusy(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: TriggerOcdsProcurementSyncDocument,
        variables: {
          input: { dateFrom: '2026-11-01', dateTo: '2026-12-13', pageSize: 50, maxPages: 3 },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued National Treasury OCDS sync (${res.triggerOcdsProcurementSync.jobId} on ${res.triggerOcdsProcurementSync.queue}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to enqueue OCDS sync.',
      });
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">
              Procurement Coverage &amp; Non-Inference Limitations (Phase 2 §14)
            </p>
            <p>
              Municipal participation on the National Treasury OCPO eTender / OCDS portal is partial. M360
              never infers undisclosed contract values, award statuses, or expiry dates — missing values are
              shown explicitly as <strong>Undisclosed (—)</strong>.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Procurement and Supplier views" className="flex gap-1.5">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'processes'}
              onClick={() => {
                setSubTab('processes');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                subTab === 'processes'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Procurement Processes (OCDS)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'suppliers'}
              onClick={() => {
                setSubTab('suppliers');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                subTab === 'suppliers'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
              Supplier Intelligence
            </button>
          </div>

          {canManagePipeline ? (
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => {
                void handleTriggerOcdsSync();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {syncBusy ? 'Queueing…' : 'Sync OCDS API'}
            </button>
          ) : null}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              aria-label="Search procurement or suppliers"
              placeholder={
                subTab === 'processes'
                  ? 'Search OCID, tender title, buyer…'
                  : 'Search supplier name or CSD ID…'
              }
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              className="w-full rounded-md border border-slate-300 py-1.5 pl-8 pr-3 text-xs text-slate-900"
            />
          </div>

          <select
            aria-label="Filter by Municipality"
            value={demarcationCode}
            onChange={(e) => {
              setDemarcationCode(e.target.value);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="">All Buyers</option>
            {['JHB', 'CPT', 'EKU', 'ETH', 'TSH', 'NMA', 'BUF', 'MAN'].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={ictOnly}
              onChange={(e) => {
                setIctOnly(e.target.checked);
              }}
            />
            ICT Only
          </label>

          {subTab === 'processes' ? (
            <>
              <select
                aria-label="ICT Category Filter"
                value={ictCategory}
                onChange={(e) => {
                  setIctCategory(e.target.value as IctProcurementCategory | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">All ICT Categories</option>
                {ICT_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Process Status Filter"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as ProcurementProcessStatus | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">All Statuses</option>
                {['planning', 'active', 'awarded', 'complete', 'cancelled', 'unsuccessful'].map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <select
                aria-label="Published Deadline Window"
                value={closingWithinDays}
                onChange={(e) => {
                  setClosingWithinDays(e.target.value);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">Any Deadline</option>
                <option value="7">Closing within 7 days</option>
                <option value="14">Closing within 14 days</option>
                <option value="30">Closing within 30 days</option>
              </select>
            </>
          ) : null}

          <label className="inline-flex items-center gap-1.5 text-amber-900">
            <input
              type="checkbox"
              checked={includeSynthetic}
              onChange={(e) => {
                setIncludeSynthetic(e.target.checked);
              }}
            />
            Include Synthetic Fixtures
          </label>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-4 rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-600 shadow-sm">
          Loading OCDS procurement intelligence…
        </div>
      ) : null}

      {!loading && subTab === 'processes' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 pr-3">OCID &amp; Title</th>
                  <th className="py-2 pr-3">Buyer / Muni</th>
                  <th className="py-2 pr-3">ICT Classification</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Published Deadline</th>
                  <th className="py-2 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {processes.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-slate-700">{p.ocid}</span>
                        {p.isSynthetic ? (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                            SYNTHETIC
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 font-medium text-slate-900">{p.title}</div>
                      {expandedOcid === p.ocid ? (
                        <div className="mt-2 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px]">
                          {p.description ? <p className="text-slate-700">{p.description}</p> : null}
                          <div>
                            <strong>Tenders ({p.tenders.length}):</strong>{' '}
                            {p.tenders
                              .map(
                                (t) =>
                                  `${t.externalTenderId} · ${formatMoney(t.valueAmount, t.valueCurrency)}`,
                              )
                              .join('; ') || 'None'}
                          </div>
                          <div>
                            <strong>Awards ({p.awards.length}):</strong>{' '}
                            {p.awards
                              .map(
                                (a) =>
                                  `${a.supplierName ?? 'Undisclosed supplier'} (${a.status ?? 'status undisclosed'}) · ${formatMoney(a.valueAmount, a.valueCurrency)}`,
                              )
                              .join('; ') || 'None disclosed'}
                          </div>
                          <div>
                            <strong>Contracts ({p.contracts.length}):</strong>{' '}
                            {p.contracts
                              .map(
                                (c) =>
                                  `${c.externalContractId} · ${formatMoney(c.valueAmount, c.valueCurrency)} · End: ${c.periodEndDate ? formatJohannesburg(c.periodEndDate) : 'Undisclosed (—)'}`,
                              )
                              .join('; ') || 'None disclosed'}
                          </div>
                          <p className="text-[10px] text-slate-600">{p.coverageLimitationNote}</p>
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{p.buyerName}</div>
                      <div className="font-mono text-[11px] text-slate-600">
                        {p.demarcationCode ?? 'Unmatched'}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {p.isIctRelated ? (
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-900">
                          ICT · {p.ictCategory ?? 'general_ict'}
                        </span>
                      ) : (
                        <span className="text-slate-500">Non-ICT ({p.mainCategory ?? '—'})</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700">{p.status}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700">
                      {p.tenderEndDate ? formatJohannesburg(p.tenderEndDate) : 'Undisclosed (—)'}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedOcid(expandedOcid === p.ocid ? null : p.ocid);
                        }}
                        className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {expandedOcid === p.ocid ? 'Hide' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                ))}
                {processes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-600">
                      No procurement processes match the current filters. Live National Treasury OCDS syncs
                      populate this register once upstream connectivity is available.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {!loading && subTab === 'suppliers' ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 pr-3">Supplier Legal Name</th>
                    <th className="py-2 pr-3">Identifier</th>
                    <th className="py-2 pr-3 text-right">Awards</th>
                    <th className="py-2 pr-3 text-right">Contracts</th>
                    <th className="py-2 pr-3 text-right">Disclosed Award Total</th>
                    <th className="py-2 pr-3">Municipalities</th>
                    <th className="py-2 text-right">Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        {s.legalName}{' '}
                        {s.isSynthetic ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            SYNTHETIC
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">
                        {s.identifierScheme && s.identifierId
                          ? `${s.identifierScheme}:${s.identifierId}`
                          : '—'}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{s.awardCount}</td>
                      <td className="py-2 pr-3 text-right font-mono">{s.contractCount}</td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold">
                        {formatMoney(s.disclosedAwardTotal, 'ZAR')}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {s.municipalitiesServed.join(', ') || '—'}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            void handleInspectSupplier(s.id);
                          }}
                          className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Profile
                        </button>
                      </td>
                    </tr>
                  ))}
                  {suppliers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-600">
                        No publicly disclosed suppliers match the current filters.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {selectedSupplier ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Building2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Supplier Profile — {selectedSupplier.supplier.legalName}
                </h4>
                <span className="font-mono text-xs text-slate-600">
                  Disclosed Awards: {formatMoney(selectedSupplier.supplier.disclosedAwardTotal, 'ZAR')}
                </span>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 pr-3">OCID</th>
                      <th className="py-2 pr-3">Municipality</th>
                      <th className="py-2 pr-3">Process</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Disclosed Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedSupplier.awards.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 pr-3 font-mono text-slate-700">{a.ocid}</td>
                        <td className="py-2 pr-3 font-mono">{a.demarcationCode ?? a.buyerName}</td>
                        <td className="py-2 pr-3 text-slate-900">{a.processTitle}</td>
                        <td className="py-2 pr-3 font-mono text-slate-600">{a.status ?? '—'}</td>
                        <td className="py-2 text-right font-mono">
                          {formatMoney(a.valueAmount, a.valueCurrency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] text-slate-600">{selectedSupplier.coverageLimitationNote}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
