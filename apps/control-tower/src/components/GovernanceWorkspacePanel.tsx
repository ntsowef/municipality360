'use client';

import {
  AlertTriangle,
  Archive,
  BarChart3,
  BookOpenCheck,
  Calculator,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  FileCheck2,
  FolderCheck,
  FolderKanban,
  Gauge,
  GitBranch,
  Landmark,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { GovernanceCalculationPanel } from '@/components/GovernanceCalculationPanel';
import { GovernanceEvidencePanel } from '@/components/GovernanceEvidencePanel';
import { GovernanceSdbipPanel } from '@/components/GovernanceSdbipPanel';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ApproveStrategicPlanVersionDocument,
  CreateStrategicPlanDocument,
  CreateStrategicPlanVersionDocument,
  GovernanceKeyPerformanceAreasDocument,
  GovernanceOverviewDocument,
  GovernanceStrategicObjectivesDocument,
  GovernanceStrategicPlansDocument,
  GovernanceStrategicProgrammesDocument,
  ImportSyntheticGovernanceBaselineDocument,
  LinkObjectiveToProgrammeDocument,
  SubmitStrategicPlanVersionDocument,
  UpsertKeyPerformanceAreaDocument,
  UpsertStrategicObjectiveDocument,
  UpsertStrategicProgrammeDocument,
  type GovernanceKeyPerformanceAreasQuery,
  type GovernanceOverviewQuery,
  type GovernanceStrategicObjectivesQuery,
  type GovernanceStrategicPlansQuery,
  type GovernanceStrategicProgrammesQuery,
  type ProgrammeStatus,
  type StrategicPlanType,
} from '@/lib/queries';

export interface GovernanceWorkspacePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles?: readonly string[];
  fetchImpl?: typeof fetch;
}

type GovTab =
  | 'overview'
  | 'plans'
  | 'objectives'
  | 'programmes'
  | 'sdbip_plans'
  | 'indicators'
  | 'targets'
  | 'scorecards'
  | 'calculations'
  | 'submissions'
  | 'scorecard_eval'
  | 'budget_perf'
  | 'evidence_portfolios'
  | 'evidence_verification'
  | 'report_snapshots';
type OverviewData = GovernanceOverviewQuery['governanceOverview'];
type PlanNode = GovernanceStrategicPlansQuery['strategicPlans']['edges'][number]['node'];
type PlanVersionNode = PlanNode['versions'][number];
type KpaNode = GovernanceKeyPerformanceAreasQuery['keyPerformanceAreas'][number];
type ObjectiveNode = GovernanceStrategicObjectivesQuery['strategicObjectives'][number];
type ProgrammeNode = GovernanceStrategicProgrammesQuery['strategicProgrammes'][number];

const PLAN_TYPE_LABELS: Record<StrategicPlanType, string> = {
  idp: 'IDP (Multi-Year)',
  municipal_strategy: 'Municipal Strategy',
  departmental_strategy: 'Departmental Strategy',
  sector_plan: 'Sector Plan',
};

