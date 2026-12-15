'use client';

import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Eye,
  EyeOff,
  FileCheck,
  FileCheck2,
  Gavel,
  HeartHandshake,
  Home,
  Info,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ApproveIndigentPolicyVersionDocument,
  CreateIndigentApplicationDocument,
  CreateIndigentPolicyVersionDocument,
  ImportSyntheticIndigentBaselineDocument,
  IndigentApplicationsDocument,
  IndigentHouseholdsDocument,
  IndigentOverviewDocument,
  IndigentPoliciesDocument,
  SubmitIndigentApplicationDocument,
  SubmitIndigentPolicyVersionDocument,
  UpsertHouseholdMemberDocument,
  UpsertIndigentHouseholdDocument,
  type AccountAssociationMode,
  type ApplicationChannel,
  type DwellingType,
  type HouseholdMemberRelationship,
  type IdentityDocumentType,
  type IndigentApplicationStatus,
  type IndigentApplicationsQuery,
  type IndigentDeploymentMode,
  type IndigentHouseholdsQuery,
  type IndigentOverviewQuery,
  type IndigentPoliciesQuery,
  type MemberEmploymentStatus,
} from '@/lib/queries';
import { IndigentAssessmentPanel } from './IndigentAssessmentPanel';
import { IndigentLifecyclePanel } from './IndigentLifecyclePanel';
import { SyntheticDataBanner } from './SyntheticDataBanner';

export interface IndigentWorkspacePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  permissions: readonly string[];
  roles: readonly string[];
  fetchImpl?: typeof fetch;
}

type IndigentSubTab =
  | 'overview'
  | 'policies'
  | 'households'
  | 'applications'
  | 'eligibility'
  | 'verification'
  | 'field'
  | 'beneficiaries'
  | 'renewals'
  | 'appeals';

type PolicyNode = IndigentPoliciesQuery['indigentPolicies'][number];
type HouseholdNode = IndigentHouseholdsQuery['indigentHouseholds']['edges'][number]['node'];
type ApplicationNode = IndigentApplicationsQuery['indigentApplications']['edges'][number]['node'];

const ACCOUNT_MODE_LABELS: Record<AccountAssociationMode, { label: string; className: string }> = {
  direct_municipal_account: {
    label: 'Direct Municipal Account',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  },
  informal_no_account: {
    label: 'No Individual Account (Informal)',
    className: 'border-sky-200 bg-sky-50 text-sky-900',
  },
  shared_or_communal_meter: {
    label: 'Shared / Communal Meter',
    className: 'border-indigo-200 bg-indigo-50 text-indigo-900',
  },
  tenant_or_backyard: {
    label: 'Tenant / Backyard Dwelling',
    className: 'border-amber-200 bg-amber-50 text-amber-900',
  },
  landlord_account: {
    label: 'Landlord Municipal Account',
    className: 'border-purple-200 bg-purple-50 text-purple-900',
  },
};

const POLICY_STATUS_BADGES: Record<string, string> = {
  draft: 'border-slate-200 bg-slate-100 text-slate-800',
  in_review: 'border-amber-200 bg-amber-50 text-amber-900',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  superseded: 'border-slate-200 bg-slate-50 text-slate-600',
  retired: 'border-rose-200 bg-rose-50 text-rose-800',
};

const APP_STATUS_BADGES: Record<string, string> = {
  draft: 'border-slate-200 bg-slate-100 text-slate-800',
  submitted: 'border-sky-200 bg-sky-50 text-sky-900',
  document_verification: 'border-indigo-200 bg-indigo-50 text-indigo-900',
  additional_info_requested: 'border-amber-200 bg-amber-50 text-amber-900',
  household_assessment: 'border-purple-200 bg-purple-50 text-purple-900',
  eligibility_assessment: 'border-blue-200 bg-blue-50 text-blue-900',
  field_verification: 'border-cyan-200 bg-cyan-50 text-cyan-900',
  pending_review: 'border-teal-200 bg-teal-50 text-teal-900',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  declined: 'border-rose-200 bg-rose-50 text-rose-900',
  withdrawn: 'border-slate-200 bg-slate-50 text-slate-600',
};

const CHANNEL_LABELS: Record<ApplicationChannel, string> = {
  online: 'Online Portal',
  walk_in: 'Walk-In Centre',
  assisted_ward_office: 'Assisted Ward Office',
  mobile_outreach: 'Mobile Outreach',
  imported_register: 'Imported Existing Register',
};

