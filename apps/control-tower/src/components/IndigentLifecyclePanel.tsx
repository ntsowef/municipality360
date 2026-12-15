'use client';

import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Eye,
  EyeOff,
  Gavel,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  CreateIndigentReassessmentDocument,
  DecideIndigentAppealDocument,
  DecideIndigentApplicationDocument,
  DecideIndigentRenewalDocument,
  ImportSyntheticIndigentSprint9Document,
  IndigentAppealsDocument,
  IndigentBeneficiariesDocument,
  IndigentLifecycleSummaryDocument,
  IndigentReassessmentsDocument,
  IndigentRegistrationsDocument,
  IndigentRenewalApplicationsDocument,
  LodgeIndigentAppealDocument,
  SubmitIndigentRenewalDocument,
  UpdateIndigentRegistrationStatusDocument,
  VerifyIndigentReassessmentDocument,
  type AppealDecisionOutcome,
  type ApplicationDecisionOutcome,
  type IndigentAppealsQuery,
  type IndigentBeneficiariesQuery,
  type IndigentLifecycleSummaryQuery,
  type IndigentReassessmentsQuery,
  type IndigentRegistrationsQuery,
  type IndigentRenewalApplicationsQuery,
  type ReassessmentStatus,
  type ReassessmentTriggerType,
} from '@/lib/queries';

export type IndigentLifecyclePanelMode = 'beneficiaries' | 'renewals' | 'appeals';

export interface IndigentLifecyclePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles: readonly string[];
  mode: IndigentLifecyclePanelMode;
  applications: ReadonlyArray<{
    id: string;
    applicationRef: string;
    householdRef: string;
    status: string;
    createdBy: string;
  }>;
  onDataChanged?: () => void;
  fetchImpl?: typeof fetch;
}

type BeneficiaryNode = IndigentBeneficiariesQuery['indigentBeneficiaries']['edges'][number]['node'];
type RegistrationNode = IndigentRegistrationsQuery['indigentRegistrations']['edges'][number]['node'];
type RenewalNode = IndigentRenewalApplicationsQuery['indigentRenewalApplications'][number];
type ReassessmentNode = IndigentReassessmentsQuery['indigentReassessments'][number];
type AppealNode = IndigentAppealsQuery['indigentAppeals'][number];

const REG_STATUS_BADGES: Record<string, string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  renewal_due: 'border-amber-200 bg-amber-50 text-amber-900',
  expired: 'border-rose-200 bg-rose-50 text-rose-900',
  suspended: 'border-orange-200 bg-orange-50 text-orange-900',
  deregistered: 'border-slate-300 bg-slate-100 text-slate-800',
  reinstated_on_appeal: 'border-indigo-200 bg-indigo-50 text-indigo-900',
};

const APPEAL_STATUS_BADGES: Record<string, string> = {
  lodged: 'border-sky-200 bg-sky-50 text-sky-900',
  under_review: 'border-indigo-200 bg-indigo-50 text-indigo-900',
  hearing_scheduled: 'border-purple-200 bg-purple-50 text-purple-900',
  upheld: 'border-slate-200 bg-slate-100 text-slate-800',
  overturned: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  remitted_for_reassessment: 'border-amber-200 bg-amber-50 text-amber-900',
  withdrawn: 'border-slate-200 bg-slate-50 text-slate-600',
};

