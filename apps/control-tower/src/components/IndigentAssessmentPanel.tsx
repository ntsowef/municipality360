'use client';

import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileCheck,
  Info,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  CompleteFieldVerificationDocument,
  ImportSyntheticIndigentSprint8Document,
  IndigentAssessmentSummaryDocument,
  IndigentEligibilityAssessmentsDocument,
  IndigentFieldVerificationsDocument,
  IndigentIncomeDeclarationsDocument,
  IndigentSocioeconomicAssessmentsDocument,
  IndigentVerificationRequestsDocument,
  RequestExternalVerificationDocument,
  ReviewEligibilityAssessmentDocument,
  RunEligibilityAssessmentDocument,
  ScheduleFieldVerificationDocument,
  VerifyApplicationDocumentDocument,
  type DocumentVerificationStatus,
  type EligibilityOutcome,
  type FieldVerificationStatus,
  type IndigentAssessmentSummaryQuery,
  type IndigentEligibilityAssessmentsQuery,
  type IndigentFieldVerificationsQuery,
  type IndigentIncomeDeclarationsQuery,
  type IndigentSocioeconomicAssessmentsQuery,
  type IndigentVerificationRequestsQuery,
  type VerificationProviderType,
} from '@/lib/queries';

export interface IndigentAssessmentPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles: readonly string[];
  mode: 'eligibility' | 'verification' | 'field';
  applications: readonly { id: string; applicationRef: string; householdRef: string }[];
  fetchImpl?: typeof fetch;
}

type IncomeDeclNode = IndigentIncomeDeclarationsQuery['indigentIncomeDeclarations'][number];
type SocioNode = IndigentSocioeconomicAssessmentsQuery['indigentSocioeconomicAssessments'][number];
type EligibilityNode = IndigentEligibilityAssessmentsQuery['indigentEligibilityAssessments'][number];
type VerificationNode = IndigentVerificationRequestsQuery['indigentVerificationRequests'][number];
type FieldVisitNode = IndigentFieldVerificationsQuery['indigentFieldVerifications'][number];

const OUTCOME_BADGES: Record<EligibilityOutcome, { label: string; className: string }> = {
  meets_criteria_for_review: {
    label: 'Meets Criteria (For Authorised Review)',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  },
  exceeds_threshold_review: {
    label: 'Exceeds Threshold (Human Review Only)',
    className: 'border-rose-200 bg-rose-50 text-rose-900',
  },
  manual_review_required: {
    label: 'Manual / Field Review Required',
    className: 'border-amber-300 bg-amber-50 text-amber-950',
  },
  insufficient_information: {
    label: 'Insufficient Info (NULL ≠ 0 — Never Auto-Declined)',
    className: 'border-sky-200 bg-sky-50 text-sky-900',
  },
};

const PROVIDER_LABELS: Record<VerificationProviderType, string> = {
  identity_simulated: 'Identity Registry (Simulated — C12)',
  income_tax_simulated: 'Income Tax Registry (Simulated — C12)',
  social_grant_simulated: 'Social Grant Registry (Simulated — C12)',
  electricity_utility_simulated: 'Electricity Utility (Simulated — C12)',
  municipal_valuation_internal: 'Municipal Valuation Roll (Internal)',
};

