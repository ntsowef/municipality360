'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  FileCode,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ConnectActivateMappingVersionDocument,
  ConnectActivateSchemaVersionDocument,
  ConnectCreateSchemaVersionDocument,
  ConnectMappingDefinitionsDocument,
  ConnectMappingPreviewDocument,
  ConnectSourceSchemasDocument,
  type ConnectMappingDefinitionsQuery,
  type ConnectMappingPreviewQuery,
  type ConnectSourceSchemasQuery,
  type SchemaCompatibilityMode,
} from '@/lib/queries';

type SourceSchemaNode = ConnectSourceSchemasQuery['sourceSchemas']['edges'][number]['node'];
type MappingDefNode = ConnectMappingDefinitionsQuery['mappingDefinitions']['edges'][number]['node'];
type PreviewResult = ConnectMappingPreviewQuery['mappingPreview'];

const DEFAULT_SAMPLE_PAYLOAD = JSON.stringify(
  [
    {
      ticket_no: '  SYN-PREVIEW-001  ',
      department: 'Water & Sanitation',
      service_category: 'Water Leak',
      priority: 'P1',
      source_status: 'IN_PROG',
      created_on: '2026-12-14T10:30:00',
      latitude: -33.9608,
      longitude: 25.6022,
      ward_code: 'WARD-01',
    },
  ],
  null,
  2,
);