export function IndigentLifecyclePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles,
  mode,
  applications,
  onDataChanged,
  fetchImpl,
}: IndigentLifecyclePanelProps) {
  const [summary, setSummary] = useState<IndigentLifecycleSummaryQuery['indigentLifecycleSummary'] | null>(
    null,
  );
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryNode[]>([]);
  const [registrations, setRegistrations] = useState<RegistrationNode[]>([]);
  const [renewals, setRenewals] = useState<RenewalNode[]>([]);
  const [reassessments, setReassessments] = useState<ReassessmentNode[]>([]);
  const [appeals, setAppeals] = useState<AppealNode[]>([]);
  const [unmaskRequested, setUnmaskRequested] = useState(false);

  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Application decision form state
  const [decisionAppId, setDecisionAppId] = useState('');
  const [decisionOutcome, setDecisionOutcome] = useState<ApplicationDecisionOutcome>('approved');
  const [declineCode, setDeclineCode] = useState('INCOME_ABOVE_POLICY_THRESHOLD');
  const [decisionNote, setDecisionNote] = useState('');

  // Renewal & Reassessment form state
  const [renewalRegId, setRenewalRegId] = useState('');
  const [renewalRef, setRenewalRef] = useState('');
  const [renewalIncome, setRenewalIncome] = useState('');
  const [reassRegId, setReassRegId] = useState('');
  const [reassRef, setReassRef] = useState('');
  const [reassTrigger, setReassTrigger] = useState<ReassessmentTriggerType>('renewal_review');
  const [reassIncome, setReassIncome] = useState('');
  const [reassReason, setReassReason] = useState('');

  // Appeal form state
  const [appealAppId, setAppealAppId] = useState('');
  const [appealRef, setAppealRef] = useState('');
  const [appealGrounds, setAppealGrounds] = useState('');

  const isTenantAdmin = roles.includes('tenant_admin');
  const canApprove = isTenantAdmin || permissions.includes('indigent:approve');
  const canVerify = isTenantAdmin || roles.includes('verifier') || permissions.includes('indigent:verify');
  const canIntake = isTenantAdmin || roles.includes('analyst') || permissions.includes('indigent:manage');
  const canUnmask = isTenantAdmin || permissions.includes('indigent:unmask');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, benRes, regRes, renRes, reassRes, aplRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: IndigentLifecycleSummaryDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentBeneficiariesDocument,
          variables: { first: 50, includeUnmasked: unmaskRequested && canUnmask },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentRegistrationsDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentRenewalApplicationsDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentReassessmentsDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentAppealsDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);

      setSummary(sumRes.indigentLifecycleSummary);
      setBeneficiaries(benRes.indigentBeneficiaries.edges.map((e) => e.node));
      const regs = regRes.indigentRegistrations.edges.map((e) => e.node);
      setRegistrations(regs);
      setRenewals(renRes.indigentRenewalApplications);
      setReassessments(reassRes.indigentReassessments);
      setAppeals(aplRes.indigentAppeals);

      const firstReg = regs[0];
      if (firstReg) {
        setRenewalRegId((prev) => prev || firstReg.id);
        setReassRegId((prev) => prev || firstReg.id);
      }
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, accessToken, tenantSlug, unmaskRequested, canUnmask, fetchImpl]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const firstApp = applications[0];
    if (firstApp) {
      setDecisionAppId((prev) => prev || firstApp.id);
      const declined = applications.find((a) => a.status === 'declined');
      setAppealAppId((prev) => prev || declined?.id || firstApp.id);
    }
  }, [applications]);

  const handleImportSyntheticSprint9 = async () => {
    setBusyAction('import-s9');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ImportSyntheticIndigentSprint9Document,
        variables: { input: { metroCode: 'NMA' } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.importSyntheticIndigentSprint9;
      setNotice(
        `Loaded synthetic Sprint 9 lifecycle pack (${r.metroCode}): ${r.beneficiariesImported} beneficiaries, ${r.registrationsImported} registrations, ${r.renewalsImported} renewal(s), ${r.reassessmentsImported} reassessments, ${r.appealsImported} appeal(s).`,
      );
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecideApplication = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!decisionAppId || !decisionNote.trim()) return;
    setBusyAction('decide-app');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: DecideIndigentApplicationDocument,
        variables: {
          input: {
            applicationId: decisionAppId,
            outcome: decisionOutcome,
            declineReasonCode: decisionOutcome === 'declined' ? declineCode : undefined,
            decisionNote: decisionNote.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const d = res.decideIndigentApplication;
      setNotice(
        `Application ${d.applicationRef} decided (${d.applicationStatus})${d.registration ? ` — registered ${d.registration.registrationRef} (${d.registration.effectiveFrom} to ${d.registration.effectiveTo})` : ''}.`,
      );
      setDecisionNote('');
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateRegStatus = async (
    reg: RegistrationNode,
    targetStatus: 'suspended' | 'deregistered' | 'active',
  ) => {
    setBusyAction(`reg-stat-${reg.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpdateIndigentRegistrationStatusDocument,
        variables: {
          input: {
            registrationId: reg.id,
            targetStatus,
            reason: `Authorised ${targetStatus} action recorded via Control Tower (essential services protected).`,
            expectedVersion: reg.version,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Registration ${res.updateIndigentRegistrationStatus.registrationRef} updated to ${res.updateIndigentRegistrationStatus.status} (essentialServicesProtected = true).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitRenewal = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!renewalRegId || !renewalRef.trim()) return;
    setBusyAction('submit-renewal');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: SubmitIndigentRenewalDocument,
        variables: {
          input: {
            registrationId: renewalRegId,
            renewalRef: renewalRef.trim(),
            channel: 'walk_in',
            declaredGrossMonthlyIncomeZar: renewalIncome.trim() === '' ? null : renewalIncome.trim(),
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(`Renewal ${res.submitIndigentRenewal.renewalRef} submitted for independent approval.`);
      setRenewalRef('');
      setRenewalIncome('');
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecideRenewal = async (renewal: RenewalNode, outcome: 'approved' | 'declined') => {
    setBusyAction(`decide-ren-${renewal.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: DecideIndigentRenewalDocument,
        variables: {
          input: {
            renewalApplicationId: renewal.id,
            outcome,
            decisionReason: `Authorised renewal ${outcome} after policy eligibility verification.`,
            expectedVersion: renewal.version,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Renewal ${res.decideIndigentRenewal.renewalRef} marked ${res.decideIndigentRenewal.status}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateReassessment = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!reassRegId || !reassRef.trim() || !reassReason.trim()) return;
    setBusyAction('create-reass');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: CreateIndigentReassessmentDocument,
        variables: {
          input: {
            registrationId: reassRegId,
            reassessmentRef: reassRef.trim(),
            triggerType: reassTrigger,
            triggerReason: reassReason.trim(),
            reassessedMonthlyIncomeZar: reassIncome.trim() === '' ? null : reassIncome.trim(),
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Reassessment ${res.createIndigentReassessment.reassessmentRef} recorded (recommended: ${res.createIndigentReassessment.recommendedAction}).`,
      );
      setReassRef('');
      setReassReason('');
      setReassIncome('');
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyReassessment = async (rec: ReassessmentNode, outcomeStatus: ReassessmentStatus) => {
    setBusyAction(`verify-reass-${rec.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: VerifyIndigentReassessmentDocument,
        variables: {
          input: {
            reassessmentId: rec.id,
            outcomeStatus,
            verificationNote: `Independent verifier confirmed outcome: ${outcomeStatus}.`,
            expectedVersion: rec.version,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Reassessment ${res.verifyIndigentReassessment.reassessmentRef} verified (${res.verifyIndigentReassessment.status}).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleLodgeAppeal = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!appealAppId || !appealRef.trim() || !appealGrounds.trim()) return;
    setBusyAction('lodge-appeal');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: LodgeIndigentAppealDocument,
        variables: {
          input: {
            applicationId: appealAppId,
            appealRef: appealRef.trim(),
            appealGrounds: appealGrounds.trim(),
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Appeal ${res.lodgeIndigentAppeal.appealRef} lodged (deadline: ${res.lodgeIndigentAppeal.appealWindowDeadline}).`,
      );
      setAppealRef('');
      setAppealGrounds('');
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecideAppeal = async (appeal: AppealNode, outcome: AppealDecisionOutcome) => {
    setBusyAction(`decide-appeal-${appeal.id}`);
    setError(null);
    setNotice(null);
    try {
      const nextRound = appeal.decisions.length + 1;
      const res = await graphqlRequest({
        apiUrl,
        document: DecideIndigentAppealDocument,
        variables: {
          input: {
            appealId: appeal.id,
            decisionRef: `${appeal.appealRef}-DEC-R${nextRound}`,
            outcome,
            decisionRationale: `Independent appeals officer determined outcome "${outcome}" after reviewing evidence and pinned policy rules.`,
            expectedVersion: appeal.version,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(`Appeal ${res.decideIndigentAppeal.appealRef} decided (${res.decideIndigentAppeal.status}).`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const selectedDecisionApp = applications.find((a) => a.id === decisionAppId);
  const selfDecisionBlocked =
    selectedDecisionApp !== undefined &&
    selectedDecisionApp.createdBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();

  return (
    <div className="space-y-5">
      {/* Sprint 9 C4 Non-Disconnection & Dual-SoD Banner */}
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950"
      >
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <div>
            <span className="font-semibold">
              Essential Services Protection &amp; Segregation of Duties (AGENTS.md C4):
            </span>{' '}
            Registration expiry, suspension, decline, or anomaly detection <strong>never</strong> initiates
            automatic water or electricity disconnections. Every approval, decline, renewal decision,
            reassessment verification, and appeal determination requires an independent authorised officer (DB
            SoD enforced).
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canApprove ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                void handleImportSyntheticSprint9();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Seed Sprint 9 Demo
            </button>
          ) : null}
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void loadData();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      {summary ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Beneficiaries</div>
            <div className="mt-1 text-xl font-semibold text-slate-900">{summary.totalBeneficiaries}</div>
            <div className="text-[11px] text-sky-700">{summary.accountlessBeneficiaries} accountless</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Active Registrations</div>
            <div className="mt-1 text-xl font-semibold text-emerald-700">
              {summary.activeRegistrations + summary.reinstatedOnAppealRegistrations}
            </div>
            <div className="text-[11px] text-slate-500">
              {summary.reinstatedOnAppealRegistrations} via appeal
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Expired / Renewal Due</div>
            <div className="mt-1 text-xl font-semibold text-amber-700">
              {summary.expiredRegistrations + summary.renewalDueRegistrations}
            </div>
            <div className="text-[11px] text-rose-700">
              {summary.expiredRegistrations} expired (services protected)
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Pending Renewals</div>
            <div className="mt-1 text-xl font-semibold text-slate-900">
              {summary.pendingRenewalApplications}
            </div>
            <div className="text-[11px] text-slate-500">of {summary.totalRenewalApplications} total</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Open Reassessments</div>
            <div className="mt-1 text-xl font-semibold text-slate-900">{summary.openReassessments}</div>
            <div className="text-[11px] text-slate-500">of {summary.totalReassessments} total</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-medium text-slate-500">Appeals</div>
            <div className="mt-1 text-xl font-semibold text-indigo-700">{summary.totalAppeals}</div>
            <div className="text-[11px] text-slate-500">
              {summary.overturnedAppeals} overturned · {summary.remittedAppeals} remitted
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900"
        >
          {error}
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
        >
          {notice}
        </div>
      ) : null}

      {/* MODE 1: BENEFICIARY REGISTER & APPLICATION DECISIONS */}
      {mode === 'beneficiaries' ? (
        <div className="space-y-5">
          {/* Authorised Application Decision Form (SoD) */}
          {canApprove && applications.length > 0 ? (
            <form
              onSubmit={(e) => {
                void handleDecideApplication(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Authorised Application Decision (DB Segregation of Duties)
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Approving an application atomically registers the Beneficiary and issues an effective-dated
                IndigentRegistration pinned to its approved policy snapshot.
              </p>

              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="text-xs">
                  <span className="font-medium text-slate-700">Application</span>
                  <select
                    value={decisionAppId}
                    onChange={(e) => {
                      setDecisionAppId(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {applications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.applicationRef} ({a.householdRef} — {a.status})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs">
                  <span className="font-medium text-slate-700">Authorised Outcome</span>
                  <select
                    value={decisionOutcome}
                    onChange={(e) => {
                      setDecisionOutcome(e.target.value as ApplicationDecisionOutcome);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    <option value="approved">Approve &amp; Register Beneficiary</option>
                    <option value="declined">Decline (Requires Reason Code)</option>
                    <option value="additional_info_requested">Request Additional Information</option>
                  </select>
                </label>

                {decisionOutcome === 'declined' ? (
                  <label className="text-xs">
                    <span className="font-medium text-slate-700">Decline Reason Code</span>
                    <select
                      value={declineCode}
                      onChange={(e) => {
                        setDeclineCode(e.target.value);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    >
                      <option value="INCOME_ABOVE_POLICY_THRESHOLD">Income Above Policy Threshold</option>
                      <option value="PROPERTY_VALUATION_ABOVE_THRESHOLD">
                        Property Value Above Threshold
                      </option>
                      <option value="NON_RESIDENT_OR_OUTSIDE_MUNICIPALITY">Outside Municipality</option>
                      <option value="DUPLICATE_ACTIVE_REGISTRATION">Duplicate Active Registration</option>
                      <option value="INCOMPLETE_AFTER_FOLLOW_UP">Incomplete After Follow-Up</option>
                      <option value="POLICY_CRITERIA_NOT_MET">Policy Criteria Not Met</option>
                    </select>
                  </label>
                ) : null}
              </div>

              <div className="mt-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">Authorised Decision Rationale</span>
                  <input
                    type="text"
                    required
                    minLength={10}
                    placeholder="Document verified eligibility findings or decline rationale (min 10 chars)..."
                    value={decisionNote}
                    onChange={(e) => {
                      setDecisionNote(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>

              {selfDecisionBlocked ? (
                <div className="mt-2 flex items-center gap-1.5 text-xs text-amber-800">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  SoD Guard: You captured this application ({currentSubject}); an independent approving
                  officer must record the decision.
                </div>
              ) : null}

              <div className="mt-3 flex justify-end">
                <button
                  type="submit"
                  disabled={busyAction !== null || selfDecisionBlocked}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Record Authorised Decision
                </button>
              </div>
            </form>
          ) : null}

          {/* POPIA-Masked Beneficiary Register */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Registered Indigent Beneficiaries ({beneficiaries.length})
                </h3>
              </div>
              {canUnmask ? (
                <button
                  type="button"
                  onClick={() => {
                    setUnmaskRequested((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {unmaskRequested ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Mask Beneficiary Names
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Audited Unmask (POPIA)
                    </>
                  )}
                </button>
              ) : null}
            </div>

            {beneficiaries.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No beneficiaries registered yet. Approve an eligible application or load the Sprint 9
                demonstration fixtures.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Beneficiary Ref</th>
                      <th className="px-3 py-2">Household / Ward</th>
                      <th className="px-3 py-2">
                        Primary Name ({unmaskRequested ? 'Unmasked' : 'POPIA Masked'})
                      </th>
                      <th className="px-3 py-2">Identity</th>
                      <th className="px-3 py-2">Account Mode</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {beneficiaries.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-mono font-medium text-slate-900">{b.beneficiaryRef}</td>
                        <td className="px-3 py-2 text-slate-700">
                          {b.householdRef} · {b.wardCode}
                        </td>
                        <td className="px-3 py-2 text-slate-900">{b.primaryNameDisplay}</td>
                        <td className="px-3 py-2 font-mono text-slate-600">{b.idDisplayMasked}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              b.hasMunicipalAccount
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                : 'border-sky-200 bg-sky-50 text-sky-900'
                            }`}
                          >
                            {b.hasMunicipalAccount
                              ? `Account: ${b.municipalAccountRef ?? 'Linked'}`
                              : 'Accountless / Informal'}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-800">{b.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Effective-Dated Registrations */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">
              Indigent Register ({registrations.length})
            </h3>
            {registrations.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No registrations recorded.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {registrations.map((reg) => (
                  <div key={reg.id} className="rounded-lg border border-slate-200 p-3.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {reg.registrationRef}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              REG_STATUS_BADGES[reg.derivedExpiryStatus] ??
                              'border-slate-200 bg-slate-100 text-slate-800'
                            }`}
                          >
                            {reg.derivedExpiryStatus}
                          </span>
                          {reg.essentialServicesProtected ? (
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                              Essential Services Protected
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 text-slate-600">
                          Beneficiary <span className="font-mono">{reg.beneficiaryRef}</span> (
                          {reg.beneficiaryNameMasked}) · Household{' '}
                          <span className="font-mono">{reg.householdRef}</span> ({reg.wardCode}) · Policy{' '}
                          {reg.policyCode} v{reg.policyVersionNumber}
                        </div>
                        <div className="mt-1 text-slate-600">
                          Validity: <strong>{reg.effectiveFrom}</strong> → <strong>{reg.effectiveTo}</strong>{' '}
                          (Renewal due: {reg.renewalDueDate}) · Approved by{' '}
                          <span className="font-mono">{reg.approvedBy}</span> (submitted by{' '}
                          <span className="font-mono">{reg.submittedBy}</span>)
                        </div>
                      </div>

                      {canApprove ? (
                        <div className="flex flex-wrap gap-1.5">
                          {reg.status === 'active' || reg.status === 'reinstated_on_appeal' ? (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => {
                                void handleUpdateRegStatus(reg, 'suspended');
                              }}
                              className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                            >
                              Suspend
                            </button>
                          ) : null}
                          {reg.status === 'suspended' ? (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => {
                                void handleUpdateRegStatus(reg, 'active');
                              }}
                              className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                            >
                              Reactivate
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* MODE 2: RENEWALS & REASSESSMENTS (SCENARIO #14) */}
      {mode === 'renewals' ? (
        <div className="space-y-5">
          {registrations.some((r) => r.derivedExpiryStatus === 'expired' || r.isRenewalDue) ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <span className="font-semibold">Scenario #14 — Expired / Renewal-Due Registrations:</span>{' '}
                Expired indigent registrations remain flagged for assisted renewal and reassessment without
                triggering automatic water or electricity disconnection.
              </div>
            </div>
          ) : null}

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Submit Renewal Form */}
            {canIntake && registrations.length > 0 ? (
              <form
                onSubmit={(e) => {
                  void handleSubmitRenewal(e);
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex items-center gap-2">
                  <RotateCcw className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">Submit Renewal Application</h3>
                </div>
                <div className="mt-3 space-y-2.5 text-xs">
                  <label className="block">
                    <span className="font-medium text-slate-700">Registration</span>
                    <select
                      value={renewalRegId}
                      onChange={(e) => {
                        setRenewalRegId(e.target.value);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    >
                      {registrations.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.registrationRef} ({r.householdRef} — {r.derivedExpiryStatus})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700">Renewal Reference</span>
                    <input
                      type="text"
                      required
                      placeholder="e.g. REN-NMA-2026-7009"
                      value={renewalRef}
                      onChange={(e) => {
                        setRenewalRef(e.target.value);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700">
                      Declared Monthly Income (ZAR — leave blank for NULL / undeclared)
                    </span>
                    <input
                      type="text"
                      placeholder="e.g. 2190.00 (blank = NULL != 0)"
                      value={renewalIncome}
                      onChange={(e) => {
                        setRenewalIncome(e.target.value);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                  >
                    Submit Renewal
                  </button>
                </div>
              </form>
            ) : null}

            {/* Create Reassessment Form */}
            {canIntake && registrations.length > 0 ? (
              <form
                onSubmit={(e) => {
                  void handleCreateReassessment(e);
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <h3 className="text-sm font-semibold text-slate-900">Initiate Household Reassessment</h3>
                <div className="mt-3 space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-medium text-slate-700">Registration</span>
                      <select
                        value={reassRegId}
                        onChange={(e) => {
                          setReassRegId(e.target.value);
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      >
                        {registrations.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.registrationRef}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Trigger Type</span>
                      <select
                        value={reassTrigger}
                        onChange={(e) => {
                          setReassTrigger(e.target.value as ReassessmentTriggerType);
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      >
                        <option value="renewal_review">Renewal Review</option>
                        <option value="scheduled_annual">Scheduled Annual</option>
                        <option value="income_change">Income Change</option>
                        <option value="household_change">Household Change</option>
                        <option value="appeal_remittal">Appeal Remittal</option>
                        <option value="audit_review">Audit Review</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-medium text-slate-700">Reassessment Ref</span>
                      <input
                        type="text"
                        required
                        placeholder="e.g. REASS-NMA-2026-09"
                        value={reassRef}
                        onChange={(e) => {
                          setReassRef(e.target.value);
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Monthly Income (blank = NULL)</span>
                      <input
                        type="text"
                        placeholder="Leave blank if undeclared"
                        value={reassIncome}
                        onChange={(e) => {
                          setReassIncome(e.target.value);
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="font-medium text-slate-700">Reason</span>
                    <input
                      type="text"
                      required
                      minLength={5}
                      placeholder="Describe reason for household reassessment..."
                      value={reassReason}
                      onChange={(e) => {
                        setReassReason(e.target.value);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Create Reassessment
                  </button>
                </div>
              </form>
            ) : null}
          </div>

          {/* Renewal Applications List */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">Renewal Applications ({renewals.length})</h3>
            <div className="mt-3 space-y-2.5">
              {renewals.map((ren) => {
                const selfDecide =
                  ren.submittedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
                return (
                  <div key={ren.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-900">{ren.renewalRef}</span> ·
                        Registration <span className="font-mono">{ren.registrationRef}</span> · Status:{' '}
                        <strong>{ren.status}</strong> · Income:{' '}
                        <strong>
                          {ren.declaredGrossMonthlyIncomeZar !== null
                            ? `R ${ren.declaredGrossMonthlyIncomeZar}`
                            : 'Not Declared (NULL)'}
                        </strong>
                        <div className="mt-0.5 text-slate-600">
                          Submitted by <span className="font-mono">{ren.submittedBy}</span> on{' '}
                          {formatJohannesburg(ren.submittedAt)}
                          {ren.newEffectiveTo ? ` · Extended to ${ren.newEffectiveTo}` : ''}
                        </div>
                      </div>
                      {canApprove && ren.status === 'submitted' ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyAction !== null || selfDecide}
                            title={selfDecide ? 'SoD: submitter cannot decide own renewal' : undefined}
                            onClick={() => {
                              void handleDecideRenewal(ren, 'approved');
                            }}
                            className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                          >
                            Approve Renewal
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null || selfDecide}
                            onClick={() => {
                              void handleDecideRenewal(ren, 'declined');
                            }}
                            className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-900 hover:bg-rose-100 disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reassessments List (NULL != 0 + SoD verification) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">
              Household Reassessments ({reassessments.length})
            </h3>
            <div className="mt-3 space-y-2.5">
              {reassessments.map((rec) => {
                const selfVerify =
                  rec.initiatedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
                return (
                  <div key={rec.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {rec.reassessmentRef}
                          </span>
                          <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px]">
                            {rec.triggerType}
                          </span>
                          <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-900">
                            {rec.recommendedAction}
                          </span>
                        </div>
                        <div className="mt-1 text-slate-700">
                          Reassessed Income:{' '}
                          <strong>
                            {rec.reassessedMonthlyIncomeZar !== null
                              ? `R ${rec.reassessedMonthlyIncomeZar}`
                              : 'Not Declared (NULL)'}
                          </strong>{' '}
                          vs Threshold R {rec.policyIncomeThresholdZar} · Status:{' '}
                          <strong>{rec.status}</strong>
                        </div>
                        <div className="mt-0.5 text-slate-500">
                          Initiated by <span className="font-mono">{rec.initiatedBy}</span>
                          {rec.verifiedBy ? ` · Verified by ${rec.verifiedBy}` : ''}
                        </div>
                      </div>
                      {canVerify && (rec.status === 'open' || rec.status === 'in_progress') ? (
                        <button
                          type="button"
                          disabled={busyAction !== null || selfVerify}
                          title={selfVerify ? 'SoD: initiator cannot verify own reassessment' : undefined}
                          onClick={() => {
                            void handleVerifyReassessment(rec, 'completed_retained');
                          }}
                          className="rounded bg-indigo-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-600 disabled:opacity-50"
                        >
                          Verify &amp; Retain
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* MODE 3: APPEALS & INDEPENDENT RECONSIDERATION (SCENARIO #15) */}
      {mode === 'appeals' ? (
        <div className="space-y-5">
          {canIntake && applications.length > 0 ? (
            <form
              onSubmit={(e) => {
                void handleLodgeAppeal(e);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <Gavel className="h-4 w-4 text-indigo-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">Lodge Indigent Appeal (Scenario #15)</h3>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-xs">
                  <span className="font-medium text-slate-700">Declined Application</span>
                  <select
                    value={appealAppId}
                    onChange={(e) => {
                      setAppealAppId(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  >
                    {applications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.applicationRef} ({a.householdRef} — {a.status})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  <span className="font-medium text-slate-700">Appeal Reference</span>
                  <input
                    type="text"
                    required
                    placeholder="e.g. APL-NMA-2026-7009"
                    value={appealRef}
                    onChange={(e) => {
                      setAppealRef(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <label className="mt-3 block text-xs">
                <span className="font-medium text-slate-700">Appeal Grounds &amp; Evidence Summary</span>
                <textarea
                  required
                  minLength={10}
                  rows={2}
                  placeholder="Describe grounds for independent reconsideration (e.g. retrenchment notice, updated affidavit)..."
                  value={appealGrounds}
                  onChange={(e) => {
                    setAppealGrounds(e.target.value);
                  }}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </label>
              <div className="mt-3 flex justify-end">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="rounded-md bg-indigo-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-50"
                >
                  Lodge Appeal
                </button>
              </div>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900">
              Appeals &amp; Independent Determinations ({appeals.length})
            </h3>
            {appeals.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No indigent appeals lodged.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {appeals.map((apl) => {
                  const actorLower = currentSubject.trim().toLowerCase();
                  const dualSodBlocked =
                    apl.originalDecisionBy.trim().toLowerCase() === actorLower ||
                    apl.lodgedBy.trim().toLowerCase() === actorLower;
                  return (
                    <div key={apl.id} className="rounded-lg border border-slate-200 p-4 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900">{apl.appealRef}</span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                APPEAL_STATUS_BADGES[apl.status] ??
                                'border-slate-200 bg-slate-100 text-slate-800'
                              }`}
                            >
                              {apl.status}
                            </span>
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px]">
                              {apl.isWithinWindow ? 'Within Policy Window' : 'Late (Justified)'} · Deadline{' '}
                              {apl.appealWindowDeadline}
                            </span>
                          </div>
                          <p className="mt-1.5 text-slate-700">{apl.appealGrounds}</p>
                          <div className="mt-1 text-slate-500">
                            Application <span className="font-mono">{apl.applicationRef}</span> · Original
                            Decision Officer: <span className="font-mono">{apl.originalDecisionBy}</span> ·
                            Lodged By: <span className="font-mono">{apl.lodgedBy}</span>
                          </div>
                        </div>

                        {canApprove ? (
                          <div className="flex flex-col items-end gap-1.5">
                            {dualSodBlocked ? (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
                                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                                Dual SoD Blocked ({currentSubject})
                              </span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => {
                                    void handleDecideAppeal(apl, 'overturned');
                                  }}
                                  className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                                >
                                  Overturn &amp; Reinstate
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => {
                                    void handleDecideAppeal(apl, 'remitted_for_reassessment');
                                  }}
                                  className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                >
                                  Remit
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => {
                                    void handleDecideAppeal(apl, 'upheld');
                                  }}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  Uphold
                                </button>
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>

                      {apl.decisions.length > 0 ? (
                        <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5">
                          <div className="text-[11px] font-semibold uppercase text-slate-500">
                            Independent Decision History
                          </div>
                          {apl.decisions.map((dec) => (
                            <div
                              key={dec.id}
                              className="rounded bg-slate-50 px-3 py-2 text-[11px] text-slate-700"
                            >
                              <span className="font-mono font-semibold">{dec.decisionRef}</span> (Round{' '}
                              {dec.decisionRound}) · Outcome: <strong>{dec.outcome}</strong> · Decided by{' '}
                              <span className="font-mono">{dec.decidedBy}</span> on{' '}
                              {formatJohannesburg(dec.decidedAt)}
                              <div className="mt-0.5 text-slate-600">{dec.decisionRationale}</div>
                            </div>
                          ))}
                        </div>
                      ) : null}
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
