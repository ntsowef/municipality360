'use client';

import { ArrowRight, Briefcase, ClipboardCheck, Lock, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  BusinessOpportunitiesDocument,
  CreateBusinessOpportunityDocument,
  RecordOpportunityAssessmentDocument,
  UpdateBusinessOpportunityDocument,
  type BusinessOpportunitiesQuery,
  type OpportunityEffort,
  type OpportunityRecommendation,
  type OpportunityStage,
} from '@/lib/queries';

type OpportunityNode = BusinessOpportunitiesQuery['businessOpportunities']['edges'][number]['node'];

const STAGES: readonly { code: OpportunityStage; label: string }[] = [
  { code: 'identified', label: 'Identified' },
  { code: 'researching', label: 'Researching' },
  { code: 'validated', label: 'Validated' },
  { code: 'qualified', label: 'Qualified' },
  { code: 'proposal_preparation', label: 'Proposal Prep' },
  { code: 'procurement_opportunity', label: 'Procurement Opp' },
  { code: 'won', label: 'Won' },
  { code: 'lost', label: 'Lost' },
  { code: 'archived', label: 'Archived' },
];

const M360_PRODUCTS = [
  'research',
  'connect',
  'revenue',
  'water',
  'energy',
  'waste',
  'fleet',
  'assets',
  'projects',
  'service',
  'governance',
] as const;

const METROS = ['JHB', 'EKU', 'TSH', 'BUF', 'NMA', 'CPT', 'ETH', 'MAN'] as const;

function stageBadgeClass(stage: OpportunityStage): string {
  if (stage === 'won') return 'bg-emerald-100 text-emerald-900';
  if (stage === 'lost') return 'bg-red-100 text-red-900';
  if (stage === 'archived') return 'bg-slate-200 text-slate-700';
  if (stage === 'procurement_opportunity' || stage === 'proposal_preparation') {
    return 'bg-indigo-100 text-indigo-900';
  }
  return 'bg-sky-100 text-sky-900';
}

function recBadgeClass(rec: OpportunityRecommendation): string {
  if (rec === 'go') return 'bg-emerald-100 text-emerald-900';
  if (rec === 'no_go') return 'bg-red-100 text-red-900';
  return 'bg-amber-100 text-amber-900';
}

export interface ResearchOpportunitiesPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  fetchImpl?: typeof fetch;
}

/**
 * Phase 2 Sprint 5 — Internal Splitz Smart Solutions Business Opportunity Management (§17 & §20).
 * Rendered ONLY for authorised internal users holding `internal_opportunity:manage` (`platform_admin`
 * or `internal_bd`) and strictly denied to all customer tenant roles by CASL PoliciesGuard.
 */
