'use client';

import {
  Activity,
  AlertTriangle,
  BellRing,
  ClipboardList,
  Clock,
  Compass,
  FileSpreadsheet,
  FolderTree,
  Gauge,
  Info,
  Layers,
  MapPin,
  Plus,
  RefreshCw,
  Route,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ImportSyntheticServiceBaselineDocument,
  ServiceCategoriesDocument,
  ServiceOverviewDocument,
  ServiceRequestIntelligenceDocument,
  ServiceRequestsDocument,
  ServiceRoutingConfigsDocument,
  ServiceStandardsDocument,
  UpsertServiceCategoryDocument,
  UpsertServiceRoutingConfigDocument,
  UpsertServiceStandardDocument,
  type CanonicalPriority,
  type ServiceCategoriesQuery,
  type ServiceDomain,
  type ServiceOverviewQuery,
  type ServiceRequestIntelligenceQuery,
  type ServiceRequestsQuery,
  type ServiceRoutingConfigsQuery,
  type ServiceStandardsQuery,
  type SlaClockMode,
} from '@/lib/queries';
import { ServiceAssurancePanel } from './ServiceAssurancePanel';
import { ServiceControlTowerPanel } from './ServiceControlTowerPanel';
import { SyntheticDataBanner } from './SyntheticDataBanner';

export interface ServiceWorkspacePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  fetchImpl?: typeof fetch;
}

type ServiceSubTab =
  | 'overview'
  | 'catalogue'
  | 'standards'
  | 'routing'
  | 'intelligence'
  | 'work_orders'
  | 'backlogs'
  | 'sla'
  | 'escalations'
  | 'control_tower'
  | 'verification'
  | 'service_map'
  | 'reports';

const SERVICE_DOMAINS: readonly ServiceDomain[] = [
  'water',
  'electricity',
  'sanitation',
  'roads',
  'waste',
  'streetlights',
  'stormwater',
  'parks_recreation',
  'environmental',
  'other',
];

const PRIORITIES: readonly CanonicalPriority[] = ['low', 'medium', 'high', 'critical'];

const INDICATOR_LABELS: Record<string, { label: string; className: string }> = {
  incorrect_routing: {
    label: 'Incorrect Routing',
    className: 'bg-rose-100 text-rose-900 border-rose-200',
  },
  potential_duplicate_cluster: {
    label: 'Potential Duplicate Cluster',
    className: 'bg-amber-100 text-amber-900 border-amber-200',
  },
  legitimate_repeat_complaint: {
    label: 'Legitimate Repeat Complaint',
    className: 'bg-indigo-100 text-indigo-900 border-indigo-200',
  },
  stale_request: {
    label: 'Stale Open Request',
    className: 'bg-orange-100 text-orange-900 border-orange-200',
  },
  overdue_incident: {
    label: 'Overdue vs Standard',
    className: 'bg-red-100 text-red-900 border-red-200',
  },
  reopened_incident: {
    label: 'Reopened Incident',
    className: 'bg-purple-100 text-purple-900 border-purple-200',
  },
};

