'use client';

import {
  AlertTriangle,
  BarChart3,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Gauge,
  Lock,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Target,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ApprovePerformancePlanVersionDocument,
  ConfigureIndicatorBaselineDocument,
  ConfigureIndicatorTargetDocument,
  CreateIndicatorDefinitionDocument,
  CreatePerformancePlanDocument,
  CreatePerformancePlanVersionDocument,
  GovernanceIndicatorBaselinesDocument,
  GovernanceIndicatorDefinitionsDocument,
  GovernanceIndicatorTargetsDocument,
  GovernancePerformancePlansDocument,
  GovernancePerformanceScorecardsDocument,
  GovernanceSdbipOverviewDocument,
  ImportSyntheticSdbipBaselineDocument,
  SubmitPerformancePlanVersionDocument,
  UpsertScorecardDocument,
  type GovernanceIndicatorBaselinesQuery,
  type GovernanceIndicatorDefinitionsQuery,
  type GovernanceIndicatorTargetsQuery,
  type GovernancePerformancePlansQuery,
  type GovernancePerformanceScorecardsQuery,
  type GovernanceSdbipOverviewQuery,
  type IndicatorAggregationMethod,
  type IndicatorMeasurementType,
  type IndicatorReportingFrequency,
  type IndicatorTargetDirection,
  type PerformancePlanScope,
  type ScorecardType,
  type TargetPeriodType,
} from '@/lib/queries';

export type SdbipSubView = 'sdbip_plans' | 'indicators' | 'targets' | 'scorecards';

export interface GovernanceSdbipPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles?: readonly string[];
  activeView: SdbipSubView;
  fetchImpl?: typeof fetch;
}

type SdbipOverview = GovernanceSdbipOverviewQuery['governanceSdbipOverview'];
type PerfPlanNode = GovernancePerformancePlansQuery['performancePlans']['edges'][number]['node'];
type PerfPlanVersionNode = PerfPlanNode['versions'][number];
type IndicatorNode = GovernanceIndicatorDefinitionsQuery['indicatorDefinitions']['edges'][number]['node'];
type BaselineNode = GovernanceIndicatorBaselinesQuery['indicatorBaselines'][number];
type TargetNode = GovernanceIndicatorTargetsQuery['indicatorTargets'][number];
type ScorecardNode = GovernancePerformanceScorecardsQuery['performanceScorecards'][number];

const METRO_OPTIONS = ['NMA', 'JHB', 'CPT', 'EKU', 'ETH', 'TSH', 'BUF', 'MAN'] as const;

const DIRECTION_LABELS: Record<IndicatorTargetDirection, string> = {
  higher_is_better: 'Higher is better ↑',
  lower_is_better: 'Lower is better ↓',
  threshold_range: 'Threshold band [min, max]',
  milestone: 'Milestone',
};

const MEASUREMENT_TYPES: readonly IndicatorMeasurementType[] = [
  'percentage',
  'count',
  'financial_amount',
  'ratio',
  'duration',
  'milestone',
  'binary',
  'cumulative',
  'point_in_time',
  'qualitative',
];

const PLAN_SCOPE_LABELS: Record<PerformancePlanScope, string> = {
  municipal_sdbip: 'Top-Layer Municipal SDBIP',
  departmental_sdbip: 'Departmental SDBIP',
  entity_sdbip: 'Municipal Entity SDBIP',
  programme_plan: 'Programme Performance Plan',
};

const SCORECARD_TYPE_LABELS: Record<ScorecardType, string> = {
  municipal_executive: 'Municipal Executive',
  departmental: 'Departmental',
  municipal_entity: 'Municipal Entity',
  regional: 'Regional',
  ward: 'Ward-Level Operational',
  strategic_programme: 'Strategic Programme',
};

