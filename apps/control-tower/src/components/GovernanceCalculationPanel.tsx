'use client';

import {
  AlertTriangle,
  BarChart3,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  History,
  Landmark,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  GovernanceApprovePerformanceResultDocument,
  GovernanceBudgetPerformanceDocument,
  GovernanceCalculateIndicatorDocument,
  GovernanceCalculationExecutionsDocument,
  GovernanceCalculationMethodologiesDocument,
  GovernanceImportSyntheticSprint3Document,
  GovernanceIndicatorDefinitionsDocument,
  GovernancePerformancePlansDocument,
  GovernancePerformanceResultsDocument,
  GovernancePerformanceScorecardDocument,
  GovernancePerformanceScorecardsDocument,
  GovernancePerformanceSubmissionsDocument,
  GovernanceRegisterCalculationMethodologyDocument,
  GovernanceRestatePerformanceResultDocument,
  GovernanceReviewPerformanceResultDocument,
  GovernanceSubmitPerformanceResultDocument,
  GovernanceTriggerCalculationJobDocument,
  type CalculationFormulaKind,
  type CalculationSourceKind,
  type GovernanceBudgetPerformanceQuery,
  type GovernanceCalculationExecutionsQuery,
  type GovernanceCalculationMethodologiesQuery,
  type GovernanceIndicatorDefinitionsQuery,
  type GovernancePerformancePlansQuery,
  type GovernancePerformanceResultsQuery,
  type GovernancePerformanceScorecardQuery,
  type GovernancePerformanceScorecardsQuery,
  type GovernancePerformanceSubmissionsQuery,
  type PerformanceReviewDecision,
  type PerformanceSubmissionStatus,
} from '@/lib/queries';

export type CalculationSubView = 'calculations' | 'submissions' | 'scorecard_eval' | 'budget_perf';

export interface GovernanceCalculationPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles?: readonly string[];
  activeView: CalculationSubView;
  fetchImpl?: typeof fetch;
}

type MethodologyNode =
  GovernanceCalculationMethodologiesQuery['calculationMethodologies']['edges'][number]['node'];
type ExecutionNode = GovernanceCalculationExecutionsQuery['calculationExecutions']['edges'][number]['node'];
type ResultNode = GovernancePerformanceResultsQuery['performanceResults']['edges'][number]['node'];
type SubmissionNode =
  GovernancePerformanceSubmissionsQuery['performanceSubmissions']['edges'][number]['node'];
type ScorecardReport = GovernancePerformanceScorecardQuery['performanceScorecard'];
type BudgetReport = GovernanceBudgetPerformanceQuery['budgetPerformance'];
type PlanNode = GovernancePerformancePlansQuery['performancePlans']['edges'][number]['node'];
type IndicatorNode = GovernanceIndicatorDefinitionsQuery['indicatorDefinitions']['edges'][number]['node'];
type ScorecardOption = GovernancePerformanceScorecardsQuery['performanceScorecards'][number];

const METRO_OPTIONS = ['NMA', 'JHB', 'CPT', 'EKU', 'ETH', 'TSH', 'BUF', 'MAN'] as const;
const PERIOD_OPTIONS = ['FY2026/27', 'Q1', 'Q2', 'Q3', 'Q4'] as const;

const FORMULA_KINDS: readonly CalculationFormulaKind[] = [
  'percentage',
  'ratio',
  'direct_count',
  'financial_sum',
  'average_duration',
  'cumulative_sum',
  'milestone_binary',
  'qualitative_manual',
];

const SOURCE_KINDS: readonly CalculationSourceKind[] = [
  'm360_service',
  'm360_revenue',
  'm360_connect',
  'm360_research',
  'authorised_import',
  'manual_submission',
];

const OPERATIONAL_METRIC_KEYS = [
  'service_sla_compliance_pct',
  'service_mean_restoration_hours',
  'service_closed_request_count',
  'revenue_billing_completeness_pct',
  'revenue_verified_recovery_zar',
  'connect_reconciliation_ratio',
  'connect_dq_completeness_pct',
  'research_capex_execution_pct',
  'research_opex_execution_pct',
  'custom_supplied_inputs',
] as const;