const METRO_OPTIONS = ['NMA', 'JHB', 'CPT', 'EKU', 'ETH', 'TSH', 'BUF', 'MAN'] as const;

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
    case 'superseded':
    case 'retired':
      return 'bg-slate-200 text-slate-700 border-slate-300';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function GovernanceWorkspacePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles = [],
  fetchImpl,
}: GovernanceWorkspacePanelProps) {
  const permSet = new Set(permissions);
  const roleSet = new Set(roles);
  const canManage = permSet.has('governance:manage') || roleSet.has('tenant_admin');
  const canDraft = canManage || roleSet.has('analyst');
  const canApprove = permSet.has('governance:approve') || roleSet.has('tenant_admin');

  const [subTab, setSubTab] = useState<GovTab>('overview');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [plans, setPlans] = useState<PlanNode[]>([]);
  const [kpas, setKpas] = useState<KpaNode[]>([]);
  const [objectives, setObjectives] = useState<ObjectiveNode[]>([]);
  const [programmes, setProgrammes] = useState<ProgrammeNode[]>([]);

  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [planTypeFilter, setPlanTypeFilter] = useState<string>('');
  const [searchText, setSearchText] = useState('');
  const [metroCode, setMetroCode] = useState<string>('NMA');

  // Create Strategic Plan form state
  const [newPlanCode, setNewPlanCode] = useState('');
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanType, setNewPlanType] = useState<StrategicPlanType>('idp');
  const [newCycleStart, setNewCycleStart] = useState('2026');
  const [newCycleEnd, setNewCycleEnd] = useState('2030');
  const [newVersionTitle, setNewVersionTitle] = useState('5-Year Municipal IDP Draft');
  const [newVision, setNewVision] = useState('');
  const [newMission, setNewMission] = useState('');
  const [newEffectiveFrom, setNewEffectiveFrom] = useState('2025-07-01');
  const [newEffectiveTo, setNewEffectiveTo] = useState('2030-06-30');

  // Approval dialog state (inline per version)
  const [approvingVersionId, setApprovingVersionId] = useState<string | null>(null);
  const [resolutionRef, setResolutionRef] = useState('');
  const [approvalNotes, setApprovalNotes] = useState('');

  // Quick KPA / Objective / Programme / Link forms (active on editable draft version)
  const [kpaCode, setKpaCode] = useState('');
  const [kpaName, setKpaName] = useState('');
  const [kpaWeight, setKpaWeight] = useState('20.00');

  const [objCode, setObjCode] = useState('');
  const [objName, setObjName] = useState('');
  const [objKpaId, setObjKpaId] = useState('');
  const [objDept, setObjDept] = useState('Water & Sanitation Services');
  const [objBudget, setObjBudget] = useState('120000000.00');

  const [prgCode, setPrgCode] = useState('');
  const [prgName, setPrgName] = useState('');
  const [prgDept, setPrgDept] = useState('Water & Sanitation Services');
  const [prgBudgetRef, setPrgBudgetRef] = useState('SYNTH-VOTE-01');
  const [prgAlloc, setPrgAlloc] = useState('95000000.00');
  const [prgStatus, setPrgStatus] = useState<ProgrammeStatus>('planned');

  const [linkObjId, setLinkObjId] = useState('');
  const [linkPrgId, setLinkPrgId] = useState('');
  const [linkNotes, setLinkNotes] = useState('');

  const allVersions: (PlanVersionNode & { planCode: string; planName: string })[] = plans.flatMap((p) =>
    p.versions.map((v) => ({ ...v, planCode: p.code, planName: p.name })),
  );
  const selectedVersion = allVersions.find((v) => v.id === selectedVersionId) ?? allVersions[0] ?? null;

  const loadWorkspace = useCallback(
    async (preserveFeedback = false) => {
      setLoading(true);
      setError(null);
      if (!preserveFeedback) setFeedback(null);

      try {
        const [ovRes, plansRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceOverviewDocument,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceStrategicPlansDocument,
            variables: {
              planType: planTypeFilter ? (planTypeFilter as StrategicPlanType) : null,
              search: searchText.trim() || null,
              first: 50,
            },
            fetchImpl,
          }),
        ]);

        const planNodes = plansRes.strategicPlans.edges.map((e) => e.node);
        setOverview(ovRes.governanceOverview);
        setPlans(planNodes);

        const flatVersions = planNodes.flatMap((p) => p.versions);
        const resolvedVersionId =
          selectedVersionId && flatVersions.some((v) => v.id === selectedVersionId)
            ? selectedVersionId
            : (flatVersions[0]?.id ?? '');
        if (resolvedVersionId && resolvedVersionId !== selectedVersionId) {
          setSelectedVersionId(resolvedVersionId);
        }

        const [kpaRes, objRes, prgRes] = await Promise.all([
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceKeyPerformanceAreasDocument,
            variables: { planVersionId: resolvedVersionId || null, search: searchText.trim() || null },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceStrategicObjectivesDocument,
            variables: { planVersionId: resolvedVersionId || null, search: searchText.trim() || null },
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            accessToken,
            tenantSlug,
            document: GovernanceStrategicProgrammesDocument,
            variables: { planVersionId: resolvedVersionId || null, search: searchText.trim() || null },
            fetchImpl,
          }),
        ]);

        setKpas(kpaRes.keyPerformanceAreas);
        setObjectives(objRes.strategicObjectives);
        setProgrammes(prgRes.strategicProgrammes);
      } catch (err) {
        const msg =
          err instanceof GraphqlClientError ? err.message : 'Unable to load M360 Governance workspace.';
        setError(msg);
      } finally {
        setLoading(false);
      }
    },
    [accessToken, apiUrl, fetchImpl, planTypeFilter, searchText, selectedVersionId, tenantSlug],
  );

  useEffect(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  const runMutation = async (action: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const msg = await action();
      setFeedback(msg);
      await loadWorkspace(true);
    } catch (err) {
      setError(err instanceof GraphqlClientError ? err.message : 'Governance operation failed.');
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
        document: ImportSyntheticGovernanceBaselineDocument,
        variables: { input: { metroCode } },
        fetchImpl,
      });
      const r = res.importSyntheticGovernanceBaseline;
      return `Imported synthetic ${r.metroCode} governance baseline: ${r.plansImported} plans, ${r.versionsImported} versions, ${r.kpasImported} KPAs, ${r.objectivesImported} objectives, ${r.programmesImported} programmes, ${r.linksImported} links.`;
    });
  };

  const handleCreatePlan = (e: SyntheticEvent) => {
    e.preventDefault();
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CreateStrategicPlanDocument,
        variables: {
          input: {
            code: newPlanCode.trim(),
            name: newPlanName.trim(),
            planType: newPlanType,
            cycleStartYear: Number(newCycleStart),
            cycleEndYear: Number(newCycleEnd),
            initialVersionTitle: newVersionTitle.trim(),
            vision: newVision.trim() || null,
            mission: newMission.trim() || null,
            effectiveFrom: newEffectiveFrom,
            effectiveTo: newEffectiveTo || null,
            isDemonstrationPlan: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      const created = res.createStrategicPlan;
      setNewPlanCode('');
      setNewPlanName('');
      setNewVision('');
      setNewMission('');
      if (created.versions[0]?.id) setSelectedVersionId(created.versions[0].id);
      return `Created strategic plan '${created.code}' (${created.cycleLabel}) with draft v1.`;
    });
  };

  const handleCreateAmendmentVersion = (plan: PlanNode, sourceVersion: PlanVersionNode) => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: CreateStrategicPlanVersionDocument,
        variables: {
          input: {
            strategicPlanId: plan.id,
            title: `${plan.name} — Amendment Draft`,
            vision: sourceVersion.vision,
            mission: sourceVersion.mission,
            effectiveFrom: '2026-07-01',
            effectiveTo: sourceVersion.effectiveTo,
            amendmentReason: 'Draft amendment cloned from prior version via Control Tower.',
            cloneFromVersionId: sourceVersion.id,
            isDemonstrationPlan: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      const ver = res.createStrategicPlanVersion;
      setSelectedVersionId(ver.id);
      return `Created draft amendment v${ver.versionNumber} (${ver.kpaCount} KPAs, ${ver.objectiveCount} objectives, ${ver.programmeCount} programmes cloned).`;
    });
  };

  const handleSubmitVersion = (versionId: string) => {
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: SubmitStrategicPlanVersionDocument,
        variables: { planVersionId: versionId },
        fetchImpl,
      });
      return `Submitted version v${res.submitStrategicPlanVersion.versionNumber} for independent maker-checker approval.`;
    });
  };

  const handleApproveVersion = (e: SyntheticEvent, versionId: string) => {
    e.preventDefault();
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: ApproveStrategicPlanVersionDocument,
        variables: {
          input: {
            planVersionId: versionId,
            councilResolutionRef: resolutionRef.trim(),
            approvalNotes: approvalNotes.trim() || null,
            supersedePriorApproved: true,
            markAsAmended: false,
          },
        },
        fetchImpl,
      });
      setApprovingVersionId(null);
      setResolutionRef('');
      setApprovalNotes('');
      return `Approved version v${res.approveStrategicPlanVersion.versionNumber} (${res.approveStrategicPlanVersion.councilResolutionRef ?? 'resolved'}). Historical versions preserved as superseded.`;
    });
  };

  const handleUpsertKpa = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!selectedVersion) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertKeyPerformanceAreaDocument,
        variables: {
          input: {
            planVersionId: selectedVersion.id,
            code: kpaCode.trim(),
            name: kpaName.trim(),
            weightPct: kpaWeight.trim() || null,
            isDemonstrationKpa: true,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setKpaCode('');
      setKpaName('');
      return `Saved Key Performance Area '${res.upsertKeyPerformanceArea.code}'.`;
    });
  };

  const handleUpsertObjective = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!selectedVersion || !objKpaId) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertStrategicObjectiveDocument,
        variables: {
          input: {
            planVersionId: selectedVersion.id,
            keyPerformanceAreaId: objKpaId,
            code: objCode.trim(),
            name: objName.trim(),
            responsibleDepartment: objDept.trim(),
            indicativeBudgetZar: objBudget.trim() || null,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setObjCode('');
      setObjName('');
      return `Saved Strategic Objective '${res.upsertStrategicObjective.code}'.`;
    });
  };

  const handleUpsertProgramme = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!selectedVersion) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: UpsertStrategicProgrammeDocument,
        variables: {
          input: {
            planVersionId: selectedVersion.id,
            code: prgCode.trim(),
            name: prgName.trim(),
            responsibleDepartment: prgDept.trim(),
            budgetReference: prgBudgetRef.trim() || null,
            indicativeAllocationZar: prgAlloc.trim() || null,
            status: prgStatus,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setPrgCode('');
      setPrgName('');
      return `Saved Strategic Programme '${res.upsertStrategicProgramme.code}'.`;
    });
  };

  const handleLinkObjectiveProgramme = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!linkObjId || !linkPrgId) return;
    void runMutation(async () => {
      const res = await graphqlRequest({
        apiUrl,
        accessToken,
        tenantSlug,
        document: LinkObjectiveToProgrammeDocument,
        variables: {
          input: {
            strategicObjectiveId: linkObjId,
            strategicProgrammeId: linkPrgId,
            contributionNotes: linkNotes.trim() || null,
            isSynthetic: true,
          },
        },
        fetchImpl,
      });
      setLinkNotes('');
      return `Linked objective '${res.linkObjectiveToProgramme.objectiveCode}' to programme '${res.linkObjectiveToProgramme.programmeCode}'.`;
    });
  };

  return (
    <div className="space-y-5">
      {/* Header & Navigation */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <BookOpenCheck className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-900">
                M360 Governance — Strategic Planning &amp; IDP Foundation
              </h2>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                Phase 5 · Sprints 1–4
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Independently licensable municipal IDP versioning, configurable KPAs, strategic objectives,
              programmes, departmental ownership, and maker-checker approval governance.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadWorkspace(false);
            }}
            disabled={loading || busy}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>

        {/* C7 / C9 / C10 Transparency Banner */}
        <div
          role="note"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <div>
            <span className="font-semibold">Governance Assurance &amp; Synthetic Data Notice:</span>{' '}
            {overview?.hasSyntheticData || overview?.isDemonstrationBaseline
              ? 'This workspace contains labelled synthetic demonstration plans, KPAs, and indicative budgets (isSynthetic = true). '
              : ''}
            Municipal360 complements official municipal IDP/SDBIP systems and makes no claim of National
            Treasury certification, government endorsement, or independent statutory verification authority
            (AGENTS.md C7, C9, C10).
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3" role="tablist">
          {(
            [
              { id: 'overview', label: 'Overview & IDP Control', icon: ShieldCheck },
              { id: 'plans', label: 'Strategic Plans & IDP Versions', icon: GitBranch },
              { id: 'objectives', label: 'KPAs & Strategic Objectives', icon: ClipboardList },
              { id: 'programmes', label: 'Programmes, Initiatives & Alignment', icon: FolderKanban },
              { id: 'sdbip_plans', label: 'SDBIP Management', icon: CalendarRange },
              { id: 'indicators', label: 'Indicators & Versions', icon: Gauge },
              { id: 'targets', label: 'Baselines & Targets', icon: Target },
              { id: 'scorecards', label: 'Organisational Scorecards', icon: BarChart3 },
              { id: 'calculations', label: 'Performance Calculations', icon: Calculator },
              { id: 'submissions', label: 'Submissions & Approvals', icon: ClipboardCheck },
              { id: 'scorecard_eval', label: 'Scorecard Evaluation', icon: ShieldCheck },
              { id: 'budget_perf', label: 'Budget Performance', icon: Landmark },
              { id: 'evidence_portfolios', label: 'Portfolio of Evidence', icon: FolderCheck },
              { id: 'evidence_verification', label: 'Evidence Verification', icon: FileCheck2 },
              { id: 'report_snapshots', label: 'Report Snapshots', icon: Archive },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={subTab === tab.id}
                onClick={() => {
                  setSubTab(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  subTab === tab.id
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

      {/* TAB 1: Overview */}
      {subTab === 'overview' ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Strategic Plans / IDPs</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalPlans ?? 0}</p>
              <p className="mt-0.5 text-xs text-slate-500">{overview?.idpPlans ?? 0} Multi-Year IDPs</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Approved / Active Versions</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-700">
                {overview?.approvedVersions ?? 0}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {overview?.draftVersions ?? 0} draft · {overview?.inReviewVersions ?? 0} in review ·{' '}
                {overview?.supersededVersions ?? 0} superseded
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">KPAs &amp; Strategic Objectives</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{overview?.totalObjectives ?? 0}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Across {overview?.totalKpas ?? 0} configurable KPAs
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Programmes &amp; Indicative Budget</p>
              <p className="mt-1 text-xl font-semibold text-slate-900">
                {formatZar(overview?.totalIndicativeAllocationZar)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {overview?.totalProgrammes ?? 0} programmes · {overview?.totalInitiatives ?? 0} initiatives ·{' '}
                {overview?.totalObjectiveProgrammeLinks ?? 0} links
              </p>
            </div>
          </div>

          {canManage ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Sparkles className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    Synthetic 8-Metro IDP Baseline Importer (Idempotent)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Loads deterministic zero-PII demonstration IDP, KPA, objective, programme, and initiative
                    fixtures for any of South Africa&apos;s eight metropolitan municipalities.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Synthetic governance metro code"
                    value={metroCode}
                    onChange={(e) => {
                      setMetroCode(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    {METRO_OPTIONS.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleImportSynthetic}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Import Synthetic Baseline
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: Strategic Plans & IDP Versions */}
      {subTab === 'plans' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <select
              aria-label="Filter by strategic plan type"
              value={planTypeFilter}
              onChange={(e) => {
                setPlanTypeFilter(e.target.value);
              }}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">All plan types</option>
              <option value="idp">IDP (Multi-Year)</option>
              <option value="municipal_strategy">Municipal Strategy</option>
              <option value="departmental_strategy">Departmental Strategy</option>
              <option value="sector_plan">Sector Plan</option>
            </select>
            <input
              type="search"
              placeholder="Search plans by code, title, or entity..."
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
              }}
              className="min-w-[220px] flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-800"
            />
          </div>

          {plans.length === 0 && !loading ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              No strategic plans configured yet. Create a plan below or import a synthetic metro baseline.
            </div>
          ) : null}

          {plans.map((plan) => (
            <div key={plan.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-emerald-800">{plan.code}</span>
                    <h3 className="text-sm font-semibold text-slate-900">{plan.name}</h3>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      {PLAN_TYPE_LABELS[plan.planType]}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-700">
                      {plan.cycleLabel}
                    </span>
                    {plan.isSynthetic ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        Synthetic Demo
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {plan.municipalEntity ? `Entity: ${plan.municipalEntity} · ` : ''}
                    {plan.ownerOrgUnitName
                      ? `Owner Unit: ${plan.ownerOrgUnitName} (${plan.ownerOrgUnitCode ?? ''})`
                      : 'Municipal-wide scope'}
                  </p>
                </div>
                {canDraft && plan.versions[0] ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const latestVer = plan.versions[0];
                      if (latestVer) handleCreateAmendmentVersion(plan, latestVer);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    Clone New Amendment Draft
                  </button>
                ) : null}
              </div>

              <div className="mt-3 space-y-2.5">
                {plan.versions.map((ver) => {
                  const isOwnSubmission =
                    ver.submittedBy !== null &&
                    ver.submittedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
                  return (
                    <div key={ver.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-800">v{ver.versionNumber}</span>
                          <span className="font-medium text-slate-900">{ver.title}</span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionBadgeClass(ver.status)}`}
                          >
                            {ver.status}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {ver.effectiveFrom} → {ver.effectiveTo ?? 'open'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedVersionId(ver.id);
                              setSubTab('objectives');
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Inspect ({ver.kpaCount} KPAs / {ver.objectiveCount} Obj / {ver.programmeCount}{' '}
                            Prg)
                          </button>
                          {canDraft && ver.status === 'draft' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                handleSubmitVersion(ver.id);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-sky-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-800"
                            >
                              <Send className="h-3 w-3" aria-hidden="true" />
                              Submit for Approval
                            </button>
                          ) : null}
                          {canApprove && ver.status === 'in_review' ? (
                            <button
                              type="button"
                              disabled={busy || isOwnSubmission}
                              title={
                                isOwnSubmission
                                  ? 'Maker-checker SoD: submitter cannot approve own version'
                                  : 'Approve submitted strategic plan version'
                              }
                              onClick={() => {
                                setApprovingVersionId(ver.id);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              {isOwnSubmission ? 'SoD: Independent Approver Required' : 'Approve Version'}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {ver.vision ? (
                        <p className="mt-1.5 text-slate-600">
                          <span className="font-medium text-slate-800">Vision:</span> {ver.vision}
                        </p>
                      ) : null}
                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                        <span>SHA-256: {ver.snapshotSha256.slice(0, 16)}…</span>
                        {ver.councilResolutionRef ? (
                          <span>Resolution: {ver.councilResolutionRef}</span>
                        ) : null}
                        {ver.approvedBy ? <span>Approved by: {ver.approvedBy}</span> : null}
                      </div>

                      {approvingVersionId === ver.id ? (
                        <form
                          onSubmit={(e) => {
                            handleApproveVersion(e, ver.id);
                          }}
                          className="mt-3 flex flex-wrap items-end gap-2 rounded-md border border-emerald-200 bg-white p-2.5"
                        >
                          <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-700">
                            Council Resolution Ref
                            <input
                              required
                              value={resolutionRef}
                              onChange={(e) => {
                                setResolutionRef(e.target.value);
                              }}
                              placeholder="SYNTH-COUNCIL-2026-01"
                              className="rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-1 flex-col gap-1 text-[11px] font-medium text-slate-700">
                            Approval Notes
                            <input
                              value={approvalNotes}
                              onChange={(e) => {
                                setApprovalNotes(e.target.value);
                              }}
                              placeholder="Optional council verification note"
                              className="rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                          </label>
                          <button
                            type="submit"
                            disabled={busy}
                            className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            Confirm Approval
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setApprovingVersionId(null);
                            }}
                            className="rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600"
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

          {canDraft ? (
            <form
              onSubmit={handleCreatePlan}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Plus className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Register New Strategic Plan / IDP
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Plan Code
                  <input
                    required
                    value={newPlanCode}
                    onChange={(e) => {
                      setNewPlanCode(e.target.value);
                    }}
                    placeholder="IDP-2026-2030"
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Plan Name
                  <input
                    required
                    value={newPlanName}
                    onChange={(e) => {
                      setNewPlanName(e.target.value);
                    }}
                    placeholder="5-Year Integrated Development Plan"
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Plan Type
                  <select
                    value={newPlanType}
                    onChange={(e) => {
                      setNewPlanType(e.target.value as StrategicPlanType);
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    <option value="idp">IDP (Multi-Year)</option>
                    <option value="municipal_strategy">Municipal Strategy</option>
                    <option value="departmental_strategy">Departmental Strategy</option>
                    <option value="sector_plan">Sector Plan</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Initial Version Title
                  <input
                    required
                    value={newVersionTitle}
                    onChange={(e) => {
                      setNewVersionTitle(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Cycle Start FY End
                  <input
                    type="number"
                    required
                    value={newCycleStart}
                    onChange={(e) => {
                      setNewCycleStart(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Cycle End FY End
                  <input
                    type="number"
                    required
                    value={newCycleEnd}
                    onChange={(e) => {
                      setNewCycleEnd(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Effective From
                  <input
                    type="date"
                    required
                    value={newEffectiveFrom}
                    onChange={(e) => {
                      setNewEffectiveFrom(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
                  Effective To
                  <input
                    type="date"
                    value={newEffectiveTo}
                    onChange={(e) => {
                      setNewEffectiveTo(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700 sm:col-span-2">
                  Vision Statement
                  <input
                    value={newVision}
                    onChange={(e) => {
                      setNewVision(e.target.value);
                    }}
                    placeholder="Municipal strategic vision statement..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700 sm:col-span-2">
                  Mission Statement
                  <input
                    value={newMission}
                    onChange={(e) => {
                      setNewMission(e.target.value);
                    }}
                    placeholder="Municipal strategic mission statement..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <div className="mt-3">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Create Strategic Plan (Draft v1)
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* TAB 3: KPAs & Strategic Objectives */}
      {subTab === 'objectives' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <span>Plan Version</span>
              <select
                aria-label="Select strategic plan version"
                value={selectedVersion?.id ?? ''}
                onChange={(e) => {
                  setSelectedVersionId(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
              >
                {allVersions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.planCode} v{v.versionNumber} ({v.status}) — {v.title}
                  </option>
                ))}
              </select>
            </label>
            {selectedVersion ? (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${versionBadgeClass(selectedVersion.status)}`}
              >
                {selectedVersion.status === 'draft' ? 'Editable Draft' : `Locked (${selectedVersion.status})`}
              </span>
            ) : null}
          </div>

          {/* KPAs Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">Key Performance Areas ({kpas.length})</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Code</th>
                    <th className="pb-2 pr-3 font-medium">Key Performance Area</th>
                    <th className="pb-2 pr-3 font-medium">Weight</th>
                    <th className="pb-2 pr-3 font-medium">Objectives</th>
                    <th className="pb-2 font-medium">Classification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {kpas.map((kpa) => (
                    <tr key={kpa.id}>
                      <td className="py-2 pr-3 font-mono font-semibold text-emerald-800">{kpa.code}</td>
                      <td className="py-2 pr-3 font-medium text-slate-900">{kpa.name}</td>
                      <td className="py-2 pr-3 font-mono text-slate-700">
                        {kpa.weightPct ? `${kpa.weightPct}%` : '—'}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{kpa.objectiveCount}</td>
                      <td className="py-2 text-slate-600">
                        {kpa.isDemonstrationKpa ? 'Demonstration KPA' : 'Council-Adopted KPA'}
                      </td>
                    </tr>
                  ))}
                  {kpas.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-slate-500">
                        No KPAs defined for this plan version yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* Objectives Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Strategic Objectives &amp; Departmental Ownership ({objectives.length})
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Code</th>
                    <th className="pb-2 pr-3 font-medium">KPA</th>
                    <th className="pb-2 pr-3 font-medium">Strategic Objective</th>
                    <th className="pb-2 pr-3 font-medium">Responsible Department / Unit</th>
                    <th className="pb-2 pr-3 font-medium">Indicative Budget</th>
                    <th className="pb-2 font-medium">Linked Programmes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {objectives.map((obj) => (
                    <tr key={obj.id}>
                      <td className="py-2 pr-3 font-mono font-semibold text-emerald-800">{obj.code}</td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{obj.keyPerformanceAreaCode}</td>
                      <td className="py-2 pr-3">
                        <div className="font-medium text-slate-900">{obj.name}</div>
                        {obj.expectedOutcome ? (
                          <div className="text-[11px] text-slate-500">{obj.expectedOutcome}</div>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        <div>{obj.responsibleDepartment}</div>
                        {obj.ownerOrgUnitCode ? (
                          <div className="font-mono text-[11px] text-slate-500">
                            OrgUnit: {obj.ownerOrgUnitCode}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-800">
                        {formatZar(obj.indicativeBudgetZar)}
                      </td>
                      <td className="py-2">
                        {obj.linkedProgrammes.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {obj.linkedProgrammes.map((lp) => (
                              <span
                                key={lp.id}
                                className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] text-emerald-800"
                              >
                                {lp.targetCode}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">Unlinked</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {objectives.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No strategic objectives recorded for this plan version yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {canDraft && selectedVersion?.status === 'draft' ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleUpsertKpa}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h4 className="text-xs font-semibold text-slate-900">Add / Update KPA on Draft</h4>
                <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                  <input
                    required
                    placeholder="KPA Code"
                    value={kpaCode}
                    onChange={(e) => {
                      setKpaCode(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    placeholder="KPA Name"
                    value={kpaName}
                    onChange={(e) => {
                      setKpaName(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    placeholder="Weight %"
                    value={kpaWeight}
                    onChange={(e) => {
                      setKpaWeight(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-2.5 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  Save KPA
                </button>
              </form>

              <form
                onSubmit={handleUpsertObjective}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h4 className="text-xs font-semibold text-slate-900">Add / Update Strategic Objective</h4>
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  <select
                    required
                    value={objKpaId}
                    onChange={(e) => {
                      setObjKpaId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select KPA…</option>
                    {kpas.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.code} — {k.name}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    placeholder="Objective Code"
                    value={objCode}
                    onChange={(e) => {
                      setObjCode(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    placeholder="Objective Name"
                    value={objName}
                    onChange={(e) => {
                      setObjName(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    required
                    placeholder="Responsible Department"
                    value={objDept}
                    onChange={(e) => {
                      setObjDept(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    placeholder="Indicative Budget ZAR"
                    value={objBudget}
                    onChange={(e) => {
                      setObjBudget(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-2.5 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  Save Strategic Objective
                </button>
              </form>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4: Programmes, Initiatives & Objective Alignment */}
      {subTab === 'programmes' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Strategic Programmes &amp; Initiatives ({programmes.length})
            </h3>
            <div className="mt-3 space-y-3">
              {programmes.map((prg) => (
                <div key={prg.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-emerald-800">{prg.code}</span>
                      <span className="font-semibold text-slate-900">{prg.name}</span>
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] text-slate-700">
                        {prg.status}
                      </span>
                    </div>
                    <div className="font-mono font-medium text-slate-800">
                      {formatZar(prg.indicativeAllocationZar)}
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                    <span>Dept: {prg.responsibleDepartment}</span>
                    {prg.budgetReference ? <span>Budget Ref: {prg.budgetReference}</span> : null}
                    {prg.startDate ? (
                      <span>
                        Window: {prg.startDate} → {prg.endDate ?? 'open'}
                      </span>
                    ) : null}
                  </div>
                  {prg.linkedObjectives.length > 0 ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-slate-500">Aligned Objectives:</span>
                      {prg.linkedObjectives.map((lo) => (
                        <span
                          key={lo.id}
                          className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-800"
                        >
                          {lo.targetCode}
                          {lo.allocationWeightPct ? ` (${lo.allocationWeightPct}%)` : ''}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {prg.initiatives.length > 0 ? (
                    <div className="mt-2.5 border-t border-slate-200 pt-2">
                      <div className="text-[11px] font-medium text-slate-600">
                        Initiatives ({prg.initiatives.length}):
                      </div>
                      <ul className="mt-1 space-y-1">
                        {prg.initiatives.map((init) => (
                          <li key={init.id} className="flex flex-wrap justify-between gap-2 text-[11px]">
                            <span>
                              <span className="font-mono text-slate-700">{init.code}</span> — {init.name}{' '}
                              {init.wardCode ? (
                                <span className="text-slate-500">({init.wardCode})</span>
                              ) : null}
                            </span>
                            <span className="font-mono text-slate-600">
                              {init.status} · {formatZar(init.indicativeBudgetZar)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ))}
              {programmes.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No strategic programmes configured for this plan version yet.
                </p>
              ) : null}
            </div>
          </div>

          {canDraft && selectedVersion?.status === 'draft' ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleUpsertProgramme}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h4 className="text-xs font-semibold text-slate-900">Add / Update Strategic Programme</h4>
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  <input
                    required
                    placeholder="Programme Code"
                    value={prgCode}
                    onChange={(e) => {
                      setPrgCode(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    placeholder="Programme Name"
                    value={prgName}
                    onChange={(e) => {
                      setPrgName(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    placeholder="Responsible Department"
                    value={prgDept}
                    onChange={(e) => {
                      setPrgDept(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    placeholder="Budget Reference"
                    value={prgBudgetRef}
                    onChange={(e) => {
                      setPrgBudgetRef(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    placeholder="Indicative Allocation ZAR"
                    value={prgAlloc}
                    onChange={(e) => {
                      setPrgAlloc(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <select
                    value={prgStatus}
                    onChange={(e) => {
                      setPrgStatus(e.target.value as ProgrammeStatus);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="planned">planned</option>
                    <option value="active">active</option>
                    <option value="on_hold">on_hold</option>
                    <option value="completed">completed</option>
                    <option value="cancelled">cancelled</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-2.5 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  Save Strategic Programme
                </button>
              </form>

              <form
                onSubmit={handleLinkObjectiveProgramme}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Link2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  Link Objective to Programme
                </h4>
                <div className="mt-2.5 grid gap-2">
                  <select
                    required
                    value={linkObjId}
                    onChange={(e) => {
                      setLinkObjId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select Strategic Objective…</option>
                    {objectives.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.code} — {o.name}
                      </option>
                    ))}
                  </select>
                  <select
                    required
                    value={linkPrgId}
                    onChange={(e) => {
                      setLinkPrgId(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select Strategic Programme…</option>
                    {programmes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Contribution notes (optional)"
                    value={linkNotes}
                    onChange={(e) => {
                      setLinkNotes(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-2.5 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  Link Objective &amp; Programme
                </button>
              </form>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TABS 5–8: Phase 5 Sprint 2 — SDBIP, Indicators, Baselines, Targets & Scorecards */}
      {subTab === 'sdbip_plans' ||
      subTab === 'indicators' ||
      subTab === 'targets' ||
      subTab === 'scorecards' ? (
        <GovernanceSdbipPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          currentSubject={currentSubject}
          permissions={permissions}
          roles={roles}
          activeView={subTab}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* TABS 9–12: Phase 5 Sprint 3 — Declarative Calculations, Submissions, Scorecard Eval & Budget Performance */}
      {subTab === 'calculations' ||
      subTab === 'submissions' ||
      subTab === 'scorecard_eval' ||
      subTab === 'budget_perf' ? (
        <GovernanceCalculationPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          currentSubject={currentSubject}
          permissions={permissions}
          roles={roles}
          activeView={subTab}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* TABS 13–15: Phase 5 Sprint 4 — Portfolio of Evidence, Evidence Verification & Report Snapshots */}
      {subTab === 'evidence_portfolios' ||
      subTab === 'evidence_verification' ||
      subTab === 'report_snapshots' ? (
        <GovernanceEvidencePanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          currentSubject={currentSubject}
          permissions={permissions}
          roles={roles}
          activeView={subTab}
          fetchImpl={fetchImpl}
        />
      ) : null}
    </div>
  );
}
