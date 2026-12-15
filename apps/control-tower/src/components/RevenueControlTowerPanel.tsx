'use client';

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Play,
  RefreshCw,
  Scale,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  AdvanceRevenueExposureStageDocument,
  RecordRevenueRecoveryDocument,
  RequestRevenueReportDocument,
  RevenueBillingPeriodsDocument,
  RevenueControlTowerDocument,
  RevenueExposuresDocument,
  RevenueRecoveriesDocument,
  RevenueReportsDocument,
  RunRevenueAssuranceAssessmentDocument,
  VerifyRevenueRecoveryDocument,
  type ExportFormat,
  type FinancialExposureStage,
  type RevenueBillingPeriodsQuery,
  type RevenueControlTowerQuery,
  type RevenueExposuresQuery,
  type RevenueRecoveriesQuery,
  type RevenueReportDataset,
  type RevenueReportsQuery,
} from '@/lib/queries';

export type RevenueControlTowerSection = 'control_tower' | 'exposures' | 'recoveries' | 'reports';

export interface RevenueControlTowerPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  activeSection: RevenueControlTowerSection;
  fetchImpl?: typeof fetch;
}

type PeriodRow = RevenueBillingPeriodsQuery['revenueBillingPeriods'][number];
type ControlTowerData = RevenueControlTowerQuery['revenueControlTower'];
type ExposureRow = RevenueExposuresQuery['revenueExposures']['edges'][number]['node'];
type RecoveryRow = RevenueRecoveriesQuery['revenueRecoveries']['edges'][number]['node'];
type ReportJobRow = RevenueReportsQuery['revenueReports']['edges'][number]['node'];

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