function formatZar(value: string | null | undefined): string {
  if (!value) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return `R ${value}`;
  return `R ${num.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function outcomeBadgeClass(outcome: string): string {
  switch (outcome) {
    case 'achieved':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'not_achieved':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'pending_verification':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'not_applicable':
      return 'bg-slate-200 text-slate-700 border-slate-300';
    case 'insufficient_data':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function submissionBadgeClass(status: string): string {
  switch (status) {
    case 'locked':
    case 'approved':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'restated':
      return 'bg-purple-100 text-purple-800 border-purple-200';
    case 'evidence_review':
    case 'departmental_review':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'submitted':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'returned_for_correction':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function GovernanceCalculationPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles = [],
  activeView,
  fetchImpl,
}: GovernanceCalculationPanelProps) {
  const permSet = new Set(permissions);
  const roleSet = new Set(roles);
  const canManage = permSet.has('governance:manage') || roleSet.has('tenant_admin');
  const canDraft = canManage || roleSet.has('analyst');
  const canApprove = permSet.has('governance:approve') || roleSet.has('tenant_admin');

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [methodologies, setMethodologies] = useState<MethodologyNode[]>([]);
  const [executions, setExecutions] = useState<ExecutionNode[]>([]);
  const [results, setResults] = useState<ResultNode[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionNode[]>([]);
  const [plans, setPlans] = useState<PlanNode[]>([]);
  const [indicators, setIndicators] = useState<IndicatorNode[]>([]);
  const [scorecardOptions, setScorecardOptions] = useState<ScorecardOption[]>([]);
  const [scorecardReport, setScorecardReport] = useState<ScorecardReport | null>(null);
  const [budgetReport, setBudgetReport] = useState<BudgetReport | null>(null);

  const [metroCode, setMetroCode] = useState<string>('NMA');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [selectedScorecardId, setSelectedScorecardId] = useState<string>('');
  const [selectedScorecardPeriod, setSelectedScorecardPeriod] = useState<string>('FY2026/27');
  const [budgetFyEnd, setBudgetFyEnd] = useState<number>(2027);

  // Register methodology form state
  const [methIndVerId, setMethIndVerId] = useState('');
  const [methCode, setMethCode] = useState('');
  const [methName, setMethName] = useState('');
  const [methFormulaKind, setMethFormulaKind] = useState<CalculationFormulaKind>('percentage');
  const [methSourceKind, setMethSourceKind] = useState<CalculationSourceKind>('m360_service');
  const [methMetricKey, setMethMetricKey] = useState<string>('service_sla_compliance_pct');

  // Run calculation form state
  const [calcPlanVerId, setCalcPlanVerId] = useState('');
  const [calcIndVerId, setCalcIndVerId] = useState('');
  const [calcPeriodCode, setCalcPeriodCode] = useState('Q2');
  const [calcPeriodStart, setCalcPeriodStart] = useState('2026-10-01');
  const [calcPeriodEnd, setCalcPeriodEnd] = useState('2026-12-31');
  const [calcNumerator, setCalcNumerator] = useState('');
  const [calcDenominator, setCalcDenominator] = useState('');

  // Submission review & restatement inline state
  const [activeActionSubId, setActiveActionSubId] = useState<string | null>(null);
  const [activeActionKind, setActiveActionKind] = useState<'review' | 'approve' | 'restate' | null>(null);
  const [reviewStage, setReviewStage] = useState<'departmental_review' | 'evidence_review'>(
    'departmental_review',
  );
  const [reviewDecision, setReviewDecision] = useState<PerformanceReviewDecision>('approved_for_next_stage');
  const [actionComment, setActionComment] = useState('');
  const [restateValue, setRestateValue] = useState('');
  const [restateEvidenceRef, setRestateEvidenceRef] = useState('');
  const [restateRequester, setRestateRequester] = useState('pms-officer-requester');

  const loadWorkspace = useCallback(
    async (preserveFeedback: boolean) => {
      setLoading(true);
      setError(null);
      if (!preserveFeedback) setFeedback(null);

      try {
        const [methRes, execRes, resRes, subRes, plansRes, indRes, scOptsRes, budRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceCalculationMethodologiesDocument,
            variables: { first: 50, activeOnly: false },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceCalculationExecutionsDocument,
            variables: { first: 30 },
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
            document: GovernancePerformanceSubmissionsDocument,
            variables: {
              first: 50,
              status: statusFilter ? (statusFilter as PerformanceSubmissionStatus) : null,
            },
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
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceIndicatorDefinitionsDocument,
            variables: { first: 50 },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernancePerformanceScorecardsDocument,
            variables: {},
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceBudgetPerformanceDocument,
            variables: { financialYearEnd: budgetFyEnd },
            fetchImpl,
          }),
        ]);

        setMethodologies(methRes.calculationMethodologies.edges.map((e) => e.node));
        setExecutions(execRes.calculationExecutions.edges.map((e) => e.node));
        setResults(resRes.performanceResults.edges.map((e) => e.node));
        setSubmissions(subRes.performanceSubmissions.edges.map((e) => e.node));

        const planList = plansRes.performancePlans.edges.map((e) => e.node);
        setPlans(planList);
        const indList = indRes.indicatorDefinitions.edges.map((e) => e.node);
        setIndicators(indList);
        const scList = scOptsRes.performanceScorecards;
        setScorecardOptions(scList);
        setBudgetReport(budRes.budgetPerformance);

        const firstPlanVerId = planList[0]?.versions[0]?.id ?? '';
        const firstIndVerId = indList[0]?.versions[0]?.id ?? '';
        if (firstPlanVerId) setCalcPlanVerId((prev) => prev || firstPlanVerId);
        if (firstIndVerId) {
          setCalcIndVerId((prev) => prev || firstIndVerId);
          setMethIndVerId((prev) => prev || firstIndVerId);
        }

        const effectiveScId = selectedScorecardId || (scList[0]?.id ?? '');
        if (effectiveScId) {
          setSelectedScorecardId(effectiveScId);
          const evalRes = await graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernancePerformanceScorecardDocument,
            variables: {
              scorecardId: effectiveScId,
              reportingPeriodCode: selectedScorecardPeriod,
            },
            fetchImpl,
          });
          setScorecardReport(evalRes.performanceScorecard);
        } else {
          setScorecardReport(null);
        }
      } catch (err) {
        setError(
          err instanceof GraphqlClientError
            ? err.message
            : 'Unable to load M360 Governance Sprint 3 performance calculation workspace.',
        );
      } finally {
        setLoading(false);
      }
    },
    [
      apiUrl,
      accessToken,
      tenantSlug,
      statusFilter,
      budgetFyEnd,
      selectedScorecardId,
      selectedScorecardPeriod,
      fetchImpl,
    ],
  );

  useEffect(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  const runMutation = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback(msg);
      await loadWorkspace(true);
    } catch (err) {
      setError(err instanceof GraphqlClientError ? err.message : 'Operation failed.');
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
        document: GovernanceImportSyntheticSprint3Document,
        variables: { input: { metroCode } },
        fetchImpl,
      });
      const s = res.importSyntheticGovernanceSprint3;
      return `Imported Sprint 3 synthetic dataset for ${s.metroCode}: ${String(s.methodologiesImported)} methodologies, ${String(s.resultsImported)} results, ${String(s.submissionsImported)} submissions, ${String(s.adjustmentsImported)} restatements (${String(s.skippedExisting)} existing skipped).`;
    });
  };

  const handleRegisterMethodology = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!methIndVerId || !methCode.trim() || !methName.trim()) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: GovernanceRegisterCalculationMethodologyDocument,
        variables: {
          input: {
            indicatorVersionId: methIndVerId,
            code: methCode.trim(),
            name: methName.trim(),
            formulaKind: methFormulaKind,
            sourceKind: methSourceKind,
            config: {
              metricKey: methMetricKey,
              excludeGracePeriodRecords: true,
              verifiedRecordsOnly: true,
              scaleDigits: methFormulaKind === 'financial_sum' ? 2 : 4,
            },
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setMethCode('');
      setMethName('');
      return `Registered declarative methodology '${res.registerCalculationMethodology.code}' (SHA-256: ${res.registerCalculationMethodology.methodologySha256.slice(0, 12)}...).`;
    });
  };

  const handleCalculateIndicator = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!calcPlanVerId || !calcIndVerId || !calcPeriodCode.trim()) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: GovernanceCalculateIndicatorDocument,
        variables: {
          input: {
            performancePlanVersionId: calcPlanVerId,
            indicatorVersionId: calcIndVerId,
            reportingPeriodCode: calcPeriodCode.trim(),
            periodStart: calcPeriodStart,
            periodEnd: calcPeriodEnd,
            suppliedNumerator: calcNumerator.trim() || null,
            suppliedDenominator: calcDenominator.trim() || null,
            isDemonstrationResult: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      const ex = res.calculateIndicator.execution;
      return `Executed calculation '${ex.executionRef}': value=${ex.computedValue ?? 'null'}, outcome=${ex.outcome} (zeroDenom=${String(ex.isZeroDenominator)}).`;
    });
  };

  const handleTriggerAsyncJob = () => {
    if (!calcPlanVerId || !calcIndVerId || !calcPeriodCode.trim()) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: GovernanceTriggerCalculationJobDocument,
        variables: {
          input: {
            performancePlanVersionId: calcPlanVerId,
            indicatorVersionId: calcIndVerId,
            reportingPeriodCode: calcPeriodCode.trim(),
            periodStart: calcPeriodStart,
            periodEnd: calcPeriodEnd,
            isDemonstrationResult: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      return `Queued asynchronous BullMQ calculation job via transactional outbox (${res.triggerGovernanceCalculationJob.outboxEventId}).`;
    });
  };

  const handleSubmitResult = (indicatorResultId: string, indicatorCode: string) => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: GovernanceSubmitPerformanceResultDocument,
        variables: {
          input: {
            indicatorResultId,
            narrativeSummary: `Submitted ${indicatorCode} period performance result for departmental and evidence review.`,
            isDemonstrationResult: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      return `Submitted '${res.submitPerformanceResult.submissionRef}' for review.`;
    });
  };

  const handleSubmitInlineAction = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!activeActionSubId || !activeActionKind) return;
    const subId = activeActionSubId;
    const kind = activeActionKind;

    void runMutation(async () => {
      if (kind === 'review') {
        const res = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: GovernanceReviewPerformanceResultDocument,
          variables: {
            input: {
              submissionId: subId,
              reviewStage,
              decision: reviewDecision,
              reviewComment: actionComment.trim() || 'Reviewed in Control Tower.',
            },
          },
          fetchImpl,
        });
        setActiveActionSubId(null);
        setActiveActionKind(null);
        setActionComment('');
        return `Recorded ${reviewStage} (${reviewDecision}) on '${res.reviewPerformanceResult.submissionRef}' -> ${res.reviewPerformanceResult.status}.`;
      }
      if (kind === 'approve') {
        const res = await graphqlRequest({
          apiUrl,
          accessToken,
          tenantSlug,
          document: GovernanceApprovePerformanceResultDocument,
          variables: {
            input: {
              submissionId: subId,
              approvalComment: actionComment.trim() || 'Independently approved and locked.',
              lockImmediately: true,
            },
          },
          fetchImpl,
        });
        setActiveActionSubId(null);
        setActiveActionKind(null);
        setActionComment('');
        return `Independently approved & locked '${res.approvePerformanceResult.submissionRef}'.`;
      }
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: GovernanceRestatePerformanceResultDocument,
        variables: {
          input: {
            submissionId: subId,
            revisedValue: restateValue.trim() || null,
            restatementReason: actionComment.trim() || 'Authorised post-approval audit restatement.',
            supportingEvidenceRef: restateEvidenceRef.trim() || 'IA-MEMO-DEMO',
            requestedBy: restateRequester.trim() || 'pms-officer-requester',
          },
        },
        fetchImpl,
      });
      setActiveActionSubId(null);
      setActiveActionKind(null);
      setActionComment('');
      setRestateValue('');
      setRestateEvidenceRef('');
      return `Authorised restatement '${res.restatePerformanceResult.adjustment.adjustmentRef}' recorded (original=${res.restatePerformanceResult.adjustment.originalValue ?? 'null'} preserved -> revised=${res.restatePerformanceResult.adjustment.revisedValue ?? 'null'}).`;
    });
  };

  const zeroDenomCount = results.filter((r) => r.isZeroDenominator).length;
  const insufficientCount = results.filter((r) => r.effectiveOutcome === 'insufficient_data').length;
  const lockedCount = results.filter((r) => r.isLocked).length;
  const restatedCount = results.filter((r) => r.isRestated).length;

  const planVersions = plans.flatMap((p) =>
    p.versions.map((v) => ({ id: v.id, label: `${p.code} v${String(v.versionNumber)} (${v.status})` })),
  );
  const indicatorVersions = indicators.flatMap((ind) =>
    ind.versions.map((v) => ({ id: v.id, label: `${ind.code} v${String(v.versionNumber)} — ${ind.name}` })),
  );

  return (
    <div className="space-y-4">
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

      {/* Top Strip: Summary KPIs & Synthetic Sprint 3 Seed Control */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <Calculator className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span className="font-semibold text-slate-900">Declarative Methodologies:</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{methodologies.length}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-900">Results:</span>{' '}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{results.length}</span>
          </div>
          <div>
            <span className="font-semibold text-slate-900">Locked / Restated:</span>{' '}
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-emerald-800">
              {lockedCount} / {restatedCount}
            </span>
          </div>
          <div>
            <span className="font-semibold text-slate-900">Zero-Denom / Insufficient:</span>{' '}
            <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-amber-800">
              {zeroDenomCount} / {insufficientCount}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canManage ? (
            <>
              <select
                aria-label="Synthetic metro for Sprint 3 import"
                value={metroCode}
                onChange={(e) => {
                  setMetroCode(e.target.value);
                }}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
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
                className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Seed Sprint 3 Demo
              </button>
            </>
          ) : null}
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => {
              void loadWorkspace(false);
            }}
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* VIEW 1: PERFORMANCE CALCULATIONS & DECLARATIVE METHODOLOGIES */}
      {activeView === 'calculations' ? (
        <div className="space-y-4">
          {canDraft ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleCalculateIndicator}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Play className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Run Declarative Indicator Calculation
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Uses exact decimal.js arithmetic; zero denominators return <code>not_applicable</code> and
                  missing data returns <code>insufficient_data</code> (never coerced to 0).
                </p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <select
                    aria-label="SDBIP Plan Version"
                    value={calcPlanVerId}
                    onChange={(e) => {
                      setCalcPlanVerId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select SDBIP Plan Version</option>
                    {planVersions.map((pv) => (
                      <option key={pv.id} value={pv.id}>
                        {pv.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Indicator Version"
                    value={calcIndVerId}
                    onChange={(e) => {
                      setCalcIndVerId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select Indicator Version</option>
                    {indicatorVersions.map((iv) => (
                      <option key={iv.id} value={iv.id}>
                        {iv.label}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Reporting Period Code"
                    placeholder="Period Code (e.g. Q2)"
                    value={calcPeriodCode}
                    onChange={(e) => {
                      setCalcPeriodCode(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      aria-label="Period Start"
                      type="date"
                      value={calcPeriodStart}
                      onChange={(e) => {
                        setCalcPeriodStart(e.target.value);
                      }}
                      className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                    />
                    <input
                      aria-label="Period End"
                      type="date"
                      value={calcPeriodEnd}
                      onChange={(e) => {
                        setCalcPeriodEnd(e.target.value);
                      }}
                      className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </div>
                  <input
                    aria-label="Supplied Numerator (optional)"
                    placeholder="Numerator (blank = live operational query)"
                    value={calcNumerator}
                    onChange={(e) => {
                      setCalcNumerator(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    aria-label="Supplied Denominator (optional)"
                    placeholder="Denominator (0 -> not_applicable)"
                    value={calcDenominator}
                    onChange={(e) => {
                      setCalcDenominator(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Calculate Now
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleTriggerAsyncJob}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Queue Async BullMQ Job
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleRegisterMethodology}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Register Declarative Calculation Methodology
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Closed-grammar JSON configuration only — zero executable JavaScript or raw SQL (Phase 5
                  §11).
                </p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <select
                    aria-label="Methodology Indicator Version"
                    value={methIndVerId}
                    onChange={(e) => {
                      setMethIndVerId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                  >
                    <option value="">Select Indicator Version</option>
                    {indicatorVersions.map((iv) => (
                      <option key={iv.id} value={iv.id}>
                        {iv.label}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Methodology Code"
                    placeholder="Code (e.g. METH-WTR-V2)"
                    value={methCode}
                    onChange={(e) => {
                      setMethCode(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    aria-label="Methodology Name"
                    placeholder="Methodology Name"
                    value={methName}
                    onChange={(e) => {
                      setMethName(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <select
                    aria-label="Formula Kind"
                    value={methFormulaKind}
                    onChange={(e) => {
                      setMethFormulaKind(e.target.value as CalculationFormulaKind);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    {FORMULA_KINDS.map((fk) => (
                      <option key={fk} value={fk}>
                        {fk}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Source Kind"
                    value={methSourceKind}
                    onChange={(e) => {
                      setMethSourceKind(e.target.value as CalculationSourceKind);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    {SOURCE_KINDS.map((sk) => (
                      <option key={sk} value={sk}>
                        {sk}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Operational Metric Selector"
                    value={methMetricKey}
                    onChange={(e) => {
                      setMethMetricKey(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                  >
                    {OPERATIONAL_METRIC_KEYS.map((mk) => (
                      <option key={mk} value={mk}>
                        {mk}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-3 rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Declarative Methodology
                </button>
              </form>
            </div>
          ) : null}

          {/* Period Indicator Results Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Calculated &amp; Reported Indicator Results ({results.length})
            </h3>
            {results.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No indicator results recorded yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Indicator</th>
                      <th className="py-2 pr-3">Period</th>
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 pr-3">Target</th>
                      <th className="py-2 pr-3">Original Value</th>
                      <th className="py-2 pr-3">Effective Value</th>
                      <th className="py-2 pr-3">Outcome</th>
                      <th className="py-2 pr-3">State</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((r) => (
                      <tr key={r.id} className="border-b border-slate-100">
                        <td className="py-2 pr-3">
                          <div className="font-mono font-semibold text-slate-900">{r.indicatorCode}</div>
                          <div className="max-w-[240px] truncate text-slate-500">{r.indicatorName}</div>
                        </td>
                        <td className="py-2 pr-3 font-mono">{r.reportingPeriodCode}</td>
                        <td className="py-2 pr-3">{r.sourceMode}</td>
                        <td className="py-2 pr-3 font-mono">
                          {r.thresholdMin && r.thresholdMax
                            ? `[${r.thresholdMin}, ${r.thresholdMax}]`
                            : (r.targetValue ?? '—')}
                        </td>
                        <td className="py-2 pr-3 font-mono">
                          {r.resultValue ?? (r.isZeroDenominator ? 'N/A (0 denom)' : '—')}
                        </td>
                        <td className="py-2 pr-3 font-mono font-semibold">
                          {r.effectiveValue ?? '—'}
                          {r.isRestated ? (
                            <span className="ml-1 rounded bg-purple-100 px-1 py-0.5 text-[10px] text-purple-800">
                              restated
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${outcomeBadgeClass(r.effectiveOutcome)}`}
                          >
                            {r.effectiveOutcome}
                          </span>
                        </td>
                        <td className="py-2 pr-3">
                          {r.isLocked ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              locked
                            </span>
                          ) : (
                            <span className="text-slate-500">{r.submission?.status ?? 'unlocked'}</span>
                          )}
                        </td>
                        <td className="py-2">
                          {canDraft &&
                          !r.isLocked &&
                          (!r.submission ||
                            r.submission.status === 'calculated' ||
                            r.submission.status === 'returned_for_correction') ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                handleSubmitResult(r.id, r.indicatorCode);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                            >
                              <Send className="h-3 w-3" aria-hidden="true" />
                              Submit
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Immutable Execution Ledger & Registered Methodologies */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h3 className="text-sm font-semibold text-slate-900">
                Declarative Methodologies ({methodologies.length})
              </h3>
              <div className="mt-2 space-y-2">
                {methodologies.map((m) => (
                  <div key={m.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-900">{m.code}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[11px] text-slate-600">
                        {m.formulaKind} · {m.sourceKind}
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-700">{m.name}</div>
                    <div className="mt-1 font-mono text-[10px] text-slate-500">
                      metric={m.config.metricKey} · sha256={m.methodologySha256.slice(0, 16)}…
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <History className="h-4 w-4 text-slate-600" aria-hidden="true" />
                Immutable Calculation Execution Ledger ({executions.length})
              </h3>
              <div className="mt-2 space-y-2">
                {executions.slice(0, 10).map((ex) => (
                  <div key={ex.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-900">{ex.executionRef}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${outcomeBadgeClass(ex.outcome)}`}
                      >
                        {ex.outcome}
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-600">
                      {ex.indicatorCode} ({ex.reportingPeriodCode}) · value={ex.computedValue ?? 'null'} ·{' '}
                      {ex.durationMs}ms
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                      sha256={ex.reproducibilitySha256.slice(0, 20)}…
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* VIEW 2: SUBMISSIONS, REVIEWS, MAKER-CHECKER APPROVALS & AUTHORISED RESTATEMENTS */}
      {activeView === 'submissions' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <ClipboardCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Performance Submissions, Reviews &amp; Authorised Restatements ({submissions.length})
            </h3>
            <select
              aria-label="Filter submissions by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
              }}
              className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="">All statuses</option>
              <option value="calculated">Calculated</option>
              <option value="submitted">Submitted</option>
              <option value="departmental_review">Departmental Review</option>
              <option value="evidence_review">Evidence Review</option>
              <option value="returned_for_correction">Returned for Correction</option>
              <option value="approved">Approved</option>
              <option value="locked">Locked</option>
              <option value="restated">Restated</option>
            </select>
          </div>

          <div className="space-y-3">
            {submissions.map((sub) => {
              const isSelfSubmitter =
                sub.submittedBy !== null &&
                sub.submittedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
              return (
                <div
                  key={sub.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">{sub.submissionRef}</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${submissionBadgeClass(sub.status)}`}
                        >
                          {sub.status}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${outcomeBadgeClass(sub.effectiveOutcome)}`}
                        >
                          {sub.effectiveOutcome}
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-slate-800">
                        {sub.indicatorCode} — {sub.indicatorName} ({sub.reportingPeriodCode})
                      </div>
                      <p className="mt-1 text-slate-600">{sub.narrativeSummary}</p>
                      <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[11px] text-slate-500">
                        <span>Original: {sub.originalResultValue ?? '—'}</span>
                        <span>Effective: {sub.effectiveResultValue ?? '—'}</span>
                        {sub.submittedBy ? <span>Submitted by: {sub.submittedBy}</span> : null}
                        {sub.approvedBy ? <span>Approved by: {sub.approvedBy}</span> : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {canDraft && (sub.status === 'submitted' || sub.status === 'departmental_review') ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveActionSubId(sub.id);
                            setActiveActionKind('review');
                            setReviewStage(
                              sub.status === 'submitted' ? 'departmental_review' : 'evidence_review',
                            );
                          }}
                          className="rounded border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-900 hover:bg-sky-100"
                        >
                          Record Review
                        </button>
                      ) : null}

                      {canApprove && sub.status === 'evidence_review' ? (
                        <button
                          type="button"
                          disabled={isSelfSubmitter}
                          title={
                            isSelfSubmitter
                              ? 'Maker-checker Segregation of Duties: submitter cannot self-approve.'
                              : 'Independently approve & lock result'
                          }
                          onClick={() => {
                            setActiveActionSubId(sub.id);
                            setActiveActionKind('approve');
                          }}
                          className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-40"
                        >
                          {isSelfSubmitter ? 'SoD Blocked (Self)' : 'Approve & Lock'}
                        </button>
                      ) : null}

                      {canApprove &&
                      (sub.status === 'approved' || sub.status === 'locked' || sub.status === 'restated') ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveActionSubId(sub.id);
                            setActiveActionKind('restate');
                            setRestateValue(sub.effectiveResultValue ?? '');
                          }}
                          className="rounded border border-purple-300 bg-purple-50 px-2.5 py-1 text-[11px] font-medium text-purple-900 hover:bg-purple-100"
                        >
                          Authorised Restatement
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Inline Action Form */}
                  {activeActionSubId === sub.id && activeActionKind ? (
                    <form
                      onSubmit={handleSubmitInlineAction}
                      className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="mb-2 font-semibold text-slate-800">
                        {activeActionKind === 'review'
                          ? 'Record Performance Review Step'
                          : activeActionKind === 'approve'
                            ? 'Independent Approval & Historical Lock'
                            : 'Record Authorised Restatement (Original Value Preserved Verbatim)'}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {activeActionKind === 'review' ? (
                          <>
                            <select
                              aria-label="Review Stage"
                              value={reviewStage}
                              onChange={(e) => {
                                setReviewStage(e.target.value as 'departmental_review' | 'evidence_review');
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                            >
                              <option value="departmental_review">departmental_review</option>
                              <option value="evidence_review">evidence_review</option>
                            </select>
                            <select
                              aria-label="Review Decision"
                              value={reviewDecision}
                              onChange={(e) => {
                                setReviewDecision(e.target.value as PerformanceReviewDecision);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                            >
                              <option value="approved_for_next_stage">approved_for_next_stage</option>
                              <option value="returned_for_correction">returned_for_correction</option>
                              <option value="rejected_evidence">rejected_evidence</option>
                            </select>
                          </>
                        ) : null}
                        {activeActionKind === 'restate' ? (
                          <>
                            <input
                              aria-label="Revised Value"
                              placeholder="Revised numeric value"
                              value={restateValue}
                              onChange={(e) => {
                                setRestateValue(e.target.value);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                            />
                            <input
                              aria-label="Supporting Evidence Reference"
                              placeholder="Supporting Evidence Ref (e.g. IA-MEMO-01)"
                              value={restateEvidenceRef}
                              onChange={(e) => {
                                setRestateEvidenceRef(e.target.value);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                            />
                            <input
                              aria-label="Restatement Requested By"
                              placeholder="Requester subject (must differ from approver)"
                              value={restateRequester}
                              onChange={(e) => {
                                setRestateRequester(e.target.value);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2"
                            />
                          </>
                        ) : null}
                        <input
                          aria-label="Action Comment or Restatement Reason"
                          placeholder={
                            activeActionKind === 'restate'
                              ? 'Mandatory restatement reason'
                              : 'Review / approval comment'
                          }
                          value={actionComment}
                          onChange={(e) => {
                            setActionComment(e.target.value);
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2"
                        />
                      </div>
                      <div className="mt-2.5 flex gap-2">
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveActionSubId(null);
                            setActiveActionKind(null);
                          }}
                          className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : null}

                  {/* Adjustments / Restatements Trail */}
                  {sub.adjustments.length > 0 ? (
                    <div className="mt-3 rounded-lg border border-purple-200 bg-purple-50/70 p-2.5">
                      <div className="font-semibold text-purple-900">
                        Authorised Restatement Ledger ({sub.adjustments.length})
                      </div>
                      {sub.adjustments.map((adj) => (
                        <div key={adj.id} className="mt-1 text-[11px] text-purple-900">
                          <span className="font-mono font-semibold">{adj.adjustmentRef}</span>: original=
                          <span className="font-mono">{adj.originalValue ?? '—'}</span> → revised=
                          <span className="font-mono font-semibold">{adj.revisedValue ?? '—'}</span> ·{' '}
                          {adj.restatementReason} (evidence: {adj.supportingEvidenceRef}, req:{' '}
                          {adj.requestedBy}, approved: {adj.approvedBy})
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {/* Review Trail */}
                  {sub.reviews.length > 0 ? (
                    <div className="mt-2 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                      {sub.reviews.map((rev) => (
                        <div key={rev.id}>
                          <span className="font-semibold">{rev.reviewStage}</span> ({rev.decision}) by{' '}
                          <span className="font-mono">{rev.reviewerSubject}</span>: {rev.reviewComment}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* VIEW 3: ORGANISATIONAL SCORECARD EVALUATION (NON-COMPOSITE §15) */}
      {activeView === 'scorecard_eval' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <BarChart3 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Organisational Scorecard Period Evaluation
            </h3>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Select Organisational Scorecard"
                value={selectedScorecardId}
                onChange={(e) => {
                  setSelectedScorecardId(e.target.value);
                }}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {scorecardOptions.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.code} — {sc.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select Scorecard Period"
                value={selectedScorecardPeriod}
                onChange={(e) => {
                  setSelectedScorecardPeriod(e.target.value);
                }}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {PERIOD_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {scorecardReport ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                  <div className="text-slate-500">Total Indicators</div>
                  <div className="mt-1 text-xl font-bold text-slate-900">
                    {scorecardReport.totalIndicators}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
                  <div className="text-emerald-700">Achieved</div>
                  <div className="mt-1 text-xl font-bold text-emerald-900">
                    {scorecardReport.achievedCount}
                  </div>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs">
                  <div className="text-rose-700">Not Achieved</div>
                  <div className="mt-1 text-xl font-bold text-rose-900">
                    {scorecardReport.notAchievedCount}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                  <div className="text-amber-700">Pending Verification</div>
                  <div className="mt-1 text-xl font-bold text-amber-900">
                    {scorecardReport.pendingVerificationCount}
                  </div>
                </div>
                <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-xs">
                  <div className="text-orange-700">Insufficient Data</div>
                  <div className="mt-1 text-xl font-bold text-orange-900">
                    {scorecardReport.insufficientDataCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-300 bg-slate-100 p-3 text-xs">
                  <div className="text-slate-600">Not Applicable</div>
                  <div className="mt-1 text-xl font-bold text-slate-900">
                    {scorecardReport.notApplicableCount}
                  </div>
                </div>
              </div>

              <div
                role="note"
                className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700"
              >
                <span className="font-semibold">Composite Score Policy (Phase 5 §15):</span>{' '}
                {scorecardReport.compositeScoreNotice}{' '}
                {scorecardReport.compositeScorePct ? (
                  <span className="font-mono font-semibold text-emerald-800">
                    Authorised Index: {scorecardReport.compositeScorePct}%
                  </span>
                ) : (
                  <span className="font-mono text-slate-500">compositeScorePct = null</span>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Group</th>
                      <th className="py-2 pr-3">Indicator</th>
                      <th className="py-2 pr-3">Direction</th>
                      <th className="py-2 pr-3">Target</th>
                      <th className="py-2 pr-3">Actual (Effective)</th>
                      <th className="py-2 pr-3">Outcome</th>
                      <th className="py-2">Workflow Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scorecardReport.rows.map((row) => (
                      <tr key={row.indicatorDefinitionId} className="border-b border-slate-100">
                        <td className="py-2 pr-3 text-slate-600">{row.groupName}</td>
                        <td className="py-2 pr-3">
                          <span className="font-mono font-semibold text-slate-900">{row.indicatorCode}</span>{' '}
                          <span className="text-slate-600">{row.indicatorName}</span>
                        </td>
                        <td className="py-2 pr-3">{row.targetDirection}</td>
                        <td className="py-2 pr-3 font-mono">
                          {row.thresholdMin && row.thresholdMax
                            ? `[${row.thresholdMin}, ${row.thresholdMax}]`
                            : (row.targetValue ?? '—')}
                        </td>
                        <td className="py-2 pr-3 font-mono">
                          {row.actualValue ?? (row.isZeroDenominator ? 'N/A (0 denom)' : '—')}
                          {row.isRestated ? ' (restated)' : ''}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${outcomeBadgeClass(row.outcome)}`}
                          >
                            {row.outcome}
                          </span>
                        </td>
                        <td className="py-2 font-mono text-slate-600">{row.submissionStatus ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
              Select a configured scorecard to view period attainment buckets.
            </p>
          )}
        </div>
      ) : null}

      {/* VIEW 4: BUDGET PERFORMANCE ALIGNMENT (PHASE 5 §16, AGENTS.MD C5/C6/C9) */}
      {activeView === 'budget_perf' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Landmark className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Budget Performance &amp; Programme Financial Alignment
            </h3>
            <select
              aria-label="Budget Financial Year"
              value={budgetFyEnd}
              onChange={(e) => {
                setBudgetFyEnd(Number(e.target.value));
              }}
              className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value={2027}>FY2026/27</option>
              <option value={2026}>FY2025/26</option>
              <option value={2025}>FY2024/25</option>
            </select>
          </div>

          {budgetReport ? (
            <>
              <div
                role="note"
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <div>
                  <span className="font-semibold">
                    Accounting Basis ({budgetReport.accountingBasis}) · Provenance (
                    {budgetReport.dataProvenanceLabel}):
                  </span>{' '}
                  {budgetReport.outcomeDisclaimer}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs">
                  <div className="text-slate-500">IDP Programme Allocations</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900">
                    {formatZar(budgetReport.programmeIndicativeBudgetTotalZar)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs">
                  <div className="text-slate-500">SDBIP Target Allocations</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900">
                    {formatZar(budgetReport.sdbipTargetAllocatedBudgetTotalZar)}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs shadow-xs">
                  <div className="text-emerald-800">Verified Revenue Recoveries (C5)</div>
                  <div className="mt-1 font-mono text-base font-bold text-emerald-950">
                    {formatZar(budgetReport.verifiedRevenueRecoveriesZar)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs shadow-xs">
                  <div className="text-amber-800">Unverified Revenue Exposure (Separate)</div>
                  <div className="mt-1 font-mono text-base font-bold text-amber-950">
                    {formatZar(budgetReport.unverifiedRevenueExposureZar)}
                  </div>
                </div>
              </div>

              {budgetReport.publicDataPeriodLabel ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <div className="text-slate-500">
                      Treasury Budget ({budgetReport.publicDataPeriodLabel})
                    </div>
                    <div className="mt-1 font-mono font-semibold">
                      {formatZar(budgetReport.adjustedBudgetZar)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <div className="text-slate-500">Treasury Actual Expenditure</div>
                    <div className="mt-1 font-mono font-semibold">
                      {formatZar(budgetReport.actualExpenditureZar)} (
                      {budgetReport.expenditureExecutionPct ?? '—'}%)
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <div className="text-slate-500">Capex Execution %</div>
                    <div className="mt-1 font-mono font-semibold">
                      {budgetReport.capexExecutionPct ?? '—'}% ({formatZar(budgetReport.capitalActualZar)})
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <div className="text-slate-500">Repairs &amp; Maintenance</div>
                    <div className="mt-1 font-mono font-semibold">
                      {formatZar(budgetReport.repairsMaintenanceZar)} (
                      {budgetReport.repairsMaintenanceSharePct ?? '—'}% of Opex)
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <h4 className="text-xs font-semibold text-slate-900">
                  Strategic Programme to SDBIP Target Budget Alignment ({budgetReport.programmeLines.length})
                </h4>
                <table className="mt-2 w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Programme</th>
                      <th className="py-2 pr-3">Department</th>
                      <th className="py-2 pr-3">IDP Indicative Allocation</th>
                      <th className="py-2">SDBIP Target Allocations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {budgetReport.programmeLines.map((line) => (
                      <tr key={line.programmeId} className="border-b border-slate-100">
                        <td className="py-2 pr-3">
                          <span className="font-mono font-semibold text-slate-900">{line.programmeCode}</span>{' '}
                          — {line.programmeName}
                        </td>
                        <td className="py-2 pr-3 text-slate-600">{line.responsibleDepartment}</td>
                        <td className="py-2 pr-3 font-mono">{formatZar(line.indicativeBudgetZar)}</td>
                        <td className="py-2 font-mono">{formatZar(line.targetAllocatedZar)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