function formatMinutesReadable(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function ServiceWorkspacePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  fetchImpl,
}: ServiceWorkspacePanelProps) {
  const canManage = permissions.includes('service:manage');

  const [subTab, setSubTab] = useState<ServiceSubTab>('overview');
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<ServiceOverviewQuery['serviceOverview'] | null>(null);
  const [categories, setCategories] = useState<ServiceCategoriesQuery['serviceCategories']>([]);
  const [standards, setStandards] = useState<ServiceStandardsQuery['serviceStandards']>([]);
  const [routingConfigs, setRoutingConfigs] = useState<ServiceRoutingConfigsQuery['serviceRoutingConfigs']>(
    [],
  );
  const [requests, setRequests] = useState<
    ServiceRequestsQuery['serviceRequests']['edges'][number]['node'][]
  >([]);
  const [intelligence, setIntelligence] = useState<
    ServiceRequestIntelligenceQuery['serviceRequestIntelligence'] | null
  >(null);

  // Filters
  const [domainFilter, setDomainFilter] = useState<string>('');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [openOnlyFilter, setOpenOnlyFilter] = useState<boolean>(false);
  const [asOfOverride, setAsOfOverride] = useState<string>('');

  // Create Category form
  const [catCode, setCatCode] = useState('');
  const [catName, setCatName] = useState('');
  const [catDomain, setCatDomain] = useState<ServiceDomain>('water');
  const [catParentCode, setCatParentCode] = useState('');
  const [catPriority, setCatPriority] = useState<CanonicalPriority>('medium');
  const [catExpectedDept, setCatExpectedDept] = useState('');

  // Create Standard form
  const [stdCode, setStdCode] = useState('');
  const [stdName, setStdName] = useState('');
  const [stdCatCode, setStdCatCode] = useState('');
  const [stdPriority, setStdPriority] = useState<CanonicalPriority>('high');
  const [stdAckMin, setStdAckMin] = useState('30');
  const [stdRespMin, setStdRespMin] = useState('120');
  const [stdResMin, setStdResMin] = useState('720');
  const [stdStaleHrs, setStdStaleHrs] = useState('12');
  const [stdClockMode, setStdClockMode] = useState<SlaClockMode>('calendar_hours');
  const [stdEffectiveFrom, setStdEffectiveFrom] = useState('2026-07-01');
  const [stdEffectiveTo, setStdEffectiveTo] = useState('2027-07-01');
  const [stdResolutionRef, setStdResolutionRef] = useState('');
  const [stdIsDemo, setStdIsDemo] = useState(true);

  // Create Routing form
  const [rteCode, setRteCode] = useState('');
  const [rteCatCode, setRteCatCode] = useState('');
  const [rteOrgCode, setRteOrgCode] = useState('');
  const [rteDept, setRteDept] = useState('');
  const [rteGeoCode, setRteGeoCode] = useState('');
  const [rtePriority, setRtePriority] = useState<string>('');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const asOfVar = asOfOverride.trim() || null;
      const [ov, cats, stds, rtes, reqs, intel] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ServiceOverviewDocument,
          variables: { asOf: asOfVar },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceCategoriesDocument,
          variables: {
            domain: domainFilter ? (domainFilter as ServiceDomain) : null,
            search: searchFilter.trim() || null,
            activeOnly: false,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceStandardsDocument,
          variables: { activeOnly: false },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceRoutingConfigsDocument,
          variables: { activeOnly: false },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceRequestsDocument,
          variables: {
            first: 50,
            search: searchFilter.trim() || null,
            openOnly: openOnlyFilter,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ServiceRequestIntelligenceDocument,
          variables: { asOf: asOfVar, limit: 500 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);

      setOverview(ov.serviceOverview);
      setCategories(cats.serviceCategories);
      setStandards(stds.serviceStandards);
      setRoutingConfigs(rtes.serviceRoutingConfigs);
      setRequests(reqs.serviceRequests.edges.map((e) => e.node));
      setIntelligence(intel.serviceRequestIntelligence);
    } catch (err) {
      if (err instanceof GraphqlClientError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load M360 Service workspace.');
      }
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, asOfOverride, domainFilter, fetchImpl, openOnlyFilter, searchFilter, tenantSlug]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleImportSynthetic = async () => {
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ImportSyntheticServiceBaselineDocument,
        variables: { input: {} },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.importSyntheticServiceBaseline;
      setAsOfOverride(r.asOf);
      setNotice(
        `Synthetic baseline synced for ${r.metroCode}: ${r.categoriesImported} categories, ${r.standardsImported} standards, ${r.routingConfigsImported} routing rules, ${r.requestsImported} canonical requests (is_synthetic = true).`,
      );
      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Synthetic import failed.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleUpsertCategory = async (event: SyntheticEvent) => {
    event.preventDefault();
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpsertServiceCategoryDocument,
        variables: {
          input: {
            code: catCode.trim().toUpperCase(),
            name: catName.trim(),
            domain: catDomain,
            parentCode: catParentCode.trim() ? catParentCode.trim().toUpperCase() : null,
            defaultPriority: catPriority,
            expectedRoutingDepartment: catExpectedDept.trim() || null,
            requiresCompletionEvidence: true,
            allowsMultipleWorkOrders: true,
            duplicateRadiusMeters: 50,
            duplicateWindowHours: 24,
            isActive: true,
            isSynthetic: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Saved service category ${res.upsertServiceCategory.code} (v${res.upsertServiceCategory.version}).`,
      );
      setCatCode('');
      setCatName('');
      setCatParentCode('');
      setCatExpectedDept('');
      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to save service category.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleUpsertStandard = async (event: SyntheticEvent) => {
    event.preventDefault();
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpsertServiceStandardDocument,
        variables: {
          input: {
            standardCode: stdCode.trim().toUpperCase(),
            name: stdName.trim(),
            serviceCategoryCode: stdCatCode.trim().toUpperCase(),
            priority: stdPriority,
            acknowledgementTargetMinutes: Number.parseInt(stdAckMin, 10) || 30,
            responseTargetMinutes: Number.parseInt(stdRespMin, 10) || 120,
            resolutionTargetMinutes: Number.parseInt(stdResMin, 10) || 720,
            staleThresholdHours: Number.parseInt(stdStaleHrs, 10) || 12,
            clockMode: stdClockMode,
            effectiveFrom: stdEffectiveFrom,
            effectiveTo: stdEffectiveTo.trim() || null,
            councilResolutionRef: stdResolutionRef.trim() || null,
            isDemonstrationTarget: stdIsDemo,
            isActive: true,
            isSynthetic: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Saved municipal service standard ${res.upsertServiceStandard.standardCode} (v${res.upsertServiceStandard.version}).`,
      );
      setStdCode('');
      setStdName('');
      setStdResolutionRef('');
      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to save municipal service standard.',
      );
    } finally {
      setMutating(false);
    }
  };

  const handleUpsertRouting = async (event: SyntheticEvent) => {
    event.preventDefault();
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpsertServiceRoutingConfigDocument,
        variables: {
          input: {
            routingCode: rteCode.trim().toUpperCase(),
            serviceCategoryCode: rteCatCode.trim().toUpperCase(),
            geoAreaCode: rteGeoCode.trim() || null,
            priority: rtePriority ? (rtePriority as CanonicalPriority) : null,
            orgUnitCode: rteOrgCode.trim(),
            responsibleDepartment: rteDept.trim(),
            isActive: true,
            isSynthetic: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Saved routing rule ${res.upsertServiceRoutingConfig.routingCode} (v${res.upsertServiceRoutingConfig.version}).`,
      );
      setRteCode('');
      setRteDept('');
      setRteGeoCode('');
      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to save routing rule.',
      );
    } finally {
      setMutating(false);
    }
  };

  return (
    <section className="space-y-5" aria-label="M360 Service Delivery Assurance workspace">
      {overview?.hasSyntheticData ? <SyntheticDataBanner tenantSlug={tenantSlug} isDemo={true} /> : null}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Compass className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-900">
                M360 Service — Service Delivery Assurance
              </h2>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                Phase 4B · Complete (Sprints 4–6)
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Read-only municipal service catalogue, effective-dated service standards, departmental/ward
              routing validation, and service request intelligence over M360 Connect canonical requests.
              Existing municipal CRM &amp; FSM applications remain the authoritative operational systems.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManage ? (
              <button
                type="button"
                disabled={mutating}
                onClick={() => {
                  void handleImportSynthetic();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh Synthetic Demo Baseline
              </button>
            ) : null}
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void loadWorkspace();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        {/* Non-negotiable C4 & C9 guardrails banner */}
        <div className="mt-3 flex flex-wrap items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
          <p>
            <strong>Read-only assurance (indicators for review only):</strong> Routing mismatches, spatial
            duplicate clusters, stale requests, and overdue alerts never auto-close, auto-merge, or mutate
            municipal CRM tickets.{' '}
            {overview?.usesDemonstrationStandards ? (
              <span className="font-medium text-amber-900">
                Active standards include demonstration targets (not official council-approved SLA schedules
                until linked to a cited council resolution).
              </span>
            ) : null}
          </p>
        </div>

        {/* Sub-navigation */}
        <div
          role="tablist"
          aria-label="M360 Service workspace sections"
          className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3"
        >
          {(
            [
              { id: 'overview', label: 'Service Overview', icon: Gauge },
              { id: 'catalogue', label: `Service Catalogue (${categories.length})`, icon: FolderTree },
              { id: 'standards', label: `Service Standards (${standards.length})`, icon: ClipboardList },
              { id: 'routing', label: `Departmental Routing (${routingConfigs.length})`, icon: Route },
              {
                id: 'intelligence',
                label: `Service Request Intelligence (${intelligence?.requestsWithIndicatorsCount ?? 0} flagged)`,
                icon: AlertTriangle,
              },
              { id: 'work_orders', label: 'Work Orders & Recon', icon: Wrench },
              { id: 'backlogs', label: 'Backlog Snapshots', icon: Layers },
              { id: 'sla', label: 'SLA Monitoring', icon: Clock },
              { id: 'escalations', label: 'Escalations', icon: BellRing },
              { id: 'control_tower', label: 'Control Tower', icon: Activity },
              { id: 'verification', label: 'Verification & Repeats', icon: ShieldCheck },
              { id: 'service_map', label: 'Service Map', icon: MapPin },
              { id: 'reports', label: 'Service Reports', icon: FileSpreadsheet },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSubTab(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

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

      {/* SUB-TAB 1: SERVICE OVERVIEW */}
      {subTab === 'overview' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Service Catalogue</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{overview?.totalCategories ?? 0}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {overview?.parentCategories ?? 0} domains · {overview?.subcategories ?? 0} subcategories
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Active Service Standards</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{overview?.activeStandards ?? 0}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {overview?.demonstrationStandards ?? 0} demonstration · {overview?.activeRoutingConfigs ?? 0}{' '}
                routing rules
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Open Service Backlog</div>
              <div className="mt-1 text-2xl font-bold text-amber-800">{overview?.openBacklogCount ?? 0}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                of {overview?.totalServiceRequests ?? 0} canonical requests (
                {overview?.resolvedRequestCount ?? 0} resolved)
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Assurance Indicators</div>
              <div className="mt-1 text-2xl font-bold text-rose-800">
                {intelligence?.requestsWithIndicatorsCount ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {overview?.incorrectRoutingCount ?? 0} misrouted ·{' '}
                {overview?.potentialDuplicateClusterCount ?? 0} dup clusters ·{' '}
                {overview?.legitimateRepeatCount ?? 0} repeats
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Backlog Ageing Buckets */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-sm font-semibold text-slate-900">Open Backlog Ageing Distribution</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Elapsed time since reported timestamp across active canonical service requests.
              </p>
              <div className="mt-3 space-y-2">
                {(intelligence?.ageingBuckets ?? []).map((b) => {
                  const denom = Math.max(1, intelligence?.openBacklogCount ?? 1);
                  const pct = Math.round((b.count / denom) * 100);
                  return (
                    <div key={b.bucket} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700">{b.label}</span>
                        <span className="font-mono text-slate-600">
                          {b.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Indicator Breakdown */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-sm font-semibold text-slate-900">Service Request Intelligence Breakdown</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Read-only review indicators (legitimate repeat complaints tracked separately from open
                duplicates).
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                  <dt className="text-slate-500">Incorrect Routing</dt>
                  <dd className="mt-0.5 text-lg font-semibold text-rose-800">
                    {overview?.incorrectRoutingCount ?? 0}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                  <dt className="text-slate-500">Potential Duplicate Clusters</dt>
                  <dd className="mt-0.5 text-lg font-semibold text-amber-800">
                    {overview?.potentialDuplicateClusterCount ?? 0}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({overview?.potentialDuplicateRequestCount ?? 0} tickets)
                    </span>
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                  <dt className="text-slate-500">Legitimate Repeat Complaints</dt>
                  <dd className="mt-0.5 text-lg font-semibold text-indigo-800">
                    {overview?.legitimateRepeatCount ?? 0}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                  <dt className="text-slate-500">Stale / Overdue / Reopened</dt>
                  <dd className="mt-0.5 text-lg font-semibold text-slate-900">
                    {overview?.staleRequestCount ?? 0} / {overview?.overdueIncidentCount ?? 0} /{' '}
                    {overview?.reopenedIncidentCount ?? 0}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Departmental & Ward Summaries */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-sm font-semibold text-slate-900">Departmental Routing &amp; Backlog</h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 uppercase text-slate-500">
                      <th className="pb-2 pr-3 font-medium">Department</th>
                      <th className="pb-2 pr-3 font-medium">Total</th>
                      <th className="pb-2 pr-3 font-medium">Open</th>
                      <th className="pb-2 pr-3 font-medium">Misrouted</th>
                      <th className="pb-2 font-medium">Overdue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(intelligence?.departmentSummaries ?? []).map((d) => (
                      <tr key={d.department}>
                        <td className="py-2 pr-3 font-medium text-slate-900">{d.department}</td>
                        <td className="py-2 pr-3 font-mono">{d.totalRequests}</td>
                        <td className="py-2 pr-3 font-mono">{d.openBacklogCount}</td>
                        <td className="py-2 pr-3 font-mono text-rose-700">{d.incorrectRoutingCount}</td>
                        <td className="py-2 font-mono text-amber-800">{d.overdueCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-sm font-semibold text-slate-900">Ward Request Concentration</h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 uppercase text-slate-500">
                      <th className="pb-2 pr-3 font-medium">Ward</th>
                      <th className="pb-2 pr-3 font-medium">Total</th>
                      <th className="pb-2 pr-3 font-medium">Open</th>
                      <th className="pb-2 pr-3 font-medium">Duplicates</th>
                      <th className="pb-2 font-medium">Repeats</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(intelligence?.wardSummaries ?? []).map((w) => (
                      <tr key={w.ward}>
                        <td className="py-2 pr-3 font-medium text-slate-900">{w.ward}</td>
                        <td className="py-2 pr-3 font-mono">{w.totalRequests}</td>
                        <td className="py-2 pr-3 font-mono">{w.openBacklogCount}</td>
                        <td className="py-2 pr-3 font-mono text-amber-800">{w.potentialDuplicateCount}</td>
                        <td className="py-2 font-mono text-indigo-800">{w.legitimateRepeatCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 2: SERVICE CATALOGUE */}
      {subTab === 'catalogue' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Municipal Service Catalogue (Categories &amp; Subcategories)
                </h3>
                <p className="text-xs text-slate-500">
                  Tenant-configured service taxonomy supporting water, electricity, sanitation, roads, waste,
                  streetlights, stormwater, and custom domains.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter categories by domain"
                  value={domainFilter}
                  onChange={(e) => {
                    setDomainFilter(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="">All domains</option>
                  {SERVICE_DOMAINS.map((d) => (
                    <option key={d} value={d}>
                      {d.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  aria-label="Search service categories"
                  value={searchFilter}
                  onChange={(e) => {
                    setSearchFilter(e.target.value);
                  }}
                  placeholder="Search code or name…"
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Code</th>
                    <th className="pb-2 pr-3 font-medium">Name</th>
                    <th className="pb-2 pr-3 font-medium">Domain</th>
                    <th className="pb-2 pr-3 font-medium">Parent</th>
                    <th className="pb-2 pr-3 font-medium">Default Priority</th>
                    <th className="pb-2 pr-3 font-medium">Expected Dept</th>
                    <th className="pb-2 pr-3 font-medium">Multi-WO</th>
                    <th className="pb-2 pr-3 font-medium">Dup Radius / Window</th>
                    <th className="pb-2 font-medium">Origin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categories.map((cat) => (
                    <tr key={cat.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{cat.code}</td>
                      <td className="py-2 pr-3 font-medium text-slate-800">{cat.name}</td>
                      <td className="py-2 pr-3 capitalize text-slate-600">{cat.domain.replace(/_/g, ' ')}</td>
                      <td className="py-2 pr-3 font-mono text-slate-500">{cat.parentCode ?? '—'}</td>
                      <td className="py-2 pr-3 capitalize">{cat.defaultPriority}</td>
                      <td className="py-2 pr-3 text-slate-700">{cat.expectedRoutingDepartment ?? '—'}</td>
                      <td className="py-2 pr-3">{cat.allowsMultipleWorkOrders ? 'Allowed' : 'Single'}</td>
                      <td className="py-2 pr-3 font-mono text-slate-600">
                        {cat.duplicateRadiusMeters}m / {cat.duplicateWindowHours}h
                      </td>
                      <td className="py-2">
                        {cat.isSynthetic ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">Synthetic</span>
                        ) : (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">Tenant</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {categories.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-slate-500">
                        No service categories configured yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {canManage ? (
            <form
              onSubmit={(e) => {
                void handleUpsertCategory(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Add / Update Service Category
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                <label className="text-xs text-slate-700">
                  Code
                  <input
                    required
                    value={catCode}
                    onChange={(e) => {
                      setCatCode(e.target.value);
                    }}
                    placeholder="e.g. WATER-HYDRANT"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Name
                  <input
                    required
                    value={catName}
                    onChange={(e) => {
                      setCatName(e.target.value);
                    }}
                    placeholder="Fire Hydrant Leak"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Domain
                  <select
                    value={catDomain}
                    onChange={(e) => {
                      setCatDomain(e.target.value as ServiceDomain);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {SERVICE_DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Parent Category Code (optional)
                  <input
                    value={catParentCode}
                    onChange={(e) => {
                      setCatParentCode(e.target.value);
                    }}
                    placeholder="WATER"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Default Priority
                  <select
                    value={catPriority}
                    onChange={(e) => {
                      setCatPriority(e.target.value as CanonicalPriority);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Expected Routing Department
                  <input
                    value={catExpectedDept}
                    onChange={(e) => {
                      setCatExpectedDept(e.target.value);
                    }}
                    placeholder="Water & Sanitation Utility"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <div className="mt-3">
                <button
                  type="submit"
                  disabled={mutating}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  Save Service Category
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* SUB-TAB 3: MUNICIPAL SERVICE STANDARDS */}
      {subTab === 'standards' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">Versioned Municipal Service Standards</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Non-overlapping effective-dated targets enforced by PostgreSQL <code>btree_gist</code>.
              Demonstration targets are explicitly marked separate from council-approved SDBIP standards.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Standard Code</th>
                    <th className="pb-2 pr-3 font-medium">Category</th>
                    <th className="pb-2 pr-3 font-medium">Priority</th>
                    <th className="pb-2 pr-3 font-medium">Ack / Resp / Resolution</th>
                    <th className="pb-2 pr-3 font-medium">Stale After</th>
                    <th className="pb-2 pr-3 font-medium">Clock</th>
                    <th className="pb-2 pr-3 font-medium">Effective Window</th>
                    <th className="pb-2 font-medium">Basis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {standards.map((std) => (
                    <tr key={std.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{std.standardCode}</td>
                      <td className="py-2 pr-3">
                        <span className="font-mono text-slate-800">{std.serviceCategoryCode}</span>
                        <span className="ml-1.5 text-slate-500">{std.serviceCategoryName}</span>
                      </td>
                      <td className="py-2 pr-3 capitalize">{std.priority}</td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {formatMinutesReadable(std.acknowledgementTargetMinutes)} /{' '}
                        {formatMinutesReadable(std.responseTargetMinutes)} /{' '}
                        {formatMinutesReadable(std.resolutionTargetMinutes)}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{std.staleThresholdHours}h</td>
                      <td className="py-2 pr-3 capitalize text-slate-600">
                        {std.clockMode.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">
                        [{std.effectiveFrom}, {std.effectiveTo ?? '∞'})
                      </td>
                      <td className="py-2">
                        {std.isDemonstrationTarget ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                            Demonstration Target
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-900">
                            Council Approved ({std.councilResolutionRef})
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {standards.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-500">
                        No municipal service standards configured yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {canManage ? (
            <form
              onSubmit={(e) => {
                void handleUpsertStandard(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Configure Municipal Service Standard
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
                <label className="text-xs text-slate-700">
                  Standard Code
                  <input
                    required
                    value={stdCode}
                    onChange={(e) => {
                      setStdCode(e.target.value);
                    }}
                    placeholder="STD-WTR-CRIT-2728"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Name
                  <input
                    required
                    value={stdName}
                    onChange={(e) => {
                      setStdName(e.target.value);
                    }}
                    placeholder="Water Burst Standard"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Category Code
                  <input
                    required
                    value={stdCatCode}
                    onChange={(e) => {
                      setStdCatCode(e.target.value);
                    }}
                    placeholder="WATER-BURST"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Priority
                  <select
                    value={stdPriority}
                    onChange={(e) => {
                      setStdPriority(e.target.value as CanonicalPriority);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Ack (min)
                  <input
                    type="number"
                    min={1}
                    value={stdAckMin}
                    onChange={(e) => {
                      setStdAckMin(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Response (min)
                  <input
                    type="number"
                    min={1}
                    value={stdRespMin}
                    onChange={(e) => {
                      setStdRespMin(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Resolution (min)
                  <input
                    type="number"
                    min={1}
                    value={stdResMin}
                    onChange={(e) => {
                      setStdResMin(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Stale Threshold (hrs)
                  <input
                    type="number"
                    min={1}
                    value={stdStaleHrs}
                    onChange={(e) => {
                      setStdStaleHrs(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Clock Mode
                  <select
                    value={stdClockMode}
                    onChange={(e) => {
                      setStdClockMode(e.target.value as SlaClockMode);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    <option value="calendar_hours">Calendar Hours (24×7)</option>
                    <option value="business_hours">Business Hours (SA)</option>
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Effective From
                  <input
                    required
                    type="date"
                    value={stdEffectiveFrom}
                    onChange={(e) => {
                      setStdEffectiveFrom(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Effective To (exclusive)
                  <input
                    type="date"
                    value={stdEffectiveTo}
                    onChange={(e) => {
                      setStdEffectiveTo(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Council Resolution Ref
                  <input
                    value={stdResolutionRef}
                    onChange={(e) => {
                      setStdResolutionRef(e.target.value);
                    }}
                    placeholder="Required if official"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={stdIsDemo}
                    onChange={(e) => {
                      setStdIsDemo(e.target.checked);
                    }}
                  />
                  Mark as Demonstration Target (AGENTS.md C9)
                </label>
                <button
                  type="submit"
                  disabled={mutating}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  Save Service Standard
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* SUB-TAB 4: DEPARTMENTAL ROUTING */}
      {subTab === 'routing' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">
              Departmental &amp; Geographic Routing Configuration
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Specificity order: (Category + GeoArea + Priority) → (Category + GeoArea) → (Category +
              Priority) → Category Default. Used to flag incorrectly routed CRM requests for review.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Routing Code</th>
                    <th className="pb-2 pr-3 font-medium">Category</th>
                    <th className="pb-2 pr-3 font-medium">Geo Scope</th>
                    <th className="pb-2 pr-3 font-medium">Priority</th>
                    <th className="pb-2 pr-3 font-medium">Authoritative OrgUnit</th>
                    <th className="pb-2 pr-3 font-medium">Responsible Department</th>
                    <th className="pb-2 font-medium">Escalation Unit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {routingConfigs.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{r.routingCode}</td>
                      <td className="py-2 pr-3 font-mono text-slate-800">{r.serviceCategoryCode}</td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{r.geoAreaCode ?? 'All Areas'}</td>
                      <td className="py-2 pr-3 capitalize text-slate-600">
                        {r.priority ?? 'All Priorities'}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-800">
                        {r.orgUnitCode} ({r.orgUnitName})
                      </td>
                      <td className="py-2 pr-3 font-medium text-slate-900">{r.responsibleDepartment}</td>
                      <td className="py-2 font-mono text-slate-600">{r.escalationOrgUnitCode ?? '—'}</td>
                    </tr>
                  ))}
                  {routingConfigs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No routing configurations defined yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {canManage ? (
            <form
              onSubmit={(e) => {
                void handleUpsertRouting(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Add / Update Departmental Routing Rule
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                <label className="text-xs text-slate-700">
                  Routing Code
                  <input
                    required
                    value={rteCode}
                    onChange={(e) => {
                      setRteCode(e.target.value);
                    }}
                    placeholder="RTE-STORM-DEFAULT"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Category Code
                  <input
                    required
                    value={rteCatCode}
                    onChange={(e) => {
                      setRteCatCode(e.target.value);
                    }}
                    placeholder="STORMWATER"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  OrgUnit Code
                  <input
                    required
                    value={rteOrgCode}
                    onChange={(e) => {
                      setRteOrgCode(e.target.value);
                    }}
                    placeholder="INFRA-DIR"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Responsible Department
                  <input
                    required
                    value={rteDept}
                    onChange={(e) => {
                      setRteDept(e.target.value);
                    }}
                    placeholder="Roads & Stormwater Directorate"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  GeoArea Code (optional)
                  <input
                    value={rteGeoCode}
                    onChange={(e) => {
                      setRteGeoCode(e.target.value);
                    }}
                    placeholder="WARD-01"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Priority (optional)
                  <select
                    value={rtePriority}
                    onChange={(e) => {
                      setRtePriority(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    <option value="">All Priorities</option>
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="mt-3">
                <button
                  type="submit"
                  disabled={mutating}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  Save Routing Rule
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* SUB-TAB 5: SERVICE REQUEST INTELLIGENCE */}
      {subTab === 'intelligence' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Service Request Intelligence Indicators (Review Queue)
                </h3>
                <p className="text-xs text-slate-500">
                  Evaluates canonical requests for incorrect routing, spatial duplicate clusters, legitimate
                  repeat complaints, stale open tickets, overdue incidents, and reopened cases.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-slate-700">
                  <span>As-Of UTC</span>
                  <input
                    type="text"
                    aria-label="Intelligence reference timestamp"
                    value={asOfOverride}
                    onChange={(e) => {
                      setAsOfOverride(e.target.value);
                    }}
                    placeholder="2026-11-15T10:00:00.000Z"
                    className="w-48 rounded-md border border-slate-300 px-2 py-1 font-mono text-xs"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={openOnlyFilter}
                    onChange={(e) => {
                      setOpenOnlyFilter(e.target.checked);
                    }}
                  />
                  Open backlog only
                </label>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Reference</th>
                    <th className="pb-2 pr-3 font-medium">Category</th>
                    <th className="pb-2 pr-3 font-medium">Status / Priority</th>
                    <th className="pb-2 pr-3 font-medium">Actual vs Expected Dept</th>
                    <th className="pb-2 pr-3 font-medium">Age / Target</th>
                    <th className="pb-2 font-medium">Indicators (Review Only)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(intelligence?.items ?? [])
                    .filter((item) => item.indicators.length > 0)
                    .map((item) => (
                      <tr key={item.requestId}>
                        <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                          {item.externalReference}
                          <div className="font-sans text-[11px] font-normal text-slate-500">
                            {item.ward ?? 'Unassigned Ward'}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="font-mono text-slate-800">
                            {item.resolvedCategoryCode ?? item.serviceCategory}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 capitalize">
                          {item.normalisedStatus.replace(/_/g, ' ')} · {item.priority}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          <div>Actual: {item.department ?? '—'}</div>
                          <div className="text-[11px] text-slate-500">
                            Expected: {item.expectedDepartment ?? '—'}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-700">
                          {formatMinutesReadable(item.elapsedMinutes)}
                          {item.resolutionTargetMinutes ? (
                            <span className="text-slate-500">
                              {' '}
                              / {formatMinutesReadable(item.resolutionTargetMinutes)}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5">
                          <div className="space-y-1.5">
                            {item.indicators.map((ind, idx) => {
                              const badge = INDICATOR_LABELS[ind.indicatorType] ?? {
                                label: ind.indicatorType,
                                className: 'bg-slate-100 text-slate-800 border-slate-200',
                              };
                              return (
                                <div key={`${ind.indicatorType}-${idx}`} className="space-y-0.5">
                                  <span
                                    className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                  {ind.clusterId ? (
                                    <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                                      [{ind.clusterId}]
                                    </span>
                                  ) : null}
                                  <p className="text-[11px] text-slate-600">{ind.summary}</p>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    ))}
                  {(intelligence?.items ?? []).filter((i) => i.indicators.length > 0).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No service request review indicators flagged for the selected scope.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* Canonical Service Requests Ledger */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">
              Canonical Service Requests ({requests.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Ingested via M360 Connect (Bronze → Silver). Displayed in Africa/Johannesburg (SAST).
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Reference</th>
                    <th className="pb-2 pr-3 font-medium">Source</th>
                    <th className="pb-2 pr-3 font-medium">Category / Sub</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">Department</th>
                    <th className="pb-2 pr-3 font-medium">Ward</th>
                    <th className="pb-2 font-medium">Reported (SAST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {requests.map((req) => (
                    <tr key={req.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                        {req.externalReference}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-500">{req.sourceSystemCode}</td>
                      <td className="py-2 pr-3">
                        <span className="font-mono text-slate-800">{req.serviceCategory}</span>
                        {req.serviceSubcategory ? (
                          <span className="ml-1 text-slate-500">/ {req.serviceSubcategory}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 capitalize">{req.normalisedStatus.replace(/_/g, ' ')}</td>
                      <td className="py-2 pr-3 text-slate-700">{req.department ?? '—'}</td>
                      <td className="py-2 pr-3 text-slate-600">{req.ward ?? '—'}</td>
                      <td className="py-2 font-mono text-slate-600">{formatJohannesburg(req.reportedAt)}</td>
                    </tr>
                  ))}
                  {requests.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No canonical service requests found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* SUB-TABS 6–9: PHASE 4B SPRINT 5 WORK ORDERS, BACKLOGS, SLA & ESCALATIONS */}
      {subTab === 'work_orders' || subTab === 'backlogs' || subTab === 'sla' || subTab === 'escalations' ? (
        <ServiceAssurancePanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          permissions={permissions}
          activeSection={subTab}
          asOfOverride={asOfOverride}
          {...(fetchImpl ? { fetchImpl } : {})}
        />
      ) : null}

      {/* SUB-TABS 10–13: PHASE 4B SPRINT 6 CONTROL TOWER, VERIFICATION, GIS MAP & REPORTS */}
      {subTab === 'control_tower' ||
      subTab === 'verification' ||
      subTab === 'service_map' ||
      subTab === 'reports' ? (
        <ServiceControlTowerPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          permissions={permissions}
          activeSection={subTab}
          asOfOverride={asOfOverride}
          {...(fetchImpl ? { fetchImpl } : {})}
        />
      ) : null}
    </section>
  );
}
