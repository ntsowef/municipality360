'use client';

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Database,
  FileSpreadsheet,
  Play,
  RefreshCw,
  Scale,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ImportSyntheticRevenueTransactionsDocument,
  RevenueBillingPeriodsDocument,
  RevenueBillingRecordsDocument,
  RevenueConsumptionRecordsDocument,
  RevenueMeterReadingsDocument,
  RevenuePaymentsDocument,
  RevenueReconciliationSummaryDocument,
  RevenueVendingTransactionsDocument,
  TriggerRevenueReconciliationDocument,
  type RevenueBillingPeriodsQuery,
  type RevenueBillingRecordsQuery,
  type RevenueConsumptionRecordsQuery,
  type RevenueMeterReadingsQuery,
  type RevenuePaymentsQuery,
  type RevenueReconciliationSummaryQuery,
  type RevenueVendingTransactionsQuery,
  type UtilityServiceType,
} from '@/lib/queries';

export type RevenueTransactionSection = 'billing' | 'metering' | 'payments' | 'reconciliation';

export interface RevenueTransactionsPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  activeSection: RevenueTransactionSection;
  fetchImpl?: typeof fetch;
}

type PeriodRow = RevenueBillingPeriodsQuery['revenueBillingPeriods'][number];
type BillingRow = RevenueBillingRecordsQuery['revenueBillingRecords']['edges'][number]['node'];
type ReadingRow = RevenueMeterReadingsQuery['revenueMeterReadings']['edges'][number]['node'];
type ConsumptionRow = RevenueConsumptionRecordsQuery['revenueConsumptionRecords']['edges'][number]['node'];
type PaymentRow = RevenuePaymentsQuery['revenuePayments']['edges'][number]['node'];
type VendingRow = RevenueVendingTransactionsQuery['revenueVendingTransactions']['edges'][number]['node'];
type ReconReport = RevenueReconciliationSummaryQuery['revenueReconciliationSummary'];