function stageLabel(stage: string): string {
  return stage
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function stageBadgeClasses(stage: string): string {
  switch (stage) {
    case 'actual_recovery':
      return 'border-emerald-300 bg-emerald-100 text-emerald-950';
    case 'verified_adjustment':
      return 'border-teal-300 bg-teal-50 text-teal-900';
    case 'authorised_correction':
      return 'border-sky-300 bg-sky-50 text-sky-900';
    case 'confirmed_billing_error':
      return 'border-indigo-300 bg-indigo-50 text-indigo-900';
    case 'under_investigation':
      return 'border-amber-300 bg-amber-50 text-amber-900';
    case 'closed_no_action':
      return 'border-slate-300 bg-slate-100 text-slate-600';
    default:
      return 'border-orange-300 bg-orange-50 text-orange-900';
  }
}

function nextActionForStage(
  stage: FinancialExposureStage,
): { targetStage: FinancialExposureStage; label: string } | null {
  if (stage === 'potential_exposure') {
    return { targetStage: 'under_investigation', label: 'Start Investigation' };
  }
  if (stage === 'under_investigation') {
    return { targetStage: 'confirmed_billing_error', label: 'Confirm Billing Error' };
  }
  if (stage === 'confirmed_billing_error') {
    return { targetStage: 'authorised_correction', label: 'Authorise ERP Correction' };
  }
  return null;
}

export function RevenueControlTowerPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  activeSection,
  fetchImpl,
}: RevenueControlTowerPanelProps) {
  const canManage = permissions.includes('revenue:manage');
  const canVerify = permissions.includes('revenue:verify');

  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [stageFilter, setStageFilter] = useState<FinancialExposureStage | ''>('');
  const [primaryOnly, setPrimaryOnly] = useState(false);
  const [searchText, setSearchText] = useState('');

  // Section states
  const [controlTower, setControlTower] = useState<ControlTowerData | null>(null);
  const [exposures, setExposures] = useState<ExposureRow[]>([]);
  const [recoveries, setRecoveries] = useState<RecoveryRow[]>([]);
  const [reports, setReports] = useState<ReportJobRow[]>([]);

  // Recovery claim form
  const [claimExposureId, setClaimExposureId] = useState('');
  const [claimErrorZar, setClaimErrorZar] = useState('66.41');
  const [claimAuthZar, setClaimAuthZar] = useState('66.41');
  const [claimErpRef, setClaimErpRef] = useState('ERP-JRN-2026-07-001');
  const [claimEvidence, setClaimEvidence] = useState(
    'Verified municipal billing recalculation journal supporting ERP correction.',
  );

  // Independent verification inline form
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyAdjZar, setVerifyAdjZar] = useState('');
  const [verifyConfirmedZar, setVerifyConfirmedZar] = useState('');
  const [verifyActualZar, setVerifyActualZar] = useState('');
  const [verifyNote, setVerifyNote] = useState(
    'Independently verified posted ERP adjustment and cash settlement receipt.',
  );

  // Report request controls
  const [reportDataset, setReportDataset] = useState<RevenueReportDataset>('revenue_control_tower_executive');
  const [reportFormat, setReportFormat] = useState<ExportFormat>('xlsx');

  const apiBaseOrigin = apiUrl.replace(/\/graphql\/?$/, '');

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
    const first = list[0];
    if (!first) return '';
    const current =
      selectedPeriod && list.some((p) => p.periodCode === selectedPeriod) ? selectedPeriod : first.periodCode;
    if (current !== selectedPeriod) setSelectedPeriod(current);
    return current;
  }, [accessToken, apiUrl, fetchImpl, selectedPeriod, tenantSlug]);

  const loadSection = useCallback(
    async (periodCode: string) => {
      if (activeSection === 'control_tower') {
        const res = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueControlTowerDocument,
          variables: { periodCode: periodCode || null },
          fetchImpl,
        });
        setControlTower(res.revenueControlTower);
      } else if (activeSection === 'exposures') {
        const res = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueExposuresDocument,
          variables: {
            periodCode: periodCode || null,
            stage: stageFilter || null,
            primaryOnly,
            search: searchText.trim() || null,
            first: 50,
          },
          fetchImpl,
        });
        setExposures(res.revenueExposures.edges.map((e) => e.node));
      } else if (activeSection === 'recoveries') {
        const [recRes, expRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: RevenueRecoveriesDocument,
            variables: { periodCode: periodCode || null, first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: RevenueExposuresDocument,
            variables: { periodCode: periodCode || null, primaryOnly: true, first: 50 },
            fetchImpl,
          }),
        ]);
        setRecoveries(recRes.revenueRecoveries.edges.map((e) => e.node));
        const eligibleExposures = expRes.revenueExposures.edges
          .map((e) => e.node)
          .filter((e) => e.stage === 'confirmed_billing_error' || e.stage === 'authorised_correction');
        setExposures(eligibleExposures);
        const firstEligible = eligibleExposures[0];
        if (!claimExposureId && firstEligible) {
          setClaimExposureId(firstEligible.id);
          setClaimErrorZar(firstEligible.deduplicatedExposureZar);
          setClaimAuthZar(firstEligible.deduplicatedExposureZar);
        }
      } else {
        const repRes = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: RevenueReportsDocument,
          variables: { first: 25 },
          fetchImpl,
        });
        setReports(repRes.revenueReports.edges.map((e) => e.node));
      }
    },
    [
      accessToken,
      activeSection,
      apiUrl,
      claimExposureId,
      fetchImpl,
      primaryOnly,
      searchText,
      stageFilter,
      tenantSlug,
    ],
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const activePeriod = await loadPeriods();
      await loadSection(activePeriod);
    } catch (err) {
      setError(
        err instanceof GraphqlClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to load M360 Revenue Control Tower data.',
      );
    } finally {
      setLoading(false);
    }
  }, [loadPeriods, loadSection]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleRunAssessment = async () => {
    if (!selectedPeriod) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: RunRevenueAssuranceAssessmentDocument,
        variables: { input: { periodCode: selectedPeriod, raiseExceptions: true } },
        fetchImpl,
      });
      const out = res.runRevenueAssuranceAssessment;
      setNotice(
        `Assurance assessment ${out.assessment.assessmentRef} completed: ${out.exposuresPersisted} exposure(s) persisted (Net Deduplicated ${formatZar(out.assessment.netDeduplicatedExposureZar)}, Suppressed ${formatZar(out.assessment.overlapSuppressedZar)}), ${out.exceptionsCreated} new / ${out.exceptionsDeduplicated} deduplicated shared exception(s).`,
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run revenue assurance assessment.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceStage = async (exposure: ExposureRow, targetStage: FinancialExposureStage) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: AdvanceRevenueExposureStageDocument,
        variables: {
          input: {
            exposureId: exposure.id,
            expectedVersion: exposure.version,
            targetStage,
            note: `Transitioned to ${stageLabel(targetStage)} via M360 Revenue Control Tower.`,
            erpCorrectionRef:
              targetStage === 'authorised_correction'
                ? `ERP-CORR-${exposure.periodCode}-${exposure.primaryEntityRef.slice(-6)}`
                : null,
          },
        },
        fetchImpl,
      });
      setNotice(
        `Exposure ${exposure.primaryEntityRef} advanced to ${stageLabel(res.advanceRevenueExposureStage.stage)} (v${res.advanceRevenueExposureStage.version}).`,
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stage transition failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordRecovery = async (ev: SyntheticEvent) => {
    ev.preventDefault();
    if (!claimExposureId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: RecordRevenueRecoveryDocument,
        variables: {
          input: {
            financialExposureId: claimExposureId,
            confirmedBillingErrorZar: claimErrorZar.trim(),
            authorisedCorrectionZar: claimAuthZar.trim(),
            erpAdjustmentRef: claimErpRef.trim(),
            evidenceSummary: claimEvidence.trim(),
          },
        },
        fetchImpl,
      });
      const rec = res.recordRevenueRecovery;
      setNotice(
        `Recovery claim ${rec.recoveryRef} recorded (${rec.status}). Independent verifier with revenue:verify must verify before confirmed recoverable or actual recovery amounts post.`,
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record recovery claim.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRecovery = async (rec: RecoveryRow, reject = false) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: VerifyRevenueRecoveryDocument,
        variables: {
          input: {
            recoveryId: rec.id,
            expectedVersion: rec.version,
            verifiedAdjustmentZar: reject ? '0.00' : verifyAdjZar.trim() || rec.authorisedCorrectionZar,
            confirmedRecoverableAmountZar: reject
              ? '0.00'
              : verifyConfirmedZar.trim() || rec.authorisedCorrectionZar,
            actualRecoveredAmountZar: reject ? '0.00' : verifyActualZar.trim() || rec.authorisedCorrectionZar,
            verificationNote: verifyNote.trim(),
            reject,
          },
        },
        fetchImpl,
      });
      const out = res.verifyRevenueRecovery;
      setVerifyingId(null);
      setNotice(
        `Recovery ${out.recoveryRef} ${reject ? 'rejected' : 'independently verified'} by ${out.verifiedBy ?? 'verifier'} (${out.status}; Confirmed Recoverable ${formatZar(out.confirmedRecoverableAmountZar)}, Actual Recovered ${formatZar(out.actualRecoveredAmountZar)}).`,
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Independent recovery verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReport = async (ev: SyntheticEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: RequestRevenueReportDocument,
        variables: {
          input: {
            dataset: reportDataset,
            format: reportFormat,
            periodCode: selectedPeriod || null,
          },
        },
        fetchImpl,
      });
      setNotice(
        `Queued ${res.requestRevenueReport.format.toUpperCase()} report pack (${res.requestRevenueReport.dataset}, job ${res.requestRevenueReport.id.slice(0, 8)}…).`,
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request revenue report pack.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Shared Period Selector & Governance Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="rev-ct-period-select" className="text-xs font-semibold text-slate-700">
              Assurance Period
            </label>
            <select
              id="rev-ct-period-select"
              value={selectedPeriod}
              onChange={(e) => {
                setSelectedPeriod(e.target.value);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
            >
              {periods.length === 0 ? <option value="">All periods</option> : null}
              {periods.map((p) => (
                <option key={p.id} value={p.periodCode}>
                  {p.periodCode} (FY{p.financialYearEnd - 1}/{String(p.financialYearEnd).slice(-2)})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && selectedPeriod ? (
              <button
                type="button"
                disabled={busy || loading}
                onClick={() => {
                  void handleRunAssessment();
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Run Assurance Assessment
              </button>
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
            <strong>Exposure Is Never Recovery (AGENTS.md C4 &amp; C5):</strong> Overlapping findings are
            deterministically deduplicated so potential exposure is never double-counted. Confirmed
            recoverable amounts and actual financial recoveries are strictly separated and require independent
            Segregation of Duties verification (
            <code className="font-mono">verified_by &lt;&gt; recorded_by</code>).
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

      {/* SECTION 1: REVENUE CONTROL TOWER */}
      {activeSection === 'control_tower' ? (
        controlTower ? (
          <div className="space-y-5">
            {/* 6-Stage Exposure -> Recovery Funnel */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <LayoutDashboard className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Revenue Assurance Funnel — Period {controlTower.periodCode ?? 'All'}
                  </h3>
                </div>
                <span className="font-mono text-[11px] text-slate-500">
                  {controlTower.configuredRevenueRulesCount} active revenue rules ·{' '}
                  {controlTower.linkedOpenExceptions} open / {controlTower.linkedResolvedExceptions} closed
                  shared exceptions
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-amber-900">
                    Net Deduplicated Exposure
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-amber-950">
                    {formatZar(controlTower.netDeduplicatedExposureZar)}
                  </div>
                  <div className="mt-1 text-[11px] text-amber-800">
                    Gross {formatZar(controlTower.grossExposureZar)} · Overlap Suppressed{' '}
                    {formatZar(controlTower.overlapSuppressedZar)} (NOT recovery)
                  </div>
                </div>

                <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-indigo-900">
                    Confirmed Billing Errors
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-indigo-950">
                    {formatZar(controlTower.confirmedBillingErrorZar)}
                  </div>
                  <div className="mt-1 text-[11px] text-indigo-800">
                    Authorised Corrections: {formatZar(controlTower.authorisedCorrectionZar)}
                  </div>
                </div>

                <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-teal-900">
                    Verified Adjustments / Recoverable
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-teal-950">
                    {formatZar(controlTower.confirmedRecoverableAmountZar)}
                  </div>
                  <div className="mt-1 text-[11px] text-teal-800">
                    Verified ERP Adjustments: {formatZar(controlTower.verifiedAdjustmentZar)} (SoD verified)
                  </div>
                </div>

                <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-emerald-900">
                    Actual Verified Recovery
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-emerald-950">
                    {formatZar(controlTower.actualRecoveredAmountZar)}
                  </div>
                  <div className="mt-1 text-[11px] text-emerald-800">
                    {controlTower.actualRecoveryCount} recovered · {controlTower.verifiedAdjustmentCount}{' '}
                    verified adj.
                  </div>
                </div>
              </div>

              {/* Lifecycle Stage Distribution Strip */}
              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4 text-center text-xs sm:grid-cols-4 lg:grid-cols-7">
                {[
                  { label: 'Potential', count: controlTower.potentialCount },
                  { label: 'Investigating', count: controlTower.underInvestigationCount },
                  { label: 'Confirmed Error', count: controlTower.confirmedErrorCount },
                  { label: 'Authorised Corr.', count: controlTower.authorisedCorrectionCount },
                  { label: 'Verified Adj.', count: controlTower.verifiedAdjustmentCount },
                  { label: 'Actual Recovery', count: controlTower.actualRecoveryCount },
                  { label: 'Closed No Action', count: controlTower.closedNoActionCount },
                ].map((s) => (
                  <div key={s.label} className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
                    <div className="text-[10px] font-medium text-slate-500">{s.label}</div>
                    <div className="font-mono text-sm font-bold text-slate-900">{s.count}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Category Breakdown */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Exposure Breakdown by Discrepancy Category
              </h3>
              {controlTower.categoryBreakdown.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No persisted exposures for this period. Click &quot;Run Assurance Assessment&quot; to
                  evaluate.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Category</th>
                        <th className="py-2 pr-3 text-right">Total</th>
                        <th className="py-2 pr-3 text-right">Primary</th>
                        <th className="py-2 pr-3 text-right">Suppressed</th>
                        <th className="py-2 pr-3 text-right">Gross Exposure</th>
                        <th className="py-2 text-right">Net Deduplicated</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {controlTower.categoryBreakdown.map((c) => (
                        <tr key={c.category}>
                          <td className="py-2 pr-3 font-medium text-slate-800">{stageLabel(c.category)}</td>
                          <td className="py-2 pr-3 text-right font-mono">{c.findingCount}</td>
                          <td className="py-2 pr-3 text-right font-mono text-slate-700">{c.primaryCount}</td>
                          <td className="py-2 pr-3 text-right font-mono text-amber-700">
                            {c.suppressedCount}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-slate-700">
                            {formatZar(c.grossExposureZar)}
                          </td>
                          <td className="py-2 text-right font-mono font-semibold text-slate-900">
                            {formatZar(c.netDeduplicatedExposureZar)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Methodology Disclosures */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Metric Methodology &amp; Governance Disclosures
              </h3>
              <dl className="grid gap-3 sm:grid-cols-2">
                {controlTower.methodology.map((m) => (
                  <div
                    key={m.metricCode}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                  >
                    <dt className="font-semibold text-slate-900">{m.label}</dt>
                    <dd className="mt-1 font-mono text-[11px] text-slate-700">{m.formula}</dd>
                    <dd className="mt-1 text-[11px] text-slate-600">{m.caveat}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            {loading ? 'Loading Revenue Control Tower…' : 'No Control Tower snapshot available.'}
          </div>
        )
      ) : null}

      {/* SECTION 2: EXPOSURE & INVESTIGATIONS */}
      {activeSection === 'exposures' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Deduplicated Financial Exposure &amp; Investigation Register ({exposures.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                aria-label="Search financial exposures"
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                }}
                placeholder="Search entity, rule, account..."
                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs"
              />
              <select
                aria-label="Filter exposure stage"
                value={stageFilter}
                onChange={(e) => {
                  setStageFilter(e.target.value as FinancialExposureStage | '');
                }}
                className="rounded-md border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="">All stages</option>
                <option value="potential_exposure">Potential Exposure</option>
                <option value="under_investigation">Under Investigation</option>
                <option value="confirmed_billing_error">Confirmed Billing Error</option>
                <option value="authorised_correction">Authorised Correction</option>
                <option value="verified_adjustment">Verified Adjustment</option>
                <option value="actual_recovery">Actual Recovery</option>
                <option value="closed_no_action">Closed No Action</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={primaryOnly}
                  onChange={(e) => {
                    setPrimaryOnly(e.target.checked);
                  }}
                />
                Primary only
              </label>
            </div>
          </div>

          {exposures.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {loading ? 'Loading exposures…' : 'No financial exposure indicators match the current filter.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Rule / Category</th>
                    <th className="py-2 pr-3">Reference / Account</th>
                    <th className="py-2 pr-3">Stage / Shared Exc.</th>
                    <th className="py-2 pr-3 text-right">Gross vs Net</th>
                    <th className="py-2 text-right">Lifecycle Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {exposures.map((exp) => {
                    const nextAct = nextActionForStage(exp.stage);
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                            {exp.ruleCode}
                          </span>
                          <div className="mt-1 font-medium text-slate-900">{stageLabel(exp.category)}</div>
                          {!exp.isPrimaryInOverlapGroup ? (
                            <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              OVERLAP SUPPRESSED
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          <div className="font-semibold text-slate-900">{exp.primaryEntityRef}</div>
                          {exp.accountNumber ? (
                            <div className="text-slate-600">
                              {exp.accountNumber} ({exp.accountHolderMasked})
                            </div>
                          ) : null}
                          {exp.erpCorrectionRef ? (
                            <div className="text-sky-700">ERP: {exp.erpCorrectionRef}</div>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium ${stageBadgeClasses(exp.stage)}`}
                          >
                            {stageLabel(exp.stage)}
                          </span>
                          {exp.exceptionRef ? (
                            <div className="mt-1 font-mono text-[10px] text-slate-500">
                              Exc: {exp.exceptionRef} ({exp.exceptionStatus})
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono">
                          <div className="font-semibold text-slate-900">
                            {formatZar(exp.deduplicatedExposureZar)}
                          </div>
                          {!exp.isPrimaryInOverlapGroup ? (
                            <div className="text-[10px] text-slate-500 line-through">
                              Gross {formatZar(exp.grossExposureZar)}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2.5 text-right">
                          {canManage && nextAct ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void handleAdvanceStage(exp, nextAct.targetStage);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                            >
                              {nextAct.label}
                              <ArrowRight className="h-3 w-3" aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {exp.stage === 'actual_recovery' || exp.stage === 'verified_adjustment'
                                ? 'Verified'
                                : 'Read-only'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* SECTION 3: RECOVERY VERIFICATION (SoD) */}
      {activeSection === 'recoveries' ? (
        <div className="space-y-5">
          {canManage && exposures.length > 0 ? (
            <form
              onSubmit={(e) => {
                void handleRecordRecovery(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Record Pending Revenue Recovery Claim (Requires Independent Verification)
              </h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="rec-exp-select" className="block text-[11px] font-medium text-slate-700">
                    Confirmed / Authorised Exposure
                  </label>
                  <select
                    id="rec-exp-select"
                    value={claimExposureId}
                    onChange={(e) => {
                      setClaimExposureId(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    {exposures.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.primaryEntityRef} ({formatZar(ex.deduplicatedExposureZar)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rec-err-zar" className="block text-[11px] font-medium text-slate-700">
                    Confirmed Billing Error (ZAR)
                  </label>
                  <input
                    id="rec-err-zar"
                    value={claimErrorZar}
                    onChange={(e) => {
                      setClaimErrorZar(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="rec-auth-zar" className="block text-[11px] font-medium text-slate-700">
                    Authorised Correction (ZAR)
                  </label>
                  <input
                    id="rec-auth-zar"
                    value={claimAuthZar}
                    onChange={(e) => {
                      setClaimAuthZar(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="rec-erp-ref" className="block text-[11px] font-medium text-slate-700">
                    External ERP Journal Ref
                  </label>
                  <input
                    id="rec-erp-ref"
                    value={claimErpRef}
                    onChange={(e) => {
                      setClaimErpRef(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                    required
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                <div className="flex-1">
                  <label htmlFor="rec-evidence" className="block text-[11px] font-medium text-slate-700">
                    Evidence Summary
                  </label>
                  <input
                    id="rec-evidence"
                    value={claimEvidence}
                    onChange={(e) => {
                      setClaimEvidence(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Submit Pending Recovery Claim
                </button>
              </div>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Revenue Recovery Verification Ledger ({recoveries.length})
              </h3>
              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900">
                <ShieldAlert className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                Maker ≠ Checker Enforced
              </span>
            </div>

            {recoveries.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No revenue recovery claims recorded for this period.
              </p>
            ) : (
              <div className="space-y-3">
                {recoveries.map((rec) => (
                  <div key={rec.id} className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="font-mono font-semibold text-slate-900">{rec.recoveryRef}</span>
                        <span className="ml-2 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                          {stageLabel(rec.status)}
                        </span>
                        <div className="mt-1 text-slate-700">
                          Exposure <code className="font-mono">{rec.exposureEntityRef}</code> · ERP Ref{' '}
                          <code className="font-mono">{rec.erpAdjustmentRef}</code>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Recorded by <code className="font-mono">{rec.recordedBy}</code> · Verified by{' '}
                          <code className="font-mono font-semibold text-emerald-800">
                            {rec.verifiedBy ?? 'PENDING INDEPENDENT VERIFIER'}
                          </code>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-3 text-right font-mono">
                        <div>
                          <div className="text-[10px] text-slate-500">Confirmed Error</div>
                          <div className="font-semibold text-slate-800">
                            {formatZar(rec.confirmedBillingErrorZar)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-teal-700">Recoverable</div>
                          <div className="font-semibold text-teal-900">
                            {formatZar(rec.confirmedRecoverableAmountZar)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-emerald-700">Actual Recovered</div>
                          <div className="font-bold text-emerald-900">
                            {formatZar(rec.actualRecoveredAmountZar)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {rec.status === 'pending_verification' && canVerify ? (
                      verifyingId === rec.id ? (
                        <div className="mt-3 grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-4">
                          <input
                            aria-label="Verified adjustment ZAR"
                            value={verifyAdjZar}
                            onChange={(e) => {
                              setVerifyAdjZar(e.target.value);
                            }}
                            placeholder="Verified Adj ZAR"
                            className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                          />
                          <input
                            aria-label="Confirmed recoverable ZAR"
                            value={verifyConfirmedZar}
                            onChange={(e) => {
                              setVerifyConfirmedZar(e.target.value);
                            }}
                            placeholder="Confirmed Recoverable ZAR"
                            className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                          />
                          <input
                            aria-label="Actual recovered ZAR"
                            value={verifyActualZar}
                            onChange={(e) => {
                              setVerifyActualZar(e.target.value);
                            }}
                            placeholder="Actual Recovered ZAR"
                            className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                          />
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void handleVerifyRecovery(rec, false);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyingId(null);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                            >
                              Cancel
                            </button>
                          </div>
                          <input
                            aria-label="Independent verification note"
                            value={verifyNote}
                            onChange={(e) => {
                              setVerifyNote(e.target.value);
                            }}
                            className="col-span-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                      ) : (
                        <div className="mt-3 border-t border-slate-200 pt-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setVerifyingId(rec.id);
                              setVerifyAdjZar(rec.authorisedCorrectionZar);
                              setVerifyConfirmedZar(rec.authorisedCorrectionZar);
                              setVerifyActualZar(rec.authorisedCorrectionZar);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-600"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Independently Verify Recovery
                          </button>
                        </div>
                      )
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* SECTION 4: REVENUE REPORTS */}
      {activeSection === 'reports' ? (
        <div className="space-y-5">
          <form
            onSubmit={(e) => {
              void handleRequestReport(e);
            }}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="mb-3 flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">
                Generate OWASP-Safe M360 Revenue Assurance Report Pack
              </h3>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="rev-rep-dataset" className="block text-[11px] font-medium text-slate-700">
                  Report Pack
                </label>
                <select
                  id="rev-rep-dataset"
                  value={reportDataset}
                  onChange={(e) => {
                    setReportDataset(e.target.value as RevenueReportDataset);
                  }}
                  className="mt-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="revenue_control_tower_executive">
                    Revenue Control Tower Executive Pack (5 sheets)
                  </option>
                  <option value="revenue_exposure_register">
                    Deduplicated Exposure Register (Masked POPIA)
                  </option>
                </select>
              </div>
              <div>
                <label htmlFor="rev-rep-format" className="block text-[11px] font-medium text-slate-700">
                  Format
                </label>
                <select
                  id="rev-rep-format"
                  value={reportFormat}
                  onChange={(e) => {
                    setReportFormat(e.target.value as ExportFormat);
                  }}
                  className="mt-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="xlsx">Excel (.xlsx)</option>
                  <option value="csv">CSV (.csv)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Queue Report Pack
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">
              Generated Revenue Assurance Reports ({reports.length})
            </h3>
            {reports.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                No revenue assurance reports generated yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Dataset</th>
                      <th className="py-2 pr-3">Format</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3 text-right">Rows</th>
                      <th className="py-2 text-right">Download</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reports.map((rep) => (
                      <tr key={rep.id}>
                        <td className="py-2 pr-3 font-mono text-slate-800">{rep.dataset}</td>
                        <td className="py-2 pr-3 uppercase text-slate-700">{rep.format}</td>
                        <td className="py-2 pr-3 capitalize text-slate-700">{rep.status}</td>
                        <td className="py-2 pr-3 text-right font-mono text-slate-700">
                          {rep.rowCount ?? '—'}
                        </td>
                        <td className="py-2 text-right">
                          {rep.downloadPath ? (
                            <a
                              href={`${apiBaseOrigin}${rep.downloadPath}`}
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Download
                            </a>
                          ) : (
                            <span className="text-slate-400">Pending</span>
                          )}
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
    </div>
  );
}