function formatZar(value: string | null | undefined): string {
  if (!value) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return `R ${value}`;
  return `R ${num.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function versionBadgeClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'amended':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'in_review':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'draft':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    default:
      return 'bg-slate-200 text-slate-700 border-slate-300';
  }
}

function directionBadgeClass(dir: IndicatorTargetDirection): string {
  switch (dir) {
    case 'higher_is_better':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'lower_is_better':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'threshold_range':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'milestone':
      return 'bg-purple-50 text-purple-800 border-purple-200';
  }
}

export function GovernanceSdbipPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles = [],
  activeView,
  fetchImpl,
}: GovernanceSdbipPanelProps) {
  const permSet = new Set(permissions);
  const roleSet = new Set(roles);
  const canManage = permSet.has('governance:manage') || roleSet.has('tenant_admin');
  const canDraft = canManage || roleSet.has('analyst');
  const canApprove = permSet.has('governance:approve') || roleSet.has('tenant_admin');

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [overview, setOverview] = useState<SdbipOverview | null>(null);
  const [plans, setPlans] = useState<PerfPlanNode[]>([]);
  const [indicators, setIndicators] = useState<IndicatorNode[]>([]);
  const [baselines, setBaselines] = useState<BaselineNode[]>([]);
  const [targets, setTargets] = useState<TargetNode[]>([]);
  const [scorecards, setScorecards] = useState<ScorecardNode[]>([]);

  const [selectedPlanVersionId, setSelectedPlanVersionId] = useState<string>('');
  const [searchText, setSearchText] = useState('');
  const [directionFilter, setDirectionFilter] = useState<string>('');
  const [periodTypeFilter, setPeriodTypeFilter] = useState<string>('');
  const [metroCode, setMetroCode] = useState<string>('NMA');

  // Inline approval state
  const [approvingVersionId, setApprovingVersionId] = useState<string | null>(null);
  const [mayorApprovalRef, setMayorApprovalRef] = useState('');
  const [councilResolutionRef, setCouncilResolutionRef] = useState('');

  // Create SDBIP Plan form state
  const [newPlanCode, setNewPlanCode] = useState('');
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanScope, setNewPlanScope] = useState<PerformancePlanScope>('municipal_sdbip');
  const [newFyEnd, setNewFyEnd] = useState('2028');
  const [newPlanDept, setNewPlanDept] = useState('Office of the Municipal Manager — PMS');
  const [newVersionTitle, setNewVersionTitle] = useState('Original Draft SDBIP');

  // Create Indicator form state
  const [indCode, setIndCode] = useState('');
  const [indName, setIndName] = useState('');
  const [indDept, setIndDept] = useState('Water & Sanitation Services');
  const [indType, setIndType] = useState<IndicatorMeasurementType>('percentage');
  const [indDirection, setIndDirection] = useState<IndicatorTargetDirection>('higher_is_better');
  const [indFrequency, setIndFrequency] = useState<IndicatorReportingFrequency>('quarterly');
  const [indAggregation, setIndAggregation] = useState<IndicatorAggregationMethod>('average');
  const [indUnit, setIndUnit] = useState('%');
  const [indMethodology, setIndMethodology] = useState('');

  // Configure Baseline form state
  const [baseIndId, setBaseIndId] = useState('');
  const [baseFyEnd, setBaseFyEnd] = useState('2026');
  const [baseVal, setBaseVal] = useState('');
  const [baseSrcRef, setBaseSrcRef] = useState('SYNTH-APR-FY2025-26');

  // Configure Target form state
  const [tgtIndVerId, setTgtIndVerId] = useState('');
  const [tgtPeriodType, setTgtPeriodType] = useState<TargetPeriodType>('quarterly');
  const [tgtPeriodCode, setTgtPeriodCode] = useState('Q1');
  const [tgtPeriodStart, setTgtPeriodStart] = useState('2026-07-01');
  const [tgtPeriodEnd, setTgtPeriodEnd] = useState('2026-09-30');
  const [tgtValue, setTgtValue] = useState('85.0000');
  const [tgtMin, setTgtMin] = useState('');
  const [tgtMax, setTgtMax] = useState('');
  const [tgtBudgetRef, setTgtBudgetRef] = useState('');
  const [tgtBudgetZar, setTgtBudgetZar] = useState('');

  // Create Scorecard form state
  const [scCode, setScCode] = useState('');
  const [scName, setScName] = useState('');
  const [scType, setScType] = useState<ScorecardType>('departmental');
  const [scDesc, setScDesc] = useState('');

  const allVersions: (PerfPlanVersionNode & { planCode: string; fyLabel: string })[] = plans.flatMap((p) =>
    p.versions.map((v) => ({ ...v, planCode: p.code, fyLabel: p.financialYearLabel })),
  );
  const selectedVersion = allVersions.find((v) => v.id === selectedPlanVersionId) ?? allVersions[0] ?? null;

  const allIndicatorVersions = indicators.flatMap((ind) =>
    ind.versions.map((v) => ({
      id: v.id,
      label: `${ind.code} v${v.versionNumber} (${v.status}) — ${ind.name}`,
    })),
  );

  const loadSdbip = useCallback(
    async (preserveFeedback = false) => {
      setLoading(true);
      setError(null);
      if (!preserveFeedback) setFeedback(null);
      try {
        const [ovRes, plansRes, indRes, baseRes, tgtRes, scRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceSdbipOverviewDocument,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernancePerformancePlansDocument,
            variables: { first: 25, search: searchText.trim() || null },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceIndicatorDefinitionsDocument,
            variables: {
              first: 50,
              targetDirection: (directionFilter || null) as IndicatorTargetDirection | null,
              search: searchText.trim() || null,
            },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceIndicatorBaselinesDocument,
            variables: { search: searchText.trim() || null },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceIndicatorTargetsDocument,
            variables: {
              performancePlanVersionId: selectedPlanVersionId || null,
              periodType: (periodTypeFilter || null) as TargetPeriodType | null,
              search: searchText.trim() || null,
            },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernancePerformanceScorecardsDocument,
            variables: {
              performancePlanVersionId: selectedPlanVersionId || null,
              search: searchText.trim() || null,
            },
            fetchImpl,
          }),
        ]);

        const planItems = plansRes.performancePlans.edges.map((e) => e.node);
        const indItems = indRes.indicatorDefinitions.edges.map((e) => e.node);

        setOverview(ovRes.governanceSdbipOverview);
        setPlans(planItems);
        setIndicators(indItems);
        setBaselines(baseRes.indicatorBaselines);
        setTargets(tgtRes.indicatorTargets);
        setScorecards(scRes.performanceScorecards);

        if (!selectedPlanVersionId && planItems.length > 0) {
          const firstVer = planItems[0]?.versions[0];
          if (firstVer) setSelectedPlanVersionId(firstVer.id);
        }
        if (!baseIndId && indItems.length > 0 && indItems[0]) {
          setBaseIndId(indItems[0].id);
        }
        if (!tgtIndVerId && indItems.length > 0 && indItems[0]?.versions[0]) {
          setTgtIndVerId(indItems[0].versions[0].id);
        }
      } catch (err) {
        if (err instanceof GraphqlClientError) {
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load M360 Governance SDBIP workspace.');
        }
      } finally {
        setLoading(false);
      }
    },
    [
      accessToken,
      apiUrl,
      baseIndId,
      directionFilter,
      fetchImpl,
      periodTypeFilter,
      searchText,
      selectedPlanVersionId,
      tenantSlug,
      tgtIndVerId,
    ],
  );

  useEffect(() => {
    void loadSdbip(false);
  }, [loadSdbip]);

  async function runMutation(action: () => Promise<string>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const msg = await action();
      await loadSdbip(true);
      setFeedback(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Governance SDBIP operation failed.');
    } finally {
      setBusy(false);
    }
  }

  const handleImportSynthetic = () => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ImportSyntheticSdbipBaselineDocument,
        variables: { input: { metroCode } },
        fetchImpl,
      });
      const r = res.importSyntheticSdbipBaseline;
      return `Imported synthetic ${r.metroCode} FY${r.financialYearEnd - 1}/${String(r.financialYearEnd).slice(-2)} SDBIP baseline (${r.plansImported} plans, ${r.indicatorsImported} indicators, ${r.targetsImported} targets, ${r.scorecardsImported} scorecards; idempotent replay).`;
    });
  };

  const handleCreatePlan = (e: SyntheticEvent) => {
    e.preventDefault();
    const fyEnd = Number(newFyEnd);
    const startYear = fyEnd - 1;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CreatePerformancePlanDocument,
        variables: {
          input: {
            code: newPlanCode.trim(),
            name: newPlanName.trim(),
            planScope: newPlanScope,
            financialYearEnd: fyEnd,
            responsibleDepartment: newPlanDept.trim(),
            initialVersionTitle: newVersionTitle.trim(),
            effectiveFrom: `${startYear}-07-01`,
            effectiveTo: `${fyEnd}-06-30`,
            isDemonstrationPlan: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setNewPlanCode('');
      setNewPlanName('');
      const v1 = res.createPerformancePlan.versions[0];
      if (v1) setSelectedPlanVersionId(v1.id);
      return `Created SDBIP '${res.createPerformancePlan.code}' (${res.createPerformancePlan.financialYearLabel}) with draft v1.`;
    });
  };

  const handleCloneVersion = (plan: PerfPlanNode, sourceVer: PerfPlanVersionNode) => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CreatePerformancePlanVersionDocument,
        variables: {
          input: {
            performancePlanId: plan.id,
            title: `Adjusted SDBIP ${plan.financialYearLabel} v${sourceVer.versionNumber + 1}`,
            effectiveFrom: `${plan.financialYearEnd}-01-01`,
            effectiveTo: `${plan.financialYearEnd}-06-30`,
            amendmentReason: 'Mid-year adjustment budget SDBIP revision draft.',
            cloneFromVersionId: sourceVer.id,
            isDemonstrationPlan: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setSelectedPlanVersionId(res.createPerformancePlanVersion.id);
      return `Created draft SDBIP v${res.createPerformancePlanVersion.versionNumber} with ${res.createPerformancePlanVersion.targetCount} cloned targets.`;
    });
  };

  const handleSubmitVersion = (planVersionId: string) => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: SubmitPerformancePlanVersionDocument,
        variables: { planVersionId },
        fetchImpl,
      });
      return `Submitted SDBIP version v${res.submitPerformancePlanVersion.versionNumber} for independent approval.`;
    });
  };

  const handleApproveVersion = (e: SyntheticEvent, versionId: string) => {
    e.preventDefault();
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ApprovePerformancePlanVersionDocument,
        variables: {
          input: {
            planVersionId: versionId,
            mayorApprovalRef: mayorApprovalRef.trim(),
            councilResolutionRef: councilResolutionRef.trim() || null,
            supersedePriorApproved: true,
            markAsAmended: false,
          },
        },
        fetchImpl,
      });
      setApprovingVersionId(null);
      setMayorApprovalRef('');
      setCouncilResolutionRef('');
      return `Approved SDBIP version v${res.approvePerformancePlanVersion.versionNumber} (${res.approvePerformancePlanVersion.mayorApprovalRef ?? ''}).`;
    });
  };

  const handleCreateIndicator = (e: SyntheticEvent) => {
    e.preventDefault();
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CreateIndicatorDefinitionDocument,
        variables: {
          input: {
            code: indCode.trim(),
            name: indName.trim(),
            responsibleDepartment: indDept.trim(),
            measurementType: indType,
            targetDirection: indDirection,
            reportingFrequency: indFrequency,
            aggregationMethod: indAggregation,
            unitOfMeasure: indUnit.trim(),
            calculationMethodology: indMethodology.trim(),
            effectiveFrom: '2026-07-01',
            effectiveTo: '2027-06-30',
            autoApproveInitialVersion: true,
            isDemonstrationIndicator: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setIndCode('');
      setIndName('');
      setIndMethodology('');
      return `Created indicator '${res.createIndicatorDefinition.code}' with versioned methodology v1.`;
    });
  };

  const handleConfigureBaseline = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!baseIndId) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ConfigureIndicatorBaselineDocument,
        variables: {
          input: {
            indicatorDefinitionId: baseIndId,
            financialYearEnd: Number(baseFyEnd),
            baselineValue: baseVal.trim() || null,
            sourceReference: baseSrcRef.trim(),
            auditStatus: 'demonstration',
            isVerifiedBaseline: false,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setBaseVal('');
      return `Configured ${res.configureIndicatorBaseline.financialYearLabel} baseline for '${res.configureIndicatorBaseline.indicatorCode}'.`;
    });
  };

  const handleConfigureTarget = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!selectedVersion || !tgtIndVerId) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ConfigureIndicatorTargetDocument,
        variables: {
          input: {
            performancePlanVersionId: selectedVersion.id,
            indicatorVersionId: tgtIndVerId,
            periodType: tgtPeriodType,
            periodCode: tgtPeriodCode.trim(),
            periodStart: tgtPeriodStart,
            periodEnd: tgtPeriodEnd,
            targetValue: tgtValue.trim() || null,
            thresholdMin: tgtMin.trim() || null,
            thresholdMax: tgtMax.trim() || null,
            budgetReference: tgtBudgetRef.trim() || null,
            allocatedBudgetZar: tgtBudgetZar.trim() || null,
            isDemonstrationTarget: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      return `Configured ${res.configureIndicatorTarget.periodCode} target for '${res.configureIndicatorTarget.indicatorCode}'.`;
    });
  };

  const handleUpsertScorecard = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!selectedVersion) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertScorecardDocument,
        variables: {
          input: {
            code: scCode.trim(),
            name: scName.trim(),
            scorecardType: scType,
            performancePlanVersionId: selectedVersion.id,
            description: scDesc.trim() || null,
            indicatorEntries: indicators.slice(0, 4).map((ind, idx) => ({
              indicatorDefinitionId: ind.id,
              groupName: ind.responsibleDepartment,
              displayOrder: idx + 1,
            })),
            allowCompositeScore: false,
            isDemonstrationScorecard: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setScCode('');
      setScName('');
      setScDesc('');
      return `Saved organisational scorecard '${res.upsertScorecard.code}' (composite scoring disabled).`;
    });
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Annual SDBIP Plans</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalPerformancePlans ?? 0}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {overview?.approvedPlanVersions ?? 0} approved · {overview?.draftPlanVersions ?? 0} draft ·{' '}
            {overview?.inReviewPlanVersions ?? 0} in review
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Versioned Indicators</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-700">{overview?.totalIndicators ?? 0}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {overview?.totalIndicatorVersions ?? 0} methodologies · {overview?.totalBaselines ?? 0} baselines
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">SDBIP Targets Configured</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalTargets ?? 0}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Allocated: {formatZar(overview?.totalAllocatedTargetBudgetZar)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Organisational Scorecards</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalScorecards ?? 0}</p>
          <p className="mt-0.5 text-xs text-slate-500">No arbitrary composite scoring (§15)</p>
        </div>
      </div>

      {/* Filter + Synthetic Baseline Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Search SDBIP records"
            placeholder="Search code, indicator, department…"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
            }}
            className="w-56 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          {allVersions.length > 0 ? (
            <select
              aria-label="Active SDBIP Version"
              value={selectedPlanVersionId}
              onChange={(e) => {
                setSelectedPlanVersionId(e.target.value);
              }}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="">All SDBIP Versions</option>
              {allVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.planCode} v{v.versionNumber} ({v.status})
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            onClick={() => {
              void loadSdbip(false);
            }}
            disabled={loading || busy}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh SDBIP
          </button>
        </div>

        {canManage ? (
          <div className="flex items-center gap-2">
            <select
              aria-label="Synthetic SDBIP metro"
              value={metroCode}
              onChange={(e) => {
                setMetroCode(e.target.value);
              }}
              className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            >
              {METRO_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m} (FY2026/27 Demo)
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleImportSynthetic}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Import Synthetic SDBIP Baseline
            </button>
          </div>
        ) : null}
      </div>

      {/* C9 Demonstration Indicator Disclaimer */}
      <div
        role="note"
        className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
        <span>
          <strong>SDBIP &amp; Indicator Configuration Notice (AGENTS.md C7, C9):</strong> Municipal financial
          years run 1 July to 30 June. All demonstration targets and Circular 88/13-aligned structures are
          municipality-configurable records labelled <code>isDemonstrationTarget</code> /{' '}
          <code>isSynthetic</code> — never hardcoded statutory prescriptions or official verified outcomes.
        </span>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {feedback ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {/* VIEW 1: SDBIP PLANS & VERSIONS */}
      {activeView === 'sdbip_plans' ? (
        <div className="space-y-4">
          {plans.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              No SDBIP performance plans configured yet. Import a synthetic 8-metro baseline or create a new
              draft plan below.
            </div>
          ) : (
            <div className="space-y-3">
              {plans.map((plan) => (
                <div key={plan.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <CalendarRange className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        <span className="font-mono text-xs font-semibold text-slate-900">{plan.code}</span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {plan.financialYearLabel}
                        </span>
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                          {PLAN_SCOPE_LABELS[plan.planScope]}
                        </span>
                        {plan.strategicPlanCode ? (
                          <span className="rounded bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800">
                            IDP: {plan.strategicPlanCode}
                          </span>
                        ) : null}
                        {plan.isSynthetic ? (
                          <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                            Synthetic Demo
                          </span>
                        ) : null}
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-slate-900">{plan.name}</h3>
                      <p className="text-xs text-slate-500">
                        Department: {plan.responsibleDepartment}
                        {plan.ownerOrgUnitCode ? ` (${plan.ownerOrgUnitCode})` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                    {plan.versions.map((ver) => {
                      const isSelfApprover =
                        ver.submittedBy !== null &&
                        ver.submittedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
                      return (
                        <div
                          key={ver.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                v{ver.versionNumber}: {ver.title}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionBadgeClass(ver.status)}`}
                              >
                                {ver.status}
                              </span>
                              <span className="text-slate-500">
                                {ver.effectiveFrom} → {ver.effectiveTo ?? 'open'}
                              </span>
                              <span className="text-slate-500">
                                · {ver.targetCount} targets · {ver.scorecardCount} scorecards
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {ver.status === 'draft' && canDraft ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    handleSubmitVersion(ver.id);
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                                >
                                  <Send className="h-3 w-3" aria-hidden="true" />
                                  Submit for Review
                                </button>
                              ) : null}

                              {ver.status === 'in_review' && canApprove ? (
                                isSelfApprover ? (
                                  <button
                                    type="button"
                                    disabled
                                    className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 opacity-80"
                                  >
                                    <Lock className="h-3 w-3" aria-hidden="true" />
                                    SoD: Independent Approver Required
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setApprovingVersionId(ver.id);
                                      setMayorApprovalRef('');
                                      setCouncilResolutionRef('');
                                    }}
                                    className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                                  >
                                    <ClipboardCheck className="h-3 w-3" aria-hidden="true" />
                                    Approve SDBIP
                                  </button>
                                )
                              ) : null}

                              {canDraft ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    handleCloneVersion(plan, ver);
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                  Clone to Draft v{ver.versionNumber + 1}
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-slate-500">
                            <span>SHA-256: {ver.snapshotSha256.slice(0, 16)}…</span>
                            {ver.mayorApprovalRef ? <span>Mayor Ref: {ver.mayorApprovalRef}</span> : null}
                            {ver.submittedBy ? <span>Submitted by: {ver.submittedBy}</span> : null}
                            {ver.approvedBy ? <span>Approved by: {ver.approvedBy}</span> : null}
                          </div>

                          {approvingVersionId === ver.id ? (
                            <form
                              onSubmit={(e) => {
                                handleApproveVersion(e, ver.id);
                              }}
                              className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2.5"
                            >
                              <input
                                required
                                placeholder="SYNTH-MAYOR-SDBIP-2026-06"
                                value={mayorApprovalRef}
                                onChange={(e) => {
                                  setMayorApprovalRef(e.target.value);
                                }}
                                className="w-56 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              />
                              <input
                                placeholder="Council Resolution Ref (optional)"
                                value={councilResolutionRef}
                                onChange={(e) => {
                                  setCouncilResolutionRef(e.target.value);
                                }}
                                className="w-52 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              />
                              <button
                                type="submit"
                                disabled={busy}
                                className="rounded bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800"
                              >
                                Confirm SDBIP Approval
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setApprovingVersionId(null);
                                }}
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </form>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {canDraft ? (
            <form
              onSubmit={handleCreatePlan}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Plus className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                Create New Annual SDBIP Performance Plan (1 July – 30 June)
              </h4>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                <input
                  required
                  placeholder="Plan Code (e.g. SDBIP-NMA-FY2027-28)"
                  value={newPlanCode}
                  onChange={(e) => {
                    setNewPlanCode(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Plan Name"
                  value={newPlanName}
                  onChange={(e) => {
                    setNewPlanName(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={newPlanScope}
                  onChange={(e) => {
                    setNewPlanScope(e.target.value as PerformancePlanScope);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="municipal_sdbip">Top-Layer Municipal SDBIP</option>
                  <option value="departmental_sdbip">Departmental SDBIP</option>
                  <option value="entity_sdbip">Municipal Entity SDBIP</option>
                  <option value="programme_plan">Programme Performance Plan</option>
                </select>
                <input
                  required
                  type="number"
                  min={2001}
                  max={2100}
                  placeholder="FY End Year (e.g. 2028)"
                  value={newFyEnd}
                  onChange={(e) => {
                    setNewFyEnd(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Responsible Department"
                  value={newPlanDept}
                  onChange={(e) => {
                    setNewPlanDept(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Initial Draft Version Title"
                  value={newVersionTitle}
                  onChange={(e) => {
                    setNewVersionTitle(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="mt-3 rounded bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                Create Draft SDBIP Plan
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* VIEW 2: INDICATORS & METHODOLOGY VERSIONS */}
      {activeView === 'indicators' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by target direction"
              value={directionFilter}
              onChange={(e) => {
                setDirectionFilter(e.target.value);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Target Directions</option>
              <option value="higher_is_better">Higher is better</option>
              <option value="lower_is_better">Lower is better</option>
              <option value="threshold_range">Threshold band</option>
              <option value="milestone">Milestone</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-3.5 py-2.5">Code &amp; Indicator</th>
                  <th className="px-3.5 py-2.5">Type &amp; Direction</th>
                  <th className="px-3.5 py-2.5">Frequency / Unit</th>
                  <th className="px-3.5 py-2.5">Department / Objective</th>
                  <th className="px-3.5 py-2.5">Active Methodology</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {indicators.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      No indicators match the current filter.
                    </td>
                  </tr>
                ) : (
                  indicators.map((ind) => {
                    const latestVer = ind.versions[0];
                    return (
                      <tr key={ind.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 align-top">
                          <div className="flex items-center gap-1.5">
                            <Gauge className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                            <span className="font-mono font-semibold text-slate-900">{ind.code}</span>
                            {ind.isDemonstrationIndicator ? (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                Demo
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 font-medium text-slate-800">{ind.name}</p>
                        </td>
                        <td className="px-3.5 py-2.5 align-top">
                          <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            {ind.measurementType}
                          </span>
                          <div className="mt-1">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${directionBadgeClass(ind.targetDirection)}`}
                            >
                              {DIRECTION_LABELS[ind.targetDirection]}
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-slate-700">
                          <div>{ind.reportingFrequency}</div>
                          <div className="text-[11px] text-slate-500">
                            {ind.aggregationMethod} · {ind.unitOfMeasure}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-slate-700">
                          <div>{ind.responsibleDepartment}</div>
                          {ind.strategicObjectiveCode ? (
                            <div className="text-[11px] text-emerald-700">
                              IDP Obj: {ind.strategicObjectiveCode}
                            </div>
                          ) : null}
                        </td>
                        <td className="max-w-xs px-3.5 py-2.5 align-top text-slate-600">
                          {latestVer ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-slate-900">
                                  v{latestVer.versionNumber}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] ${versionBadgeClass(latestVer.status)}`}
                                >
                                  {latestVer.status}
                                </span>
                              </div>
                              <p className="mt-0.5 line-clamp-2 text-[11px]">
                                {latestVer.calculationMethodology}
                              </p>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {canDraft ? (
            <form
              onSubmit={handleCreateIndicator}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Plus className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                Register Versioned Performance Indicator
              </h4>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                <input
                  required
                  placeholder="Indicator Code (e.g. KPI-WTR-09)"
                  value={indCode}
                  onChange={(e) => {
                    setIndCode(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Indicator Name"
                  value={indName}
                  onChange={(e) => {
                    setIndName(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Responsible Department"
                  value={indDept}
                  onChange={(e) => {
                    setIndDept(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={indType}
                  onChange={(e) => {
                    setIndType(e.target.value as IndicatorMeasurementType);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  {MEASUREMENT_TYPES.map((mt) => (
                    <option key={mt} value={mt}>
                      Type: {mt}
                    </option>
                  ))}
                </select>
                <select
                  value={indDirection}
                  onChange={(e) => {
                    setIndDirection(e.target.value as IndicatorTargetDirection);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="higher_is_better">Direction: Higher is better</option>
                  <option value="lower_is_better">Direction: Lower is better</option>
                  <option value="threshold_range">Direction: Threshold range</option>
                  <option value="milestone">Direction: Milestone</option>
                </select>
                <select
                  value={indFrequency}
                  onChange={(e) => {
                    setIndFrequency(e.target.value as IndicatorReportingFrequency);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="biannual">Biannual</option>
                  <option value="annual">Annual</option>
                </select>
                <select
                  value={indAggregation}
                  onChange={(e) => {
                    setIndAggregation(e.target.value as IndicatorAggregationMethod);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="average">Aggregation: Average</option>
                  <option value="sum">Aggregation: Sum</option>
                  <option value="latest">Aggregation: Latest</option>
                  <option value="weighted_average">Aggregation: Weighted Average</option>
                  <option value="milestone">Aggregation: Milestone</option>
                  <option value="none">Aggregation: None</option>
                </select>
                <input
                  required
                  placeholder="Unit (e.g. %, hours, ZAR)"
                  value={indUnit}
                  onChange={(e) => {
                    setIndUnit(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Calculation methodology (zero denom => not_applicable)"
                  value={indMethodology}
                  onChange={(e) => {
                    setIndMethodology(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="mt-3 rounded bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                Register Indicator &amp; v1 Methodology
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* VIEW 3: BASELINES & TARGETS */}
      {activeView === 'targets' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter targets by period granularity"
              value={periodTypeFilter}
              onChange={(e) => {
                setPeriodTypeFilter(e.target.value);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Period Types</option>
              <option value="annual">Annual</option>
              <option value="quarterly">Quarterly (Q1–Q4)</option>
              <option value="monthly">Monthly (M01–M12)</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-3.5 py-2.5">SDBIP / Period</th>
                  <th className="px-3.5 py-2.5">Indicator</th>
                  <th className="px-3.5 py-2.5">Direction</th>
                  <th className="px-3.5 py-2.5">Target / Band / Milestone</th>
                  <th className="px-3.5 py-2.5">Budget Reference &amp; Allocation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {targets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      No targets configured for the selected SDBIP filter.
                    </td>
                  </tr>
                ) : (
                  targets.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <Target className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                          <span className="font-mono font-semibold text-slate-900">{t.periodCode}</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px]">
                            {t.periodType}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {t.periodStart} → {t.periodEnd} · {t.performancePlanCode} v
                          {t.performancePlanVersionNumber}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <div className="font-mono font-semibold text-slate-900">{t.indicatorCode}</div>
                        <div className="text-[11px] text-slate-600">{t.indicatorName}</div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${directionBadgeClass(t.targetDirection)}`}
                        >
                          {DIRECTION_LABELS[t.targetDirection]}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 font-medium text-slate-900">
                        {t.thresholdMin && t.thresholdMax
                          ? `[${t.thresholdMin}, ${t.thresholdMax}] ${t.unitOfMeasure}`
                          : t.targetValue
                            ? `${t.targetValue} ${t.unitOfMeasure}`
                            : (t.targetText ?? '—')}
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-700">
                        <div>{formatZar(t.allocatedBudgetZar)}</div>
                        <div className="font-mono text-[11px] text-slate-500">{t.budgetReference ?? '—'}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Prior-Year Baselines Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h4 className="text-xs font-semibold text-slate-900">Prior-Year Indicator Baselines</h4>
            <div className="mt-2.5 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Indicator</th>
                    <th className="px-3 py-2">Baseline FY</th>
                    <th className="px-3 py-2">Baseline Value</th>
                    <th className="px-3 py-2">Source Reference</th>
                    <th className="px-3 py-2">Audit Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {baselines.map((b) => (
                    <tr key={b.id}>
                      <td className="px-3 py-2 font-mono font-medium text-slate-900">{b.indicatorCode}</td>
                      <td className="px-3 py-2">{b.financialYearLabel}</td>
                      <td className="px-3 py-2 font-medium">
                        {b.baselineValue ? `${b.baselineValue} ${b.unitOfMeasure}` : (b.baselineText ?? '—')}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600">{b.sourceReference}</td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                          {b.auditStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {canDraft ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleConfigureTarget}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h4 className="text-xs font-semibold text-slate-900">
                  Configure SDBIP Target (Draft Version Only)
                </h4>
                {selectedVersion && selectedVersion.status !== 'draft' ? (
                  <p className="mt-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                    Selected SDBIP version <strong>v{selectedVersion.versionNumber}</strong> is{' '}
                    <strong>{selectedVersion.status}</strong> and locked. Switch to a draft SDBIP version to
                    add or edit targets.
                  </p>
                ) : (
                  <>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      <select
                        required
                        value={tgtIndVerId}
                        onChange={(e) => {
                          setTgtIndVerId(e.target.value);
                        }}
                        className="sm:col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        <option value="">Select Indicator Version…</option>
                        {allIndicatorVersions.map((iv) => (
                          <option key={iv.id} value={iv.id}>
                            {iv.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={tgtPeriodType}
                        onChange={(e) => {
                          setTgtPeriodType(e.target.value as TargetPeriodType);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        <option value="quarterly">quarterly</option>
                        <option value="annual">annual</option>
                        <option value="monthly">monthly</option>
                      </select>
                      <input
                        required
                        placeholder="Period Code (Q1, Q2, FY2026/27)"
                        value={tgtPeriodCode}
                        onChange={(e) => {
                          setTgtPeriodCode(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        required
                        placeholder="Period Start (YYYY-MM-DD)"
                        value={tgtPeriodStart}
                        onChange={(e) => {
                          setTgtPeriodStart(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        required
                        placeholder="Period End (YYYY-MM-DD)"
                        value={tgtPeriodEnd}
                        onChange={(e) => {
                          setTgtPeriodEnd(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Target Value (e.g. 85.0000)"
                        value={tgtValue}
                        onChange={(e) => {
                          setTgtValue(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Budget Vote Ref (optional)"
                        value={tgtBudgetRef}
                        onChange={(e) => {
                          setTgtBudgetRef(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Threshold Min (optional)"
                        value={tgtMin}
                        onChange={(e) => {
                          setTgtMin(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Threshold Max (optional)"
                        value={tgtMax}
                        onChange={(e) => {
                          setTgtMax(e.target.value);
                        }}
                        className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Allocated Budget ZAR (optional)"
                        value={tgtBudgetZar}
                        onChange={(e) => {
                          setTgtBudgetZar(e.target.value);
                        }}
                        className="sm:col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !selectedVersion}
                      className="mt-3 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      Save Indicator Target
                    </button>
                  </>
                )}
              </form>

              <form
                onSubmit={handleConfigureBaseline}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h4 className="text-xs font-semibold text-slate-900">Configure Prior-Year Baseline</h4>
                <div className="mt-2.5 grid gap-2">
                  <select
                    required
                    value={baseIndId}
                    onChange={(e) => {
                      setBaseIndId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select Indicator…</option>
                    {indicators.map((ind) => (
                      <option key={ind.id} value={ind.id}>
                        {ind.code} — {ind.name}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    type="number"
                    placeholder="Baseline FY End (e.g. 2026)"
                    value={baseFyEnd}
                    onChange={(e) => {
                      setBaseFyEnd(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    placeholder="Baseline Value (e.g. 76.5000)"
                    value={baseVal}
                    onChange={(e) => {
                      setBaseVal(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    placeholder="Source Reference (e.g. SYNTH-APR-FY2025-26)"
                    value={baseSrcRef}
                    onChange={(e) => {
                      setBaseSrcRef(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-3 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  Save Indicator Baseline
                </button>
              </form>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* VIEW 4: ORGANISATIONAL SCORECARDS */}
      {activeView === 'scorecards' ? (
        <div className="space-y-4">
          {scorecards.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              No organisational scorecards configured yet.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {scorecards.map((sc) => (
                <div key={sc.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      <span className="font-mono text-xs font-semibold text-slate-900">{sc.code}</span>
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                        {SCORECARD_TYPE_LABELS[sc.scorecardType]}
                      </span>
                    </div>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      {sc.allowCompositeScore
                        ? `Composite: ${sc.compositeMethodologyRef ?? 'Approved'}`
                        : 'Composite Scoring Disabled (§15)'}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-semibold text-slate-900">{sc.name}</h3>
                  {sc.description ? <p className="mt-0.5 text-xs text-slate-600">{sc.description}</p> : null}
                  <p className="mt-1 text-[11px] text-slate-500">
                    Bound to SDBIP: {sc.performancePlanCode} v{sc.performancePlanVersionNumber} ·{' '}
                    {sc.indicatorEntries.length} indicators
                  </p>
                </div>
              ))}
            </div>
          )}

          {canDraft && selectedVersion ? (
            <form
              onSubmit={handleUpsertScorecard}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Plus className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                Configure Organisational Scorecard (Bound to {selectedVersion.planCode} v
                {selectedVersion.versionNumber})
              </h4>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                <input
                  required
                  placeholder="Scorecard Code (e.g. SC-NMA-ENG-27)"
                  value={scCode}
                  onChange={(e) => {
                    setScCode(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  placeholder="Scorecard Name"
                  value={scName}
                  onChange={(e) => {
                    setScName(e.target.value);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={scType}
                  onChange={(e) => {
                    setScType(e.target.value as ScorecardType);
                  }}
                  className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="municipal_executive">Municipal Executive</option>
                  <option value="departmental">Departmental</option>
                  <option value="municipal_entity">Municipal Entity</option>
                  <option value="regional">Regional</option>
                  <option value="ward">Ward-Level Operational</option>
                  <option value="strategic_programme">Strategic Programme</option>
                </select>
                <input
                  placeholder="Description (optional)"
                  value={scDesc}
                  onChange={(e) => {
                    setScDesc(e.target.value);
                  }}
                  className="sm:col-span-3 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="mt-3 rounded bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                Save Organisational Scorecard
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