function formatZar(raw: string | null | undefined): string {
  if (!raw) return '—';
  const num = Number(raw);
  if (Number.isNaN(num)) return `R ${raw}`;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const [intPart = '0', fracPart = '00'] = abs.toFixed(2).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}R ${grouped}.${fracPart}`;
}

function formatCategoryLabel(code: string): string {
  return code
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function severityClasses(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'bg-red-100 text-red-900 border-red-200';
    case 'high':
      return 'bg-amber-100 text-amber-900 border-amber-200';
    case 'medium':
      return 'bg-sky-100 text-sky-900 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function RevenueTransactionsPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  activeSection,
  fetchImpl,
}: RevenueTransactionsPanelProps) {
  const canManage = permissions.includes('revenue:manage');

  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [billingSearch, setBillingSearch] = useState('');
  const [billingService, setBillingService] = useState<UtilityServiceType | ''>('');
  const [estimatedOnly, setEstimatedOnly] = useState(false);
  const [unallocatedOnly, setUnallocatedOnly] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('');

  // Section data
  const [billingRows, setBillingRows] = useState<BillingRow[]>([]);
  const [readingRows, setReadingRows] = useState<ReadingRow[]>([]);
  const [consumptionRows, setConsumptionRows] = useState<ConsumptionRow[]>([]);
  const [paymentRows, setPaymentRows] = useState<PaymentRow[]>([]);
  const [vendingRows, setVendingRows] = useState<VendingRow[]>([]);
  const [report, setReport] = useState<ReconReport | null>(null);

  const loadPeriods = useCallback(async (): Promise<string> => {
    const res = await graphqlRequest({
      apiUrl,
      accessToken,
      tenantSlug,
      document: RevenueBillingPeriodsDocument,
      fetchImpl,
    });
    const list = res.revenueBillingPeriods;
    setPeriods(list);
    const firstPeriod = list[0];
    if (!firstPeriod) return '';
    const current =
      selectedPeriod && list.some((p) => p.periodCode === selectedPeriod)
        ? selectedPeriod
        : firstPeriod.periodCode;
    if (current !== selectedPeriod) {
      setSelectedPeriod(current);
    }
    return current;
  }, [accessToken, apiUrl, fetchImpl, selectedPeriod, tenantSlug]);

  const loadSectionData = useCallback(
    async (periodCode: string) => {
      if (!periodCode) {
        setBillingRows([]);
        setReadingRows([]);
        setConsumptionRows([]);
        setPaymentRows([]);
        setVendingRows([]);
        setReport(null);
        return;
      }

      if (activeSection === 'billing') {
        const res = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueBillingRecordsDocument,
          variables: {
            periodCode,
            serviceType: billingService || null,
            search: billingSearch.trim() || null,
            first: 50,
          },
          fetchImpl,
        });
        setBillingRows(res.revenueBillingRecords.edges.map((e) => e.node));
      } else if (activeSection === 'metering') {
        const [readingsRes, consumptionRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: RevenueMeterReadingsDocument,
            variables: { periodCode, estimatedOnly, first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: RevenueConsumptionRecordsDocument,
            variables: { periodCode, first: 50 },
            fetchImpl,
          }),
        ]);
        setReadingRows(readingsRes.revenueMeterReadings.edges.map((e) => e.node));
        setConsumptionRows(consumptionRes.revenueConsumptionRecords.edges.map((e) => e.node));
      } else if (activeSection === 'payments') {
        const [paymentsRes, vendingRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: RevenuePaymentsDocument,
            variables: { periodCode, unallocatedOnly, first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: RevenueVendingTransactionsDocument,
            variables: { periodCode, first: 50 },
            fetchImpl,
          }),
        ]);
        setPaymentRows(paymentsRes.revenuePayments.edges.map((e) => e.node));
        setVendingRows(vendingRes.revenueVendingTransactions.edges.map((e) => e.node));
      } else {
        const reconRes = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueReconciliationSummaryDocument,
          variables: { periodCode },
          fetchImpl,
        });
        setReport(reconRes.revenueReconciliationSummary);
      }
    },
    [
      accessToken,
      activeSection,
      apiUrl,
      billingSearch,
      billingService,
      estimatedOnly,
      fetchImpl,
      tenantSlug,
      unallocatedOnly,
    ],
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const activePeriod = await loadPeriods();
      await loadSectionData(activePeriod);
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to load transactional revenue assurance data.',
      );
    } finally {
      setLoading(false);
    }
  }, [loadPeriods, loadSectionData]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleImportSyntheticTransactions = async () => {
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ImportSyntheticRevenueTransactionsDocument,
        variables: { input: {} },
        fetchImpl,
      });
      const r = res.importSyntheticRevenueTransactions;
      setNotice(
        `Imported synthetic transactional dataset (${r.metroCode}): ${r.billingPeriodsImported} periods, ${r.meterReadingsImported} readings, ${r.billingRecordsImported} billing records, ${r.paymentsImported} payments, ${r.vendingTransactionsImported} vending tokens (is_synthetic = true).`,
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synthetic transactional import failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleTriggerReconciliation = async () => {
    if (!selectedPeriod) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: TriggerRevenueReconciliationDocument,
        variables: { input: { periodCode: selectedPeriod } },
        fetchImpl,
      });
      const tr = res.triggerRevenueReconciliation;
      setNotice(
        `Reconciliation completed for period ${tr.periodCode}: ${tr.report.totalFindings} review indicator(s) detected and queued for background audit (outbox ${tr.outboxEventId.slice(0, 8)}…, correlation ${tr.correlationId}).`,
      );
      if (activeSection === 'reconciliation') {
        const refreshed = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueReconciliationSummaryDocument,
          variables: { periodCode: selectedPeriod },
          fetchImpl,
        });
        setReport(refreshed.revenueReconciliationSummary);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to trigger revenue reconciliation.');
    } finally {
      setActionBusy(false);
    }
  };

  const activePeriodObj = periods.find((p) => p.periodCode === selectedPeriod) ?? null;
  const visibleFindings = report
    ? selectedCategory
      ? report.findings.filter((f) => f.category === selectedCategory)
      : report.findings
    : [];

  return (
    <div className="space-y-5">
      {/* Period Selector & Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="rev-period-select" className="text-xs font-semibold text-slate-700">
              Billing Period
            </label>
            <select
              id="rev-period-select"
              value={selectedPeriod}
              onChange={(e) => {
                setSelectedPeriod(e.target.value);
                setSelectedCategory('');
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
            >
              {periods.length === 0 ? <option value="">No periods imported</option> : null}
              {periods.map((p) => (
                <option key={p.id} value={p.periodCode}>
                  {p.periodCode} (FY{p.financialYearEnd - 1}/{String(p.financialYearEnd).slice(-2)} ·{' '}
                  {p.status})
                </option>
              ))}
            </select>
            {activePeriodObj ? (
              <span className="text-xs text-slate-500">
                {activePeriodObj.startDate} → {activePeriodObj.endDate} · {activePeriodObj.billingRecordCount}{' '}
                bills · {activePeriodObj.readingCount} readings · {activePeriodObj.paymentCount} payments ·{' '}
                {activePeriodObj.vendingCount} vending
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage ? (
              <>
                <button
                  type="button"
                  disabled={actionBusy || loading}
                  onClick={() => {
                    void handleImportSyntheticTransactions();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
                >
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  Import Synthetic Transactions
                </button>
                <button
                  type="button"
                  disabled={actionBusy || loading || !selectedPeriod}
                  onClick={() => {
                    void handleTriggerReconciliation();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Run Reconciliation
                </button>
              </>
            ) : null}
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void refreshAll();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-950">
          <Scale className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
          <span>
            <strong>Read-Only Financial Reconciliation (Decimal.js):</strong> Discrepancy indicators require
            municipal review before any billing correction (AGENTS.md C4). Estimated variance figures are{' '}
            <strong>not confirmed recoverable revenue</strong> (AGENTS.md C5). Missing values are displayed as{' '}
            <code className="font-mono">—</code> and never coerced to zero.
          </span>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900"
          >
            {error}
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
          >
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        ) : null}
      </div>

      {/* Section 1: Billing Assurance */}
      {activeSection === 'billing' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                Billing Assurance Ledger ({billingRows.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                aria-label="Filter billing records"
                value={billingSearch}
                onChange={(e) => {
                  setBillingSearch(e.target.value);
                }}
                placeholder="Search billing ref, account, meter..."
                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs"
              />
              <select
                aria-label="Filter billing service type"
                value={billingService}
                onChange={(e) => {
                  setBillingService(e.target.value as UtilityServiceType | '');
                }}
                className="rounded-md border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="">All services</option>
                <option value="water">Water</option>
                <option value="electricity">Electricity</option>
                <option value="sanitation">Sanitation</option>
                <option value="refuse">Refuse</option>
                <option value="property_rates">Property Rates</option>
              </select>
            </div>
          </div>

          {billingRows.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {loading
                ? 'Loading billing records…'
                : 'No billing records found for the selected period and filter.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Billing Ref</th>
                    <th className="py-2 pr-3">Account (Masked)</th>
                    <th className="py-2 pr-3">Meter / Tariff</th>
                    <th className="py-2 pr-3">Service</th>
                    <th className="py-2 pr-3 text-right">Billed Units</th>
                    <th className="py-2 pr-3 text-right">Excl VAT</th>
                    <th className="py-2 pr-3 text-right">VAT</th>
                    <th className="py-2 text-right">Incl VAT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {billingRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                        {row.billingRef}
                        {row.isReversed ? (
                          <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700">
                            REVERSED
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="font-mono text-slate-800">{row.accountNumber}</div>
                        <div className="text-[11px] text-slate-500">{row.accountHolderMasked}</div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px]">
                        <div>{row.meterNumber ?? '—'}</div>
                        <div className="text-slate-500">{row.tariffCode ?? '—'}</div>
                      </td>
                      <td className="py-2 pr-3 capitalize text-slate-700">
                        {row.serviceType.replace(/_/g, ' ')} · {row.chargeType.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-700">
                        {row.billedUnits ?? '—'}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-700">
                        {formatZar(row.billedAmountExclVatZar)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-700">
                        {formatZar(row.vatAmountZar)}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold text-slate-900">
                        {formatZar(row.billedAmountInclVatZar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* Section 2: Meter Readings & Consumption */}
      {activeSection === 'metering' ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Meter Readings ({readingRows.length})
                </h3>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={estimatedOnly}
                  onChange={(e) => {
                    setEstimatedOnly(e.target.checked);
                  }}
                />
                Estimated readings only
              </label>
            </div>
            {readingRows.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                {loading
                  ? 'Loading meter readings…'
                  : 'No meter readings match the selected period and filter.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Meter</th>
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3 text-right">Previous</th>
                      <th className="py-2 pr-3 text-right">Current</th>
                      <th className="py-2 pr-3 text-right">Consumption</th>
                      <th className="py-2 text-right">Consecutive Est.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {readingRows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">{r.meterNumber}</td>
                        <td className="py-2 pr-3 font-mono text-slate-700">{r.readingDate}</td>
                        <td className="py-2 pr-3 capitalize text-slate-700">
                          {r.readingType.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-slate-600">
                          {r.previousValue ?? '—'}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-slate-800">{r.currentValue}</td>
                        <td className="py-2 pr-3 text-right font-mono font-medium text-slate-900">
                          {r.consumptionUnits !== null
                            ? `${r.consumptionUnits} ${r.unitOfMeasure}`
                            : '— (missing)'}
                        </td>
                        <td className="py-2 text-right">
                          {r.consecutiveEstimatedCount >= 3 ? (
                            <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900">
                              {r.consecutiveEstimatedCount} months
                            </span>
                          ) : (
                            <span className="font-mono text-slate-500">{r.consecutiveEstimatedCount}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">
              Period Consumption Records ({consumptionRows.length})
            </h3>
            {consumptionRows.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                No consumption records in this period.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Meter</th>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 pr-3">Window</th>
                      <th className="py-2 pr-3">Basis</th>
                      <th className="py-2 text-right">Consumption</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {consumptionRows.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">{c.meterNumber}</td>
                        <td className="py-2 pr-3 font-mono text-slate-700">{c.accountNumber ?? '—'}</td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                          {c.readingStartDate} → {c.readingEndDate}
                        </td>
                        <td className="py-2 pr-3 capitalize text-slate-700">{c.basis.replace(/_/g, ' ')}</td>
                        <td className="py-2 text-right font-mono font-semibold text-slate-900">
                          {c.consumptionUnits} {c.unitOfMeasure}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Section 3: Payments & Prepaid Vending */}
      {activeSection === 'payments' ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Customer Payments &amp; Suspense Allocations ({paymentRows.length})
                </h3>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={unallocatedOnly}
                  onChange={(e) => {
                    setUnallocatedOnly(e.target.checked);
                  }}
                />
                Unallocated suspense only
              </label>
            </div>
            {paymentRows.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                {loading ? 'Loading payments…' : 'No payments match the selected period and filter.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Payment Ref</th>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 pr-3">Date / Channel</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3 text-right">Amount</th>
                      <th className="py-2 text-right">Unallocated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paymentRows.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">{p.paymentRef}</td>
                        <td className="py-2 pr-3 font-mono text-slate-700">
                          {p.accountNumber ?? 'Unassigned suspense'}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          <span className="font-mono">{p.paymentDate}</span> ·{' '}
                          <span className="uppercase">{p.channel.replace(/_/g, ' ')}</span>
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                              p.allocationStatus === 'unallocated'
                                ? 'border-amber-300 bg-amber-100 text-amber-900'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            }`}
                          >
                            {p.allocationStatus.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-semibold text-slate-900">
                          {formatZar(p.amountZar)}
                        </td>
                        <td className="py-2 text-right font-mono font-semibold text-amber-800">
                          {formatZar(p.unallocatedAmountZar)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-600" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                Prepaid STS Vending Transactions ({vendingRows.length})
              </h3>
            </div>
            {vendingRows.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                No vending transactions in this period.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Token Ref</th>
                      <th className="py-2 pr-3">Meter / Account</th>
                      <th className="py-2 pr-3">Channel</th>
                      <th className="py-2 pr-3 text-right">Units Vended</th>
                      <th className="py-2 pr-3 text-right">FBE Units</th>
                      <th className="py-2 text-right">Amount Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vendingRows.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900">{v.tokenRef}</td>
                        <td className="py-2 pr-3 font-mono text-[11px]">
                          <div>{v.meterNumber}</div>
                          <div className="text-slate-500">{v.accountNumber ?? '—'}</div>
                        </td>
                        <td className="py-2 pr-3 text-slate-700">{v.channel}</td>
                        <td className="py-2 pr-3 text-right font-mono text-slate-800">
                          {v.unitsVended} {v.unitOfMeasure}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-emerald-700">
                          {v.freeBasicUnits} {v.unitOfMeasure}
                        </td>
                        <td className="py-2 text-right font-mono font-semibold text-slate-900">
                          {formatZar(v.amountPaidZar)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Section 4: Reconciliation Findings & Control Totals */}
      {activeSection === 'reconciliation' ? (
        <div className="space-y-5">
          {report ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-[11px] font-medium uppercase text-slate-500">
                    Total Billed (Incl VAT)
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                    {formatZar(report.totals.totalBilledInclVatZar)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Expected by tariff: {formatZar(report.totals.totalExpectedTariffInclVatZar)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-[11px] font-medium uppercase text-slate-500">
                    Total Payments / Unallocated
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                    {formatZar(report.totals.totalPaymentsZar)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-amber-800">
                    Unallocated suspense: {formatZar(report.totals.totalUnallocatedPaymentsZar)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 shadow-sm">
                  <div className="text-[11px] font-medium uppercase text-amber-900">
                    Estimated Variance Indicator (NOT Recovery)
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-amber-950">
                    {formatZar(report.totals.totalEstimatedVarianceZar)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-amber-800">
                    {report.totalFindings} indicator(s) · Prepaid vending:{' '}
                    {formatZar(report.totals.totalVendingAmountZar)}
                  </div>
                </div>
              </div>

              {/* Category filter pills */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('');
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    selectedCategory === ''
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  All Categories ({report.totalFindings})
                </button>
                {report.categoryCounts.map((cc) => (
                  <button
                    key={cc.category}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cc.category);
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      selectedCategory === cc.category
                        ? 'bg-slate-900 text-white'
                        : cc.count > 0
                          ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                          : 'border border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                    }`}
                  >
                    {formatCategoryLabel(cc.category)} ({cc.count})
                  </button>
                ))}
              </div>

              {/* Findings table */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Reconciliation Review Indicators — Period {report.periodCode} ({visibleFindings.length})
                  </h3>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    Indicator Only · Read-Only
                  </span>
                </div>

                {visibleFindings.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    <span>
                      0 discrepancies detected for period {report.periodCode} — all billed charges, readings,
                      payments, and vending records reconciled within tolerance.
                    </span>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="py-2 pr-3">Severity / Category</th>
                          <th className="py-2 pr-3">Reference</th>
                          <th className="py-2 pr-3 text-right">Expected</th>
                          <th className="py-2 pr-3 text-right">Actual</th>
                          <th className="py-2 pr-3 text-right">Est. Variance</th>
                          <th className="py-2">Summary</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleFindings.map((f) => (
                          <tr key={f.findingFingerprint} className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-3">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${severityClasses(f.severity)}`}
                              >
                                {f.severity}
                              </span>
                              <div className="mt-1 font-medium text-slate-800">
                                {formatCategoryLabel(f.category)}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                              <div className="font-semibold text-slate-900">{f.primaryEntityRef}</div>
                              {f.accountNumber ? <div>Acc: {f.accountNumber}</div> : null}
                              {f.meterNumber ? <div>Mtr: {f.meterNumber}</div> : null}
                              {f.tariffCode ? <div>Trf: {f.tariffCode}</div> : null}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono text-slate-700">
                              {formatZar(f.expectedAmountInclVatZar)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono text-slate-700">
                              {formatZar(f.actualAmountInclVatZar)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono font-semibold text-amber-900">
                              {formatZar(f.estimatedVarianceZar)}
                            </td>
                            <td className="py-2.5 text-slate-700">
                              <div>{f.summary}</div>
                              <div className="mt-1 inline-flex items-center gap-1 text-[10px] text-slate-500">
                                <AlertTriangle className="h-3 w-3 text-amber-600" aria-hidden="true" />
                                <span>Review indicator only · SHA {f.findingFingerprint.slice(0, 12)}</span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              {loading
                ? 'Evaluating period reconciliation…'
                : 'Select a billing period to inspect reconciliation results.'}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