function formatZar(value: string | null | undefined): string {
  if (value === null || value === undefined) return 'Not Declared';
  const num = Number(value);
  if (Number.isNaN(num)) return `R ${value}`;
  return `R ${num.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function IndigentWorkspacePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  permissions,
  roles,
  fetchImpl,
}: IndigentWorkspacePanelProps) {
  const [subTab, setSubTab] = useState<IndigentSubTab>('overview');
  const [overview, setOverview] = useState<IndigentOverviewQuery['indigentOverview'] | null>(null);
  const [policies, setPolicies] = useState<PolicyNode[]>([]);
  const [households, setHouseholds] = useState<HouseholdNode[]>([]);
  const [applications, setApplications] = useState<ApplicationNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [policyModeFilter, setPolicyModeFilter] = useState<IndigentDeploymentMode | ''>('');
  const [householdModeFilter, setHouseholdModeFilter] = useState<AccountAssociationMode | ''>('');
  const [householdSearch, setHouseholdSearch] = useState('');
  const [includeUnmasked, setIncludeUnmasked] = useState(false);
  const [expandedHouseholdId, setExpandedHouseholdId] = useState<string | null>(null);
  const [appStatusFilter, setAppStatusFilter] = useState<IndigentApplicationStatus | ''>('');
  const [appChannelFilter, setAppChannelFilter] = useState<ApplicationChannel | ''>('');
  const [accountlessOnlyApps, setAccountlessOnlyApps] = useState(false);

  // Inline Forms
  const [showVersionForm, setShowVersionForm] = useState(false);
  const [verPolicyId, setVerPolicyId] = useState('');
  const [verTitle, setVerTitle] = useState('FY2028/29 Draft Indigent Policy Revision');
  const [verEffectiveFrom, setVerEffectiveFrom] = useState('2028-07-01');
  const [verEffectiveTo, setVerEffectiveTo] = useState('2029-07-01');
  const [verIncomeThreshold, setVerIncomeThreshold] = useState('4800.00');
  const [verCouncilRef, setVerCouncilRef] = useState('');
  const [verIsDemo, setVerIsDemo] = useState(true);

  const [showHouseholdForm, setShowHouseholdForm] = useState(false);
  const [hhRef, setHhRef] = useState('');
  const [hhAddress, setHhAddress] = useState('');
  const [hhSuburb, setHhSuburb] = useState('');
  const [hhWard, setHhWard] = useState('Ward 14');
  const [hhAccountMode, setHhAccountMode] = useState<AccountAssociationMode>('informal_no_account');
  const [hhDwelling, setHhDwelling] = useState<DwellingType>('informal_settlement');
  const [hhSize, setHhSize] = useState('3');
  const [hhChildHeaded, setHhChildHeaded] = useState(false);
  const [hhPensionerHeaded, setHhPensionerHeaded] = useState(false);
  const [hhDisabledHeaded, setHhDisabledHeaded] = useState(false);

  const [addingMemberForHhId, setAddingMemberForHhId] = useState<string | null>(null);
  const [memRef, setMemRef] = useState('');
  const [memName, setMemName] = useState('');
  const [memRelationship, setMemRelationship] = useState<HouseholdMemberRelationship>('head');
  const [memIdType, setMemIdType] = useState<IdentityDocumentType>('sa_id');
  const [memRawId, setMemRawId] = useState('');
  const [memEmployment, setMemEmployment] = useState<MemberEmploymentStatus>('unemployed');
  const [memIncome, setMemIncome] = useState('');
  const [memIsPrimary, setMemIsPrimary] = useState(true);

  const [showAppForm, setShowAppForm] = useState(false);
  const [appRef, setAppRef] = useState('');
  const [appHouseholdId, setAppHouseholdId] = useState('');
  const [appChannel, setAppChannel] = useState<ApplicationChannel>('assisted_ward_office');
  const [appHasAccount, setAppHasAccount] = useState(false);
  const [appAccountRef, setAppAccountRef] = useState('');
  const [appAltEvidence, setAppAltEvidence] = useState(true);
  const [appAltNote, setAppAltNote] = useState('Ward councillor residency confirmation + sworn affidavit');

  const permSet = new Set(permissions);
  const roleSet = new Set(roles);
  const canManagePolicies = permSet.has('indigent:manage') || roleSet.has('tenant_admin');
  const canApprovePolicies = permSet.has('indigent:approve') || roleSet.has('tenant_admin');
  const canIntake = canManagePolicies || roleSet.has('analyst');
  const canUnmask = permSet.has('indigent:unmask') || roleSet.has('tenant_admin');

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const effectiveUnmask = canUnmask && includeUnmasked;
      const [overviewRes, policiesRes, householdsRes, appsRes] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: IndigentOverviewDocument,
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentPoliciesDocument,
          variables: {
            deploymentMode: policyModeFilter || undefined,
            activeOnly: false,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentHouseholdsDocument,
          variables: {
            accountAssociationMode: householdModeFilter || undefined,
            search: householdSearch.trim() || undefined,
            includeUnmasked: effectiveUnmask,
            first: 50,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: IndigentApplicationsDocument,
          variables: {
            status: appStatusFilter || undefined,
            channel: appChannelFilter || undefined,
            hasMunicipalAccount: accountlessOnlyApps ? false : undefined,
            includeUnmasked: effectiveUnmask,
            first: 50,
          },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);

      setOverview(overviewRes.indigentOverview);
      setPolicies(policiesRes.indigentPolicies);
      setHouseholds(householdsRes.indigentHouseholds.edges.map((e) => e.node));
      setApplications(appsRes.indigentApplications.edges.map((e) => e.node));

      if (!verPolicyId && policiesRes.indigentPolicies.length > 0) {
        const firstPol = policiesRes.indigentPolicies[0];
        if (firstPol) setVerPolicyId(firstPol.id);
      }
      if (!appHouseholdId && householdsRes.indigentHouseholds.edges.length > 0) {
        const firstHh = householdsRes.indigentHouseholds.edges[0];
        if (firstHh) setAppHouseholdId(firstHh.node.id);
      }
    } catch (err) {
      if (err instanceof GraphqlClientError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load M360 Indigent workspace.');
      }
    } finally {
      setLoading(false);
    }
  }, [
    apiUrl,
    accessToken,
    tenantSlug,
    fetchImpl,
    canUnmask,
    includeUnmasked,
    policyModeFilter,
    householdModeFilter,
    householdSearch,
    appStatusFilter,
    appChannelFilter,
    accountlessOnlyApps,
    verPolicyId,
    appHouseholdId,
  ]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleImportSynthetic = async () => {
    setBusyAction('import-synth');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ImportSyntheticIndigentBaselineDocument,
        variables: { input: {} },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.importSyntheticIndigentBaseline;
      setNotice(
        `Synthetic baseline synced (${r.metroCode}): ${r.policiesImported} policies, ${r.householdsImported} households, ${r.membersImported} members, ${r.applicationsImported} applications.`,
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitPolicyVersion = async (policyVersionId: string) => {
    setBusyAction(`submit-pol-${policyVersionId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: SubmitIndigentPolicyVersionDocument,
        variables: { policyVersionId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Policy version v${res.submitIndigentPolicyVersion.versionNumber} submitted for independent maker-checker approval.`,
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprovePolicyVersion = async (
    policyVersionId: string,
    expectedRowVersion: number,
    isDemonstrationPolicy: boolean,
  ) => {
    setBusyAction(`approve-pol-${policyVersionId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ApproveIndigentPolicyVersionDocument,
        variables: {
          input: {
            policyVersionId,
            expectedRowVersion,
            councilResolutionRef: isDemonstrationPolicy ? undefined : 'COUNCIL-RES-PENDING',
            approvalNotes: 'Approved via M360 Indigent Control Tower after maker-checker review.',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Policy version v${res.approveIndigentPolicyVersion.versionNumber} approved (snapshot ${res.approveIndigentPolicyVersion.policySnapshotSha256.slice(0, 12)}...).`,
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreatePolicyVersion = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!verPolicyId) return;
    setBusyAction('create-policy-version');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: CreateIndigentPolicyVersionDocument,
        variables: {
          input: {
            indigentPolicyId: verPolicyId,
            title: verTitle.trim(),
            effectiveFrom: verEffectiveFrom,
            effectiveTo: verEffectiveTo.trim() || undefined,
            incomeThresholdZar: verIncomeThreshold.trim(),
            isDemonstrationPolicy: verIsDemo,
            councilResolutionRef: verCouncilRef.trim() || undefined,
            allowAccountlessHouseholds: true,
            allowAlternativeEvidence: true,
            requiredDocumentTypes: ['identity_document', 'proof_of_residency'],
            alternativeEvidenceTypes: ['sworn_affidavit', 'ward_councillor_confirmation'],
            criteria: [
              {
                criteriaCode: 'INC-COMBINED',
                category: 'income',
                name: 'Combined Gross Monthly Household Income Threshold',
                ruleDefinitionJson: { maxMonthlyIncomeZar: verIncomeThreshold.trim() },
                isMandatory: true,
                allowAlternativeEvidence: true,
                displayOrder: 1,
              },
            ],
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(`Draft policy version v${res.createIndigentPolicyVersion.versionNumber} created.`);
      setShowVersionForm(false);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateHousehold = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusyAction('create-household');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpsertIndigentHouseholdDocument,
        variables: {
          input: {
            householdRef: hhRef.trim(),
            primaryAddressDisplay: hhAddress.trim(),
            suburb: hhSuburb.trim() || undefined,
            wardCode: hhWard.trim(),
            accountAssociationMode: hhAccountMode,
            dwellingType: hhDwelling,
            declaredHouseholdSize: Number.parseInt(hhSize, 10) || 1,
            isChildHeaded: hhChildHeaded,
            isPensionerHeaded: hhPensionerHeaded,
            isDisabledHeaded: hhDisabledHeaded,
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Household ${res.upsertIndigentHousehold.householdRef} registered (POPIA masked by default).`,
      );
      setHhRef('');
      setHhAddress('');
      setShowHouseholdForm(false);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddMember = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!addingMemberForHhId) return;
    setBusyAction('add-member');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: UpsertHouseholdMemberDocument,
        variables: {
          input: {
            householdId: addingMemberForHhId,
            memberRef: memRef.trim(),
            relationshipToHead: memRelationship,
            fullNameDisplay: memName.trim(),
            idType: memIdType,
            rawIdNumber: memRawId.trim() || undefined,
            employmentStatus: memEmployment,
            declaredMonthlyIncomeZar: memIncome.trim() === '' ? null : memIncome.trim(),
            isPrimaryApplicant: memIsPrimary,
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Member ${res.upsertHouseholdMember.memberRef} saved (ID ${res.upsertHouseholdMember.idDisplay}).`,
      );
      setMemRef('');
      setMemName('');
      setMemRawId('');
      setMemIncome('');
      setAddingMemberForHhId(null);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateApplication = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!appHouseholdId) return;
    setBusyAction('create-app');
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: CreateIndigentApplicationDocument,
        variables: {
          input: {
            applicationRef: appRef.trim(),
            householdId: appHouseholdId,
            channel: appChannel,
            hasMunicipalAccount: appHasAccount,
            municipalAccountRef: appHasAccount && appAccountRef.trim() ? appAccountRef.trim() : undefined,
            alternativeEvidenceUsed: appAltEvidence,
            alternativeEvidenceNote: appAltEvidence ? appAltNote.trim() || undefined : undefined,
            isSynthetic: true,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Draft application ${res.createIndigentApplication.applicationRef} created and pinned to policy ${res.createIndigentApplication.policyCode} v${res.createIndigentApplication.policyVersionNumber}.`,
      );
      setAppRef('');
      setShowAppForm(false);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitApplication = async (applicationId: string, expectedVersion: number) => {
    setBusyAction(`submit-app-${applicationId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: SubmitIndigentApplicationDocument,
        variables: { input: { applicationId, expectedVersion } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNotice(
        `Application ${res.submitIndigentApplication.applicationRef} submitted for verification (status: ${res.submitIndigentApplication.status}).`,
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {overview?.hasSyntheticData ? <SyntheticDataBanner tenantSlug={tenantSlug} isDemo /> : null}

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <HeartHandshake className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-900">
                M360 Indigent Management &amp; Free Basic Services Assurance
              </h2>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                Sprints 7–9 — Policies, Assessment, Beneficiary Register &amp; Appeals
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Configurable versioned municipal indigent policies, POPIA-protected households (including
              informal &amp; accountless residents), and multi-channel policy-pinned applications.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManagePolicies ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  void handleImportSynthetic();
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Sync Synthetic Baseline
              </button>
            ) : null}
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                void loadWorkspace();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        {/* C9 & POPIA/C4 Mandatory Guardrail Notices */}
        {overview?.usesDemonstrationPolicies ? (
          <div
            role="status"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <span className="font-semibold">C9 Demonstration Policy Notice:</span> Active indigent policy
              thresholds are illustrative demonstration parameters (`isDemonstrationPolicy = true`).
              Production municipal decisions require a Council-approved policy backed by a verified council
              resolution reference.
            </div>
          </div>
        ) : null}

        <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-950">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
          <div>
            <span className="font-semibold">POPIA &amp; Human-in-the-Loop Safeguards:</span> Resident names,
            addresses, and ID numbers are masked by default; unmasked reads require audited{' '}
            <code className="rounded bg-sky-100 px-1 py-0.5 font-mono text-[11px]">indigent:unmask</code>.
            Incomplete records or missing member incomes (<code className="font-mono">NULL ≠ 0</code>) never
            trigger automatic rejections or service disconnections.
          </div>
        </div>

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
            className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
          >
            {notice}
          </div>
        ) : null}

        {/* Sub-navigation */}
        <div
          role="tablist"
          aria-label="M360 Indigent sections"
          className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
        >
          {(
            [
              { id: 'overview', label: 'Overview', icon: ShieldCheck },
              { id: 'policies', label: `Policy Management (${policies.length})`, icon: FileCheck2 },
              { id: 'households', label: `Households (${households.length})`, icon: Home },
              { id: 'applications', label: `Applications (${applications.length})`, icon: ClipboardList },
              { id: 'eligibility', label: 'Eligibility & Income', icon: ClipboardCheck },
              { id: 'verification', label: 'External & Doc Verification', icon: FileCheck },
              { id: 'field', label: 'Field Verification', icon: MapPin },
              { id: 'beneficiaries', label: 'Beneficiary Register', icon: Award },
              { id: 'renewals', label: 'Renewals & Reassessments', icon: RotateCcw },
              { id: 'appeals', label: 'Appeals', icon: Gavel },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSubTab(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  active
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

      {/* SUB-TAB 1: OVERVIEW */}
      {subTab === 'overview' && overview ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Configured Policies
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{overview.totalPolicies}</div>
            <div className="mt-1 text-xs text-slate-600">
              {overview.approvedPolicyVersions} approved · {overview.draftPolicyVersions} draft ·{' '}
              {overview.inReviewPolicyVersions} in review
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Registered Households
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{overview.totalHouseholds}</div>
            <div className="mt-1 text-xs text-sky-800">
              {overview.accountlessHouseholds} without direct municipal account ·{' '}
              {overview.totalHouseholdMembers} members
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Priority Vulnerability Flags
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {overview.childHeadedHouseholds +
                overview.pensionerHeadedHouseholds +
                overview.disabledHeadedHouseholds}
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {overview.childHeadedHouseholds} child-headed · {overview.pensionerHeadedHouseholds} pensioner ·{' '}
              {overview.disabledHeadedHouseholds} disabled
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Active Applications
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{overview.totalApplications}</div>
            <div className="mt-1 text-xs text-slate-600">
              {overview.submittedApplications} submitted · {overview.documentVerificationApplications} doc
              verify · {overview.additionalInfoRequestedApplications} awaiting info
            </div>
            <div className="mt-1 text-[11px] text-emerald-800">
              {overview.accountlessApplications} accountless · {overview.alternativeEvidenceApplications}{' '}
              alternative evidence
            </div>
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 2: POLICY MANAGEMENT */}
      {subTab === 'policies' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-slate-700">
                Deployment Mode
                <select
                  aria-label="Filter policy deployment mode"
                  value={policyModeFilter}
                  onChange={(e) => {
                    setPolicyModeFilter(e.target.value as IndigentDeploymentMode | '');
                  }}
                  className="ml-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="">All Deployment Modes</option>
                  <option value="full_management">Mode 1: Full Indigent Management</option>
                  <option value="assurance_overlay">Mode 2: Assurance Overlay</option>
                </select>
              </label>
            </div>
            {canManagePolicies ? (
              <button
                type="button"
                onClick={() => {
                  setShowVersionForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showVersionForm ? 'Close Form' : 'New Policy Version'}
              </button>
            ) : null}
          </div>

          {showVersionForm && canManagePolicies ? (
            <form
              onSubmit={(e) => {
                void handleCreatePolicyVersion(e);
              }}
              className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 shadow-sm"
            >
              <h3 className="text-sm font-semibold text-slate-900">Create Draft Indigent Policy Version</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-xs text-slate-700">
                  Policy
                  <select
                    value={verPolicyId}
                    onChange={(e) => {
                      setVerPolicyId(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    required
                  >
                    {policies.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Version Title
                  <input
                    type="text"
                    value={verTitle}
                    onChange={(e) => {
                      setVerTitle(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Income Threshold (ZAR/month)
                  <input
                    type="text"
                    value={verIncomeThreshold}
                    onChange={(e) => {
                      setVerIncomeThreshold(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Effective From (YYYY-MM-DD)
                  <input
                    type="text"
                    value={verEffectiveFrom}
                    onChange={(e) => {
                      setVerEffectiveFrom(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Effective To (exclusive YYYY-MM-DD)
                  <input
                    type="text"
                    value={verEffectiveTo}
                    onChange={(e) => {
                      setVerEffectiveTo(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Council Resolution Ref (required if non-demo)
                  <input
                    type="text"
                    value={verCouncilRef}
                    onChange={(e) => {
                      setVerCouncilRef(e.target.value);
                    }}
                    placeholder="e.g. COUNCIL-RES-2027/05"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={verIsDemo}
                    onChange={(e) => {
                      setVerIsDemo(e.target.checked);
                    }}
                  />
                  Mark as Demonstration Policy (AGENTS.md C9)
                </label>
                <button
                  type="submit"
                  disabled={busyAction === 'create-policy-version'}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  Save Draft Version
                </button>
              </div>
            </form>
          ) : null}

          {policies.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              No indigent policies configured for this tenant yet.
            </div>
          ) : (
            policies.map((pol) => (
              <div key={pol.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                        {pol.code}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">{pol.name}</h3>
                      <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-900">
                        {pol.deploymentMode === 'full_management'
                          ? 'Mode 1: Full Management'
                          : 'Mode 2: Assurance Overlay'}
                      </span>
                    </div>
                    {pol.description ? (
                      <p className="mt-1 text-xs text-slate-600">{pol.description}</p>
                    ) : null}
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  {pol.versions.map((ver) => {
                    const isSelfSubmitter = ver.submittedBy !== null && ver.submittedBy === currentSubject;
                    const statusStyle =
                      POLICY_STATUS_BADGES[ver.status] ?? 'border-slate-200 bg-slate-100 text-slate-800';
                    return (
                      <div key={ver.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-slate-900">
                                v{ver.versionNumber}
                              </span>
                              <span className="text-xs font-semibold text-slate-900">{ver.title}</span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusStyle}`}
                              >
                                {ver.status.replace('_', ' ')}
                              </span>
                              {ver.isDemonstrationPolicy ? (
                                <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                                  Demonstration Policy (C9)
                                </span>
                              ) : (
                                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900">
                                  Council Res: {ver.councilResolutionRef ?? 'Verified'}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                              <span>
                                Window:{' '}
                                <span className="font-mono font-medium text-slate-800">
                                  {ver.effectiveFrom} → {ver.effectiveTo ?? 'Open-ended'}
                                </span>
                              </span>
                              <span>
                                Income Threshold:{' '}
                                <span className="font-mono font-semibold text-slate-900">
                                  {formatZar(ver.incomeThresholdZar)}/mo
                                </span>
                              </span>
                              {ver.propertyValueThresholdZar ? (
                                <span>
                                  Property Cap:{' '}
                                  <span className="font-mono font-medium text-slate-800">
                                    {formatZar(ver.propertyValueThresholdZar)}
                                  </span>
                                </span>
                              ) : null}
                              <span>
                                Validity: {ver.registrationValidityMonths}m · Renewal notice:{' '}
                                {ver.renewalNoticeDays}d · Appeals: {ver.appealWindowDays}d
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                              <span>
                                Accountless allowed:{' '}
                                <strong className="text-slate-700">
                                  {ver.allowAccountlessHouseholds ? 'Yes' : 'No'}
                                </strong>
                              </span>
                              <span>·</span>
                              <span>
                                Alternative evidence:{' '}
                                <strong className="text-slate-700">
                                  {ver.allowAlternativeEvidence ? 'Yes' : 'No'}
                                </strong>
                              </span>
                              <span>·</span>
                              <span>Pinned applications: {ver.applicationCount}</span>
                              <span>·</span>
                              <span className="font-mono">
                                SHA-256: {ver.policySnapshotSha256.slice(0, 12)}…
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {ver.status === 'draft' && canManagePolicies ? (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => {
                                  void handleSubmitPolicyVersion(ver.id);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                              >
                                <Send className="h-3 w-3" aria-hidden="true" />
                                Submit for Review
                              </button>
                            ) : null}

                            {ver.status === 'in_review' && canApprovePolicies ? (
                              <div className="flex flex-col items-end gap-1">
                                <button
                                  type="button"
                                  disabled={busyAction !== null || isSelfSubmitter}
                                  onClick={() => {
                                    void handleApprovePolicyVersion(
                                      ver.id,
                                      ver.rowVersion,
                                      ver.isDemonstrationPolicy,
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  Approve Policy Version
                                </button>
                                {isSelfSubmitter ? (
                                  <span className="text-[11px] font-medium text-amber-800">
                                    SoD: Independent approver required (submitted by you)
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>

                        {ver.criteria.length > 0 ? (
                          <div className="mt-3 border-t border-slate-200 pt-2.5">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                              Eligibility Criteria ({ver.criteria.length})
                            </div>
                            <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                              {ver.criteria.map((c) => (
                                <div
                                  key={c.id}
                                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono text-[11px] font-semibold text-slate-700">
                                      {c.criteriaCode}
                                    </span>
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-600">
                                      {c.category}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 font-medium text-slate-900">{c.name}</div>
                                  <div className="mt-0.5 text-[11px] text-slate-500">
                                    {c.isMandatory ? 'Mandatory' : 'Optional'} ·{' '}
                                    {c.allowAlternativeEvidence
                                      ? 'Alternative evidence permitted'
                                      : 'Primary evidence required'}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* SUB-TAB 3: HOUSEHOLDS & MEMBERS */}
      {subTab === 'households' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter household account association mode"
                value={householdModeFilter}
                onChange={(e) => {
                  setHouseholdModeFilter(e.target.value as AccountAssociationMode | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">All Account Modes</option>
                <option value="direct_municipal_account">Direct Municipal Account</option>
                <option value="informal_no_account">No Individual Account (Informal)</option>
                <option value="shared_or_communal_meter">Shared / Communal Meter</option>
                <option value="tenant_or_backyard">Tenant / Backyard Dwelling</option>
                <option value="landlord_account">Landlord Municipal Account</option>
              </select>

              <input
                type="search"
                aria-label="Search households"
                value={householdSearch}
                onChange={(e) => {
                  setHouseholdSearch(e.target.value);
                }}
                placeholder="Search ref, ward, or suburb..."
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />

              {canUnmask ? (
                <button
                  type="button"
                  onClick={() => {
                    setIncludeUnmasked((prev) => !prev);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                    includeUnmasked
                      ? 'border-amber-400 bg-amber-100 text-amber-950'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {includeUnmasked ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Hide Unmasked PII
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Reveal Unmasked PII (Audited)
                    </>
                  )}
                </button>
              ) : null}
            </div>

            {canIntake ? (
              <button
                type="button"
                onClick={() => {
                  setShowHouseholdForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showHouseholdForm ? 'Close Form' : 'Register Household'}
              </button>
            ) : null}
          </div>

          {includeUnmasked && canUnmask ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950"
            >
              <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
              Audited Unmasked PII View Active — this access event has been logged to the tenant AuditEvent
              and SecurityEvent trail.
            </div>
          ) : null}

          {showHouseholdForm && canIntake ? (
            <form
              onSubmit={(e) => {
                void handleCreateHousehold(e);
              }}
              className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 shadow-sm"
            >
              <h3 className="text-sm font-semibold text-slate-900">
                Register Household (Supports Accountless &amp; Informal Residents)
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-xs text-slate-700">
                  Household Reference
                  <input
                    type="text"
                    value={hhRef}
                    onChange={(e) => {
                      setHhRef(e.target.value);
                    }}
                    placeholder="e.g. HH-NMA-7101"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Primary Address / Site Description
                  <input
                    type="text"
                    value={hhAddress}
                    onChange={(e) => {
                      setHhAddress(e.target.value);
                    }}
                    placeholder="e.g. Site 142 Zone 4 Informal Settlement"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Ward Code
                  <input
                    type="text"
                    value={hhWard}
                    onChange={(e) => {
                      setHhWard(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Suburb / Settlement
                  <input
                    type="text"
                    value={hhSuburb}
                    onChange={(e) => {
                      setHhSuburb(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Account Association Mode
                  <select
                    value={hhAccountMode}
                    onChange={(e) => {
                      setHhAccountMode(e.target.value as AccountAssociationMode);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="informal_no_account">No Individual Account (Informal)</option>
                    <option value="shared_or_communal_meter">Shared / Communal Meter</option>
                    <option value="tenant_or_backyard">Tenant / Backyard Dwelling</option>
                    <option value="landlord_account">Landlord Municipal Account</option>
                    <option value="direct_municipal_account">Direct Municipal Account</option>
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Dwelling Type
                  <select
                    value={hhDwelling}
                    onChange={(e) => {
                      setHhDwelling(e.target.value as DwellingType);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="informal_settlement">Informal Settlement</option>
                    <option value="backyard_dwelling">Backyard Dwelling</option>
                    <option value="formal_house">Formal House</option>
                    <option value="formal_flat">Formal Flat</option>
                    <option value="traditional_dwelling">Traditional Dwelling</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Declared Household Size
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={hhSize}
                    onChange={(e) => {
                      setHhSize(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    required
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={hhChildHeaded}
                      onChange={(e) => {
                        setHhChildHeaded(e.target.checked);
                      }}
                    />
                    Child-Headed
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={hhPensionerHeaded}
                      onChange={(e) => {
                        setHhPensionerHeaded(e.target.checked);
                      }}
                    />
                    Pensioner-Headed
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={hhDisabledHeaded}
                      onChange={(e) => {
                        setHhDisabledHeaded(e.target.checked);
                      }}
                    />
                    Disabled-Headed
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busyAction === 'create-household'}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  Save Household
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-y-3">
            {households.map((hh) => {
              const modeMeta = ACCOUNT_MODE_LABELS[hh.accountAssociationMode];
              const isExpanded = expandedHouseholdId === hh.id;
              return (
                <div key={hh.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                          {hh.householdRef}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${modeMeta.className}`}
                        >
                          {modeMeta.label}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                          {hh.wardCode}
                        </span>
                        {hh.isMasked ? (
                          <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-900">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            POPIA Masked
                          </span>
                        ) : null}
                        {hh.isChildHeaded ? (
                          <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-900">
                            Child-Headed
                          </span>
                        ) : null}
                        {hh.isPensionerHeaded ? (
                          <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-medium text-teal-900">
                            Pensioner-Headed
                          </span>
                        ) : null}
                        {hh.isDisabledHeaded ? (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-900">
                            Disabled-Headed
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-xs text-slate-700">{hh.primaryAddressDisplay}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <span>
                          Members: <strong>{hh.recordedMemberCount}</strong> / {hh.declaredHouseholdSize}{' '}
                          declared
                        </span>
                        <span>
                          Declared Gross Income:{' '}
                          <strong className="font-mono text-slate-900">
                            {formatZar(hh.declaredGrossMonthlyIncomeZar)}
                          </strong>
                        </span>
                        {hh.hasUndeclaredMemberIncome ? (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            <Info className="h-3 w-3" aria-hidden="true" />
                            Undeclared Member Income (NULL ≠ 0)
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedHouseholdId(isExpanded ? null : hh.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        {isExpanded ? 'Hide Members' : `Members (${hh.members.length})`}
                      </button>
                      {canIntake ? (
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedHouseholdId(hh.id);
                            setAddingMemberForHhId(addingMemberForHhId === hh.id ? null : hh.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          Add Member
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="mt-3 border-t border-slate-100 pt-3">
                      {addingMemberForHhId === hh.id && canIntake ? (
                        <form
                          onSubmit={(e) => {
                            void handleAddMember(e);
                          }}
                          className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3"
                        >
                          <div className="text-xs font-semibold text-slate-900">
                            Add Household Member (leave income blank for Not Declared / NULL)
                          </div>
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={memRef}
                              onChange={(e) => {
                                setMemRef(e.target.value);
                              }}
                              placeholder="Member Ref (e.g. MEM-7101-A)"
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                              required
                            />
                            <input
                              type="text"
                              value={memName}
                              onChange={(e) => {
                                setMemName(e.target.value);
                              }}
                              placeholder="Full Name (Synthetic)"
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              required
                            />
                            <select
                              value={memRelationship}
                              onChange={(e) => {
                                setMemRelationship(e.target.value as HouseholdMemberRelationship);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="head">Head</option>
                              <option value="spouse_partner">Spouse / Partner</option>
                              <option value="child">Child</option>
                              <option value="parent">Parent</option>
                              <option value="grandparent">Grandparent</option>
                              <option value="dependent_relative">Dependent Relative</option>
                              <option value="other_occupant">Other Occupant</option>
                            </select>
                            <select
                              value={memIdType}
                              onChange={(e) => {
                                setMemIdType(e.target.value as IdentityDocumentType);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="sa_id">SA ID</option>
                              <option value="sworn_affidavit_no_id">Sworn Affidavit (No ID)</option>
                              <option value="birth_certificate">Birth Certificate</option>
                              <option value="asylum_permit">Asylum / Refugee Permit</option>
                              <option value="passport">Passport</option>
                              <option value="other">Other</option>
                            </select>
                            <input
                              type="text"
                              value={memRawId}
                              onChange={(e) => {
                                setMemRawId(e.target.value);
                              }}
                              placeholder="Synthetic ID (hashed SHA-256)"
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                            />
                            <input
                              type="text"
                              value={memIncome}
                              onChange={(e) => {
                                setMemIncome(e.target.value);
                              }}
                              placeholder="Monthly Income ZAR (blank = NULL)"
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                            />
                            <select
                              value={memEmployment}
                              onChange={(e) => {
                                setMemEmployment(e.target.value as MemberEmploymentStatus);
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="unemployed">Unemployed</option>
                              <option value="pensioner">Pensioner</option>
                              <option value="grant_recipient">Grant Recipient</option>
                              <option value="employed_informal">Employed Informal</option>
                              <option value="employed_formal">Employed Formal</option>
                              <option value="student">Student</option>
                              <option value="minor">Minor</option>
                              <option value="unknown">Unknown / Undeclared</option>
                            </select>
                            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={memIsPrimary}
                                onChange={(e) => {
                                  setMemIsPrimary(e.target.checked);
                                }}
                              />
                              Primary Applicant
                            </label>
                            <button
                              type="submit"
                              disabled={busyAction === 'add-member'}
                              className="rounded bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-600"
                            >
                              Save Member
                            </button>
                          </div>
                        </form>
                      ) : null}

                      {hh.members.length === 0 ? (
                        <div className="text-xs text-slate-500">No household members recorded yet.</div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                              <tr>
                                <th className="px-2.5 py-2">Member Ref</th>
                                <th className="px-2.5 py-2">Name</th>
                                <th className="px-2.5 py-2">Relationship</th>
                                <th className="px-2.5 py-2">Identity</th>
                                <th className="px-2.5 py-2">Employment</th>
                                <th className="px-2.5 py-2 text-right">Monthly Income</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {hh.members.map((m) => (
                                <tr key={m.id}>
                                  <td className="px-2.5 py-2 font-mono text-slate-700">{m.memberRef}</td>
                                  <td className="px-2.5 py-2 font-medium text-slate-900">
                                    {m.fullNameDisplay}
                                    {m.isPrimaryApplicant ? (
                                      <span className="ml-1.5 rounded bg-emerald-50 px-1 py-0.5 text-[10px] text-emerald-800">
                                        Applicant
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="px-2.5 py-2 capitalize text-slate-600">
                                    {m.relationshipToHead.replace(/_/g, ' ')}
                                  </td>
                                  <td className="px-2.5 py-2 font-mono text-slate-700">{m.idDisplay}</td>
                                  <td className="px-2.5 py-2 capitalize text-slate-600">
                                    {m.employmentStatus.replace(/_/g, ' ')}
                                  </td>
                                  <td className="px-2.5 py-2 text-right font-mono">
                                    {m.declaredMonthlyIncomeZar === null ? (
                                      <span className="rounded bg-amber-50 px-1.5 py-0.5 font-sans text-[11px] font-medium text-amber-900">
                                        Not Declared (NULL)
                                      </span>
                                    ) : (
                                      formatZar(m.declaredMonthlyIncomeZar)
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 4: APPLICATIONS */}
      {subTab === 'applications' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter application status"
                value={appStatusFilter}
                onChange={(e) => {
                  setAppStatusFilter(e.target.value as IndigentApplicationStatus | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">All Statuses</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="document_verification">Document Verification</option>
                <option value="additional_info_requested">Additional Info Requested</option>
              </select>

              <select
                aria-label="Filter application channel"
                value={appChannelFilter}
                onChange={(e) => {
                  setAppChannelFilter(e.target.value as ApplicationChannel | '');
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">All Channels</option>
                <option value="online">Online Portal</option>
                <option value="walk_in">Walk-In Centre</option>
                <option value="assisted_ward_office">Assisted Ward Office</option>
                <option value="mobile_outreach">Mobile Outreach</option>
                <option value="imported_register">Imported Existing Register</option>
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={accountlessOnlyApps}
                  onChange={(e) => {
                    setAccountlessOnlyApps(e.target.checked);
                  }}
                />
                Accountless Households Only
              </label>
            </div>

            {canIntake ? (
              <button
                type="button"
                onClick={() => {
                  setShowAppForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showAppForm ? 'Close Form' : 'New Application'}
              </button>
            ) : null}
          </div>

          {showAppForm && canIntake ? (
            <form
              onSubmit={(e) => {
                void handleCreateApplication(e);
              }}
              className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 shadow-sm"
            >
              <h3 className="text-sm font-semibold text-slate-900">
                Create Multi-Channel Indigent Application (Pinned to Active Policy Snapshot)
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-xs text-slate-700">
                  Application Reference
                  <input
                    type="text"
                    value={appRef}
                    onChange={(e) => {
                      setAppRef(e.target.value);
                    }}
                    placeholder="e.g. APP-NMA-2026-7101"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    required
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Household
                  <select
                    value={appHouseholdId}
                    onChange={(e) => {
                      setAppHouseholdId(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    required
                  >
                    {households.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.householdRef} ({h.wardCode} · {h.accountAssociationMode})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-700">
                  Intake Channel
                  <select
                    value={appChannel}
                    onChange={(e) => {
                      setAppChannel(e.target.value as ApplicationChannel);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="assisted_ward_office">Assisted Ward Office</option>
                    <option value="walk_in">Walk-In Centre</option>
                    <option value="online">Online Portal</option>
                    <option value="mobile_outreach">Mobile Outreach</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-2 self-end pb-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={appHasAccount}
                    onChange={(e) => {
                      setAppHasAccount(e.target.checked);
                    }}
                  />
                  Household has an individual municipal account
                </label>
                {appHasAccount ? (
                  <label className="text-xs text-slate-700">
                    Municipal Account Ref
                    <input
                      type="text"
                      value={appAccountRef}
                      onChange={(e) => {
                        setAppAccountRef(e.target.value);
                      }}
                      placeholder="e.g. ACC-NMA-10001"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                  </label>
                ) : null}
                <label className="inline-flex items-center gap-2 self-end pb-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={appAltEvidence}
                    onChange={(e) => {
                      setAppAltEvidence(e.target.checked);
                    }}
                  />
                  Alternative residency/identity evidence used
                </label>
              </div>
              {appAltEvidence ? (
                <label className="mt-3 block text-xs text-slate-700">
                  Alternative Evidence Note
                  <input
                    type="text"
                    value={appAltNote}
                    onChange={(e) => {
                      setAppAltNote(e.target.value);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
              ) : null}
              <div className="mt-3 flex justify-end">
                <button
                  type="submit"
                  disabled={busyAction === 'create-app'}
                  className="rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  Create Draft Application
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-y-3">
            {applications.map((app) => {
              const statusStyle =
                APP_STATUS_BADGES[app.status] ?? 'border-slate-200 bg-slate-100 text-slate-800';
              return (
                <div key={app.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                          {app.applicationRef}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusStyle}`}
                        >
                          {app.status.replace(/_/g, ' ')}
                        </span>
                        <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700">
                          {CHANNEL_LABELS[app.channel]}
                        </span>
                        <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] text-indigo-900">
                          Pinned: {app.policyCode} v{app.policyVersionNumber}
                        </span>
                        {!app.hasMunicipalAccount ? (
                          <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-900">
                            No Municipal Account
                          </span>
                        ) : null}
                        {app.alternativeEvidenceUsed ? (
                          <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-900">
                            Alternative Evidence
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>
                          Household: <strong className="font-mono">{app.householdRef}</strong> (
                          {app.householdWardCode})
                        </span>
                        {app.applicantNameDisplay ? <span>Applicant: {app.applicantNameDisplay}</span> : null}
                        <span>
                          Income:{' '}
                          <strong className="font-mono text-slate-900">
                            {formatZar(app.declaredGrossMonthlyIncomeZar)}
                          </strong>
                        </span>
                        {app.submittedAt ? (
                          <span>Submitted: {formatJohannesburg(app.submittedAt)}</span>
                        ) : null}
                      </div>

                      {app.hasUndeclaredMemberIncome ? (
                        <div className="mt-1.5 inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900">
                          <Info className="h-3 w-3" aria-hidden="true" />
                          Contains undeclared member income (NULL ≠ 0) — requires caseworker follow-up, never
                          auto-rejected.
                        </div>
                      ) : null}

                      {app.additionalInfoRequestedNote ? (
                        <div className="mt-1.5 rounded border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-950">
                          <span className="font-semibold">Additional Info Requested:</span>{' '}
                          {app.additionalInfoRequestedNote}
                        </div>
                      ) : null}

                      {app.alternativeEvidenceNote ? (
                        <div className="mt-1 text-[11px] text-slate-500">
                          Alternative Evidence: {app.alternativeEvidenceNote}
                        </div>
                      ) : null}
                    </div>

                    {app.status === 'draft' && canIntake ? (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => {
                          void handleSubmitApplication(app.id, app.version);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                      >
                        <Send className="h-3 w-3" aria-hidden="true" />
                        Submit Application
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* SUB-TABS 5-7: SPRINT 8 ELIGIBILITY, EXTERNAL/DOC VERIFICATION & FIELD VERIFICATION */}
      {subTab === 'eligibility' || subTab === 'verification' || subTab === 'field' ? (
        <IndigentAssessmentPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          currentSubject={currentSubject}
          permissions={permissions}
          roles={roles}
          mode={subTab}
          applications={applications.map((a) => ({
            id: a.id,
            applicationRef: a.applicationRef,
            householdRef: a.householdRef,
          }))}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* SUB-TABS 8-10: SPRINT 9 BENEFICIARY REGISTER, RENEWALS/REASSESSMENTS & APPEALS */}
      {subTab === 'beneficiaries' || subTab === 'renewals' || subTab === 'appeals' ? (
        <IndigentLifecyclePanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          currentSubject={currentSubject}
          permissions={permissions}
          roles={roles}
          mode={subTab}
          applications={applications.map((a) => ({
            id: a.id,
            applicationRef: a.applicationRef,
            householdRef: a.householdRef,
            status: a.status,
            createdBy: a.createdBy,
          }))}
          onDataChanged={() => {
            void loadWorkspace();
          }}
          fetchImpl={fetchImpl}
        />
      ) : null}
    </div>
  );
}
