'use client';

import { Globe, Landmark, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerAddTenantDomainDocument,
  ControlTowerCreatePlatformTenantDocument,
  ControlTowerGrantTenantModuleEntitlementDocument,
  ControlTowerPlatformModulesDocument,
  ControlTowerPlatformTenantsDocument,
  ControlTowerRemoveTenantDomainDocument,
  ControlTowerRevokeTenantModuleEntitlementDocument,
  ControlTowerSetTenantFeatureEntitlementDocument,
  ControlTowerUpdatePlatformTenantStatusDocument,
  ControlTowerUpdateTenantModuleLicenceStatusDocument,
  type ControlTowerPlatformModulesQuery,
  type ControlTowerPlatformTenantsQuery,
  type LicenceStatus,
  type PlacementTier,
  type TenantStatus,
} from '@/lib/queries';

type PlatformTenantNode = ControlTowerPlatformTenantsQuery['platformTenants']['edges'][number]['node'];
type PlatformModuleNode = ControlTowerPlatformModulesQuery['platformModules']['edges'][number]['node'];

const STATUS_OPTIONS: TenantStatus[] = ['onboarding', 'active', 'suspended', 'offboarded'];
const LICENCE_STATUS_OPTIONS: LicenceStatus[] = ['trial', 'active', 'suspended', 'expired', 'revoked'];

export interface PlatformTenantsPanelProps {
  apiUrl: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
}