function formatZar(value: string | null | undefined): string {
  if (value === null || value === undefined) return 'Not Declared (NULL)';
  const num = Number(value);
  if (Number.isNaN(num)) return `R ${value}`;
  return `R ${num.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function IndigentAssessmentPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles,
  mode,
  applications,
  fetchImpl,
}: IndigentAssessmentPanelProps) {
  const [summary, setSummary] = useState<IndigentAssessmentSummaryQuery['indigentAssessmentSummary'] | null>(
    null,
  );
  const [incomeDecls, setIncomeDecls] = useState<IncomeDeclNode[]>([]);
  const [socioProfiles, setSocioProfiles] = useState<SocioNode[]>([]);
  const [assessments, setAssessments] = useState<EligibilityNode[]>([]);
  const [verifications, setVerifications] = useState<VerificationNode[]>([]);
  const [fieldVisits, setFieldVisits] = useState<FieldVisitNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters & Forms
  const [outcomeFilter, setOutcomeFilter] = useState<EligibilityOutcome | ''>('');
  const [selectedAppId, setSelectedAppId] = useState(() => applications[0]?.id ?? '');

  // Verification form
  const [showVerForm, setShowVerForm] = useState(false);
  const [verRef, setVerRef] = useState('');
  const [verProvider, setVerProvider] = useState<VerificationProviderType>('identity_simulated');
  const [verBasis, setVerBasis] = useState('Applicant signed POPIA s11 consent on intake form');
  const [verSimulateUnavailable, setVerSimulateUnavailable] = useState(false);

  // Field verification form
  const [showFieldForm, setShowFieldForm] = useState(false);
  const [fvRef, setFvRef] = useState('');
  const [fvOfficer, setFvOfficer] = useState('field-inspector-ward14');
  const [fvDate, setFvDate] = useState('2026-11-28');
  const [fvNotes, setFvNotes] = useState('');

  const permSet = new Set(permissions);
  const roleSet = new Set(roles);
  const canManage = permSet.has('indigent:manage') || roleSet.has('tenant_admin');
  const canCasework = canManage || roleSet.has('analyst');
  const canVerify = permSet.has('indigent:verify') || roleSet.has('verifier') || roleSet.has('tenant_admin');

  useEffect(() => {
    if (!selectedAppId && applications.length > 0 && applications[0]) {
      setSelectedAppId(applications[0].id);
    }
  }, [applications, selectedAppId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, incRes, socRes, eligRes, verRes, fldRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: IndigentAssessmentSummaryDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentIncomeDeclarationsDocument,
          variables: { limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentSocioeconomicAssessmentsDocument,
          variables: { limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentEligibilityAssessmentsDocument,
          variables: { outcome: outcomeFilter || undefined, limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentVerificationRequestsDocument,
          variables: { limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentFieldVerificationsDocument,
          variables: { limit: 100 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);

      setSummary(sumRes.indigentAssessmentSummary);
      setIncomeDecls(incRes.indigentIncomeDeclarations);
      setSocioProfiles(socRes.indigentSocioeconomicAssessments);
      setAssessments(eligRes.indigentEligibilityAssessments);
      setVerifications(verRes.indigentVerificationRequests);
      setFieldVisits(fldRes.indigentFieldVerifications);
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, accessToken, tenantSlug, fetchImpl, outcomeFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSyncSprint8 = async () => {
    setBusyAction('sync-s8');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ImportSyntheticIndigentSprint8Document,
        variables: { input: {} },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.importSyntheticIndigentSprint8;
      setNotice(
        `Sprint 8 synthetic dataset synced (${r.metroCode}): ${r.incomeDeclarationsImported} income declarations, ${r.verificationRequestsImported} verifications, ${r.fieldVerificationsImported} field visits, ${r.eligibilityAssessmentsComputed} eligibility assessments.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunEligibility = async (applicationId: string) => {
    setBusyAction(`run-elig-${applicationId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: RunEligibilityAssessmentDocument,
        variables: { input: { applicationId, isSynthetic: true } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const a = res.runEligibilityAssessment;
      setNotice(
        `Eligibility assessed (${a.assessmentRef}): outcome=${a.recommendedOutcome}, pinned policy=${a.policyCode} v${a.policyVersionNumber} (indicator-only, authorised review required).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewEligibility = async (assessmentId: string, expectedVersion: number) => {
    setBusyAction(`review-elig-${assessmentId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ReviewEligibilityAssessmentDocument,
        variables: {
          input: {
            assessmentId,
            expectedVersion,
            reviewNote:
              'Independent Segregation of Duties review completed; verified policy snapshot and supporting evidence.',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Independent review recorded on ${res.reviewEligibilityAssessment.assessmentRef} by ${res.reviewEligibilityAssessment.reviewedBy ?? 'verifier'}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyDocument = async (incomeDeclarationId: string, status: DocumentVerificationStatus) => {
    setBusyAction(`verify-doc-${incomeDeclarationId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: VerifyApplicationDocumentDocument,
        variables: {
          input: {
            incomeDeclarationId,
            documentVerificationStatus: status,
            notes: `Document status set to ${status} via M360 Indigent Control Tower.`,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Declaration ${res.verifyApplicationDocument.declarationRef} marked ${res.verifyApplicationDocument.documentVerificationStatus}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestVerification = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedAppId) return;
    setBusyAction('req-ver');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: RequestExternalVerificationDocument,
        variables: {
          input: {
            applicationId: selectedAppId,
            requestRef: verRef.trim(),
            providerType: verProvider,
            authorisationBasis: verBasis.trim(),
            simulateUnavailable: verSimulateUnavailable,
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.requestExternalVerification;
      const latestOutcome = r.results[0]?.outcome ?? r.status;
      setNotice(
        `Simulated verification ${r.requestRef} recorded: outcome=${latestOutcome} (auto-rejection prohibited).`,
      );
      setVerRef('');
      setShowVerForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleScheduleFieldVisit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedAppId) return;
    setBusyAction('sched-fv');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ScheduleFieldVerificationDocument,
        variables: {
          input: {
            applicationId: selectedAppId,
            visitRef: fvRef.trim(),
            assignedOfficer: fvOfficer.trim(),
            scheduledDate: fvDate.trim(),
            fieldNotes: fvNotes.trim() || undefined,
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(`Field verification ${res.scheduleFieldVerification.visitRef} scheduled.`);
      setFvRef('');
      setFvNotes('');
      setShowFieldForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompleteFieldVisit = async (
    fieldVerificationId: string,
    expectedVersion: number,
    status: FieldVerificationStatus,
  ) => {
    setBusyAction(`cmp-fv-${fieldVerificationId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: CompleteFieldVerificationDocument,
        variables: {
          input: {
            fieldVerificationId,
            expectedVersion,
            status,
            residencyConfirmed: status === 'completed_confirmed',
            dwellingConfirmed: status === 'completed_confirmed',
            householdCompositionConfirmed: status === 'completed_confirmed',
            fieldNotes: 'Field visit recorded via M360 Indigent Control Tower.',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Field verification ${res.completeFieldVerification.visitRef} updated to ${res.completeFieldVerification.status}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Sprint 8 KPI strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-4 text-xs">
          <div>
            <span className="text-slate-500">Assessments:</span>{' '}
            <strong className="text-slate-900">{summary?.totalEligibilityAssessments ?? 0}</strong>{' '}
            <span className="text-emerald-700">({summary?.meetsCriteriaCount ?? 0} meets)</span> ·{' '}
            <span className="text-amber-800">({summary?.manualReviewRequiredCount ?? 0} manual review)</span>{' '}
            · <span className="text-sky-800">({summary?.insufficientInformationCount ?? 0} info needed)</span>
          </div>
          <div>
            <span className="text-slate-500">Unavailable External Checks (Scenario #16):</span>{' '}
            <strong className="text-amber-900">{summary?.unavailableVerificationCount ?? 0}</strong>
          </div>
          <div>
            <span className="text-slate-500">Field Visits:</span>{' '}
            <strong className="text-slate-900">
              {summary?.completedConfirmedFieldVisits ?? 0} confirmed / {summary?.scheduledFieldVisits ?? 0}{' '}
              scheduled
            </strong>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canManage ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                void handleSyncSprint8();
              }}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Sync Sprint 8 Synthetic
            </button>
          ) : null}
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void loadData();
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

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

      {/* MODE 1: ELIGIBILITY & SOCIOECONOMIC ASSESSMENT */}
      {mode === 'eligibility' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter eligibility outcome"
                value={outcomeFilter}
                onChange={(e) => {
                  setOutcomeFilter(e.target.value as EligibilityOutcome | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">All Recommended Outcomes</option>
                <option value="meets_criteria_for_review">Meets Criteria (For Review)</option>
                <option value="manual_review_required">Manual Review Required</option>
                <option value="insufficient_information">Insufficient Info (NULL ≠ 0)</option>
                <option value="exceeds_threshold_review">Exceeds Threshold (Human Review)</option>
              </select>

              {canCasework && applications.length > 0 ? (
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Select application for eligibility run"
                    value={selectedAppId}
                    onChange={(e) => {
                      setSelectedAppId(e.target.value);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                  >
                    {applications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.applicationRef} ({a.householdRef})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction !== null || !selectedAppId}
                    onClick={() => {
                      void handleRunEligibility(selectedAppId);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Run Eligibility Assessment
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-3">
            {assessments.map((a) => {
              const badge = OUTCOME_BADGES[a.recommendedOutcome];
              const isSelfAssessor =
                a.assessedBy.trim().toLowerCase() === currentSubject.trim().toLowerCase();
              const socio = socioProfiles.find((s) => s.applicationId === a.applicationId);

              return (
                <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                          {a.assessmentRef}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] text-indigo-900">
                          Pinned: {a.policyCode} v{a.policyVersionNumber}
                        </span>
                        {a.reviewedBy ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Independently Reviewed ({a.reviewedBy})
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>
                          Application: <strong className="font-mono">{a.applicationRef}</strong> (
                          {a.householdRef})
                        </span>
                        <span>
                          Assessed Income:{' '}
                          <strong className="font-mono text-slate-900">
                            {formatZar(a.totalAssessedMonthlyIncomeZar)}
                          </strong>{' '}
                          / Threshold{' '}
                          <span className="font-mono">{formatZar(a.policyIncomeThresholdZar)}</span>
                        </span>
                        {socio ? (
                          <span>
                            Vulnerability:{' '}
                            <strong className="capitalize">
                              {socio.vulnerabilityBand.replace(/_/g, ' ')}
                            </strong>{' '}
                            · Dep. Ratio:{' '}
                            <span className="font-mono">
                              {socio.dependencyRatio ?? 'N/A (0 working-age)'}
                            </span>
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-1.5 text-xs text-slate-700">{a.summaryReason}</p>

                      {a.hasUnavailableExternalVerification ? (
                        <div className="mt-2 flex items-center gap-1.5 rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950">
                          <ShieldAlert className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                          External Verification Unavailable (Scenario #16): Automatic rejection is strictly
                          prohibited — routed to manual/field review.
                        </div>
                      ) : null}

                      {a.hasMissingIncomeData ? (
                        <div className="mt-2 flex items-center gap-1.5 rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-950">
                          <Info className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
                          Incomplete Income Data (NULL ≠ 0): Undeclared member income is never treated as R
                          0.00 or automatically declined.
                        </div>
                      ) : null}
                    </div>

                    {!a.reviewedBy && canVerify ? (
                      <div className="flex flex-col items-end gap-1">
                        <button
                          type="button"
                          disabled={busyAction !== null || isSelfAssessor}
                          onClick={() => {
                            void handleReviewEligibility(a.id, a.version);
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Record Independent Review
                        </button>
                        {isSelfAssessor ? (
                          <span className="text-[11px] font-medium text-amber-800">
                            SoD: Assessor cannot self-review ({a.assessedBy})
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {a.criteriaResults.length > 0 ? (
                    <div className="mt-3 grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                      {a.criteriaResults.map((c) => (
                        <div
                          key={`${a.id}-${c.criteriaCode}`}
                          className="rounded border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-slate-700">
                              {c.criteriaCode}
                            </span>
                            <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                              {c.status.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600">{c.detail}</div>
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

      {/* MODE 2: EXTERNAL & DOCUMENT VERIFICATION */}
      {mode === 'verification' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Simulated External &amp; Internal Verification Requests (AGENTS.md C12)
                </h3>
                <p className="text-xs text-slate-600">
                  Zero live connections to Home Affairs, SARS, SASSA, or Eskom. Unavailable providers never
                  trigger automated application rejections (Scenario #16).
                </p>
              </div>
              {canCasework ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowVerForm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {showVerForm ? 'Close Form' : 'Request Simulated Verification'}
                </button>
              ) : null}
            </div>

            {showVerForm && canCasework ? (
              <form
                onSubmit={(e) => {
                  void handleRequestVerification(e);
                }}
                className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4"
              >
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="text-xs text-slate-700">
                    Application
                    <select
                      value={selectedAppId}
                      onChange={(e) => {
                        setSelectedAppId(e.target.value);
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                    >
                      {applications.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.applicationRef}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-slate-700">
                    Request Reference
                    <input
                      type="text"
                      value={verRef}
                      onChange={(e) => {
                        setVerRef(e.target.value);
                      }}
                      placeholder="e.g. VER-NMA-7201"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                      required
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Simulated Adapter Provider
                    <select
                      value={verProvider}
                      onChange={(e) => {
                        setVerProvider(e.target.value as VerificationProviderType);
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      {Object.entries(PROVIDER_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-slate-700 sm:col-span-2">
                    Lawful POPIA Authorisation Basis
                    <input
                      type="text"
                      value={verBasis}
                      onChange={(e) => {
                        setVerBasis(e.target.value);
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      required
                    />
                  </label>
                  <label className="inline-flex items-center gap-2 self-end pb-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={verSimulateUnavailable}
                      onChange={(e) => {
                        setVerSimulateUnavailable(e.target.checked);
                      }}
                    />
                    Simulate Provider Outage (Scenario #16)
                  </label>
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={busyAction === 'req-ver'}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                  >
                    Run Simulated Verification
                  </button>
                </div>
              </form>
            ) : null}

            <div className="mt-4 space-y-2.5">
              {verifications.map((v) => {
                const latest = v.results[0];
                const isUnavailable =
                  latest?.outcome === 'provider_unavailable' || latest?.providerAvailable === false;
                return (
                  <div
                    key={v.id}
                    className={`rounded-lg border p-3.5 text-xs ${
                      isUnavailable ? 'border-amber-300 bg-amber-50/70' : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{v.requestRef}</span>
                      <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {PROVIDER_LABELS[v.providerType]}
                      </span>
                      <span className="font-mono text-slate-600">{v.applicationRef}</span>
                      <span className="text-slate-600">Subject: {v.subjectRefMasked}</span>
                      {latest ? (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                            isUnavailable
                              ? 'border-amber-400 bg-amber-100 text-amber-950'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          }`}
                        >
                          {latest.outcome.replace(/_/g, ' ')}
                        </span>
                      ) : null}
                      {latest?.autoRejectionProhibited ? (
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-900">
                          Auto-Rejection Prohibited
                        </span>
                      ) : null}
                    </div>
                    {latest ? <p className="mt-1.5 text-slate-700">{latest.summaryMessage}</p> : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Supporting & Income Document Verification Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <FileCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Income Declarations &amp; Document Verification (Phase 1 Document Reuse)
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-2.5 py-2">Ref</th>
                    <th className="px-2.5 py-2">Application</th>
                    <th className="px-2.5 py-2">Member (Masked)</th>
                    <th className="px-2.5 py-2">Source</th>
                    <th className="px-2.5 py-2 text-right">Monthly ZAR</th>
                    <th className="px-2.5 py-2">Doc Status</th>
                    {canVerify ? <th className="px-2.5 py-2">Actions</th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {incomeDecls.map((d) => (
                    <tr key={d.id}>
                      <td className="px-2.5 py-2 font-mono text-slate-800">{d.declarationRef}</td>
                      <td className="px-2.5 py-2 font-mono text-slate-700">{d.applicationRef}</td>
                      <td className="px-2.5 py-2 text-slate-700">
                        {d.memberNameMasked ?? 'Household-level'}
                      </td>
                      <td className="px-2.5 py-2 capitalize text-slate-600">
                        {d.sourceType.replace(/_/g, ' ')}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono">
                        {d.declaredMonthlyAmountZar === null ? (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-sans text-[11px] font-medium text-amber-900">
                            Not Declared (NULL)
                          </span>
                        ) : (
                          formatZar(d.declaredMonthlyAmountZar)
                        )}
                      </td>
                      <td className="px-2.5 py-2 capitalize text-slate-700">
                        {d.documentVerificationStatus.replace(/_/g, ' ')}
                      </td>
                      {canVerify ? (
                        <td className="px-2.5 py-2">
                          <div className="flex flex-wrap gap-1">
                            {d.documentVerificationStatus !== 'verified' ? (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => {
                                  void handleVerifyDocument(d.id, 'verified');
                                }}
                                className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                              >
                                Verify
                              </button>
                            ) : null}
                            {d.documentVerificationStatus !== 'alternative_accepted' ? (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => {
                                  void handleVerifyDocument(d.id, 'alternative_accepted');
                                }}
                                className="rounded border border-teal-300 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
                              >
                                Accept Alternative
                              </button>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* MODE 3: FIELD VERIFICATION VISITS */}
      {mode === 'field' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs text-slate-600">
              On-site and ward-office field verifications supporting informal settlements, backyard dwellings,
              and fallback residency confirmation when external gateways are unavailable.
            </div>
            {canCasework ? (
              <button
                type="button"
                onClick={() => {
                  setShowFieldForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showFieldForm ? 'Close Form' : 'Schedule Field Visit'}
              </button>
            ) : null}
          </div>

          {showFieldForm && canCasework ? (
            <form
              onSubmit={(e) => {
                void handleScheduleFieldVisit(e);
              }}
              className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-sm"
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs text-slate-700">
                  Application
                  <select
                    value={selectedAppId}
                    onChange={(e) => {
                      setSelectedAppId(e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                  >
                    {applications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.applicationRef}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Visit Reference
                  <input
                    type="text"
                    value={fvRef}
                    onChange={(e) => {
                      setFvRef(e.target.value);
                    }}
                    placeholder="e.g. FV-NMA-2026-7201"
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Assigned Officer
                  <input
                    type="text"
                    value={fvOfficer}
                    onChange={(e) => {
                      setFvOfficer(e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Scheduled Date
                  <input
                    type="text"
                    value={fvDate}
                    onChange={(e) => {
                      setFvDate(e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                    required
                  />
                </label>
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="submit"
                  disabled={busyAction === 'sched-fv'}
                  className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                >
                  Schedule Visit
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-y-3">
            {fieldVisits.map((fv) => (
              <div key={fv.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                        {fv.visitRef}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          fv.status === 'completed_confirmed'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : fv.status === 'completed_discrepancy'
                              ? 'border-amber-300 bg-amber-50 text-amber-950'
                              : 'border-sky-200 bg-sky-50 text-sky-900'
                        }`}
                      >
                        {fv.status.replace(/_/g, ' ')}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                        <MapPin className="h-3 w-3" aria-hidden="true" />
                        {fv.wardCode}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>
                        Application: <strong className="font-mono">{fv.applicationRef}</strong> (
                        {fv.householdRef})
                      </span>
                      <span>Officer: {fv.assignedOfficer}</span>
                      <span>Scheduled: {fv.scheduledDate}</span>
                      {fv.visitedAt ? <span>Visited: {formatJohannesburg(fv.visitedAt)}</span> : null}
                    </div>
                    {fv.fieldNotes ? <p className="mt-1 text-xs text-slate-700">{fv.fieldNotes}</p> : null}
                    {fv.residencyConfirmed !== null ? (
                      <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-slate-600">
                        <span>Residency: {fv.residencyConfirmed ? 'Confirmed' : 'Not confirmed'}</span>
                        <span>·</span>
                        <span>Dwelling: {fv.dwellingConfirmed ? 'Confirmed' : 'Not confirmed'}</span>
                        <span>·</span>
                        <span>
                          Composition: {fv.householdCompositionConfirmed ? 'Confirmed' : 'Not confirmed'}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {fv.status === 'scheduled' && canVerify ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          void handleCompleteFieldVisit(fv.id, fv.version, 'completed_confirmed');
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Confirm Residency
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          void handleCompleteFieldVisit(fv.id, fv.version, 'completed_discrepancy');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                      >
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        Flag Discrepancy
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
