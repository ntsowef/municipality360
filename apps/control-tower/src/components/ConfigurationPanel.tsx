'use client';

import {
  Archive,
  CheckCircle2,
  Download,
  FileDiff,
  Plus,
  Send,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerConfigDryRunDocument,
  ControlTowerConfigItemsDocument,
  ControlTowerConfigSchemasDocument,
  ControlTowerCreateConfigVersionDocument,
  ControlTowerDecideConfigVersionDocument,
  ControlTowerExportConfigPackDocument,
  ControlTowerImportConfigPackDocument,
  ControlTowerRetireConfigVersionDocument,
  ControlTowerSubmitConfigVersionDocument,
  type ConfigProvenance,
  type ConfigVersionStatus,
  type ControlTowerConfigDryRunQuery,
  type ControlTowerConfigItemsQuery,
  type ControlTowerConfigSchemasQuery,
} from '@/lib/queries';

type ConfigItemNode = ControlTowerConfigItemsQuery['configurationItems']['edges'][number]['node'];
type ConfigVersionNode = ConfigItemNode['versions'][number];
type ConfigSchemaNode = ControlTowerConfigSchemasQuery['configurationSchemas']['edges'][number]['node'];
type DryRunResult = ControlTowerConfigDryRunQuery['dryRunConfigurationVersion'];

const DOMAINS = [
  'all',
  'profile',
  'organisation',
  'geography',
  'modules',
  'source_systems',
  'roles_scopes',
  'retention',
  'calendars',
  'sla_policies',
  'tariffs',
  'rules',
  'workflows',
] as const;

const STATUS_STYLE: Record<ConfigVersionStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  in_review: 'bg-sky-100 text-sky-900',
  approved: 'bg-emerald-100 text-emerald-900',
  rejected: 'bg-red-100 text-red-900',
  retired: 'bg-zinc-200 text-zinc-600',
};

const PROVENANCE_LABEL: Record<ConfigProvenance, { label: string; style: string }> = {
  national_prescribed: { label: 'National prescribed', style: 'bg-indigo-100 text-indigo-900' },
  municipal_policy: { label: 'Municipal policy', style: 'bg-slate-100 text-slate-800' },
  m360_suggested: { label: 'M360 suggested (not regulation)', style: 'bg-amber-100 text-amber-900' },
};

export interface ConfigurationPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  roles: readonly string[];
  fetchImpl?: typeof fetch;
}

