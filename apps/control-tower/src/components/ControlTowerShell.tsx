'use client';

import {
  Activity,
  BarChart3,
  BookOpenCheck,
  Building2,
  CheckCircle2,
  Compass,
  FileCheck2,
  FileText,
  HeartHandshake,
  Landmark,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Network,
  Plug,
  Receipt,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { getSessionTokens, setSessionTokens, type SessionTokens } from '@/lib/auth-store';
import { getControlTowerConfig } from '@/lib/config';
import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import { buildLogoutUrl, createPkceAuthorizationUrl, storePkceHandshake } from '@/lib/pkce';
import {
  ControlTowerAuditEventsDocument,
  ControlTowerMeDocument,
  ControlTowerOrgUnitsDocument,
  PublicOverviewDocument,
  type ControlTowerAuditEventsQuery,
  type ControlTowerMeQuery,
  type ControlTowerOrgUnitsQuery,
  type PublicOverviewQuery,
} from '@/lib/queries';
import { AccessControlPanel } from './AccessControlPanel';
import { ConfigurationPanel } from './ConfigurationPanel';
import { ConnectWorkspacePanel } from './ConnectWorkspacePanel';
import { DisclaimerFooter } from './DisclaimerFooter';
import { DocumentsPanel } from './DocumentsPanel';
import { GeoAreasPanel } from './GeoAreasPanel';
import { GovernanceWorkspacePanel } from './GovernanceWorkspacePanel';
import { IndigentWorkspacePanel } from './IndigentWorkspacePanel';
import { JobsPanel } from './JobsPanel';
import { NotificationsDrawer } from './NotificationsDrawer';
import { OrganisationPanel } from './OrganisationPanel';
import { PlatformTenantsPanel } from './PlatformTenantsPanel';
import { ResearchWorkspacePanel } from './ResearchWorkspacePanel';
import { RevenueWorkspacePanel } from './RevenueWorkspacePanel';
import { SecurityEventsPanel } from './SecurityEventsPanel';
import { ServiceWorkspacePanel } from './ServiceWorkspacePanel';
import { SyntheticDataBanner } from './SyntheticDataBanner';

const ALL_MODULES = [
  { code: 'connect', label: 'M360 Connect' },
  { code: 'research', label: 'M360 Research' },
  { code: 'revenue', label: 'M360 Revenue' },
  { code: 'service', label: 'M360 Service' },
  { code: 'indigent', label: 'M360 Indigent' },
  { code: 'governance', label: 'M360 Governance' },
  { code: 'water', label: 'M360 Water' },
  { code: 'energy', label: 'M360 Energy' },
  { code: 'fleet', label: 'M360 Fleet' },
  { code: 'waste', label: 'M360 Waste' },
  { code: 'assets', label: 'M360 Assets' },
  { code: 'projects', label: 'M360 Projects' },
] as const;

const DEFAULT_DISCLAIMER =
  'Municipal360 is not endorsed or certified by National Treasury, the Auditor-General or any other government body.';

type OrgUnitNode = ControlTowerOrgUnitsQuery['orgUnits']['edges'][number]['node'];
type AuditEventNode = ControlTowerAuditEventsQuery['auditEvents']['edges'][number]['node'];

export interface ControlTowerShellProps {
  initialTokens?: SessionTokens | null;
  fetchImpl?: typeof fetch;
}

export function ControlTowerShell({ initialTokens, fetchImpl }: ControlTowerShellProps) {
  const config = getControlTowerConfig();
  const [tokens, setTokens] = useState<SessionTokens | null>(() => initialTokens ?? getSessionTokens());
  const [selectedTenantSlug, setSelectedTenantSlug] = useState<string | undefined>(undefined);
  const [publicOverview, setPublicOverview] = useState<PublicOverviewQuery | null>(null);
  const [me, setMe] = useState<ControlTowerMeQuery['me'] | null>(null);
  const [orgUnits, setOrgUnits] = useState<OrgUnitNode[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventNode[]>([]);
  const [auditChain, setAuditChain] = useState<ControlTowerAuditEventsQuery['verifyAuditChain'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    | 'overview'
    | 'connect'
    | 'research'
    | 'revenue'
    | 'service'
    | 'indigent'
    | 'governance'
    | 'organisation'
    | 'access'
    | 'configuration'
    | 'geography'
    | 'documents'
    | 'security'
    | 'jobs'
    | 'platform'
  >('overview');

  const loadPublic = useCallback(async () => {
    try {
      const data = await graphqlRequest({
        apiUrl: config.apiUrl,
        document: PublicOverviewDocument,
        fetchImpl,
      });
      setPublicOverview(data);
    } catch {
      // Public metadata failure is surfaced gently without blocking sign-in.
    }
  }, [config.apiUrl, fetchImpl]);

  const loadTenantWorkspace = useCallback(
    async (accessToken: string, tenantSlug?: string) => {
      setLoading(true);
      setError(null);
      try {
        const meData = await graphqlRequest({
          apiUrl: config.apiUrl,
          document: ControlTowerMeDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setMe(meData.me);

        const activeSlug = tenantSlug ?? meData.me.activeTenant?.slug;
        if (activeSlug) {
          setSelectedTenantSlug(activeSlug);
          const unitsData = await graphqlRequest({
            apiUrl: config.apiUrl,
            document: ControlTowerOrgUnitsDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug: activeSlug,
            fetchImpl,
          });
          setOrgUnits(unitsData.orgUnits.edges.map((e) => e.node));

          const canViewAudit =
            meData.me.roles.includes('auditor') || meData.me.roles.includes('tenant_admin');
          if (canViewAudit) {
            try {
              const auditData = await graphqlRequest({
                apiUrl: config.apiUrl,
                document: ControlTowerAuditEventsDocument,
                variables: { first: 10 },
                accessToken,
                tenantSlug: activeSlug,
                fetchImpl,
              });
              setAuditEvents(auditData.auditEvents.edges.map((e) => e.node));
              setAuditChain(auditData.verifyAuditChain);
            } catch {
              setAuditEvents([]);
              setAuditChain(null);
            }
          } else {
            setAuditEvents([]);
            setAuditChain(null);
          }
        } else {
          setOrgUnits([]);
          setAuditEvents([]);
          setAuditChain(null);
        }
      } catch (err) {
        if (err instanceof GraphqlClientError) {
          setError(`${err.code}: ${err.message}`);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to reach Municipal360 API.');
        }
      } finally {
        setLoading(false);
      }
    },
    [config.apiUrl, fetchImpl],
  );

  useEffect(() => {
    void loadPublic();
  }, [loadPublic]);

  useEffect(() => {
    if (tokens?.accessToken) {
      void loadTenantWorkspace(tokens.accessToken, selectedTenantSlug);
    }
  }, [tokens, selectedTenantSlug, loadTenantWorkspace]);

  const handleSignIn = async () => {
    setError(null);
    const redirectUri = `${window.location.origin}/auth/callback`;
    const { url, state, codeVerifier } = await createPkceAuthorizationUrl({
      issuerUrl: config.oidcIssuerUrl,
      clientId: config.oidcClientId,
      redirectUri,
    });
    storePkceHandshake(state, codeVerifier);
    window.location.assign(url);
  };

  const handleSignOut = () => {
    const idTokenHint = tokens?.idToken;
    setSessionTokens(null);
    setTokens(null);
    setMe(null);
    setOrgUnits([]);
    setAuditEvents([]);
    setAuditChain(null);
    setSelectedTenantSlug(undefined);
    const logoutUrl = buildLogoutUrl({
      issuerUrl: config.oidcIssuerUrl,
      clientId: config.oidcClientId,
      postLogoutRedirectUri: window.location.origin,
      idTokenHint,
    });
    window.location.assign(logoutUrl);
  };

  const activeTenant = me?.activeTenant ?? null;
  const licensedSet = new Set(me?.licensedModules ?? []);
  const licensedFeatures = me?.licensedFeatures ?? [];
  const effectivePermissions = new Set(me?.permissions ?? []);
  const hasPerm = (code: string, fallbackRoles: readonly string[] = []): boolean => {
    if (effectivePermissions.size > 0) return effectivePermissions.has(code);
    return Boolean(me && fallbackRoles.some((r) => me.roles.includes(r)));
  };
  const disclaimer = publicOverview?.platformInfo.disclaimer ?? DEFAULT_DISCLAIMER;
  const showAuditPanel = hasPerm('audit:read', ['auditor', 'tenant_admin']);
  const isPlatformAdmin = hasPerm('platform:manage', ['platform_admin']);
  const canViewOrg = hasPerm('org_unit:read', ['tenant_admin', 'analyst', 'auditor', 'integration_operator']);
  const canViewAccess =
    hasPerm('role:read', ['tenant_admin', 'analyst', 'auditor', 'integration_operator']) ||
    hasPerm('user:read', ['tenant_admin', 'auditor']);
  const canViewConfig = hasPerm('config:read', [
    'tenant_admin',
    'analyst',
    'auditor',
    'integration_operator',
  ]);
  const canViewGeo = hasPerm('geo_area:read', ['tenant_admin', 'analyst', 'auditor', 'integration_operator']);
  const canViewDocs = hasPerm('document:read', [
    'tenant_admin',
    'analyst',
    'auditor',
    'integration_operator',
  ]);
  const canViewSecurity = hasPerm('security_event:read', ['tenant_admin', 'auditor']);
  const canViewJobs =
    hasPerm('job:read', ['tenant_admin', 'auditor', 'integration_operator']) ||
    (hasPerm('dead_letter:replay', ['integration_operator']) &&
      licensedFeatures.includes('connect.connector_health'));
  const canViewConnect =
    licensedSet.has('connect') &&
    hasPerm('connect:read', ['tenant_admin', 'integration_operator', 'analyst', 'auditor']);
  const canViewResearch =
    licensedSet.has('research') &&
    licensedFeatures.includes('research.finance_benchmarks') &&
    hasPerm('research:read', [
      'tenant_admin',
      'analyst',
      'auditor',
      'integration_operator',
      'research_viewer',
    ]);
  const canViewRevenue =
    licensedSet.has('revenue') &&
    hasPerm('revenue:read', ['tenant_admin', 'analyst', 'auditor', 'integration_operator']);
  const canViewService =
    licensedSet.has('service') &&
    hasPerm('service:read', ['tenant_admin', 'analyst', 'auditor', 'integration_operator']);
  const canViewIndigent =
    licensedSet.has('indigent') &&
    hasPerm('indigent:read', ['tenant_admin', 'analyst', 'auditor', 'integration_operator']);
  const canViewGovernance =
    licensedSet.has('governance') &&
    hasPerm('governance:read', [
      'tenant_admin',
      'analyst',
      'auditor',
      'integration_operator',
      'executive_viewer',
      'investigator',
      'verifier',
    ]);
  const canSendNotification = hasPerm('notification:send', ['tenant_admin', 'analyst']);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-slate-900 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-700 font-semibold text-white">
              M360
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight">Municipal360 Control Tower</h1>
              <p className="text-xs text-slate-300">
                South African Municipal Intelligence &amp; Assurance Platform
              </p>
            </div>
          </div>

          {me ? (
            <div className="flex flex-wrap items-center gap-3">
              {me.allowedTenants.length > 0 ? (
                <label className="flex items-center gap-2 text-xs text-slate-200">
                  <span>Tenant</span>
                  <select
                    aria-label="Active municipal tenant"
                    value={activeTenant?.slug ?? ''}
                    onChange={(e) => {
                      setSelectedTenantSlug(e.target.value);
                    }}
                    className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm font-medium text-white focus:border-emerald-400 focus:outline-none"
                  >
                    {me.allowedTenants.map((t) => (
                      <option key={t.id} value={t.slug}>
                        {t.municipalityName} ({t.slug})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {activeTenant && tokens?.accessToken ? (
                <NotificationsDrawer
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  currentSubject={me.subject}
                  canSend={canSendNotification}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              <div className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs">
                <span className="font-medium text-white">{me.displayName}</span>
                {me.mfaVerified ? (
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-900/70 px-1.5 py-0.5 font-medium text-emerald-300">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    MFA
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                void handleSignIn();
              }}
              className="inline-flex items-center gap-2 rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-600"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Sign in with OIDC (MFA)
            </button>
          )}
        </div>
      </header>

      {activeTenant ? (
        <SyntheticDataBanner tenantSlug={activeTenant.slug} isDemo={activeTenant.isDemo} />
      ) : null}

      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        {error ? (
          <div
            role="alert"
            className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          >
            {error}
          </div>
        ) : null}

        {!tokens ? (
          <div className="grid gap-6 lg:grid-cols-3">
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
              <div className="mb-4 flex items-center gap-2 text-emerald-700">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                <span className="text-xs font-semibold uppercase tracking-wider">
                  Read-Only Assurance Mode
                </span>
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                Tenant-Isolated Municipal Assurance Workspace
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
                Sign in with your municipal identity provider (OIDC with mandatory multi-factor
                authentication) to access your tenant&apos;s licensed assurance modules. Every operational
                query is bound to your active municipality context and enforced by PostgreSQL row-level
                security.
              </p>
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => {
                    void handleSignIn();
                  }}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Sign in with Keycloak SSO
                </button>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-sm font-semibold text-slate-900">Public Reference Catalogue (8 Metros)</h3>
              <p className="mt-1 text-xs text-slate-500">
                Published periodic data from National Treasury Municipal Finance API (not real-time).
              </p>
              <ul className="mt-4 divide-y divide-slate-100 text-sm">
                {(publicOverview?.municipalities.edges ?? []).map(({ node }) => (
                  <li key={node.demarcationCode} className="flex items-center justify-between py-2">
                    <span className="font-medium text-slate-800">{node.name}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {node.demarcationCode} · {node.provinceCode}
                    </span>
                  </li>
                ))}
                {!publicOverview ? (
                  <li className="py-2 text-xs text-slate-600">
                    Connect API on {config.apiUrl} to view catalogue.
                  </li>
                ) : null}
              </ul>
            </section>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-4">
            <aside className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Licensed Modules
              </h2>
              <ul className="mt-3 space-y-1.5" aria-label="Licensed modules">
                {ALL_MODULES.map((mod) => {
                  const licensed = licensedSet.has(mod.code);
                  const featureCount = licensedFeatures.filter((f) => f.startsWith(`${mod.code}.`)).length;
                  return (
                    <li
                      key={mod.code}
                      className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm ${
                        licensed ? 'bg-emerald-50 font-medium text-emerald-950' : 'text-slate-400'
                      }`}
                    >
                      <div>
                        <span>{mod.label}</span>
                        {licensed && featureCount > 0 ? (
                          <span className="ml-1.5 font-mono text-[10px] text-emerald-800">
                            ({featureCount})
                          </span>
                        ) : null}
                      </div>
                      {licensed ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Licensed" />
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-slate-300" aria-label="Not licensed" />
                      )}
                    </li>
                  );
                })}
              </ul>
            </aside>

            <section className="space-y-6 lg:col-span-3">
              {activeTenant ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <Building2 className="h-5 w-5 text-slate-700" aria-hidden="true" />
                        <h2 className="text-xl font-semibold text-slate-900">
                          {activeTenant.municipalityName}
                        </h2>
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                          {activeTenant.demarcationCode}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Tenant slug: <span className="font-mono">{activeTenant.slug}</span> · Status:{' '}
                        <span className="font-medium capitalize">{activeTenant.status}</span> · Roles:{' '}
                        {me?.roles.join(', ') || 'none'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        if (tokens.accessToken) {
                          void loadTenantWorkspace(tokens.accessToken, activeTenant.slug);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      Refresh
                    </button>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Workspace sections"
                    className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'overview'}
                      onClick={() => {
                        setActiveTab('overview');
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        activeTab === 'overview'
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Overview &amp; Audit
                    </button>
                    {canViewConnect ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'connect'}
                        onClick={() => {
                          setActiveTab('connect');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'connect'
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                        M360 Connect
                      </button>
                    ) : null}
                    {canViewResearch ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'research'}
                        onClick={() => {
                          setActiveTab('research');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'research'
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                        M360 Research
                      </button>
                    ) : null}
                    {canViewRevenue ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'revenue'}
                        onClick={() => {
                          setActiveTab('revenue');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'revenue'
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                        M360 Revenue
                      </button>
                    ) : null}
                    {canViewService ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'service'}
                        onClick={() => {
                          setActiveTab('service');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'service'
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                        M360 Service
                      </button>
                    ) : null}
                    {canViewIndigent ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'indigent'}
                        onClick={() => {
                          setActiveTab('indigent');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'indigent'
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                        M360 Indigent
                      </button>
                    ) : null}
                    {canViewGovernance ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'governance'}
                        onClick={() => {
                          setActiveTab('governance');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'governance'
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <BookOpenCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        M360 Governance
                      </button>
                    ) : null}
                    {canViewOrg ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'organisation'}
                        onClick={() => {
                          setActiveTab('organisation');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'organisation'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Network className="h-3.5 w-3.5" aria-hidden="true" />
                        Organisation &amp; Teams
                      </button>
                    ) : null}
                    {canViewAccess ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'access'}
                        onClick={() => {
                          setActiveTab('access');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'access'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                        Users &amp; Roles
                      </button>
                    ) : null}
                    {canViewConfig ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'configuration'}
                        onClick={() => {
                          setActiveTab('configuration');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'configuration'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                        Configuration
                      </button>
                    ) : null}
                    {canViewGeo ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'geography'}
                        onClick={() => {
                          setActiveTab('geography');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'geography'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        Geography
                      </button>
                    ) : null}
                    {canViewDocs ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'documents'}
                        onClick={() => {
                          setActiveTab('documents');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'documents'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        Documents
                      </button>
                    ) : null}
                    {canViewSecurity ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'security'}
                        onClick={() => {
                          setActiveTab('security');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'security'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        Security Events
                      </button>
                    ) : null}
                    {canViewJobs ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'jobs'}
                        onClick={() => {
                          setActiveTab('jobs');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'jobs'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                        Jobs &amp; DLQ
                      </button>
                    ) : null}
                    {isPlatformAdmin ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'platform'}
                        onClick={() => {
                          setActiveTab('platform');
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                          activeTab === 'platform'
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
                        Municipalities &amp; Products
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {isPlatformAdmin && (!activeTenant || activeTab === 'platform') ? (
                <PlatformTenantsPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'connect' && activeTenant && me && canViewConnect ? (
                <ConnectWorkspacePanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  permissions={me.permissions}
                  licensedFeatures={licensedFeatures}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'research' && activeTenant && me && canViewResearch ? (
                <ResearchWorkspacePanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  defaultDemarcationCode={activeTenant.demarcationCode}
                  permissions={me.permissions}
                  licensedFeatures={licensedFeatures}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'revenue' && activeTenant && me && canViewRevenue ? (
                <RevenueWorkspacePanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  permissions={me.permissions}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'service' && activeTenant && me && canViewService ? (
                <ServiceWorkspacePanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  permissions={me.permissions}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'indigent' && activeTenant && me && canViewIndigent ? (
                <IndigentWorkspacePanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  currentSubject={me.subject}
                  permissions={me.permissions}
                  roles={me.roles}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'governance' && activeTenant && me && canViewGovernance ? (
                <GovernanceWorkspacePanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  currentSubject={me.subject}
                  permissions={me.permissions}
                  roles={me.roles}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'organisation' && activeTenant && me && canViewOrg ? (
                <OrganisationPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  roles={me.roles}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'access' && activeTenant && me && canViewAccess ? (
                <AccessControlPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  roles={me.roles}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'configuration' && activeTenant && me && canViewConfig ? (
                <ConfigurationPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  currentSubject={me.subject}
                  roles={me.roles}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'geography' && activeTenant && me && canViewGeo ? (
                <GeoAreasPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  roles={me.roles}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'documents' && activeTenant && me && canViewDocs ? (
                <DocumentsPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  permissions={me.permissions}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'security' && activeTenant && me && canViewSecurity ? (
                <SecurityEventsPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'jobs' && activeTenant && me && canViewJobs ? (
                <JobsPanel
                  apiUrl={config.apiUrl}
                  accessToken={tokens.accessToken}
                  tenantSlug={activeTenant.slug}
                  permissions={me.permissions}
                  licensedFeatures={licensedFeatures}
                  fetchImpl={fetchImpl}
                />
              ) : null}

              {activeTab === 'overview' && activeTenant ? (
                <>
                  <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                    <div className="mb-4 flex items-center justify-between">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">Organisational Units</h3>
                        <p className="text-xs text-slate-500">
                          Scoped strictly to your active tenant via forced PostgreSQL row-level security and
                          CASL scopes.
                        </p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                        {orgUnits.length} unit{orgUnits.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                            <th className="pb-2.5 pr-4 font-medium">Code</th>
                            <th className="pb-2.5 pr-4 font-medium">Name</th>
                            <th className="pb-2.5 pr-4 font-medium">Kind</th>
                            <th className="pb-2.5 pr-4 font-medium">Effective From</th>
                            <th className="pb-2.5 font-medium">Origin</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {orgUnits.map((unit) => (
                            <tr key={unit.id}>
                              <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-800">
                                {unit.code}
                              </td>
                              <td className="py-2.5 pr-4 font-medium text-slate-900">{unit.name}</td>
                              <td className="py-2.5 pr-4 text-xs capitalize text-slate-600">
                                {unit.kind.replace(/_/g, ' ')}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">
                                {unit.validFrom}
                              </td>
                              <td className="py-2.5 text-xs">
                                {unit.isSynthetic ? (
                                  <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                                    Synthetic
                                  </span>
                                ) : (
                                  <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                                    Tenant
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {orgUnits.length === 0 && !loading ? (
                            <tr>
                              <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                                No organisational units found for this tenant.
                              </td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {showAuditPanel ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold text-slate-900">
                            Audit Trail (Hash-Chained)
                          </h3>
                          <p className="text-xs text-slate-500">
                            Append-only SHA-256 event log for your active municipal tenant.
                          </p>
                        </div>
                        {auditChain ? (
                          auditChain.valid ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
                              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Chain Verified ({auditChain.checkedCount} events)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-800">
                              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                              Chain Broken at #{auditChain.brokenAtSeq ?? '?'}
                            </span>
                          )
                        ) : null}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                              <th className="pb-2 pr-4 font-medium">Seq</th>
                              <th className="pb-2 pr-4 font-medium">Time (SAST)</th>
                              <th className="pb-2 pr-4 font-medium">Action</th>
                              <th className="pb-2 pr-4 font-medium">Object</th>
                              <th className="pb-2 pr-4 font-medium">Actor</th>
                              <th className="pb-2 font-medium">SHA-256</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {auditEvents.map((ev) => (
                              <tr key={ev.id}>
                                <td className="py-2 pr-4 font-mono text-xs text-slate-700">#{ev.seq}</td>
                                <td className="py-2 pr-4 font-mono text-xs text-slate-600">
                                  {formatJohannesburg(ev.at)}
                                </td>
                                <td className="py-2 pr-4 font-mono text-xs font-medium text-slate-900">
                                  {ev.action}
                                </td>
                                <td className="py-2 pr-4 text-xs text-slate-600">
                                  {ev.objectType} ({ev.objectId.slice(0, 8)})
                                </td>
                                <td className="py-2 pr-4 text-xs text-slate-700">{ev.actor}</td>
                                <td className="py-2 font-mono text-xs text-slate-500">
                                  {ev.hash.slice(0, 12)}...
                                </td>
                              </tr>
                            ))}
                            {auditEvents.length === 0 && !loading ? (
                              <tr>
                                <td colSpan={6} className="py-5 text-center text-xs text-slate-500">
                                  No audit events recorded yet for this tenant.
                                </td>
                              </tr>
                            ) : null}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </section>
          </div>
        )}
      </main>

      <DisclaimerFooter disclaimer={disclaimer} environment={publicOverview?.platformInfo.environment} />
    </div>
  );
}