export function ResearchOpportunitiesPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  fetchImpl,
}: ResearchOpportunitiesPanelProps) {
  const [stageFilter, setStageFilter] = useState<OpportunityStage | ''>('');
  const [muniFilter, setMuniFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [includeSynthetic, setIncludeSynthetic] = useState(false);

  const [opportunities, setOpportunities] = useState<OpportunityNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Create form state
  const [showCreate, setShowCreate] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newMuni, setNewMuni] = useState('JHB');
  const [newTitle, setNewTitle] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [newIntervention, setNewIntervention] = useState('');
  const [newProduct, setNewProduct] = useState<string>('revenue');
  const [newEffort, setNewEffort] = useState<OpportunityEffort>('medium');
  const [newNextAction, setNewNextAction] = useState('');

  // Assessment form state
  const [assessTargetId, setAssessTargetId] = useState<string | null>(null);
  const [scoreNote, setScoreNote] = useState('');
  const [riskSummary, setRiskSummary] = useState('');
  const [recommendation, setRecommendation] = useState<OpportunityRecommendation>('go');
  const [nextSteps, setNextSteps] = useState('');

  const loadOpportunities = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: BusinessOpportunitiesDocument,
        variables: {
          ...(stageFilter ? { stage: stageFilter } : {}),
          ...(muniFilter ? { demarcationCode: muniFilter } : {}),
          ...(productFilter ? { targetProductCode: productFilter } : {}),
          includeSynthetic,
          first: 40,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setOpportunities(res.businessOpportunities.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load internal business opportunities.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, includeSynthetic, muniFilter, productFilter, stageFilter, tenantSlug]);

  useEffect(() => {
    void loadOpportunities();
  }, [loadOpportunities]);

  const stageCounts = useMemo(() => {
    const counts = new Map<OpportunityStage, number>();
    for (const s of STAGES) counts.set(s.code, 0);
    for (const opp of opportunities) {
      counts.set(opp.stage, (counts.get(opp.stage) ?? 0) + 1);
    }
    return counts;
  }, [opportunities]);

  async function handleCreate(e: React.SyntheticEvent) {
    e.preventDefault();
    setBusyId('create');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: CreateBusinessOpportunityDocument,
        variables: {
          input: {
            code: newCode.trim().toUpperCase(),
            demarcationCode: newMuni,
            title: newTitle.trim(),
            operationalProblem: newProblem.trim(),
            proposedIntervention: newIntervention.trim(),
            targetProductCode: newProduct,
            estimatedEffort: newEffort,
            ...(newNextAction.trim() ? { nextAction: newNextAction.trim() } : {}),
            isSynthetic: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setShowCreate(false);
      setNewCode('');
      setNewTitle('');
      setNewProblem('');
      setNewIntervention('');
      setNewNextAction('');
      await loadOpportunities();
      setFeedback({ kind: 'ok', message: 'Internal business opportunity created in Identified stage.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Creation failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleTransition(opportunityId: string, nextStage: OpportunityStage) {
    setBusyId(`${opportunityId}:${nextStage}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: UpdateBusinessOpportunityDocument,
        variables: {
          input: {
            opportunityId,
            stage: nextStage,
            activityNote: `Stage transitioned to ${nextStage} via Control Tower.`,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      await loadOpportunities();
      setFeedback({ kind: 'ok', message: `Opportunity transitioned to ${nextStage}.` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Transition failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRecordAssessment(e: React.SyntheticEvent) {
    e.preventDefault();
    if (!assessTargetId) return;
    setBusyId(`assess:${assessTargetId}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: RecordOpportunityAssessmentDocument,
        variables: {
          input: {
            opportunityId: assessTargetId,
            commercialScoreNote: scoreNote.trim(),
            riskSummary: riskSummary.trim(),
            goNoGoRecommendation: recommendation,
            recommendedNextSteps: nextSteps.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setAssessTargetId(null);
      setScoreNote('');
      setRiskSummary('');
      setNextSteps('');
      await loadOpportunities();
      setFeedback({
        kind: 'ok',
        message: `Commercial assessment (${recommendation.toUpperCase()}) recorded.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Assessment failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border-2 border-rose-300 bg-rose-50 p-4 text-xs text-rose-950"
      >
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
        <div>
          <p className="font-semibold uppercase tracking-wide text-rose-900">
            INTERNAL SPLITZ SMART SOLUTIONS COMMERCIAL WORKSPACE — NOT VISIBLE TO CUSTOMER TENANTS
          </p>
          <p className="mt-0.5 text-rose-900/90">
            Strictly isolated in the platform control plane and gated by <code>InternalOpportunity</code>{' '}
            authorisation (<code>platform_admin</code> and <code>internal_bd</code> only; all municipal
            customer roles receive <code>FORBIDDEN</code> — Phase 2 §17 &amp; §20).
          </p>
        </div>
      </div>

      {/* 9-stage pipeline strip */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
        {STAGES.map((s) => (
          <button
            key={s.code}
            type="button"
            onClick={() => {
              setStageFilter((cur) => (cur === s.code ? '' : s.code));
            }}
            className={`rounded-lg border p-2.5 text-left transition ${
              stageFilter === s.code
                ? 'border-indigo-600 bg-indigo-50'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <div className="text-[10px] font-medium text-slate-500">{s.label}</div>
            <div className="mt-0.5 text-base font-bold text-slate-900">{stageCounts.get(s.code) ?? 0}</div>
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <span>Municipality</span>
              <select
                aria-label="Filter opportunities by municipality"
                value={muniFilter}
                onChange={(e) => {
                  setMuniFilter(e.target.value);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="">All Municipalities</option>
                {METROS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <span>M360 Product</span>
              <select
                aria-label="Filter opportunities by M360 product"
                value={productFilter}
                onChange={(e) => {
                  setProductFilter(e.target.value);
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="">All 11 Products</option>
                {M360_PRODUCTS.map((p) => (
                  <option key={p} value={p}>
                    M360 {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeSynthetic}
                onChange={(e) => {
                  setIncludeSynthetic(e.target.checked);
                }}
              />
              <span>Include synthetic</span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void loadOpportunities();
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setShowCreate((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Opportunity
            </button>
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {showCreate ? (
          <form
            onSubmit={(e) => {
              void handleCreate(e);
            }}
            className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs md:grid-cols-3"
          >
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Opportunity Code</span>
              <input
                required
                value={newCode}
                onChange={(e) => {
                  setNewCode(e.target.value);
                }}
                placeholder="e.g. OPP-JHB-REV-01"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Municipality</span>
              <select
                value={newMuni}
                onChange={(e) => {
                  setNewMuni(e.target.value);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                {METROS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Target M360 Product</span>
              <select
                value={newProduct}
                onChange={(e) => {
                  setNewProduct(e.target.value);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                {M360_PRODUCTS.map((p) => (
                  <option key={p} value={p}>
                    M360 {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700">Title</span>
              <input
                required
                value={newTitle}
                onChange={(e) => {
                  setNewTitle(e.target.value);
                }}
                placeholder="e.g. Non-Revenue Water & Billing Reconciliation Assurance"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Estimated Effort</span>
              <select
                value={newEffort}
                onChange={(e) => {
                  setNewEffort(e.target.value as OpportunityEffort);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="very_high">Very High</option>
              </select>
            </label>
            <label className="space-y-1 md:col-span-3">
              <span className="font-medium text-slate-700">Municipal Operational Problem</span>
              <textarea
                required
                rows={2}
                value={newProblem}
                onChange={(e) => {
                  setNewProblem(e.target.value);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700">Proposed M360 Intervention</span>
              <textarea
                required
                rows={2}
                value={newIntervention}
                onChange={(e) => {
                  setNewIntervention(e.target.value);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Next Action</span>
              <input
                value={newNextAction}
                onChange={(e) => {
                  setNewNextAction(e.target.value);
                }}
                placeholder="e.g. Validate billing ERP evidence"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <div className="flex justify-end gap-2 md:col-span-3">
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                }}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === 'create'}
                className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white disabled:opacity-50"
              >
                Create Opportunity
              </button>
            </div>
          </form>
        ) : null}

        <div className="mt-4 space-y-3">
          {loading ? (
            <p className="text-xs text-slate-500">Loading internal opportunity pipeline...</p>
          ) : opportunities.length === 0 ? (
            <p className="text-xs text-slate-500">No internal opportunities match the active filters.</p>
          ) : (
            opportunities.map((opp) => (
              <div key={opp.id} className="rounded-lg border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Briefcase className="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <span className="font-mono text-xs font-semibold text-slate-600">{opp.code}</span>
                      <h5 className="text-sm font-semibold text-slate-900">{opp.title}</h5>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${stageBadgeClass(opp.stage)}`}
                      >
                        {opp.stage}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                        {opp.demarcationCode} · M360 {opp.targetProductCode}
                      </span>
                      {opp.isSynthetic ? (
                        <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] text-purple-900">
                          SYNTHETIC
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-700">{opp.operationalProblem}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Owner: <strong>{opp.ownerSubject}</strong> · Effort: {opp.estimatedEffort} ·
                      Feasibility: {opp.commercialFeasibility} · Procurement: {opp.procurementStatus}
                      {opp.nextAction ? ` · Next: ${opp.nextAction}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {opp.allowedNextStages.map((nextStage) => (
                      <button
                        key={nextStage}
                        type="button"
                        disabled={busyId === `${opp.id}:${nextStage}`}
                        onClick={() => {
                          void handleTransition(opp.id, nextStage);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
                      >
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        {nextStage}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setAssessTargetId((cur) => (cur === opp.id ? null : opp.id));
                      }}
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      <ClipboardCheck className="h-3 w-3" aria-hidden="true" />
                      Assess
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedId((cur) => (cur === opp.id ? null : opp.id));
                      }}
                      className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                    >
                      {expandedId === opp.id ? 'Hide History' : `History (${opp.activityHistory.length})`}
                    </button>
                  </div>
                </div>

                {assessTargetId === opp.id ? (
                  <form
                    onSubmit={(e) => {
                      void handleRecordAssessment(e);
                    }}
                    className="mt-3 grid gap-2.5 rounded border border-emerald-200 bg-emerald-50/40 p-3 text-xs md:grid-cols-2"
                  >
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Recommendation</span>
                      <select
                        aria-label="Go Hold No-Go recommendation"
                        value={recommendation}
                        onChange={(e) => {
                          setRecommendation(e.target.value as OpportunityRecommendation);
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      >
                        <option value="go">GO</option>
                        <option value="hold">HOLD</option>
                        <option value="no_go">NO-GO</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Commercial Rationale</span>
                      <input
                        required
                        value={scoreNote}
                        onChange={(e) => {
                          setScoreNote(e.target.value);
                        }}
                        placeholder="e.g. Strong executive fit with published MTSR reforms"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Risk Summary</span>
                      <input
                        required
                        value={riskSummary}
                        onChange={(e) => {
                          setRiskSummary(e.target.value);
                        }}
                        placeholder="e.g. Municipal ERP read-only authorisation lead time"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Recommended Next Steps</span>
                      <input
                        required
                        value={nextSteps}
                        onChange={(e) => {
                          setNextSteps(e.target.value);
                        }}
                        placeholder="e.g. Prepare public-data diagnostic briefing pack"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      />
                    </label>
                    <div className="flex justify-end gap-2 md:col-span-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAssessTargetId(null);
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busyId === `assess:${opp.id}`}
                        className="rounded bg-emerald-700 px-3 py-1 font-medium text-white disabled:opacity-50"
                      >
                        Save Assessment
                      </button>
                    </div>
                  </form>
                ) : null}

                {opp.assessments.length > 0 ? (
                  <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Commercial Assessments ({opp.assessments.length})
                    </p>
                    {opp.assessments.map((a) => (
                      <div key={a.id} className="rounded bg-slate-50 px-3 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${recBadgeClass(
                              a.goNoGoRecommendation,
                            )}`}
                          >
                            {a.goNoGoRecommendation.replace('_', '-')}
                          </span>
                          <span className="font-medium text-slate-800">{a.commercialScoreNote}</span>
                          <span className="text-[11px] text-slate-500">
                            · {a.assessedBy} · {formatJohannesburg(a.assessedAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600">
                          <strong>Risks:</strong> {a.riskSummary} · <strong>Next:</strong>{' '}
                          {a.recommendedNextSteps}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : null}

                {expandedId === opp.id ? (
                  <div className="mt-3 space-y-1 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
                    <p className="font-semibold uppercase tracking-wide text-slate-500">Activity History</p>
                    {opp.activityHistory.map((h, idx) => (
                      <div key={`${h.at}-${idx}`} className="flex flex-wrap gap-2">
                        <span className="font-mono text-slate-500">{formatJohannesburg(h.at)}</span>
                        <span className="font-medium text-slate-800">{h.actor}</span>
                        <span>{h.action}</span>
                        {h.fromStage && h.toStage ? (
                          <span>
                            ({h.fromStage} → {h.toStage})
                          </span>
                        ) : null}
                        {h.note ? <span className="italic text-slate-500">— {h.note}</span> : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
