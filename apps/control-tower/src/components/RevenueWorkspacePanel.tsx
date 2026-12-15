'use client';

import {
  Activity,
  AlertTriangle,
  Building,
  Calculator,
  CreditCard,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Gauge,
  LayoutDashboard,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { RevenueControlTowerPanel } from '@/components/RevenueControlTowerPanel';
import { RevenueTransactionsPanel } from '@/components/RevenueTransactionsPanel';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  CalculateRevenueTariffQuoteDocument,
  ImportSyntheticRevenueBaselineDocument,
  RevenueCustomerAccountsDocument,
  RevenueMetersDocument,
  RevenueOverviewDocument,
  RevenuePropertiesDocument,
  RevenueTariffsDocument,
  UpsertRevenueCustomerAccountDocument,
  UpsertRevenueMeterDocument,
  UpsertRevenuePropertyDocument,
  type AccountHolderType,
  type CalculateRevenueTariffQuoteQuery,
  type MeterKind,
  type PropertyCategory,
  type RevenueCustomerAccountsQuery,
  type RevenueMetersQuery,
  type RevenueOverviewQuery,
  type RevenuePropertiesQuery,
  type RevenueTariffsQuery,
  type UtilityServiceType,
} from '@/lib/queries';

export interface RevenueWorkspacePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  fetchImpl?: typeof fetch;
}

type RevenueSubTab =
  | 'overview'
  | 'control_tower'
  | 'accounts'
  | 'properties'
  | 'meters'
  | 'tariffs'
  | 'billing'
  | 'metering'
  | 'payments'
  | 'reconciliation'
  | 'exposures'
  | 'recoveries'
  | 'reports';
type AccountNode = RevenueCustomerAccountsQuery['revenueCustomerAccounts']['edges'][number]['node'];
type PropertyNode = RevenuePropertiesQuery['revenueProperties']['edges'][number]['node'];
type MeterNode = RevenueMetersQuery['revenueMeters']['edges'][number]['node'];
type TariffNode = RevenueTariffsQuery['revenueTariffs'][number];
type QuoteResult = CalculateRevenueTariffQuoteQuery['calculateRevenueTariffQuote'];

function formatZar(raw: string | null | undefined): string {
  if (!raw) return '—';
  const num = Number(raw);
  if (Number.isNaN(num)) return `R ${raw}`;
  const [intPart = '0', fracPart = '00'] = num.toFixed(2).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `R ${grouped}.${fracPart}`;
}