export function PlatformTenantsPanel({ apiUrl, accessToken, fetchImpl }: PlatformTenantsPanelProps) {
  const [tenants, setTenants] = useState<PlatformTenantNode[]>([]);
  const [modules, setModules] = useState<PlatformModuleNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [showOnboard, setShowOnboard] = useState(false);
  const [demarcationCode, setDemarcationCode] = useState('CPT');
  const [slug, setSlug] = useState('');
  const [hostingRegion, setHostingRegion] = useState('za-local');
  const [tier, setTier] = useState<PlacementTier>('T1');
  const [databaseName, setDatabaseName] = useState('m360_tenant_pool');
  const [connectionSecretRef, setConnectionSecretRef] = useState('TENANT_POOL_DATABASE_URL');
  const [licenceRef, setLicenceRef] = useState('CONTRACT-2026-001');
  const [isDemo, setIsDemo] = useState(false);
  const [selectedModules, setSelectedModules] = useState<string[]>(['connect', 'research']);

  const [selectedTenant, setSelectedTenant] = useState<PlatformTenantNode | null>(null);
  const [grantModuleCode, setGrantModuleCode] = useState('revenue');
  const [grantLicenceRef, setGrantLicenceRef] = useState('ADDON-2026-01');
  const [grantStatus, setGrantStatus] = useState<LicenceStatus>('active');
  const [grantValidTo, setGrantValidTo] = useState('');
  const [newHostname, setNewHostname] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [tenantsData, modulesData] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ControlTowerPlatformTenantsDocument,
          variables: { first: 50 },
          accessToken,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ControlTowerPlatformModulesDocument,
          accessToken,
          fetchImpl,
        }),
      ]);
      const list = tenantsData.platformTenants.edges.map((e) => e.node);
      setTenants(list);
      setModules(modulesData.platformModules.edges.map((e) => e.node));
      setSelectedTenant((prev) => (prev ? (list.find((t) => t.id === prev.id) ?? null) : null));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to load municipal tenants.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleOnboard = async () => {
    if (!demarcationCode.trim() || !slug.trim()) {
      setFeedback({ kind: 'error', message: 'Demarcation code and tenant slug are required.' });
      return;
    }
    setBusy('onboard');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerCreatePlatformTenantDocument,
        variables: {
          input: {
            demarcationCode: demarcationCode.trim().toUpperCase(),
            slug: slug.trim().toLowerCase(),
            status: 'onboarding',
            isDemo,
            hostingRegion: hostingRegion.trim(),
            tier,
            databaseName: databaseName.trim(),
            connectionSecretRef: connectionSecretRef.trim(),
            initialModules: selectedModules,
            licenceRef: licenceRef.trim() || null,
          },
        },
        accessToken,
        fetchImpl,
      });
      setSlug('');
      setShowOnboard(false);
      setFeedback({ kind: 'ok', message: 'Municipal tenant provisioned in the control plane.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to provision tenant.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleStatusChange = async (tenant: PlatformTenantNode, status: TenantStatus) => {
    setBusy(`status:${tenant.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerUpdatePlatformTenantStatusDocument,
        variables: {
          input: { id: tenant.id, expectedVersion: tenant.version, status },
        },
        accessToken,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Updated ${tenant.slug} status to ${status}.` });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Status update failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleGrantModule = async (tenant: PlatformTenantNode) => {
    setBusy('grant-mod');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerGrantTenantModuleEntitlementDocument,
        variables: {
          input: {
            tenantId: tenant.id,
            moduleCode: grantModuleCode,
            licenceRef: grantLicenceRef.trim() || 'PENDING-CONTRACT',
            status: grantStatus,
            validTo: grantValidTo.trim() || null,
          },
        },
        accessToken,
        fetchImpl,
      });
      setGrantValidTo('');
      setFeedback({
        kind: 'ok',
        message: `Granted ${grantModuleCode} (${grantStatus}) licence to ${tenant.slug}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to grant entitlement.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleUpdateLicenceStatus = async (
    tenant: PlatformTenantNode,
    entitlement: PlatformTenantNode['entitlements'][number],
    status: LicenceStatus,
  ) => {
    setBusy(`lic-status:${entitlement.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerUpdateTenantModuleLicenceStatusDocument,
        variables: {
          input: {
            tenantId: tenant.id,
            entitlementId: entitlement.id,
            expectedVersion: entitlement.version,
            status,
          },
        },
        accessToken,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Updated ${entitlement.moduleCode} licence status to ${status}.` });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to update licence status.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleToggleFeature = async (tenant: PlatformTenantNode, featureCode: string, enabled: boolean) => {
    setBusy(`feat:${featureCode}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerSetTenantFeatureEntitlementDocument,
        variables: {
          input: {
            tenantId: tenant.id,
            featureCode,
            enabled,
          },
        },
        accessToken,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `${enabled ? 'Enabled' : 'Disabled'} feature ${featureCode} for ${tenant.slug}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to update feature entitlement.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeModule = async (tenant: PlatformTenantNode, entitlementId: string) => {
    setBusy(`revoke:${entitlementId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRevokeTenantModuleEntitlementDocument,
        variables: { input: { tenantId: tenant.id, entitlementId } },
        accessToken,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Module entitlement ended.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to revoke entitlement.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleAddDomain = async (tenant: PlatformTenantNode) => {
    if (!newHostname.trim()) return;
    setBusy('add-domain');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerAddTenantDomainDocument,
        variables: { input: { tenantId: tenant.id, hostname: newHostname.trim().toLowerCase() } },
        accessToken,
        fetchImpl,
      });
      setNewHostname('');
      setFeedback({ kind: 'ok', message: 'Custom domain registered.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to add domain.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveDomain = async (tenant: PlatformTenantNode, domainId: string) => {
    setBusy(`rm-domain:${domainId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRemoveTenantDomainDocument,
        variables: { input: { tenantId: tenant.id, domainId } },
        accessToken,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: 'Custom domain removed.' });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to remove domain.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">
                Municipality &amp; Tenant Control Plane
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Platform-operator view (`platform_admin` only): tenant lifecycle, database placement, module
              licensing, and custom domains. Zero access to tenant operational data (ADR-0015 §7).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowOnboard((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Onboard Municipality
          </button>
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

        {showOnboard ? (
          <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h4 className="text-sm font-semibold text-slate-900">Onboard Municipal Tenant</h4>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block text-xs text-slate-700">
                MDB Demarcation Code
                <input
                  type="text"
                  aria-label="Municipality demarcation code"
                  value={demarcationCode}
                  onChange={(e) => {
                    setDemarcationCode(e.target.value);
                  }}
                  placeholder="CPT"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Tenant Slug
                <input
                  type="text"
                  aria-label="Tenant slug"
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.target.value);
                  }}
                  placeholder="metro-cpt"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Placement Tier
                <select
                  aria-label="Placement tier"
                  value={tier}
                  onChange={(e) => {
                    setTier(e.target.value as PlacementTier);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="T1">T1 — Pooled RLS database</option>
                  <option value="T2">T2 — Dedicated tenant database</option>
                  <option value="T3">T3 — Sovereign / Dedicated cluster</option>
                </select>
              </label>
              <label className="block text-xs text-slate-700">
                Database Name
                <input
                  type="text"
                  aria-label="Placement database name"
                  value={databaseName}
                  onChange={(e) => {
                    setDatabaseName(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Connection Secret Reference
                <input
                  type="text"
                  aria-label="Connection secret reference"
                  value={connectionSecretRef}
                  onChange={(e) => {
                    setConnectionSecretRef(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Hosting Region &amp; Licence Ref
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    aria-label="Hosting region"
                    value={hostingRegion}
                    onChange={(e) => {
                      setHostingRegion(e.target.value);
                    }}
                    className="w-1/2 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    aria-label="Initial licence reference"
                    value={licenceRef}
                    onChange={(e) => {
                      setLicenceRef(e.target.value);
                    }}
                    className="w-1/2 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
              <span className="font-medium">Initial Modules:</span>
              {modules.map((m) => (
                <label key={m.code} className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={selectedModules.includes(m.code)}
                    onChange={(e) => {
                      setSelectedModules((prev) =>
                        e.target.checked ? [...prev, m.code] : prev.filter((c) => c !== m.code),
                      );
                    }}
                  />
                  {m.name}
                </label>
              ))}
              <label className="ml-auto inline-flex items-center gap-1 font-medium text-amber-800">
                <input
                  type="checkbox"
                  checked={isDemo}
                  onChange={(e) => {
                    setIsDemo(e.target.checked);
                  }}
                />
                Synthetic Demo Tenant
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowOnboard(false);
                }}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy === 'onboard'}
                onClick={() => {
                  void handleOnboard();
                }}
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                Provision Tenant
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3 font-medium">Municipality</th>
                <th className="pb-2 pr-3 font-medium">Slug</th>
                <th className="pb-2 pr-3 font-medium">Status</th>
                <th className="pb-2 pr-3 font-medium">Placement</th>
                <th className="pb-2 pr-3 font-medium">Licensed Modules</th>
                <th className="pb-2 font-medium">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tenants.map((t) => {
                const placement = t.placements[0];
                const activeMods = t.entitlements
                  .filter((e) => !e.validTo && (e.status === 'active' || e.status === 'trial'))
                  .map((e) => (e.status === 'trial' ? `${e.moduleCode} (trial)` : e.moduleCode));
                return (
                  <tr key={t.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{t.municipalityName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {t.demarcationCode} · {t.provinceCode} {t.isDemo ? '· DEMO' : ''}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-700">{t.slug}</td>
                    <td className="py-2.5 pr-3">
                      <select
                        aria-label={`Status for ${t.slug}`}
                        value={t.status}
                        disabled={busy === `status:${t.id}`}
                        onChange={(e) => {
                          void handleStatusChange(t, e.target.value as TenantStatus);
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs capitalize"
                      >
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                      {placement ? `${placement.tier} · ${placement.databaseName}` : 'Unplaced'}
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-slate-700">
                      {activeMods.length > 0 ? activeMods.join(', ') : 'None'}
                    </td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTenant(t);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Licences &amp; Domains
                      </button>
                    </td>
                  </tr>
                );
              })}
              {tenants.length === 0 && !loading ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                    No municipal tenants registered yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {selectedTenant ? (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Product Licences &amp; Features — {selectedTenant.slug}
            </h4>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Dependency checks prevent enabling a product without prerequisites or disabling a prerequisite
              while dependent products remain active.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                aria-label="Module to grant"
                value={grantModuleCode}
                onChange={(e) => {
                  setGrantModuleCode(e.target.value);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                {modules.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.name} ({m.code}
                    {m.dependencies.length > 0 ? ` — req: ${m.dependencies.join(', ')}` : ''})
                  </option>
                ))}
              </select>
              <select
                aria-label="Initial licence status"
                value={grantStatus}
                onChange={(e) => {
                  setGrantStatus(e.target.value as LicenceStatus);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs capitalize"
              >
                <option value="active">active</option>
                <option value="trial">trial</option>
              </select>
              <input
                type="text"
                aria-label="Entitlement licence reference"
                value={grantLicenceRef}
                onChange={(e) => {
                  setGrantLicenceRef(e.target.value);
                }}
                placeholder="Licence reference"
                className="min-w-[120px] flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
              />
              <input
                type="date"
                aria-label="Licence expiry date"
                value={grantValidTo}
                onChange={(e) => {
                  setGrantValidTo(e.target.value);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              />
              <button
                type="button"
                disabled={busy === 'grant-mod'}
                onClick={() => {
                  void handleGrantModule(selectedTenant);
                }}
                className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600"
              >
                Grant
              </button>
            </div>
            <ul className="mt-3 divide-y divide-slate-100 text-xs">
              {selectedTenant.entitlements.map((ent) => {
                const modMeta = modules.find((m) => m.code === ent.moduleCode);
                const isLive = ent.status === 'active' || ent.status === 'trial';
                return (
                  <li key={ent.id} className="space-y-2 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-800">{ent.moduleCode}</span>{' '}
                        <span className="text-slate-600">({ent.licenceRef})</span>
                        {modMeta && modMeta.dependencies.length > 0 ? (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            Requires: {modMeta.dependencies.join(', ')}
                          </span>
                        ) : null}
                        <div className="text-[11px] text-slate-600">
                          Effective {ent.validFrom} → {ent.validTo ?? 'open-ended'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label={`Licence status for ${ent.moduleCode}`}
                          value={ent.status}
                          disabled={busy === `lic-status:${ent.id}`}
                          onChange={(e) => {
                            void handleUpdateLicenceStatus(
                              selectedTenant,
                              ent,
                              e.target.value as LicenceStatus,
                            );
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs capitalize"
                        >
                          {LICENCE_STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        {!ent.validTo && isLive ? (
                          <button
                            type="button"
                            disabled={busy === `revoke:${ent.id}`}
                            onClick={() => {
                              void handleRevokeModule(selectedTenant, ent.id);
                            }}
                            className="rounded border border-red-200 px-2 py-0.5 text-red-700 hover:bg-red-50"
                          >
                            Revoke
                          </button>
                        ) : (
                          <span className="text-slate-600 capitalize">{ent.status}</span>
                        )}
                      </div>
                    </div>
                    {isLive && modMeta && modMeta.features.length > 0 ? (
                      <div className="ml-2 flex flex-wrap gap-2 rounded bg-slate-50 px-2.5 py-1.5">
                        {modMeta.features.map((feat) => {
                          const override = selectedTenant.featureEntitlements.find(
                            (fe) => fe.featureCode === feat.code && !fe.validTo,
                          );
                          const effectiveEnabled = override ? override.enabled : feat.defaultEnabled;
                          return (
                            <label
                              key={feat.code}
                              className="inline-flex items-center gap-1.5 text-[11px] text-slate-700"
                              title={feat.description}
                            >
                              <input
                                type="checkbox"
                                aria-label={`Feature ${feat.code}`}
                                checked={effectiveEnabled}
                                disabled={busy === `feat:${feat.code}`}
                                onChange={(e) => {
                                  void handleToggleFeature(selectedTenant, feat.code, e.target.checked);
                                }}
                              />
                              <span>{feat.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-1.5">
              <Globe className="h-4 w-4 text-slate-600" aria-hidden="true" />
              <h4 className="text-sm font-semibold text-slate-900">Custom Domains — {selectedTenant.slug}</h4>
            </div>
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                aria-label="Custom tenant hostname"
                value={newHostname}
                onChange={(e) => {
                  setNewHostname(e.target.value);
                }}
                placeholder="e.g. nmb.m360.example.za"
                className="flex-1 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
              <button
                type="button"
                disabled={busy === 'add-domain'}
                onClick={() => {
                  void handleAddDomain(selectedTenant);
                }}
                className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
              >
                Add
              </button>
            </div>
            <ul className="mt-3 divide-y divide-slate-100 text-xs">
              {selectedTenant.domains.map((d) => (
                <li key={d.id} className="flex items-center justify-between py-2">
                  <span className="font-mono text-slate-800">{d.hostname}</span>
                  <button
                    type="button"
                    disabled={busy === `rm-domain:${d.id}`}
                    onClick={() => {
                      void handleRemoveDomain(selectedTenant, d.id);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-0.5 text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Remove
                  </button>
                </li>
              ))}
              {selectedTenant.domains.length === 0 ? (
                <li className="py-3 text-slate-500">No custom hostnames registered.</li>
              ) : null}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
