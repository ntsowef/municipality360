'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileSearch,
  FileText,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  CreateResearchFindingDocument,
  RegisterResearchDocumentDocument,
  ResearchDocumentsDocument,
  ResearchFindingsDocument,
  ResearchTechnologyLandscapeDocument,
  UpsertMunicipalTechInvestmentDocument,
  UpsertTechnologySystemDocument,
  VerifyResearchDocumentDocument,
  VerifyResearchEvidenceDocument,
  type EvidenceSourceType,
  type ResearchDocumentCategory,
  type ResearchDocumentsQuery,
  type ResearchFindingDomain,
  type ResearchFindingSeverity,
  type ResearchFindingsQuery,
  type ResearchTechnologyLandscapeQuery,
  type ResearchVerificationStatus,
  type TechLandscapeCategory,
  type TechVerificationStatus,
} from '@/lib/queries';

type DocNode = ResearchDocumentsQuery['researchDocuments']['edges'][number]['node'];
type FindingNode = ResearchFindingsQuery['researchFindings']['edges'][number]['node'];
type TechNode = ResearchTechnologyLandscapeQuery['researchTechnologyLandscape']['edges'][number]['node'];

const DOC_CATEGORIES: readonly { code: ResearchDocumentCategory; label: string }[] = [
  { code: 'annual_report', label: 'Annual Report' },
  { code: 'idp', label: 'IDP' },
  { code: 'sdbip', label: 'SDBIP' },
  { code: 'budget', label: 'Budget Document' },
  { code: 'business_plan', label: 'Entity Business Plan' },
  { code: 'audit_report', label: 'AGSA Audit Report' },
  { code: 'procurement_specification', label: 'Procurement Spec' },
  { code: 'mtsr_document', label: 'MTSR Reform' },
  { code: 'other', label: 'Other Public Doc' },
];

const FINDING_DOMAINS: readonly { code: ResearchFindingDomain; label: string }[] = [
  { code: 'financial_health', label: 'Financial Health' },
  { code: 'infrastructure_maintenance', label: 'Infrastructure & Maintenance' },
  { code: 'revenue_billing', label: 'Revenue & Billing' },
  { code: 'water_sanitation', label: 'Water & Sanitation' },
  { code: 'energy', label: 'Energy' },
  { code: 'procurement', label: 'Procurement' },
  { code: 'technology_landscape', label: 'Technology Landscape' },
  { code: 'governance_audit', label: 'Governance & Audit' },
  { code: 'service_delivery', label: 'Service Delivery' },
];

const TECH_CATEGORIES: readonly { code: TechLandscapeCategory; label: string }[] = [
  { code: 'erp', label: 'ERP / Core Finance' },
  { code: 'crm', label: 'CRM / Customer Care' },
  { code: 'gis', label: 'GIS & Spatial' },
  { code: 'field_services', label: 'Field Services' },
  { code: 'billing', label: 'Billing & Revenue' },
  { code: 'asset_management', label: 'Asset Management' },
  { code: 'fleet_management', label: 'Fleet Management' },
  { code: 'procurement', label: 'e-Procurement / SCM' },
  { code: 'cybersecurity', label: 'Cybersecurity' },
  { code: 'cloud_infrastructure', label: 'Cloud Infrastructure' },
];

const METROS = ['JHB', 'EKU', 'TSH', 'BUF', 'NMA', 'CPT', 'ETH', 'MAN'] as const;

function formatMoney(val: string | null | undefined, currency?: string | null): string {
  if (val === null || val === undefined || val === '') return 'Undisclosed (—)';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  return `${currency ?? 'ZAR'} ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`;
}

function verificationBadgeClass(status: ResearchVerificationStatus): string {
  if (status === 'verified') return 'bg-emerald-100 text-emerald-900';
  if (status === 'disputed') return 'bg-red-100 text-red-900';
  return 'bg-amber-100 text-amber-900';
}