function badgeClass(status: string): string {
  switch (status) {
    case 'active':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'draft':
    case 'in_review':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'deprecated':
    case 'retired':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export interface ConnectSchemaMappingPanelProps {
  mode: 'schemas' | 'mappings';
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  canManage: boolean;
  fetchImpl?: typeof fetch;
}

export function ConnectSchemaMappingPanel({
  mode,
  apiUrl,
  accessToken,
  tenantSlug,
  canManage,
  fetchImpl,
}: ConnectSchemaMappingPanelProps) {
  const [schemas, setSchemas] = useState<SourceSchemaNode[]>([]);
  const [mappings, setMappings] = useState<MappingDefNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  // Schema draft version form
  const [draftSchemaId, setDraftSchemaId] = useState<string | null>(null);
  const [draftCompatMode, setDraftCompatMode] = useState<SchemaCompatibilityMode>('backward');
  const [draftFieldsText, setDraftFieldsText] = useState('');

  // Mapping live preview state
  const [selectedMappingVersionId, setSelectedMappingVersionId] = useState<string>('');
  const [sampleJsonText, setSampleJsonText] = useState<string>(DEFAULT_SAMPLE_PAYLOAD);
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (mode === 'schemas') {
        const res = await graphqlRequest({
          apiUrl,
          document: ConnectSourceSchemasDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setSchemas(res.sourceSchemas.edges.map((e) => e.node));
      } else {
        const res = await graphqlRequest({
          apiUrl,
          document: ConnectMappingDefinitionsDocument,
          variables: { first: 50 },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        const list = res.mappingDefinitions.edges.map((e) => e.node);
        setMappings(list);
        if (!selectedMappingVersionId && list[0]?.versions[0]?.id) {
          setSelectedMappingVersionId(list[0].versions[0].id);
        }
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to load schema/mapping metadata.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, mode, selectedMappingVersionId, tenantSlug]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateSchemaVersion = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!draftSchemaId) return;
    setBusyKey('create-schema-version');
    setFeedback(null);
    try {
      const parsedFields = JSON.parse(draftFieldsText) as Record<string, unknown>[];
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectCreateSchemaVersionDocument,
        variables: {
          input: {
            sourceSchemaId: draftSchemaId,
            compatibilityMode: draftCompatMode,
            fieldsJson: parsedFields,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const report = res.createSchemaVersion.compatibilityReportJson as { compatible?: boolean } | null;
      setFeedback({
        kind: 'ok',
        message: `Created draft schema v${res.createSchemaVersion.versionNumber} (compatible=${String(report?.compatible ?? true)}).`,
      });
      setDraftSchemaId(null);
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to create schema version.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleActivateSchemaVersion = async (schemaVersionId: string) => {
    setBusyKey(`act-sch:${schemaVersionId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectActivateSchemaVersionDocument,
        variables: { input: { schemaVersionId } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Activated schema version v${res.activateSchemaVersion.versionNumber}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Schema activation blocked.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleActivateMappingVersion = async (mappingVersionId: string) => {
    setBusyKey(`act-map:${mappingVersionId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectActivateMappingVersionDocument,
        variables: { input: { mappingVersionId } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Activated mapping version v${res.activateMappingVersion.versionNumber}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to activate mapping version.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunMappingPreview = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!selectedMappingVersionId) return;
    setBusyKey('preview');
    setFeedback(null);
    try {
      const sampleRecords = JSON.parse(sampleJsonText) as Record<string, unknown>[];
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectMappingPreviewDocument,
        variables: {
          input: {
            mappingVersionId: selectedMappingVersionId,
            sampleRecords,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setPreviewResult(res.mappingPreview);
      setFeedback({
        kind: 'ok',
        message: `Side-effect-free preview complete: ${res.mappingPreview.succeededCount}/${res.mappingPreview.totalRecords} record(s) mapped cleanly.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Mapping preview failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          {mode === 'schemas' ? (
            <>
              <FileCode className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Source Schema Registry &amp; Compatibility Checks
            </>
          ) : (
            <>
              <Code2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Declarative Data Mapping Engine &amp; Live Preview
            </>
          )}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            void loadData();
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.kind === 'error' ? (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      ) : null}

      {/* SCHEMA REGISTRY VIEW */}
      {mode === 'schemas' ? (
        <section className="space-y-4">
          {schemas.map((s) => (
            <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-slate-900">{s.code}</h4>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-medium ${badgeClass(s.status)}`}
                    >
                      {s.status} · active v{s.activeVersionNumber}
                    </span>
                    {s.isSynthetic ? (
                      <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                        SYNTHETIC
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {s.sourceSystemName} ({s.sourceSystemCode}) · entity <code>{s.entityName}</code>
                  </p>
                </div>
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftSchemaId(s.id);
                      setDraftFieldsText(JSON.stringify(s.versions[0]?.fieldsJson ?? [], null, 2));
                    }}
                    className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    New Version Draft
                  </button>
                ) : null}
              </div>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-1.5 pr-3">Version</th>
                      <th className="py-1.5 pr-3">Status</th>
                      <th className="py-1.5 pr-3">Mode</th>
                      <th className="py-1.5 pr-3">SHA-256 Hash</th>
                      <th className="py-1.5 pr-3">Compatibility</th>
                      <th className="py-1.5 pr-3">Effective (SAST)</th>
                      <th className="py-1.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {s.versions.map((v) => {
                      const report = v.compatibilityReportJson as {
                        compatible?: boolean;
                        breakingChanges?: unknown[];
                      } | null;
                      return (
                        <tr key={v.id}>
                          <td className="py-2 pr-3 font-mono font-medium text-slate-900">
                            v{v.versionNumber}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={`rounded border px-2 py-0.5 text-[10px] font-medium ${badgeClass(v.status)}`}
                            >
                              {v.status}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-slate-700">{v.compatibilityMode}</td>
                          <td className="py-2 pr-3 font-mono text-[10px] text-slate-500">
                            {v.schemaHash.slice(0, 16)}…
                          </td>
                          <td className="py-2 pr-3">
                            {report ? (
                              report.compatible === false ? (
                                <span className="inline-flex items-center gap-1 text-red-700">
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Breaking ({report.breakingChanges?.length ?? 1})
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-emerald-700">
                                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  Compatible
                                </span>
                              )
                            ) : (
                              <span className="text-slate-400">Baseline</span>
                            )}
                          </td>
                          <td className="py-2 pr-3 text-slate-600">
                            {formatJohannesburg(v.effectiveFrom, true)}
                          </td>
                          <td className="py-2">
                            {canManage && v.status === 'draft' ? (
                              <button
                                type="button"
                                disabled={busyKey === `act-sch:${v.id}`}
                                onClick={() => {
                                  void handleActivateSchemaVersion(v.id);
                                }}
                                className="rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                              >
                                Activate
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {schemas.length === 0 && !loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              No versioned source schemas registered for this municipal tenant yet.
            </div>
          ) : null}

          {draftSchemaId ? (
            <form
              onSubmit={(e) => {
                void handleCreateSchemaVersion(e);
              }}
              className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 shadow-sm"
            >
              <h4 className="text-sm font-semibold text-slate-900">Create Draft Schema Version</h4>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <label className="text-xs font-medium text-slate-700">
                  Compatibility Mode
                  <select
                    value={draftCompatMode}
                    onChange={(e) => {
                      setDraftCompatMode(e.target.value as SchemaCompatibilityMode);
                    }}
                    className="ml-2 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="backward">backward</option>
                    <option value="forward">forward</option>
                    <option value="full">full</option>
                    <option value="none">none</option>
                  </select>
                </label>
              </div>
              <textarea
                aria-label="Schema fields JSON"
                rows={8}
                value={draftFieldsText}
                onChange={(e) => {
                  setDraftFieldsText(e.target.value);
                }}
                className="mt-3 w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-800"
              />
              <div className="mt-3 flex gap-2">
                <button
                  type="submit"
                  disabled={busyKey === 'create-schema-version'}
                  className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Save Draft &amp; Check Compatibility
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraftSchemaId(null);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </section>
      ) : null}

      {/* DATA MAPPING & LIVE PREVIEW VIEW */}
      {mode === 'mappings' ? (
        <section className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Saved Definitions */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h4 className="text-sm font-semibold text-slate-900">
                Registered Declarative Mappings ({mappings.length})
              </h4>
              <p className="text-xs text-slate-600">
                Strictly closed declarative JSON grammar — arbitrary JavaScript and unrestricted SQL are
                forbidden.
              </p>
              <div className="space-y-3">
                {mappings.map((m) => (
                  <div key={m.id} className="rounded-lg border border-slate-200 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{m.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {m.code} · {m.sourceSystemCode} → {m.targetEntity}
                        </div>
                      </div>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium ${badgeClass(m.status)}`}
                      >
                        {m.status} · v{m.activeVersionNumber}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1">
                      {m.versions.map((v) => (
                        <div
                          key={v.id}
                          className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="font-mono text-slate-700">
                            v{v.versionNumber} ({v.fieldMappings.length} fields · {v.valueMappings.length}{' '}
                            value maps)
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedMappingVersionId(v.id);
                              }}
                              className="text-emerald-700 underline hover:text-emerald-900"
                            >
                              Select for Preview
                            </button>
                            {canManage && v.status !== 'active' ? (
                              <button
                                type="button"
                                disabled={busyKey === `act-map:${v.id}`}
                                onClick={() => {
                                  void handleActivateMappingVersion(v.id);
                                }}
                                className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-medium text-emerald-800 hover:bg-emerald-50"
                              >
                                Activate
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {mappings.length === 0 && !loading ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    No declarative mappings registered yet.
                  </p>
                ) : null}
              </div>
            </div>

            {/* Interactive Side-Effect-Free Preview */}
            <form
              onSubmit={(e) => {
                void handleRunMappingPreview(e);
              }}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  Live Mapping Preview (Side-Effect-Free)
                </h4>
                <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-800">
                  Dry-Run · 0 DB Writes
                </span>
              </div>
              <label className="block text-xs font-medium text-slate-700">
                Mapping Version
                <select
                  aria-label="Mapping Version"
                  value={selectedMappingVersionId}
                  onChange={(e) => {
                    setSelectedMappingVersionId(e.target.value);
                  }}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Select mapping version…</option>
                  {mappings.flatMap((m) =>
                    m.versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {m.code} v{v.versionNumber} ({m.targetEntity})
                      </option>
                    )),
                  )}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Sample Source Records (JSON Array)
                <textarea
                  aria-label="Sample Source Records JSON"
                  rows={8}
                  value={sampleJsonText}
                  onChange={(e) => {
                    setSampleJsonText(e.target.value);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-800"
                />
              </label>
              <button
                type="submit"
                disabled={!selectedMappingVersionId || busyKey === 'preview'}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Run Mapping Preview
              </button>

              {previewResult ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-900">
                    <span>
                      Target: <code>{previewResult.targetEntity}</code> · Succeeded{' '}
                      {previewResult.succeededCount}/{previewResult.totalRecords}
                    </span>
                    <span className={previewResult.failedCount > 0 ? 'text-red-700' : 'text-emerald-700'}>
                      Failed: {previewResult.failedCount} · Warnings: {previewResult.warningCount}
                    </span>
                  </div>
                  <pre className="mt-2 max-h-60 overflow-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-100">
                    {JSON.stringify(previewResult.rows, null, 2)}
                  </pre>
                </div>
              ) : null}
            </form>
          </div>
        </section>
      ) : null}
    </div>
  );
}
