'use client';

import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileCheck2,
  FileWarning,
  FolderCheck,
  Lock,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ApproveGovernanceReportSnapshotDocument,
  CaptureGovernanceReportSnapshotDocument,
  CreateEvidencePortfolioDocument,
  GovernanceEvidencePortfoliosDocument,
  GovernanceEvidenceVerificationResultsDocument,
  GovernancePerformancePlansDocument,
  GovernancePerformanceResultsDocument,
  GovernanceReportSnapshotsDocument,
  ImportSyntheticGovernanceSprint4Document,
  ReconcilePerformanceEvidenceDocument,
  RegisterEvidenceDocument,
  VerifyEvidenceDocument,
  type GovernanceEvidenceCategory,
  type GovernanceEvidencePortfoliosQuery,
  type GovernanceEvidenceVerificationResultsQuery,
  type GovernancePerformancePlansQuery,
  type GovernancePerformanceResultsQuery,
  type GovernanceReportSnapshotsQuery,
  type GovernanceReportSnapshotType,
  type GovernanceVerificationTier,
} from '@/lib/queries';

export type GovernanceEvidenceView = 'evidence_portfolios' | 'evidence_verification' | 'report_snapshots';

export interface GovernanceEvidencePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles?: readonly string[];
  activeView: GovernanceEvidenceView;
  fetchImpl?: typeof fetch;
}

type PortfolioNode = GovernanceEvidencePortfoliosQuery['evidencePortfolios']['edges'][number]['node'];
type VerificationNode =
  GovernanceEvidenceVerificationResultsQuery['evidenceVerificationResults']['edges'][number]['node'];
type SnapshotNode = GovernanceReportSnapshotsQuery['governanceReportSnapshots']['edges'][number]['node'];
type ResultNode = GovernancePerformanceResultsQuery['performanceResults']['edges'][number]['node'];
type PlanNode = GovernancePerformancePlansQuery['performancePlans']['edges'][number]['node'];

const EVIDENCE_CATEGORY_OPTIONS: readonly { value: GovernanceEvidenceCategory; label: string }[] = [
  { value: 'document', label: 'Document' },
  { value: 'calculation_record', label: 'Calculation Record' },
  { value: 'source_transaction', label: 'Source Transaction' },
  { value: 'financial_report', label: 'Financial Report' },
  { value: 'completion_record', label: 'Completion Record' },
  { value: 'photograph', label: 'Photograph' },
  { value: 'other', label: 'Other' },
];

const VERIFICATION_TIER_OPTIONS: readonly { value: GovernanceVerificationTier; label: string }[] = [
  { value: 'management_review', label: 'Management Review' },
  { value: 'internal_review', label: 'Internal Audit / Assurance Review' },
  { value: 'external_readiness', label: 'External Verification Readiness' },
];

const SNAPSHOT_TYPE_OPTIONS: readonly { value: GovernanceReportSnapshotType; label: string }[] = [
  { value: 'evidence_verification_pack', label: 'Evidence Verification Pack' },
  { value: 'sdbip_quarterly', label: 'SDBIP Quarterly Performance' },
  { value: 'mid_year_assessment', label: 'Mid-Year Assessment' },
  { value: 'annual_performance_evidence', label: 'Annual Performance Evidence' },
  { value: 'organisational_scorecard', label: 'Organisational Scorecard' },
];

const METRO_OPTIONS = ['NMA', 'JHB', 'CPT', 'EKU', 'ETH', 'TSH', 'BUF', 'MAN'] as const;

function completenessBadgeClass(status: string): string {
  switch (status) {
    case 'complete':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'missing_evidence':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'inadequate_evidence':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    default:
      return 'bg-amber-100 text-amber-800 border-amber-200';
  }
}

function completenessLabel(status: string): string {
  switch (status) {
    case 'complete':
      return 'Complete (Verified)';
    case 'missing_evidence':
      return 'Missing Evidence';
    case 'inadequate_evidence':
      return 'Inadequate (Reviewed)';
    case 'pending_review':
      return 'Pending Review';
    default:
      return status;
  }
}