export function RevenueWorkspacePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  fetchImpl,
}: RevenueWorkspacePanelProps) {
  const canManage = permissions.includes('revenue:manage');
  const canUnmask = permissions.includes('revenue:unmask');

  const [subTab, setSubTab] = useState<RevenueSubTab>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<RevenueOverviewQuery['revenueOverview'] | null>(null);
  const [accounts, setAccounts] = useState<AccountNode[]>([]);
  const [properties, setProperties] = useState<PropertyNode[]>([]);
  const [meters, setMeters] = useState<MeterNode[]>([]);
  const [tariffs, setTariffs] = useState<TariffNode[]>([]);

  // Filters & POPIA unmask toggle
  const [accountSearch, setAccountSearch] = useState('');
  const [showUnmasked, setShowUnmasked] = useState(false);
  const [propertySearch, setPropertySearch] = useState('');
  const [meterSearch, setMeterSearch] = useState('');
  const [unlinkedMetersOnly, setUnlinkedMetersOnly] = useState(false);

  // Quick register forms (manage-gated)
  const [newAccNo, setNewAccNo] = useState('');
  const [newAccHolder, setNewAccHolder] = useState('');
  const [newAccType, setNewAccType] = useState<AccountHolderType>('residential');
  const [newAccWard, setNewAccWard] = useState('W01');

  const [newPropKey, setNewPropKey] = useState('');
  const [newPropErf, setNewPropErf] = useState('');
  const [newPropSuburb, setNewPropSuburb] = useState('');
  const [newPropCat, setNewPropCat] = useState<PropertyCategory>('residential');
  const [newPropVal, setNewPropVal] = useState('1250000.00');

  const [newMeterNo, setNewMeterNo] = useState('');
  const [newMeterSvc, setNewMeterSvc] = useState<UtilityServiceType>('water');
  const [newMeterKind, setNewMeterKind] = useState<MeterKind>('conventional');
  const [newMeterAccNo, setNewMeterAccNo] = useState('');
  const [newMeterPropKey, setNewMeterPropKey] = useState('');
  const [newMeterTariffCode, setNewMeterTariffCode] = useState('WAT-DOM-IBT');

  // Historical Tariff Precision Calculator
  const [calcTariffId, setCalcTariffId] = useState('');
  const [calcAsOfDate, setCalcAsOfDate] = useState('2026-07-15');
  const [calcUnits, setCalcUnits] = useState('25.0000');
  const [calcDemand, setCalcDemand] = useState('');
  const [quote, setQuote] = useState<QuoteResult | null>(null);
  const [calcBusy, setCalcBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, accRes, propRes, mtrRes, trfRes] = await Promise.all([
        graphqlRequest({ apiUrl, accessToken, tenantSlug, document: RevenueOverviewDocument, fetchImpl }),
        graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueCustomerAccountsDocument,
          variables: {
            first: 50,
            search: accountSearch.trim() || null,
            includeUnmasked: canUnmask && showUnmasked,
          },
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenuePropertiesDocument,
          variables: { first: 50, search: propertySearch.trim() || null },
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueMetersDocument,
          variables: {
            first: 50,
            search: meterSearch.trim() || null,
            unlinkedOnly: unlinkedMetersOnly ? true : null,
          },
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueTariffsDocument,
          variables: { activeOnly: true },
          fetchImpl,
        }),
      ]);

      setOverview(ovRes.revenueOverview);
      setAccounts(accRes.revenueCustomerAccounts.edges.map((e) => e.node));
      setProperties(propRes.revenueProperties.edges.map((e) => e.node));
      setMeters(mtrRes.revenueMeters.edges.map((e) => e.node));
      setTariffs(trfRes.revenueTariffs);
      if (!calcTariffId && trfRes.revenueTariffs.length > 0) {
        setCalcTariffId(trfRes.revenueTariffs[0]?.id ?? '');
      }
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Unable to load M360 Revenue workspace.',
      );
    } finally {
      setLoading(false);
    }
  }, [
    apiUrl,
    accessToken,
    tenantSlug,
    accountSearch,
    showUnmasked,
    canUnmask,
    propertySearch,
    meterSearch,
    unlinkedMetersOnly,
    calcTariffId,
    fetchImpl,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleImportSynthetic = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ImportSyntheticRevenueBaselineDocument,
        variables: { input: { accountCount: 12, includeInvalidSamples: true } },
        fetchImpl,
      });
      const r = res.importSyntheticRevenueBaseline;
      setNotice(
        `Synthetic baseline (${r.metroCode}) validated & imported: ${r.accountsImported} accounts, ${r.propertiesImported} properties, ${r.metersImported} meters, ${r.tariffVersionsImported} tariff versions (${r.rejectedCount} invalid sample records quarantined).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synthetic import failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAccount = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!newAccNo.trim() || !newAccHolder.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertRevenueCustomerAccountDocument,
        variables: {
          input: {
            accountNumber: newAccNo.trim().toUpperCase(),
            accountHolderName: newAccHolder.trim(),
            accountHolderType: newAccType,
            status: 'active',
            wardCode: newAccWard.trim() || null,
            effectiveFrom: '2026-07-01',
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setNewAccNo('');
      setNewAccHolder('');
      setNotice('Customer account saved and masked per POPIA defaults.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer account.');
    }
  };

  const handleCreateProperty = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!newPropKey.trim() || !newPropErf.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertRevenuePropertyDocument,
        variables: {
          input: {
            propertyKey: newPropKey.trim().toUpperCase(),
            erfNumber: newPropErf.trim(),
            suburb: newPropSuburb.trim() || null,
            propertyCategory: newPropCat,
            marketValuationZar: newPropVal.trim() || null,
            effectiveFrom: '2026-07-01',
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setNewPropKey('');
      setNewPropErf('');
      setNewPropSuburb('');
      setNotice('Property reference saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save property reference.');
    }
  };

  const handleCreateMeter = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!newMeterNo.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const unitOfMeasure = newMeterSvc === 'water' || newMeterSvc === 'bulk_water' ? 'kL' : 'kWh';
      await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertRevenueMeterDocument,
        variables: {
          input: {
            meterNumber: newMeterNo.trim().toUpperCase(),
            serviceType: newMeterSvc,
            meterKind: newMeterKind,
            status: 'active',
            unitOfMeasure,
            multiplier: '1.0000',
            accountNumber: newMeterAccNo.trim() || null,
            propertyKey: newMeterPropKey.trim() || null,
            tariffCode: newMeterTariffCode.trim() || null,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setNewMeterNo('');
      setNotice('Utility meter reference saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save utility meter.');
    }
  };

  const handleCalculateQuote = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!calcTariffId) return;
    setError(null);
    setCalcBusy(true);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CalculateRevenueTariffQuoteDocument,
        variables: {
          input: {
            tariffId: calcTariffId,
            asOfDate: calcAsOfDate,
            consumptionUnits: calcUnits.trim(),
            maxDemandUnits: calcDemand.trim() || null,
            billingPeriods: 1,
          },
        },
        fetchImpl,
      });
      setQuote(res.calculateRevenueTariffQuote);
    } catch (err) {
      setQuote(null);
      setError(err instanceof Error ? err.message : 'Tariff quote calculation failed.');
    } finally {
      setCalcBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Receipt className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-900">
                M360 Revenue — Control Tower, Tariffs, Reconciliation &amp; Verified Recovery
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Read-only municipal revenue assurance workspace (Phase 4A Sprints 1–3 Complete). Accounts are
              POPIA-masked by default; exposures are overlap-deduplicated indicators and strictly distinct
              from independently verified financial recovery (AGENTS.md C4, C5).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManage ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  void handleImportSynthetic();
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-600 disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                Import Synthetic Baseline
              </button>
            ) : null}
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void loadAll();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        {overview?.hasSyntheticData ? (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              <strong>Synthetic Demonstration Dataset Active:</strong> Records shown carry{' '}
              <code className="font-mono">is_synthetic = true</code> with zero real personal information.
            </span>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900"
          >
            {error}
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
          >
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        ) : null}

        <div
          role="tablist"
          aria-label="M360 Revenue sections"
          className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
        >
          {(
            [
              { id: 'overview', label: 'Revenue Overview', icon: Receipt },
              { id: 'control_tower', label: 'Control Tower', icon: LayoutDashboard },
              { id: 'accounts', label: `Customer Accounts (${accounts.length})`, icon: Users },
              { id: 'properties', label: `Properties (${properties.length})`, icon: Building },
              { id: 'meters', label: `Meters (${meters.length})`, icon: Gauge },
              { id: 'tariffs', label: `Tariffs & Calculator (${tariffs.length})`, icon: Calculator },
              { id: 'billing', label: 'Billing Assurance', icon: FileSpreadsheet },
              { id: 'metering', label: 'Readings & Consumption', icon: Activity },
              { id: 'payments', label: 'Payments & Vending', icon: CreditCard },
              { id: 'reconciliation', label: 'Reconciliation', icon: Scale },
              { id: 'exposures', label: 'Exposures & Investigations', icon: ShieldAlert },
              { id: 'recoveries', label: 'Recovery Verification', icon: ShieldCheck },
              { id: 'reports', label: 'Reports', icon: Download },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                onClick={() => {
                  setSubTab(t.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  subTab === t.id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'overview' ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Customer Accounts</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalAccounts ?? 0}</p>
              <p className="mt-1 text-xs text-slate-600">
                {overview?.activeAccounts ?? 0} active · {overview?.indigentFlaggedAccounts ?? 0}{' '}
                indigent-flagged
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Valuation Roll Properties</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalProperties ?? 0}</p>
              <p className="mt-1 text-xs text-slate-600">
                {overview?.unlinkedAccounts ?? 0} account(s) without property link
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Utility Meters</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalMeters ?? 0}</p>
              <p className="mt-1 text-xs text-slate-600">
                {overview?.activeMeters ?? 0} active · {overview?.unlinkedMeters ?? 0} unlinked ·{' '}
                {overview?.faultyMeters ?? 0} faulty
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Versioned Tariffs</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalTariffs ?? 0}</p>
              <p className="mt-1 text-xs text-slate-600">
                {overview?.activeTariffVersions ?? 0} effective historical/current versions
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">
              Sprint 1 Master Data Hygiene Indicators (For Review)
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Early structural checks surfaced directly from canonical master records before Sprint 2 billing
              &amp; consumption reconciliation.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                <p className="text-xs font-medium text-amber-900">Accounts Without Property Link</p>
                <p className="mt-1 text-xl font-semibold text-amber-950">{overview?.unlinkedAccounts ?? 0}</p>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                <p className="text-xs font-medium text-amber-900">Meters Without Account Link</p>
                <p className="mt-1 text-xl font-semibold text-amber-950">{overview?.unlinkedMeters ?? 0}</p>
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3">
                <p className="text-xs font-medium text-rose-900">Faulty Utility Meters</p>
                <p className="mt-1 text-xl font-semibold text-rose-950">{overview?.faultyMeters ?? 0}</p>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {subTab === 'accounts' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="search"
                aria-label="Filter customer accounts"
                placeholder="Search account number, masked holder, or ward..."
                value={accountSearch}
                onChange={(e) => {
                  setAccountSearch(e.target.value);
                }}
                className="w-full max-w-sm rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              {canUnmask ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowUnmasked((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {showUnmasked ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Mask Holder Names
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Reveal Holder Names (Audited)
                    </>
                  )}
                </button>
              ) : (
                <span className="text-xs text-slate-500">POPIA masked (requires revenue:unmask)</span>
              )}
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500">
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Account No.
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Account Holder
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Category
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Ward
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Status
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Linked Props / Meters
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      Effective From
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {accounts.map((acc) => (
                    <tr key={acc.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{acc.accountNumber}</td>
                      <td className="py-2 pr-3 text-slate-800">
                        {acc.accountHolderDisplay}
                        {acc.isHolderMasked ? (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            masked
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 capitalize text-slate-600">
                        {acc.accountHolderType.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{acc.wardCode ?? '—'}</td>
                      <td className="py-2 pr-3 capitalize">
                        <span
                          className={`rounded px-2 py-0.5 font-medium ${
                            acc.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {acc.status}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-600">
                        {acc.propertyLinks.length} prop · {acc.meters.length} meter(s)
                      </td>
                      <td className="py-2 font-mono text-slate-600">{acc.effectiveFrom}</td>
                    </tr>
                  ))}
                  {accounts.length === 0 && !loading ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No customer accounts found.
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
                void handleCreateAccount(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Register / Update Customer Account
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                <input
                  required
                  aria-label="Account number"
                  placeholder="SYNTH-ACC-NMA-0099"
                  value={newAccNo}
                  onChange={(e) => {
                    setNewAccNo(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  aria-label="Account holder name"
                  placeholder="SYNTHETIC HOLDER 0099"
                  value={newAccHolder}
                  onChange={(e) => {
                    setNewAccHolder(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  aria-label="Account holder type"
                  value={newAccType}
                  onChange={(e) => {
                    setNewAccType(e.target.value as AccountHolderType);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="residential">Residential</option>
                  <option value="commercial">Commercial</option>
                  <option value="industrial">Industrial</option>
                  <option value="indigent_household">Indigent Household</option>
                  <option value="government">Government</option>
                </select>
                <div className="flex gap-2">
                  <input
                    aria-label="Ward code"
                    placeholder="W01"
                    value={newAccWard}
                    onChange={(e) => {
                      setNewAccWard(e.target.value);
                    }}
                    className="w-24 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Save Account
                  </button>
                </div>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {subTab === 'properties' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <input
              type="search"
              aria-label="Filter properties"
              placeholder="Search property key, erf number, or suburb..."
              value={propertySearch}
              onChange={(e) => {
                setPropertySearch(e.target.value);
              }}
              className="w-full max-w-sm rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500">
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Property Key
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Erf / Portion
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Suburb &amp; Ward
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      MPRA Category
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Valuation (ZAR)
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      Extent (m²)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {properties.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{p.propertyKey}</td>
                      <td className="py-2 pr-3 text-slate-700">
                        {p.erfNumber}
                        {p.portionNumber ? ` / ${p.portionNumber}` : ''}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {p.suburb ?? '—'} {p.wardCode ? `(${p.wardCode})` : ''}
                      </td>
                      <td className="py-2 pr-3 capitalize text-slate-600">
                        {p.propertyCategory.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-900">
                        {formatZar(p.marketValuationZar)}
                      </td>
                      <td className="py-2 font-mono text-slate-600">{p.extentSqm ?? '—'}</td>
                    </tr>
                  ))}
                  {properties.length === 0 && !loading ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No property references found.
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
                void handleCreateProperty(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Register / Update Property Reference
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-5">
                <input
                  required
                  aria-label="Property key"
                  placeholder="SG21-NMA-ERF-9999"
                  value={newPropKey}
                  onChange={(e) => {
                    setNewPropKey(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  aria-label="Erf number"
                  placeholder="ERF-9999"
                  value={newPropErf}
                  onChange={(e) => {
                    setNewPropErf(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  aria-label="Suburb"
                  placeholder="Walmer Synth"
                  value={newPropSuburb}
                  onChange={(e) => {
                    setNewPropSuburb(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  aria-label="Property category"
                  value={newPropCat}
                  onChange={(e) => {
                    setNewPropCat(e.target.value as PropertyCategory);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="residential">Residential</option>
                  <option value="business_commercial">Business / Commercial</option>
                  <option value="industrial">Industrial</option>
                  <option value="vacant">Vacant</option>
                </select>
                <div className="flex gap-2">
                  <input
                    aria-label="Market valuation ZAR"
                    placeholder="1250000.00"
                    value={newPropVal}
                    onChange={(e) => {
                      setNewPropVal(e.target.value);
                    }}
                    className="w-28 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Save
                  </button>
                </div>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {subTab === 'meters' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="search"
                aria-label="Filter meters"
                placeholder="Search meter serial, account, or property..."
                value={meterSearch}
                onChange={(e) => {
                  setMeterSearch(e.target.value);
                }}
                className="w-full max-w-sm rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={unlinkedMetersOnly}
                  onChange={(e) => {
                    setUnlinkedMetersOnly(e.target.checked);
                  }}
                />
                Unlinked meters only
              </label>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase tracking-wider text-slate-500">
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Meter Serial
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Service &amp; Kind
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Status
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Account Link
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Property
                    </th>
                    <th scope="col" className="pb-2 pr-3 font-medium">
                      Tariff
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      Unit / Mult
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {meters.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">{m.meterNumber}</td>
                      <td className="py-2 pr-3 capitalize text-slate-700">
                        {m.serviceType} · {m.meterKind.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2 pr-3 capitalize">
                        <span
                          className={`rounded px-2 py-0.5 font-medium ${
                            m.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-rose-50 text-rose-800'
                          }`}
                        >
                          {m.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {m.accountNumber ?? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-sans text-amber-900">
                            Unlinked
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{m.propertyKey ?? '—'}</td>
                      <td className="py-2 pr-3 font-mono text-slate-700">{m.tariffCode ?? '—'}</td>
                      <td className="py-2 font-mono text-slate-600">
                        {m.unitOfMeasure} × {m.multiplier}
                      </td>
                    </tr>
                  ))}
                  {meters.length === 0 && !loading ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No utility meters found.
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
                void handleCreateMeter(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Register / Update Utility Meter
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-6">
                <input
                  required
                  aria-label="Meter serial number"
                  placeholder="SYNTH-MTR-W-0099"
                  value={newMeterNo}
                  onChange={(e) => {
                    setNewMeterNo(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  aria-label="Meter service type"
                  value={newMeterSvc}
                  onChange={(e) => {
                    setNewMeterSvc(e.target.value as UtilityServiceType);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="water">Water (kL)</option>
                  <option value="electricity">Electricity (kWh)</option>
                  <option value="bulk_water">Bulk Water (kL)</option>
                  <option value="bulk_electricity">Bulk Electricity (kWh)</option>
                </select>
                <select
                  aria-label="Meter kind"
                  value={newMeterKind}
                  onChange={(e) => {
                    setNewMeterKind(e.target.value as MeterKind);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="conventional">Conventional</option>
                  <option value="prepaid">Prepaid</option>
                  <option value="smart_ami">Smart AMI</option>
                  <option value="bulk_check">Bulk Check</option>
                </select>
                <input
                  aria-label="Linked account number"
                  placeholder="Account No. (optional)"
                  value={newMeterAccNo}
                  onChange={(e) => {
                    setNewMeterAccNo(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  aria-label="Linked property key"
                  placeholder="Property Key (optional)"
                  value={newMeterPropKey}
                  onChange={(e) => {
                    setNewMeterPropKey(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <input
                    aria-label="Tariff code"
                    placeholder="WAT-DOM-IBT"
                    value={newMeterTariffCode}
                    onChange={(e) => {
                      setNewMeterTariffCode(e.target.value);
                    }}
                    className="w-28 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Save
                  </button>
                </div>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {subTab === 'tariffs' ? (
        <div className="space-y-6">
          <form
            onSubmit={(e) => {
              void handleCalculateQuote(e);
            }}
            className="rounded-xl border border-emerald-200 bg-white p-5 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                Historical Tariff Precision Calculator (Decimal.js ZAR Engine)
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Select a tariff and historical or current effective date (e.g. FY2025/26 vs FY2026/27) to verify
              stepped inclined-block, basic charge, and VAT calculations to the cent.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-5">
              <select
                aria-label="Select tariff schedule"
                value={calcTariffId}
                onChange={(e) => {
                  setCalcTariffId(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs sm:col-span-2"
              >
                {tariffs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {t.name}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Effective as-of date"
                value={calcAsOfDate}
                onChange={(e) => {
                  setCalcAsOfDate(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <input
                aria-label="Consumption units"
                placeholder="Consumption (e.g. 25)"
                value={calcUnits}
                onChange={(e) => {
                  setCalcUnits(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <div className="flex gap-2">
                <input
                  aria-label="Max demand kVA"
                  placeholder="kVA (opt)"
                  value={calcDemand}
                  onChange={(e) => {
                    setCalcDemand(e.target.value);
                  }}
                  className="w-20 rounded-md border border-slate-300 px-2 py-1.5 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={calcBusy || !calcTariffId}
                  className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  {calcBusy ? 'Calculating...' : 'Calculate'}
                </button>
              </div>
            </div>

            {quote ? (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 text-xs">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">
                      {quote.tariffCode} v{quote.versionNumber}
                    </span>{' '}
                    · Effective <span className="font-mono">{quote.effectiveFrom}</span> to{' '}
                    <span className="font-mono">{quote.effectiveTo ?? 'open'}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    SHA-256: {quote.scheduleSha256.slice(0, 12)}...
                  </div>
                </div>
                <table className="mt-3 w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th scope="col" className="pb-1.5 pr-3 font-medium">
                        Component
                      </th>
                      <th scope="col" className="pb-1.5 pr-3 font-medium">
                        Units
                      </th>
                      <th scope="col" className="pb-1.5 pr-3 font-medium">
                        Rate (ZAR)
                      </th>
                      <th scope="col" className="pb-1.5 pr-3 text-right font-medium">
                        Excl. VAT
                      </th>
                      <th scope="col" className="pb-1.5 pr-3 text-right font-medium">
                        VAT ({quote.vatRatePct}%)
                      </th>
                      <th scope="col" className="pb-1.5 text-right font-medium">
                        Incl. VAT
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70">
                    {quote.lines.map((line) => (
                      <tr key={line.sortOrder}>
                        <td className="py-1.5 pr-3 text-slate-800">{line.label}</td>
                        <td className="py-1.5 pr-3 font-mono text-slate-600">{line.unitsCharged}</td>
                        <td className="py-1.5 pr-3 font-mono text-slate-600">R {line.rateZar}</td>
                        <td className="py-1.5 pr-3 text-right font-mono text-slate-800">
                          {formatZar(line.amountExclVatZar)}
                        </td>
                        <td className="py-1.5 pr-3 text-right font-mono text-slate-600">
                          {line.isVatExempt ? 'Exempt' : formatZar(line.vatAmountZar)}
                        </td>
                        <td className="py-1.5 text-right font-mono font-medium text-slate-900">
                          {formatZar(line.amountInclVatZar)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 font-semibold text-slate-900">
                      <td colSpan={3} className="pt-2">
                        Total Calculated Charge ({quote.consumptionUnits} {quote.unitOfMeasure} on{' '}
                        {quote.asOfDate})
                      </td>
                      <td className="pt-2 pr-3 text-right font-mono">
                        {formatZar(quote.subtotalExclVatZar)}
                      </td>
                      <td className="pt-2 pr-3 text-right font-mono">{formatZar(quote.totalVatZar)}</td>
                      <td className="pt-2 text-right font-mono text-emerald-800">
                        {formatZar(quote.totalInclVatZar)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : null}
          </form>

          <div className="space-y-4">
            {tariffs.map((tariff) => (
              <div key={tariff.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                      {tariff.code}
                    </span>
                    <span className="ml-2 text-sm font-semibold text-slate-900">{tariff.name}</span>
                  </div>
                  <span className="text-xs capitalize text-slate-600">
                    {tariff.serviceType} · {tariff.customerCategory.replace(/_/g, ' ')} ·{' '}
                    <code className="font-mono">{tariff.unitOfMeasure}</code>
                  </span>
                </div>
                <div className="mt-3 space-y-3">
                  {tariff.versions.map((ver) => (
                    <div
                      key={ver.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">
                          Version {ver.versionNumber} ({ver.status}) · Effective{' '}
                          <code className="font-mono">{ver.effectiveFrom}</code> →{' '}
                          <code className="font-mono">{ver.effectiveTo ?? 'open'}</code>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          VAT {ver.vatRatePct}% · {ver.councilResolutionRef ?? 'No resolution ref'}
                        </span>
                      </div>
                      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                        {ver.components.map((c) => (
                          <li
                            key={c.id}
                            className="flex items-center justify-between rounded bg-white px-2.5 py-1"
                          >
                            <span className="text-slate-700">{c.label}</span>
                            <span className="font-mono font-medium text-slate-900">
                              R {c.rateZar} / {c.unitOfMeasure}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {subTab === 'billing' ||
      subTab === 'metering' ||
      subTab === 'payments' ||
      subTab === 'reconciliation' ? (
        <RevenueTransactionsPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          permissions={permissions}
          activeSection={subTab}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {subTab === 'control_tower' ||
      subTab === 'exposures' ||
      subTab === 'recoveries' ||
      subTab === 'reports' ? (
        <RevenueControlTowerPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          permissions={permissions}
          activeSection={subTab}
          fetchImpl={fetchImpl}
        />
      ) : null}
    </div>
  );
}