export function ConfigurationPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  roles,
  fetchImpl,
}: ConfigurationPanelProps) {
  const [selectedDomain, setSelectedDomain] = useState<string>('all');
  const [items, setItems] = useState<ConfigItemNode[]>([]);
  const [schemas, setSchemas] = useState<ConfigSchemaNode[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<ConfigVersionNode | null>(null);
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [draftSchemaRef, setDraftSchemaRef] = useState('m360.config.retention.v1');
  const [draftKey, setDraftKey] = useState('retention.custom');
  const [draftEffectiveFrom, setDraftEffectiveFrom] = useState('2026-07-01');
  const [draftEffectiveTo, setDraftEffectiveTo] = useState('');
  const [draftProvenance, setDraftProvenance] = useState<ConfigProvenance>('municipal_policy');
  const [draftCitation, setDraftCitation] = useState('');
  const [draftBodyJson, setDraftBodyJson] = useState(
    JSON.stringify(
      {
        auditDays: 2555,
        bronzeDays: 365,
        silverDays: 730,
        evidenceDays: 2555,
        archiveAction: 'archive_parquet',
      },
      null,
      2,
    ),
  );
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [showPackModal, setShowPackModal] = useState<'export' | 'import' | null>(null);
  const [exportedYaml, setExportedYaml] = useState('');
  const [importYaml, setImportYaml] = useState('');
  const [retireReason, setRetireReason] = useState('');

  const canAuthor = roles.includes('tenant_admin') || roles.includes('analyst');
  const canApprove = roles.includes('tenant_admin');

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [itemsData, schemasData] = await Promise.all([
        graphqlRequest({
          apiUrl,
          document: ControlTowerConfigItemsDocument,
          variables: { domain: selectedDomain === 'all' ? null : selectedDomain, first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
        graphqlRequest({
          apiUrl,
          document: ControlTowerConfigSchemasDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        }),
      ]);
      setItems(itemsData.configurationItems.edges.map((e) => e.node));
      setSchemas(schemasData.configurationSchemas.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load configuration.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, selectedDomain, tenantSlug]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleInspect = async (version: ConfigVersionNode) => {
    setSelectedVersion(version);
    setDryRun(null);
    setDecisionReason('');
    setBusyAction(`inspect:${version.id}`);
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerConfigDryRunDocument,
        variables: { id: version.id },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setDryRun(data.dryRunConfigurationVersion);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Dry-run diff failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDraft = async () => {
    setFeedback(null);
    const schema = schemas.find((s) => s.schemaRef === draftSchemaRef);
    const domain = schema?.domain ?? 'retention';
    let parsedBody: Record<string, unknown>;
    try {
      const raw: unknown = JSON.parse(draftBodyJson);
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new Error('Body must be a JSON object.');
      }
      parsedBody = raw as Record<string, unknown>;
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: `Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    setBusyAction('create');
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerCreateConfigVersionDocument,
        variables: {
          input: {
            domain,
            key: draftKey.trim(),
            schemaRef: draftSchemaRef,
            provenance: draftProvenance,
            sourceCitation: draftCitation.trim() || null,
            effectiveFrom: draftEffectiveFrom,
            effectiveTo: draftEffectiveTo.trim() || null,
            body: parsedBody,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setShowCreateForm(false);
      setFeedback({ kind: 'ok', message: `Draft created for ${domain}/${draftKey.trim()}.` });
      await loadConfig();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to create draft.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitForReview = async (version: ConfigVersionNode) => {
    setFeedback(null);
    setBusyAction(`submit:${version.id}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerSubmitConfigVersionDocument,
        variables: { input: { id: version.id, expectedRowVersion: version.rowVersion } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Submitted ${version.domain}/${version.key} v${version.version} for maker-checker review.`,
      });
      setSelectedVersion(null);
      setDryRun(null);
      await loadConfig();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Submit failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDecision = async (version: ConfigVersionNode, decision: 'approved' | 'rejected') => {
    if (decisionReason.trim().length < 3) {
      setFeedback({
        kind: 'error',
        message: 'Enter an approval or rejection reason (at least 3 characters).',
      });
      return;
    }
    setFeedback(null);
    setBusyAction(`decide:${version.id}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerDecideConfigVersionDocument,
        variables: {
          input: {
            id: version.id,
            expectedRowVersion: version.rowVersion,
            decision,
            reason: decisionReason.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `${decision === 'approved' ? 'Approved' : 'Rejected'} ${version.domain}/${version.key} v${version.version}.`,
      });
      setSelectedVersion(null);
      setDryRun(null);
      setDecisionReason('');
      await loadConfig();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Decision failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetire = async (version: ConfigVersionNode) => {
    if (retireReason.trim().length < 3) {
      setFeedback({ kind: 'error', message: 'Enter a retirement reason (at least 3 characters).' });
      return;
    }
    setFeedback(null);
    setBusyAction(`retire:${version.id}`);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRetireConfigVersionDocument,
        variables: {
          input: {
            id: version.id,
            expectedRowVersion: version.rowVersion,
            reason: retireReason.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Retired ${version.domain}/${version.key} v${version.version}.` });
      setSelectedVersion(null);
      setDryRun(null);
      setRetireReason('');
      await loadConfig();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Retirement failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportPack = async () => {
    setFeedback(null);
    setBusyAction('export');
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerExportConfigPackDocument,
        variables: { domains: selectedDomain === 'all' ? null : [selectedDomain] },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setExportedYaml(data.exportConfigurationPack.yaml);
      setShowPackModal('export');
      setFeedback({
        kind: 'ok',
        message: `Exported YAML pack ${data.exportConfigurationPack.packId} (${data.exportConfigurationPack.itemCount} approved items).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Export failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportPack = async () => {
    if (!importYaml.trim()) {
      setFeedback({ kind: 'error', message: 'Paste a valid YAML configuration pack before importing.' });
      return;
    }
    setFeedback(null);
    setBusyAction('import');
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerImportConfigPackDocument,
        variables: { input: { yaml: importYaml } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setShowPackModal(null);
      setImportYaml('');
      setFeedback({
        kind: 'ok',
        message: `Imported pack ${data.importConfigPack.packId}: created ${data.importConfigPack.draftsCreated} draft(s) for review.`,
      });
      await loadConfig();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Import failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const isMakerOfSelected = Boolean(
    selectedVersion &&
    (selectedVersion.createdBy.toLowerCase() === currentSubject.toLowerCase() ||
      selectedVersion.submittedBy?.toLowerCase() === currentSubject.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Municipal Configuration Engine</h3>
            <p className="text-xs text-slate-500">
              Effective-dated, JSON Schema-validated tenant configuration with maker-checker approval
              (ADR-0005).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <span>Domain</span>
              <select
                aria-label="Filter configuration domain"
                value={selectedDomain}
                onChange={(e) => {
                  setSelectedDomain(e.target.value);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                {DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {d === 'all' ? 'All domains' : d}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={busyAction === 'export'}
              onClick={() => {
                void handleExportPack();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export YAML
            </button>
            {canAuthor ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowPackModal((cur) => (cur === 'import' ? null : 'import'));
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Import YAML
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Draft
                </button>
              </>
            ) : null}
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-4 rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {showPackModal === 'export' ? (
          <div className="mt-4 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900">Exported YAML Configuration Pack</h4>
              <button
                type="button"
                onClick={() => {
                  setShowPackModal(null);
                }}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <textarea
              aria-label="Exported YAML configuration pack"
              readOnly
              rows={8}
              value={exportedYaml}
              className="w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs"
            />
          </div>
        ) : null}

        {showPackModal === 'import' ? (
          <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h4 className="text-sm font-semibold text-slate-900">
              Import YAML Configuration Pack (Creates Drafts Only)
            </h4>
            <textarea
              aria-label="YAML configuration pack to import"
              rows={7}
              value={importYaml}
              onChange={(e) => {
                setImportYaml(e.target.value);
              }}
              placeholder="Paste YAML pack exported from Municipal360..."
              className="w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowPackModal(null);
                }}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'import'}
                onClick={() => {
                  void handleImportPack();
                }}
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                Import as Drafts
              </button>
            </div>
          </div>
        ) : null}

        {showCreateForm ? (
          <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h4 className="text-sm font-semibold text-slate-900">Create Configuration Draft</h4>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block text-xs text-slate-700">
                Schema
                <select
                  aria-label="Configuration schema"
                  value={draftSchemaRef}
                  onChange={(e) => {
                    setDraftSchemaRef(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {schemas.map((s) => (
                    <option key={s.schemaRef} value={s.schemaRef}>
                      {s.domain} · {s.schemaRef}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-slate-700">
                Key
                <input
                  type="text"
                  aria-label="Configuration key"
                  value={draftKey}
                  onChange={(e) => {
                    setDraftKey(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Provenance
                <select
                  aria-label="Configuration provenance"
                  value={draftProvenance}
                  onChange={(e) => {
                    setDraftProvenance(e.target.value as ConfigProvenance);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="municipal_policy">Municipal policy</option>
                  <option value="national_prescribed">National prescribed</option>
                  <option value="m360_suggested">M360 suggested</option>
                </select>
              </label>
              <label className="block text-xs text-slate-700">
                Effective From (inclusive)
                <input
                  type="date"
                  aria-label="Effective from date"
                  value={draftEffectiveFrom}
                  onChange={(e) => {
                    setDraftEffectiveFrom(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Effective To (exclusive, optional)
                <input
                  type="date"
                  aria-label="Effective to date"
                  value={draftEffectiveTo}
                  onChange={(e) => {
                    setDraftEffectiveTo(e.target.value);
                  }}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs text-slate-700">
                Source / Resolution Citation
                <input
                  type="text"
                  aria-label="Source citation"
                  value={draftCitation}
                  onChange={(e) => {
                    setDraftCitation(e.target.value);
                  }}
                  placeholder="e.g. Council Resolution 2026/07"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </label>
            </div>
            <label className="block text-xs text-slate-700">
              JSON Body
              <textarea
                aria-label="Configuration JSON body"
                rows={5}
                value={draftBodyJson}
                onChange={(e) => {
                  setDraftBodyJson(e.target.value);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowCreateForm(false);
                }}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'create'}
                onClick={() => {
                  void handleCreateDraft();
                }}
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                Save Draft
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3 font-medium">Domain / Key</th>
                <th className="pb-2 pr-3 font-medium">Version</th>
                <th className="pb-2 pr-3 font-medium">Status</th>
                <th className="pb-2 pr-3 font-medium">Effective Window</th>
                <th className="pb-2 pr-3 font-medium">Provenance</th>
                <th className="pb-2 pr-3 font-medium">SHA-256</th>
                <th className="pb-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.flatMap((item) =>
                item.versions.map((v) => {
                  const prov = PROVENANCE_LABEL[v.provenance];
                  return (
                    <tr key={v.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono text-xs font-semibold text-slate-900">
                          {item.domain}/{item.key}
                        </div>
                        <div className="text-[11px] text-slate-500">{v.schemaRef}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-slate-700">v{v.version}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[v.status]}`}>
                          {v.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                        {v.effectiveFrom} → {v.effectiveTo ?? 'open'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${prov.style}`}>
                          {prov.label}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-slate-500">
                        {v.bodySha256.slice(0, 10)}…
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void handleInspect(v);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
                            Inspect / Diff
                          </button>
                          {v.status === 'draft' && canAuthor ? (
                            <button
                              type="button"
                              disabled={busyAction === `submit:${v.id}`}
                              onClick={() => {
                                void handleSubmitForReview(v);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-sky-600 px-2 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                              Submit
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                }),
              )}
              {items.length === 0 && !loading ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                    No configuration items found for this filter.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {selectedVersion ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Diff &amp; Review: {selectedVersion.domain}/{selectedVersion.key} (v{selectedVersion.version})
              </h4>
              <p className="text-xs text-slate-500">
                Author: <span className="font-mono">{selectedVersion.createdBy}</span> · SHA-256:{' '}
                <span className="font-mono">{selectedVersion.bodySha256}</span>
              </p>
              {selectedVersion.sourceCitation ? (
                <p className="mt-1 text-xs text-slate-600">Citation: {selectedVersion.sourceCitation}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedVersion(null);
                setDryRun(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>

          {dryRun ? (
            <div className="mt-4 space-y-3">
              {dryRun.warnings.length > 0 ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    Dry-Run Warnings
                  </div>
                  <ul className="mt-1 list-disc pl-5">
                    {dryRun.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="text-xs text-slate-600">
                Compared to approved baseline:{' '}
                {dryRun.comparedToVersionNumber ? `v${dryRun.comparedToVersionNumber}` : 'none (new item)'} ·{' '}
                +{dryRun.addedCount} added / ~{dryRun.changedCount} changed / -{dryRun.removedCount} removed
              </div>

              {dryRun.changes.length > 0 ? (
                <ul className="divide-y divide-slate-100 rounded border border-slate-200 text-xs">
                  {dryRun.changes.map((c) => (
                    <li key={c.path} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span className="font-mono font-medium text-slate-800">
                        [{c.kind}] {c.path}
                      </span>
                      <span className="font-mono text-slate-600">
                        {JSON.stringify(c.before)} → {JSON.stringify(c.after)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500">
                  No differences relative to the active approved version.
                </p>
              )}
            </div>
          ) : null}

          {selectedVersion.status === 'in_review' && canApprove ? (
            <div className="mt-5 border-t border-slate-200 pt-4">
              {isMakerOfSelected ? (
                <div
                  role="status"
                  className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
                >
                  Maker-checker policy (CFG-3): you authored or submitted this version and cannot approve or
                  reject your own change. Ask another tenant administrator to review.
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  aria-label="Approval or rejection reason"
                  disabled={isMakerOfSelected}
                  value={decisionReason}
                  onChange={(e) => {
                    setDecisionReason(e.target.value);
                  }}
                  placeholder="Enter review reason (required for audit trail)"
                  className="min-w-64 flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
                <button
                  type="button"
                  disabled={isMakerOfSelected || busyAction === `decide:${selectedVersion.id}`}
                  onClick={() => {
                    void handleDecision(selectedVersion, 'approved');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Approve
                </button>
                <button
                  type="button"
                  disabled={isMakerOfSelected || busyAction === `decide:${selectedVersion.id}`}
                  onClick={() => {
                    void handleDecision(selectedVersion, 'rejected');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-40"
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Reject
                </button>
              </div>
            </div>
          ) : null}
          {selectedVersion.status === 'approved' && canApprove ? (
            <div className="mt-5 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  aria-label="Retirement reason"
                  value={retireReason}
                  onChange={(e) => {
                    setRetireReason(e.target.value);
                  }}
                  placeholder="Enter retirement reason (required for audit trail)"
                  className="min-w-64 flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={busyAction === `retire:${selectedVersion.id}`}
                  onClick={() => {
                    void handleRetire(selectedVersion);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-zinc-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-600 disabled:opacity-40"
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  Retire Version
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