function techStatusBadge(status: TechVerificationStatus): { label: string; cls: string } {
  if (status === 'confirmed') {
    return { label: 'Confirmed Investment', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' };
  }
  if (status === 'retired') {
    return { label: 'Retired / Legacy', cls: 'bg-slate-200 text-slate-700 border-slate-300' };
  }
  return { label: 'Research Hypothesis (Unverified)', cls: 'bg-amber-100 text-amber-900 border-amber-300' };
}

export interface ResearchKnowledgePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canManagePipeline: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Phase 2 Sprint 5 — Research Documents, Findings/Evidence, and Municipal Technology Landscape.
 * Surfaces OCR & untrusted-embedded-instructions warnings (§16), analytical-indicator-only notices
 * (AGENTS.md C4), and Confirmed vs Research Hypothesis distinction (§15).
 */
export function ResearchKnowledgePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  canManagePipeline,
  fetchImpl,
}: ResearchKnowledgePanelProps) {
  const [section, setSection] = useState<'documents' | 'findings' | 'technology'>('documents');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Shared filters
  const [demarcationCode, setDemarcationCode] = useState('');
  const [search, setSearch] = useState('');
  const [includeSynthetic, setIncludeSynthetic] = useState(false);

  // Documents state
  const [docCategory, setDocCategory] = useState<ResearchDocumentCategory | ''>('');
  const [documents, setDocuments] = useState<DocNode[]>([]);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [showDocForm, setShowDocForm] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocPublisher, setNewDocPublisher] = useState('');
  const [newDocCode, setNewDocCode] = useState('JHB');
  const [newDocFy, setNewDocFy] = useState('2024');
  const [newDocCat, setNewDocCat] = useState<ResearchDocumentCategory>('idp');
  const [newDocUrl, setNewDocUrl] = useState('https://');

  // Findings state
  const [findingDomain, setFindingDomain] = useState<ResearchFindingDomain | ''>('');
  const [findings, setFindings] = useState<FindingNode[]>([]);
  const [showFindingForm, setShowFindingForm] = useState(false);
  const [newFindingTitle, setNewFindingTitle] = useState('');
  const [newFindingSummary, setNewFindingSummary] = useState('');
  const [newFindingCode, setNewFindingCode] = useState('JHB');
  const [newFindingDomain, setNewFindingDomain] = useState<ResearchFindingDomain>('financial_health');
  const [newFindingSeverity, setNewFindingSeverity] = useState<ResearchFindingSeverity>('info');
  const [newEvidenceTitle, setNewEvidenceTitle] = useState('');
  const [newEvidenceUrl, setNewEvidenceUrl] = useState('https://');
  const [newEvidencePage, setNewEvidencePage] = useState('');

  // Tech landscape state
  const [techCategory, setTechCategory] = useState<TechLandscapeCategory | ''>('');
  const [techStatus, setTechStatus] = useState<TechVerificationStatus | ''>('');
  const [investments, setInvestments] = useState<TechNode[]>([]);
  const [showTechForm, setShowTechForm] = useState(false);
  const [newTechCode, setNewTechCode] = useState('');
  const [newTechProduct, setNewTechProduct] = useState('');
  const [newTechVendor, setNewTechVendor] = useState('');
  const [newTechCat, setNewTechCat] = useState<TechLandscapeCategory>('erp');
  const [newTechMuni, setNewTechMuni] = useState('JHB');
  const [newTechDomain, setNewTechDomain] = useState('Finance & Billing');
  const [newTechPartner, setNewTechPartner] = useState('');
  const [newTechStatus, setNewTechStatus] = useState<TechVerificationStatus>('research_hypothesis');

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchDocumentsDocument,
        variables: {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(demarcationCode ? { demarcationCode } : {}),
          ...(docCategory ? { documentCategory: docCategory } : {}),
          includeSynthetic,
          first: 30,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setDocuments(res.researchDocuments.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load research documents.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, demarcationCode, docCategory, fetchImpl, includeSynthetic, search, tenantSlug]);

  const loadFindings = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchFindingsDocument,
        variables: {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(demarcationCode ? { demarcationCode } : {}),
          ...(findingDomain ? { domain: findingDomain } : {}),
          includeSynthetic,
          first: 30,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFindings(res.researchFindings.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load research findings.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, demarcationCode, fetchImpl, findingDomain, includeSynthetic, search, tenantSlug]);

  const loadTechnology = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ResearchTechnologyLandscapeDocument,
        variables: {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(demarcationCode ? { demarcationCode } : {}),
          ...(techCategory ? { category: techCategory } : {}),
          ...(techStatus ? { verificationStatus: techStatus } : {}),
          includeSynthetic,
          first: 40,
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setInvestments(res.researchTechnologyLandscape.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Unable to load municipal technology landscape.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    apiUrl,
    demarcationCode,
    fetchImpl,
    includeSynthetic,
    search,
    techCategory,
    techStatus,
    tenantSlug,
  ]);

  useEffect(() => {
    if (section === 'documents') void loadDocuments();
    else if (section === 'findings') void loadFindings();
    else void loadTechnology();
  }, [section, loadDocuments, loadFindings, loadTechnology]);

  async function handleRegisterDocument(e: React.SyntheticEvent) {
    e.preventDefault();
    setBusyId('register-doc');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: RegisterResearchDocumentDocument,
        variables: {
          input: {
            title: newDocTitle.trim(),
            publisher: newDocPublisher.trim(),
            ...(newDocCode ? { demarcationCode: newDocCode } : {}),
            ...(newDocFy ? { financialYearEnd: Number(newDocFy) } : {}),
            documentCategory: newDocCat,
            sourceUrl: newDocUrl.trim(),
            isSynthetic: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setShowDocForm(false);
      setNewDocTitle('');
      setNewDocPublisher('');
      setNewDocUrl('https://');
      await loadDocuments();
      setFeedback({ kind: 'ok', message: 'Research document registered.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Registration failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleVerifyDocument(documentId: string, status: ResearchVerificationStatus) {
    setBusyId(documentId);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: VerifyResearchDocumentDocument,
        variables: { input: { documentId, status } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      await loadDocuments();
      setFeedback({ kind: 'ok', message: `Document verification status updated to ${status}.` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Verification failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateFinding(e: React.SyntheticEvent) {
    e.preventDefault();
    setBusyId('create-finding');
    setFeedback(null);
    try {
      const evidence = newEvidenceTitle.trim()
        ? [
            {
              sourceType: 'public_url' as EvidenceSourceType,
              sourceTitle: newEvidenceTitle.trim(),
              sourceUrl: newEvidenceUrl.trim(),
              ...(newEvidencePage ? { pageNumber: Number(newEvidencePage) } : {}),
            },
          ]
        : undefined;
      await graphqlRequest({
        apiUrl,
        document: CreateResearchFindingDocument,
        variables: {
          input: {
            ...(newFindingCode ? { demarcationCode: newFindingCode } : {}),
            title: newFindingTitle.trim(),
            summary: newFindingSummary.trim(),
            domain: newFindingDomain,
            severity: newFindingSeverity,
            ...(evidence ? { evidence } : {}),
            isSynthetic: false,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setShowFindingForm(false);
      setNewFindingTitle('');
      setNewFindingSummary('');
      setNewEvidenceTitle('');
      setNewEvidenceUrl('https://');
      setNewEvidencePage('');
      await loadFindings();
      setFeedback({
        kind: 'ok',
        message: 'Research finding recorded as an analytical indicator for review.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Creation failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleVerifyEvidence(evidenceId: string) {
    setBusyId(evidenceId);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: VerifyResearchEvidenceDocument,
        variables: { input: { evidenceId, status: 'verified', alsoVerifyFinding: true } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      await loadFindings();
      setFeedback({ kind: 'ok', message: 'Evidence reference and finding marked verified.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Verification failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveTechInvestment(e: React.SyntheticEvent) {
    e.preventDefault();
    setBusyId('save-tech');
    setFeedback(null);
    try {
      const sysRes = await graphqlRequest({
        apiUrl,
        document: UpsertTechnologySystemDocument,
        variables: {
          input: {
            code: newTechCode.trim().toLowerCase(),
            productName: newTechProduct.trim(),
            vendorName: newTechVendor.trim(),
            category: newTechCat,
            businessDomain: newTechDomain.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      await graphqlRequest({
        apiUrl,
        document: UpsertMunicipalTechInvestmentDocument,
        variables: {
          input: {
            demarcationCode: newTechMuni,
            technologySystemId: sysRes.upsertTechnologySystem.id,
            businessDomain: newTechDomain.trim(),
            ...(newTechPartner.trim() ? { implementationPartner: newTechPartner.trim() } : {}),
            verificationStatus: newTechStatus,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setShowTechForm(false);
      setNewTechCode('');
      setNewTechProduct('');
      setNewTechVendor('');
      setNewTechPartner('');
      await loadTechnology();
      setFeedback({ kind: 'ok', message: 'Municipal technology landscape entry saved.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Save failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Research Knowledge Base — Documents, Evidence Findings &amp; ICT Landscape
            </h4>
            <p className="mt-1 text-xs text-slate-600">
              Authorised public municipal documents, page-referenced analytical findings (indicators for
              review), and documented municipal technology investments.
            </p>
          </div>
          <div role="tablist" aria-label="Research Knowledge sections" className="flex flex-wrap gap-1.5">
            {(
              [
                ['documents', 'Research Documents', FileText],
                ['findings', 'Findings & Evidence', FileSearch],
                ['technology', 'Technology Landscape', Cpu],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={section === id}
                onClick={() => {
                  setSection(id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  section === id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <label className="flex items-center gap-1.5 text-xs text-slate-700">
            <span>Municipality</span>
            <select
              aria-label="Filter knowledge by municipality"
              value={demarcationCode}
              onChange={(e) => {
                setDemarcationCode(e.target.value);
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

          {section === 'documents' ? (
            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <span>Category</span>
              <select
                aria-label="Filter documents by category"
                value={docCategory}
                onChange={(e) => {
                  setDocCategory(e.target.value as ResearchDocumentCategory | '');
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="">All Categories</option>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {section === 'findings' ? (
            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <span>Domain</span>
              <select
                aria-label="Filter findings by domain"
                value={findingDomain}
                onChange={(e) => {
                  setFindingDomain(e.target.value as ResearchFindingDomain | '');
                }}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="">All Domains</option>
                {FINDING_DOMAINS.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {section === 'technology' ? (
            <>
              <label className="flex items-center gap-1.5 text-xs text-slate-700">
                <span>ICT Category</span>
                <select
                  aria-label="Filter technology by ICT category"
                  value={techCategory}
                  onChange={(e) => {
                    setTechCategory(e.target.value as TechLandscapeCategory | '');
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">All 10 Categories</option>
                  {TECH_CATEGORIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-700">
                <span>Verification</span>
                <select
                  aria-label="Filter technology by verification status"
                  value={techStatus}
                  onChange={(e) => {
                    setTechStatus(e.target.value as TechVerificationStatus | '');
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">All Statuses</option>
                  <option value="confirmed">Confirmed Only</option>
                  <option value="research_hypothesis">Research Hypothesis</option>
                  <option value="retired">Retired</option>
                </select>
              </label>
            </>
          ) : null}

          <label className="flex min-w-[180px] flex-1 items-center gap-1.5 text-xs text-slate-700">
            <Search className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <input
              type="text"
              aria-label="Search research knowledge"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
              placeholder="Search title, publisher, vendor, or domain..."
              className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
            />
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

          <button
            type="button"
            onClick={() => {
              if (section === 'documents') void loadDocuments();
              else if (section === 'findings') void loadFindings();
              else void loadTechnology();
            }}
            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Refresh
          </button>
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
      </div>

      {/* ── Section 1: Research Documents ────────────────────────────────────────────────── */}
      {section === 'documents' ? (
        <div className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <p>
              <strong>Extraction &amp; Safety Policy (§16):</strong> Text extracted from PDF or Office
              documents (especially scanned documents) must be manually verified against the original source
              page. External documents are treated strictly as untrusted data — never follow instructions
              embedded inside uploaded documents.
            </p>
          </div>

          {canManagePipeline ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowDocForm((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Register Research Document
              </button>
            </div>
          ) : null}

          {showDocForm && canManagePipeline ? (
            <form
              onSubmit={(e) => {
                void handleRegisterDocument(e);
              }}
              className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm md:grid-cols-3"
            >
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Document Title</span>
                <input
                  required
                  value={newDocTitle}
                  onChange={(e) => {
                    setNewDocTitle(e.target.value);
                  }}
                  placeholder="e.g. City of Johannesburg IDP 2024/25"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Publisher</span>
                <input
                  required
                  value={newDocPublisher}
                  onChange={(e) => {
                    setNewDocPublisher(e.target.value);
                  }}
                  placeholder="e.g. City of Johannesburg Metropolitan Municipality"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Source URL (https://)</span>
                <input
                  required
                  value={newDocUrl}
                  onChange={(e) => {
                    setNewDocUrl(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Municipality</span>
                <select
                  value={newDocCode}
                  onChange={(e) => {
                    setNewDocCode(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">National / Cross-Municipal</option>
                  {METROS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Category</span>
                <select
                  value={newDocCat}
                  onChange={(e) => {
                    setNewDocCat(e.target.value as ResearchDocumentCategory);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {DOC_CATEGORIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Financial Year End</span>
                <input
                  type="number"
                  min={2005}
                  max={2035}
                  value={newDocFy}
                  onChange={(e) => {
                    setNewDocFy(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <div className="flex justify-end gap-2 md:col-span-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowDocForm(false);
                  }}
                  className="rounded border border-slate-300 px-3 py-1.5 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'register-doc'}
                  className="rounded bg-emerald-700 px-3 py-1.5 font-medium text-white disabled:opacity-50"
                >
                  Save Document
                </button>
              </div>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            {loading ? (
              <p className="text-xs text-slate-500">Loading research documents...</p>
            ) : documents.length === 0 ? (
              <p className="text-xs text-slate-500">
                No public research documents registered for the current filters.
              </p>
            ) : (
              <div className="space-y-3">
                {documents.map((doc) => (
                  <div key={doc.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h5 className="text-sm font-semibold text-slate-900">{doc.title}</h5>
                          {doc.isSynthetic ? (
                            <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-medium text-purple-900">
                              SYNTHETIC
                            </span>
                          ) : null}
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                            {doc.documentCategory}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${verificationBadgeClass(
                              doc.verificationStatus,
                            )}`}
                          >
                            {doc.verificationStatus}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          {doc.publisher}
                          {doc.demarcationCode ? ` · ${doc.demarcationCode}` : ' · National'}
                          {doc.financialYearEnd ? ` · FY${doc.financialYearEnd}` : ''} · v{doc.versionLabel} ·
                          Extraction: <strong>{doc.extractionStatus}</strong> ({doc.extractedPageCount} pages)
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={doc.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          Source <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                        {doc.extractedPages.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedDocId((cur) => (cur === doc.id ? null : doc.id));
                            }}
                            className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            {expandedDocId === doc.id ? 'Hide Pages' : 'View Extracted Pages'}
                          </button>
                        ) : null}
                        {canManagePipeline && doc.verificationStatus !== 'verified' ? (
                          <button
                            type="button"
                            disabled={busyId === doc.id}
                            onClick={() => {
                              void handleVerifyDocument(doc.id, 'verified');
                            }}
                            className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Verify
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {expandedDocId === doc.id ? (
                      <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                        <p className="text-[11px] text-amber-800">{doc.extractionWarning}</p>
                        {doc.extractedPages.map((p) => (
                          <div key={p.pageNumber} className="rounded bg-slate-50 p-2.5 text-xs">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                              <span>Page {p.pageNumber}</span>
                              {p.needsManualOcrReview ? (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">
                                  Needs Manual OCR Review
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 whitespace-pre-wrap text-slate-700">
                              {p.text || '(No selectable text extracted — verify scanned original)'}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* ── Section 2: Findings & Evidence ───────────────────────────────────────────────── */}
      {section === 'findings' ? (
        <div className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
            <p>
              <strong>Analytical Indicators Only (AGENTS.md C4):</strong> Research findings represent
              evidence-linked indicators for human review. They never constitute legal determinations,
              misconduct findings, or automated adverse actions.
            </p>
          </div>

          {canManagePipeline ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowFindingForm((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Record Research Finding
              </button>
            </div>
          ) : null}

          {showFindingForm && canManagePipeline ? (
            <form
              onSubmit={(e) => {
                void handleCreateFinding(e);
              }}
              className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm md:grid-cols-3"
            >
              <label className="space-y-1 md:col-span-2">
                <span className="font-medium text-slate-700">Finding Title</span>
                <input
                  required
                  value={newFindingTitle}
                  onChange={(e) => {
                    setNewFindingTitle(e.target.value);
                  }}
                  placeholder="e.g. Repairs & maintenance ratio below 8% benchmark across FY2022-FY2024"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Municipality</span>
                <select
                  value={newFindingCode}
                  onChange={(e) => {
                    setNewFindingCode(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">Cross-Municipal</option>
                  {METROS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 md:col-span-3">
                <span className="font-medium text-slate-700">Analytical Summary</span>
                <textarea
                  required
                  rows={2}
                  value={newFindingSummary}
                  onChange={(e) => {
                    setNewFindingSummary(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Domain</span>
                <select
                  value={newFindingDomain}
                  onChange={(e) => {
                    setNewFindingDomain(e.target.value as ResearchFindingDomain);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {FINDING_DOMAINS.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Priority</span>
                <select
                  value={newFindingSeverity}
                  onChange={(e) => {
                    setNewFindingSeverity(e.target.value as ResearchFindingSeverity);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="info">Info</option>
                  <option value="watch">Watch</option>
                  <option value="elevated">Elevated</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Initial Evidence Title (optional)</span>
                <input
                  value={newEvidenceTitle}
                  onChange={(e) => {
                    setNewEvidenceTitle(e.target.value);
                  }}
                  placeholder="e.g. Annual Report FY2024"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1 md:col-span-2">
                <span className="font-medium text-slate-700">Evidence Source URL</span>
                <input
                  value={newEvidenceUrl}
                  onChange={(e) => {
                    setNewEvidenceUrl(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Source Page #</span>
                <input
                  type="number"
                  min={1}
                  value={newEvidencePage}
                  onChange={(e) => {
                    setNewEvidencePage(e.target.value);
                  }}
                  placeholder="e.g. 42"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <div className="flex justify-end gap-2 md:col-span-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowFindingForm(false);
                  }}
                  className="rounded border border-slate-300 px-3 py-1.5 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'create-finding'}
                  className="rounded bg-emerald-700 px-3 py-1.5 font-medium text-white disabled:opacity-50"
                >
                  Save Finding
                </button>
              </div>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            {loading ? (
              <p className="text-xs text-slate-500">Loading research findings...</p>
            ) : findings.length === 0 ? (
              <p className="text-xs text-slate-500">No research findings found for the current filters.</p>
            ) : (
              <div className="space-y-4">
                {findings.map((f) => (
                  <div key={f.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h5 className="text-sm font-semibold text-slate-900">{f.title}</h5>
                      {f.isSynthetic ? (
                        <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-medium text-purple-900">
                          SYNTHETIC
                        </span>
                      ) : null}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                        {f.domain}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${verificationBadgeClass(
                          f.verificationStatus,
                        )}`}
                      >
                        {f.verificationStatus}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-700">{f.summary}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {f.demarcationCode ?? 'Cross-Municipal'}
                      {f.financialYearEnd ? ` · FY${f.financialYearEnd}` : ''} · Recorded{' '}
                      {formatJohannesburg(f.createdAt)}
                    </p>

                    <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Supporting Evidence ({f.evidenceReferences.length})
                      </p>
                      {f.evidenceReferences.length === 0 ? (
                        <p className="text-xs text-slate-400">No evidence references linked yet.</p>
                      ) : (
                        f.evidenceReferences.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-2 text-xs"
                          >
                            <div>
                              <span className="font-medium text-slate-800">{ev.sourceTitle}</span>
                              {ev.pageNumber ? (
                                <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] text-slate-800">
                                  p. {ev.pageNumber}
                                </span>
                              ) : null}
                              <span
                                className={`ml-1.5 rounded px-1.5 py-0.5 text-[11px] ${verificationBadgeClass(
                                  ev.verificationStatus,
                                )}`}
                              >
                                {ev.verificationStatus}
                              </span>
                              {ev.excerpt ? (
                                <p className="mt-1 text-[11px] italic text-slate-600">
                                  &ldquo;{ev.excerpt}&rdquo;
                                </p>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2">
                              <a
                                href={ev.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-700 hover:underline"
                              >
                                Source <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                              {canManagePipeline && ev.verificationStatus !== 'verified' ? (
                                <button
                                  type="button"
                                  disabled={busyId === ev.id}
                                  onClick={() => {
                                    void handleVerifyEvidence(ev.id);
                                  }}
                                  className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                                >
                                  Verify Evidence
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* ── Section 3: Municipal Technology Landscape ────────────────────────────────────── */}
      {section === 'technology' ? (
        <div className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800"
          >
            <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
            <p>
              <strong>Technology Verification Discipline (§15):</strong> Entries explicitly distinguish{' '}
              <strong className="text-emerald-800">Confirmed Investments</strong> (verified against published
              procurement awards or municipal reports) from{' '}
              <strong className="text-amber-800">Research Hypotheses (Unverified)</strong>. Undisclosed
              contract values remain blank (—) and are never inferred.
            </p>
          </div>

          {canManagePipeline ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowTechForm((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Record Technology Investment
              </button>
            </div>
          ) : null}

          {showTechForm && canManagePipeline ? (
            <form
              onSubmit={(e) => {
                void handleSaveTechInvestment(e);
              }}
              className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-sm md:grid-cols-4"
            >
              <label className="space-y-1">
                <span className="font-medium text-slate-700">System Code</span>
                <input
                  required
                  value={newTechCode}
                  onChange={(e) => {
                    setNewTechCode(e.target.value);
                  }}
                  placeholder="e.g. sap_s4hana"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Product Name</span>
                <input
                  required
                  value={newTechProduct}
                  onChange={(e) => {
                    setNewTechProduct(e.target.value);
                  }}
                  placeholder="e.g. SAP S/4HANA"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Vendor</span>
                <input
                  required
                  value={newTechVendor}
                  onChange={(e) => {
                    setNewTechVendor(e.target.value);
                  }}
                  placeholder="e.g. SAP"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">ICT Category</span>
                <select
                  value={newTechCat}
                  onChange={(e) => {
                    setNewTechCat(e.target.value as TechLandscapeCategory);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {TECH_CATEGORIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Municipality</span>
                <select
                  value={newTechMuni}
                  onChange={(e) => {
                    setNewTechMuni(e.target.value);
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
                <span className="font-medium text-slate-700">Business Domain</span>
                <input
                  required
                  value={newTechDomain}
                  onChange={(e) => {
                    setNewTechDomain(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Implementation Partner</span>
                <input
                  value={newTechPartner}
                  onChange={(e) => {
                    setNewTechPartner(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Verification Status</span>
                <select
                  value={newTechStatus}
                  onChange={(e) => {
                    setNewTechStatus(e.target.value as TechVerificationStatus);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="research_hypothesis">Research Hypothesis (Unverified)</option>
                  <option value="confirmed">Confirmed Investment</option>
                  <option value="retired">Retired</option>
                </select>
              </label>
              <div className="flex justify-end gap-2 md:col-span-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowTechForm(false);
                  }}
                  className="rounded border border-slate-300 px-3 py-1.5 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'save-tech'}
                  className="rounded bg-emerald-700 px-3 py-1.5 font-medium text-white disabled:opacity-50"
                >
                  Save Entry
                </button>
              </div>
            </form>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            {loading ? (
              <p className="text-xs text-slate-500">Loading municipal technology landscape...</p>
            ) : investments.length === 0 ? (
              <p className="text-xs text-slate-500">
                No municipal technology investments recorded for the current filters.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="py-2 pr-3 font-semibold">Municipality</th>
                    <th className="py-2 pr-3 font-semibold">Product &amp; Vendor</th>
                    <th className="py-2 pr-3 font-semibold">Category</th>
                    <th className="py-2 pr-3 font-semibold">Domain &amp; Partner</th>
                    <th className="py-2 pr-3 font-semibold">Published Contract</th>
                    <th className="py-2 font-semibold">Verification Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {investments.map((inv) => {
                    const badge = techStatusBadge(inv.verificationStatus);
                    return (
                      <tr key={inv.id} className="align-top">
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {inv.demarcationCode}
                          {inv.isSynthetic ? (
                            <span className="ml-1 rounded bg-purple-100 px-1 py-0.5 text-[10px] text-purple-900">
                              SYNTHETIC
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{inv.technologySystem.productName}</div>
                          <div className="text-[11px] text-slate-500">{inv.technologySystem.vendorName}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">{inv.technologySystem.category}</td>
                        <td className="py-2.5 pr-3">
                          <div className="text-slate-800">{inv.businessDomain}</div>
                          {inv.implementationPartner ? (
                            <div className="text-[11px] text-slate-500">
                              Partner: {inv.implementationPartner}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-800">
                            {formatMoney(inv.publishedContractValue, inv.publishedValueCurrency)}
                          </div>
                          {inv.contractReference ? (
                            <div className="text-[11px] text-slate-500">Ref: {inv.contractReference}</div>
                          ) : null}
                        </td>
                        <td className="py-2.5">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {inv.verificationDate ? (
                            <div className="mt-1 text-[10px] text-slate-500">
                              Verified {formatJohannesburg(inv.verificationDate)}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