function verificationBadgeClass(status: string): string {
  switch (status) {
    case 'verified':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'reconciliation_exception_raised':
    case 'missing_evidence':
    case 'inadequate_evidence':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'verified_with_findings':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function GovernanceEvidencePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles = [],
  activeView,
  fetchImpl,
}: GovernanceEvidencePanelProps) {
  const isAdmin = roles.includes('tenant_admin') || permissions.includes('governance:manage');
  const canDraft = isAdmin || roles.includes('analyst');
  const canVerify = isAdmin || roles.includes('verifier') || permissions.includes('governance:verify');
  const canApprove = isAdmin || permissions.includes('governance:approve');

  const [portfolios, setPortfolios] = useState<PortfolioNode[]>([]);
  const [verifications, setVerifications] = useState<VerificationNode[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotNode[]>([]);
  const [results, setResults] = useState<ResultNode[]>([]);
  const [plans, setPlans] = useState<PlanNode[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [selectedPortfolioId, setSelectedPortfolioId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [importMetro, setImportMetro] = useState<string>('NMA');

  // Create Portfolio form
  const [newPortRef, setNewPortRef] = useState('');
  const [newPortResultId, setNewPortResultId] = useState('');
  const [newPortTitle, setNewPortTitle] = useState('');
  const [newPortCategory, setNewPortCategory] = useState<GovernanceEvidenceCategory>('document');
  const [newPortMinItems, setNewPortMinItems] = useState('1');

  // Register Evidence form
  const [evItemRef, setEvItemRef] = useState('');
  const [evCategory, setEvCategory] = useState<GovernanceEvidenceCategory>('document');
  const [evTitle, setEvTitle] = useState('');
  const [evSourceSystem, setEvSourceSystem] = useState('M360_DOCS');
  const [evSourceRef, setEvSourceRef] = useState('');
  const [evPeriod, setEvPeriod] = useState('Q1');
  const [evChecksum, setEvChecksum] = useState('a'.repeat(64));

  // Reconcile form
  const [reconPortfolioId, setReconPortfolioId] = useState('');
  const [reconTier, setReconTier] = useState<GovernanceVerificationTier>('internal_review');
  const [reconOverride, setReconOverride] = useState('');
  const [reconExclRef, setReconExclRef] = useState('');
  const [reconNotes, setReconNotes] = useState('');
  const [reconRaiseException, setReconRaiseException] = useState(true);

  // Report Snapshot form
  const [snapCode, setSnapCode] = useState('');
  const [snapType, setSnapType] = useState<GovernanceReportSnapshotType>('evidence_verification_pack');
  const [snapTitle, setSnapTitle] = useState('');
  const [snapPlanVersionId, setSnapPlanVersionId] = useState('');
  const [snapPeriod, setSnapPeriod] = useState('Q1');
  const [snapFyEnd, setSnapFyEnd] = useState('2027');

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const [portRes, verRes, snapRes, resRes, planRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceEvidencePortfoliosDocument,
            variables: { first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceEvidenceVerificationResultsDocument,
            variables: { first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceReportSnapshotsDocument,
            variables: { first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernancePerformanceResultsDocument,
            variables: { first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernancePerformancePlansDocument,
            variables: { first: 20 },
            fetchImpl,
          }),
        ]);

        const portNodes = portRes.evidencePortfolios.edges.map((e) => e.node);
        const verNodes = verRes.evidenceVerificationResults.edges.map((e) => e.node);
        const snapNodes = snapRes.governanceReportSnapshots.edges.map((e) => e.node);
        const resNodes = resRes.performanceResults.edges.map((e) => e.node);
        const planNodes = planRes.performancePlans.edges.map((e) => e.node);

        setPortfolios(portNodes);
        setVerifications(verNodes);
        setSnapshots(snapNodes);
        setResults(resNodes);
        setPlans(planNodes);

        if (!selectedPortfolioId && portNodes[0]) {
          setSelectedPortfolioId(portNodes[0].id);
        }
        if (!reconPortfolioId && portNodes[0]) {
          setReconPortfolioId(portNodes[0].id);
        }
        if (!newPortResultId && resNodes[0]) {
          setNewPortResultId(resNodes[0].id);
        }
        const firstPlanVer = planNodes[0]?.versions[0];
        if (!snapPlanVersionId && firstPlanVer) {
          setSnapPlanVersionId(firstPlanVer.id);
        }
      } catch (err) {
        setError(
          err instanceof GraphqlClientError
            ? err.message
            : 'Unable to load Portfolio of Evidence and Verification data.',
        );
      } finally {
        setLoading(false);
      }
    },
    [
      apiUrl,
      accessToken,
      tenantSlug,
      fetchImpl,
      selectedPortfolioId,
      reconPortfolioId,
      newPortResultId,
      snapPlanVersionId,
    ],
  );

  useEffect(() => {
    void loadData(true);
  }, [loadData]);

  const runMutation = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback(msg);
      await loadData(false);
    } catch (err) {
      setError(err instanceof GraphqlClientError ? err.message : 'Governance evidence action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportSynthetic = () => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ImportSyntheticGovernanceSprint4Document,
        variables: { input: { metroCode: importMetro } },
        fetchImpl,
      });
      const r = res.importSyntheticGovernanceSprint4;
      return `Imported synthetic ${r.metroCode} Sprint 4 PoE baseline: ${String(r.portfoliosImported)} portfolios, ${String(r.itemsImported)} items, ${String(r.verificationsRecorded)} verifications, ${String(r.reportSnapshotsImported)} snapshots.`;
    });
  };

  const handleCreatePortfolio = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!newPortRef.trim() || !newPortResultId || !newPortTitle.trim()) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CreateEvidencePortfolioDocument,
        variables: {
          input: {
            portfolioRef: newPortRef.trim(),
            indicatorResultId: newPortResultId,
            title: newPortTitle.trim(),
            requiredCategories: [newPortCategory],
            minimumItemCount: Number(newPortMinItems) || 1,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setNewPortRef('');
      setNewPortTitle('');
      setSelectedPortfolioId(res.createEvidencePortfolio.id);
      return `Created Portfolio of Evidence '${res.createEvidencePortfolio.portfolioRef}' (${res.createEvidencePortfolio.completenessStatus}).`;
    });
  };

  const handleRegisterEvidence = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!selectedPortfolioId || !evItemRef.trim() || !evTitle.trim() || !evSourceRef.trim()) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: RegisterEvidenceDocument,
        variables: {
          input: {
            portfolioId: selectedPortfolioId,
            itemRef: evItemRef.trim(),
            category: evCategory,
            title: evTitle.trim(),
            sourceSystemCode: evSourceSystem.trim() || 'M360_DOCS',
            sourceRecordRef: evSourceRef.trim(),
            reportingPeriodCode: evPeriod.trim() || 'Q1',
            checksumSha256: evChecksum.trim().toLowerCase(),
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setEvItemRef('');
      setEvTitle('');
      setEvSourceRef('');
      return `Registered evidence item '${res.registerEvidence.itemRef}' v${String(res.registerEvidence.versionNumber)} (status: ${res.registerEvidence.verificationStatus}).`;
    });
  };

  const handleVerifyItem = (itemId: string, decision: 'adequate' | 'inadequate') => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: VerifyEvidenceDocument,
        variables: {
          input: {
            evidenceItemId: itemId,
            verificationStatus: decision,
            verificationComment:
              decision === 'adequate'
                ? 'Independent reviewer verified supporting artifact completeness and period alignment.'
                : 'Independent reviewer classified supporting artifact as inadequate for performance assurance.',
          },
        },
        fetchImpl,
      });
      return `Classified evidence item '${res.verifyEvidence.itemRef}' as ${res.verifyEvidence.verificationStatus}.`;
    });
  };

  const handleReconcile = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!reconPortfolioId || !reconNotes.trim()) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ReconcilePerformanceEvidenceDocument,
        variables: {
          input: {
            portfolioId: reconPortfolioId,
            verificationTier: reconTier,
            reportedValueOverride: reconOverride.trim() || null,
            approvedExclusionRef: reconExclRef.trim() || null,
            reviewerNotes: reconNotes.trim(),
            raiseExceptionIfFindings: reconRaiseException,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      const out = res.reconcilePerformanceEvidence;
      setReconNotes('');
      return `Completed verification ${out.verification.verificationRef}: ${out.verification.verificationStatus} (${String(out.verification.findingsCount)} findings; exception=${out.exceptionOutcome}).`;
    });
  };

  const handleCaptureSnapshot = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!snapCode.trim() || !snapTitle.trim() || !snapPlanVersionId) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CaptureGovernanceReportSnapshotDocument,
        variables: {
          input: {
            snapshotCode: snapCode.trim(),
            snapshotType: snapType,
            title: snapTitle.trim(),
            performancePlanVersionId: snapPlanVersionId,
            reportingPeriodCode: snapPeriod.trim() || 'Q1',
            financialYearEnd: Number(snapFyEnd) || 2027,
            isDemonstrationSnapshot: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      const s = res.captureGovernanceReportSnapshot;
      setSnapCode('');
      setSnapTitle('');
      return `Captured draft snapshot '${s.snapshotCode}' v${String(s.versionNumber)} (SHA-256 ${s.payloadSha256.slice(0, 12)}…).`;
    });
  };

  const handleApproveSnapshot = (snapshotId: string) => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ApproveGovernanceReportSnapshotDocument,
        variables: {
          input: {
            snapshotId,
            approvalNotes: 'Independently approved and locked immutable historical report snapshot.',
          },
        },
        fetchImpl,
      });
      const s = res.approveGovernanceReportSnapshot;
      return `Approved and locked snapshot '${s.snapshotCode}' v${String(s.versionNumber)}.`;
    });
  };

  const filteredPortfolios =
    statusFilter === 'all' ? portfolios : portfolios.filter((p) => p.completenessStatus === statusFilter);
  const selectedPortfolio =
    portfolios.find((p) => p.id === selectedPortfolioId) ?? filteredPortfolios[0] ?? null;

  const completeCount = portfolios.filter((p) => p.completenessStatus === 'complete').length;
  const missingCount = portfolios.filter((p) => p.completenessStatus === 'missing_evidence').length;
  const inadequateCount = portfolios.filter((p) => p.completenessStatus === 'inadequate_evidence').length;
  const exceptionsRaisedCount = verifications.filter((v) => v.exceptionId !== null).length;

  const planVersions = plans.flatMap((plan) =>
    plan.versions.map((v) => ({
      id: v.id,
      label: `${plan.code} v${String(v.versionNumber)} (${v.status})`,
    })),
  );

  return (
    <div className="space-y-4">
      {/* C4 / C10 Non-Punitive & Non-Endorsement Notice */}
      <div
        role="note"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900"
      >
        <div className="flex items-start gap-2">
          <Scale className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
          <div>
            <span className="font-semibold">
              Evidence Completeness &amp; Non-Punitive Verification Safeguard:
            </span>{' '}
            Missing evidence is tracked separately from reviewed inadequate evidence (Phase 5 §13).
            Performance reconciliation findings are strictly <em>indicators for authorised review</em>{' '}
            (AGENTS.md C4) and never constitute official AGSA/National Treasury verification or fraud
            determinations (AGENTS.md C10).
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin ? (
            <>
              <select
                aria-label="Synthetic metro code"
                value={importMetro}
                onChange={(e) => {
                  setImportMetro(e.target.value);
                }}
                className="rounded border border-sky-300 bg-white px-2 py-1 text-xs text-slate-800"
              >
                {METRO_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={handleImportSynthetic}
                className="inline-flex items-center gap-1 rounded bg-sky-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-800 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Load Synthetic PoE
              </button>
            </>
          ) : null}
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => {
              void loadData(false);
            }}
            className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2.5 py-1 text-xs font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Complete Verified Portfolios</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-700">{completeCount}</p>
          <p className="mt-0.5 text-xs text-slate-500">of {portfolios.length} total portfolios</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4">
          <p className="text-xs font-medium text-rose-800">Missing Supporting Evidence</p>
          <p className="mt-1 text-2xl font-semibold text-rose-700">{missingCount}</p>
          <p className="mt-0.5 text-xs text-rose-700">Required artifacts not yet submitted</p>
        </div>
        <div className="rounded-xl border border-orange-200 bg-orange-50/40 p-4">
          <p className="text-xs font-medium text-orange-800">Inadequate Evidence (Reviewed)</p>
          <p className="mt-1 text-2xl font-semibold text-orange-700">{inadequateCount}</p>
          <p className="mt-0.5 text-xs text-orange-700">Submitted but rejected on independent review</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Review Exceptions Linked</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">{exceptionsRaisedCount}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {snapshots.filter((s) => s.approvalStatus === 'approved').length} approved report snapshot(s)
          </p>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {feedback ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {/* VIEW 1: Portfolio of Evidence */}
      {activeView === 'evidence_portfolios' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2">
              <FolderCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900">Portfolios of Evidence</h3>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="poe-status-filter" className="text-slate-600">
                Completeness:
              </label>
              <select
                id="poe-status-filter"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                }}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="all">All ({portfolios.length})</option>
                <option value="complete">Complete ({completeCount})</option>
                <option value="missing_evidence">Missing Evidence ({missingCount})</option>
                <option value="inadequate_evidence">Inadequate Reviewed ({inadequateCount})</option>
                <option value="pending_review">Pending Review</option>
              </select>
            </div>
          </div>

          {loading ? (
            <p className="text-xs text-slate-500">Loading Portfolios of Evidence…</p>
          ) : filteredPortfolios.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
              No Portfolios of Evidence match the current filter.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Portfolio List */}
              <div className="space-y-2 lg:col-span-5">
                {filteredPortfolios.map((p) => {
                  const selected = selectedPortfolio?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedPortfolioId(p.id);
                      }}
                      className={`w-full rounded-xl border p-3.5 text-left transition ${
                        selected
                          ? 'border-emerald-600 bg-emerald-50/40 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-900">{p.portfolioRef}</p>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {p.indicatorCode} · {p.reportingPeriodCode}
                          </p>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${completenessBadgeClass(p.completenessStatus)}`}
                        >
                          {completenessLabel(p.completenessStatus)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-700">{p.title}</p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {p.items.length} item(s) · Required: {p.requiredCategories.join(', ')}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Selected Portfolio Details & Items */}
              <div className="space-y-4 lg:col-span-7">
                {selectedPortfolio ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900">{selectedPortfolio.title}</h4>
                        <p className="mt-0.5 text-xs text-slate-600">
                          {selectedPortfolio.indicatorCode} — {selectedPortfolio.indicatorName} (
                          {selectedPortfolio.responsibleDepartment})
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${completenessBadgeClass(selectedPortfolio.completenessStatus)}`}
                      >
                        {completenessLabel(selectedPortfolio.completenessStatus)}
                      </span>
                    </div>

                    {selectedPortfolio.completenessSummary ? (
                      <p className="mt-2.5 text-xs text-slate-700">{selectedPortfolio.completenessSummary}</p>
                    ) : null}

                    <div className="mt-4 space-y-2.5">
                      <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Evidence Items &amp; Lineage ({selectedPortfolio.items.length})
                      </h5>
                      {selectedPortfolio.items.length === 0 ? (
                        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                          <FileWarning className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            No evidence artifacts registered yet (classified as{' '}
                            <strong>missing_evidence</strong>).
                          </span>
                        </div>
                      ) : (
                        selectedPortfolio.items.map((item) => {
                          const isOwnUpload =
                            item.uploadedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
                          return (
                            <div
                              key={item.id}
                              className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <p className="font-semibold text-slate-900">
                                    {item.itemRef} (v{item.versionNumber}) · {item.title}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-slate-600">
                                    Category: <span className="font-medium">{item.category}</span> · Source:{' '}
                                    {item.sourceSystemCode}/{item.sourceRecordRef} · Period:{' '}
                                    {item.reportingPeriodCode}
                                  </p>
                                  <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                                    SHA-256: {item.checksumSha256.slice(0, 20)}… · Uploaded by{' '}
                                    {item.uploadedBy}
                                    {item.document ? ` · S3 Doc: ${item.document.filename}` : ''}
                                  </p>
                                </div>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                    item.verificationStatus === 'adequate'
                                      ? 'border-emerald-200 bg-emerald-100 text-emerald-800'
                                      : item.verificationStatus === 'inadequate'
                                        ? 'border-orange-200 bg-orange-100 text-orange-800'
                                        : 'border-slate-200 bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {item.verificationStatus}
                                </span>
                              </div>
                              {item.verificationComment ? (
                                <p className="mt-1.5 text-[11px] text-slate-700">
                                  Review note ({item.verifiedBy ?? 'reviewer'}): {item.verificationComment}
                                </p>
                              ) : null}
                              {item.references.length > 0 ? (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {item.references.map((ref) => (
                                    <span
                                      key={ref.id}
                                      className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-600"
                                    >
                                      {ref.targetEntityType}: {ref.sourceSystemCode}/{ref.sourceRecordRef} (
                                      {ref.reportingPeriodCode})
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                              {canVerify && item.verificationStatus !== 'superseded' ? (
                                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busy || isOwnUpload}
                                    title={
                                      isOwnUpload
                                        ? 'Maker-checker SoD: cannot self-verify your own upload'
                                        : 'Mark evidence item adequate'
                                    }
                                    onClick={() => {
                                      handleVerifyItem(item.id, 'adequate');
                                    }}
                                    className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-40"
                                  >
                                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                    Verify Adequate
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy || isOwnUpload}
                                    title={
                                      isOwnUpload
                                        ? 'Maker-checker SoD: cannot self-verify your own upload'
                                        : 'Classify evidence item as inadequate'
                                    }
                                    onClick={() => {
                                      handleVerifyItem(item.id, 'inadequate');
                                    }}
                                    className="inline-flex items-center gap-1 rounded bg-orange-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-orange-700 disabled:opacity-40"
                                  >
                                    <XCircle className="h-3 w-3" aria-hidden="true" />
                                    Mark Inadequate
                                  </button>
                                  {isOwnUpload ? (
                                    <span className="text-[11px] text-amber-700">
                                      SoD guard: independent reviewer required
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Register New Evidence Item Form */}
                    {canDraft ? (
                      <form
                        onSubmit={handleRegisterEvidence}
                        className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                      >
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          Register Evidence Item into {selectedPortfolio.portfolioRef}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            required
                            placeholder="Item ref (e.g. EV-NMA-Q1-03)"
                            value={evItemRef}
                            onChange={(e) => {
                              setEvItemRef(e.target.value);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                          <select
                            aria-label="Evidence category"
                            value={evCategory}
                            onChange={(e) => {
                              setEvCategory(e.target.value as GovernanceEvidenceCategory);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          >
                            {EVIDENCE_CATEGORY_OPTIONS.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <input
                            required
                            placeholder="Artifact title"
                            value={evTitle}
                            onChange={(e) => {
                              setEvTitle(e.target.value);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2"
                          />
                          <input
                            required
                            placeholder="Source system (e.g. M360_DOCS)"
                            value={evSourceSystem}
                            onChange={(e) => {
                              setEvSourceSystem(e.target.value);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                          <input
                            required
                            placeholder="Source record ref"
                            value={evSourceRef}
                            onChange={(e) => {
                              setEvSourceRef(e.target.value);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                          <input
                            required
                            placeholder="Reporting period (e.g. Q1)"
                            value={evPeriod}
                            onChange={(e) => {
                              setEvPeriod(e.target.value);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                          <input
                            required
                            placeholder="64-hex SHA-256 checksum"
                            value={evChecksum}
                            onChange={(e) => {
                              setEvChecksum(e.target.value);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="mt-2.5 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Register Evidence Artifact
                        </button>
                      </form>
                    ) : null}
                  </div>
                ) : null}

                {/* Create New Portfolio Form */}
                {canDraft ? (
                  <form
                    onSubmit={handleCreatePortfolio}
                    className="rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <h4 className="mb-2 text-xs font-semibold text-slate-900">
                      Create Portfolio of Evidence
                    </h4>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        required
                        placeholder="Portfolio ref (e.g. POE-NMA-NEW-Q1)"
                        value={newPortRef}
                        onChange={(e) => {
                          setNewPortRef(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <select
                        aria-label="Indicator result for portfolio"
                        value={newPortResultId}
                        onChange={(e) => {
                          setNewPortResultId(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        {results.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.indicatorCode} ({r.reportingPeriodCode})
                          </option>
                        ))}
                      </select>
                      <input
                        required
                        placeholder="Portfolio title"
                        value={newPortTitle}
                        onChange={(e) => {
                          setNewPortTitle(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                      />
                      <select
                        aria-label="Primary required evidence category"
                        value={newPortCategory}
                        onChange={(e) => {
                          setNewPortCategory(e.target.value as GovernanceEvidenceCategory);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        {EVIDENCE_CATEGORY_OPTIONS.map((c) => (
                          <option key={c.value} value={c.value}>
                            Required: {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={newPortMinItems}
                        onChange={(e) => {
                          setNewPortMinItems(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !newPortResultId}
                      className="mt-2.5 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      Create Portfolio
                    </button>
                  </form>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* VIEW 2: Evidence Verification & Reconciliation */}
      {activeView === 'evidence_verification' ? (
        <div className="space-y-4">
          {canVerify ? (
            <form onSubmit={handleReconcile} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Run Performance &amp; Evidence Reconciliation
                </h3>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <select
                  aria-label="Portfolio to reconcile"
                  value={reconPortfolioId}
                  onChange={(e) => {
                    setReconPortfolioId(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                >
                  {portfolios.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.portfolioRef} ({p.indicatorCode})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Verification tier"
                  value={reconTier}
                  onChange={(e) => {
                    setReconTier(e.target.value as GovernanceVerificationTier);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                >
                  {VERIFICATION_TIER_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="Reported value override (optional)"
                  value={reconOverride}
                  onChange={(e) => {
                    setReconOverride(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
                <input
                  placeholder="Approved exclusion ref (optional)"
                  value={reconExclRef}
                  onChange={(e) => {
                    setReconExclRef(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Independent reviewer notes (min 5 chars)"
                  value={reconNotes}
                  onChange={(e) => {
                    setReconNotes(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2 lg:col-span-3"
                />
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={reconRaiseException}
                    onChange={(e) => {
                      setReconRaiseException(e.target.checked);
                    }}
                  />
                  Raise review exception if findings
                </label>
              </div>
              <button
                type="submit"
                disabled={busy || !reconPortfolioId}
                className="mt-3 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Execute Verification &amp; Reconcile
              </button>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">
              Performance Verification &amp; Reconciliation Ledger ({verifications.length})
            </h3>
            {verifications.length === 0 ? (
              <p className="text-xs text-slate-500">No verification runs recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {verifications.map((v) => (
                  <div key={v.id} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {v.verificationRef} · {v.indicatorCode} ({v.reportingPeriodCode})
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          Portfolio: {v.portfolioRef} · Tier:{' '}
                          <span className="font-medium">{v.verificationTier}</span> · Verified by{' '}
                          {v.verifiedBy}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${completenessBadgeClass(v.completenessStatus)}`}
                        >
                          {completenessLabel(v.completenessStatus)}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${verificationBadgeClass(v.verificationStatus)}`}
                        >
                          {v.verificationStatus}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 grid gap-2 sm:grid-cols-3">
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <span className="text-[10px] text-slate-500">Reported Value</span>
                        <p className="font-mono font-semibold text-slate-900">{v.reportedValue ?? 'null'}</p>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <span className="text-[10px] text-slate-500">Calculated Value</span>
                        <p className="font-mono font-semibold text-slate-900">
                          {v.calculatedValue ?? 'null'}
                        </p>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <span className="text-[10px] text-slate-500">Variance</span>
                        <p className="font-mono font-semibold text-slate-900">{v.varianceValue ?? '—'}</p>
                      </div>
                    </div>

                    {v.exception ? (
                      <div className="mt-2 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                        <span>
                          Linked Phase 3 Review Exception:{' '}
                          <strong className="font-mono">{v.exception.exceptionRef}</strong> (status:{' '}
                          {v.exception.status}, severity: {v.exception.severity}, recurrences:{' '}
                          {v.exception.recurrenceCount})
                        </span>
                      </div>
                    ) : null}

                    {v.findings.length > 0 ? (
                      <ul className="mt-2 space-y-1">
                        {v.findings.map((f, idx) => (
                          <li
                            key={`${v.id}-${f.code}-${String(idx)}`}
                            className="flex items-start gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]"
                          >
                            <AlertTriangle
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                              aria-hidden="true"
                            />
                            <div>
                              <span className="font-mono font-semibold text-slate-900">{f.code}</span>{' '}
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                indicator for review
                              </span>
                              : {f.detail}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <p className="mt-2 font-mono text-[10px] text-slate-500">
                      Verification SHA-256: {v.verificationSha256.slice(0, 24)}…
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* VIEW 3: Immutable Historical Report Snapshots */}
      {activeView === 'report_snapshots' ? (
        <div className="space-y-4">
          {canDraft ? (
            <form
              onSubmit={handleCaptureSnapshot}
              className="rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="mb-3 flex items-center gap-2">
                <Archive className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Capture Immutable Historical Report Snapshot
                </h3>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <input
                  required
                  placeholder="Snapshot code (e.g. SNAP-NMA-Q1-2027)"
                  value={snapCode}
                  onChange={(e) => {
                    setSnapCode(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
                <select
                  aria-label="Snapshot report type"
                  value={snapType}
                  onChange={(e) => {
                    setSnapType(e.target.value as GovernanceReportSnapshotType);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                >
                  {SNAPSHOT_TYPE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="SDBIP plan version for snapshot"
                  value={snapPlanVersionId}
                  onChange={(e) => {
                    setSnapPlanVersionId(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                >
                  {planVersions.map((pv) => (
                    <option key={pv.id} value={pv.id}>
                      {pv.label}
                    </option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Snapshot title"
                  value={snapTitle}
                  onChange={(e) => {
                    setSnapTitle(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                />
                <div className="flex gap-2">
                  <input
                    required
                    placeholder="Period (Q1)"
                    value={snapPeriod}
                    onChange={(e) => {
                      setSnapPeriod(e.target.value);
                    }}
                    className="w-1/2 rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    type="number"
                    min={2000}
                    max={2100}
                    value={snapFyEnd}
                    onChange={(e) => {
                      setSnapFyEnd(e.target.value);
                    }}
                    className="w-1/2 rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || !snapPlanVersionId}
                className="mt-3 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Capture Draft Snapshot
              </button>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">
              Historical Governance Report Snapshots ({snapshots.length})
            </h3>
            {snapshots.length === 0 ? (
              <p className="text-xs text-slate-500">No historical report snapshots captured yet.</p>
            ) : (
              <div className="space-y-3">
                {snapshots.map((snap) => {
                  const isOwnSnapshot =
                    snap.generatedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
                  return (
                    <div
                      key={snap.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {snap.snapshotCode} (v{snap.versionNumber}) · {snap.title}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            {snap.planCode} v{snap.planVersionNumber} · Period: {snap.reportingPeriodCode} ·
                            FY{snap.financialYearEnd - 1}/{String(snap.financialYearEnd).slice(-2)} · Type:{' '}
                            {snap.snapshotType}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                            SHA-256: {snap.payloadSha256} · Generated by {snap.generatedBy}
                            {snap.approvedBy ? ` · Approved by ${snap.approvedBy}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                              snap.approvalStatus === 'approved'
                                ? 'border-emerald-200 bg-emerald-100 text-emerald-800'
                                : snap.approvalStatus === 'superseded'
                                  ? 'border-slate-300 bg-slate-200 text-slate-700'
                                  : 'border-sky-200 bg-sky-100 text-sky-800'
                            }`}
                          >
                            {snap.approvalStatus === 'approved' ? (
                              <Lock className="h-3 w-3" aria-hidden="true" />
                            ) : null}
                            {snap.approvalStatus}
                          </span>
                          {canApprove && snap.approvalStatus === 'draft' ? (
                            <button
                              type="button"
                              disabled={busy || isOwnSnapshot}
                              title={
                                isOwnSnapshot
                                  ? 'Maker-checker SoD: cannot self-approve a snapshot you generated'
                                  : 'Approve and lock immutable report snapshot'
                              }
                              onClick={() => {
                                handleApproveSnapshot(snap.id);
                              }}
                              className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-40"
                            >
                              Approve &amp; Lock
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
