'use client';

import { Edit3, MapPin, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerCreateGeoAreaDocument,
  ControlTowerGeoAreasDocument,
  ControlTowerRetireGeoAreaDocument,
  ControlTowerUpdateGeoAreaDocument,
  type ControlTowerGeoAreasQuery,
  type GeoAreaKind,
} from '@/lib/queries';

type GeoAreaNode = ControlTowerGeoAreasQuery['geoAreas']['edges'][number]['node'];

const GEO_KINDS: { value: GeoAreaKind; label: string }[] = [
  { value: 'region', label: 'Region' },
  { value: 'ward', label: 'Ward' },
  { value: 'service_area', label: 'Service Area' },
  { value: 'dma', label: 'Water DMA' },
  { value: 'zone', label: 'Zone' },
];

export interface GeoAreasPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  roles?: readonly string[];
  fetchImpl?: typeof fetch;
}

export function GeoAreasPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  roles = [],
  fetchImpl,
}: GeoAreasPanelProps) {
  const [areas, setAreas] = useState<GeoAreaNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [newKind, setNewKind] = useState<GeoAreaKind>('ward');
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newSource, setNewSource] = useState('municipal-gis');
  const [newGeoJson, setNewGeoJson] = useState('');

  const [editing, setEditing] = useState<GeoAreaNode | null>(null);
  const [editName, setEditName] = useState('');
  const [editSource, setEditSource] = useState('');
  const [editGeoJson, setEditGeoJson] = useState('');

  const canManage = roles.includes('tenant_admin');

  const loadAreas = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerGeoAreasDocument,
        variables: { first: 50 },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setAreas(data.geoAreas.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : 'Failed to load geographic areas.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, fetchImpl, tenantSlug]);

  useEffect(() => {
    void loadAreas();
  }, [loadAreas]);

  const parseOptionalGeoJson = (raw: string): Record<string, unknown> | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('GeoJSON must be a valid Polygon or MultiPolygon JSON object.');
    }
    return parsed as Record<string, unknown>;
  };

  const handleCreate = async () => {
    if (!newCode.trim() || !newName.trim()) {
      setFeedback({ kind: 'error', message: 'Code and name are required.' });
      return;
    }
    let parsedGeo: Record<string, unknown> | null;
    try {
      parsedGeo = parseOptionalGeoJson(newGeoJson);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: `Invalid GeoJSON: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    setBusy('create');
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerCreateGeoAreaDocument,
        variables: {
          input: {
            kind: newKind,
            code: newCode.trim(),
            name: newName.trim(),
            geoJson: parsedGeo,
            source: parsedGeo ? newSource.trim() || 'municipal-gis' : null,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setNewCode('');
      setNewName('');
      setNewGeoJson('');
      setShowCreate(false);
      setFeedback({ kind: 'ok', message: 'Geographic area created.' });
      await loadAreas();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to create area.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing || !editName.trim()) return;
    let parsedGeo: Record<string, unknown> | null | undefined;
    try {
      parsedGeo = editGeoJson.trim() ? parseOptionalGeoJson(editGeoJson) : undefined;
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: `Invalid GeoJSON: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    setBusy(`edit:${editing.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerUpdateGeoAreaDocument,
        variables: {
          input: {
            id: editing.id,
            expectedVersion: editing.version,
            name: editName.trim(),
            ...(parsedGeo !== undefined
              ? { geoJson: parsedGeo, source: editSource.trim() || 'municipal-gis' }
              : {}),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setEditing(null);
      setFeedback({ kind: 'ok', message: 'Geographic area updated.' });
      await loadAreas();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to update area.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRetire = async (area: GeoAreaNode) => {
    setBusy(`retire:${area.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerRetireGeoAreaDocument,
        variables: { input: { id: area.id, expectedVersion: area.version } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Retired geographic area ${area.code}.` });
      await loadAreas();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to retire area.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900">Geographic Areas (PostGIS EPSG:4326)</h3>
          </div>
          <p className="text-xs text-slate-500">
            Regions, wards, service areas, water DMAs, and zones scoped by forced RLS and CASL geography
            scopes (CORE-6).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            {areas.length} area{areas.length === 1 ? '' : 's'}
          </span>
          {canManage ? (
            <button
              type="button"
              onClick={() => {
                setShowCreate((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Area
            </button>
          ) : null}
        </div>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`mb-4 rounded border px-3 py-2 text-xs ${
            feedback.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.message}
        </div>
      ) : null}

      {showCreate ? (
        <div className="mb-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <h4 className="text-sm font-semibold text-slate-900">Create Geographic Area</h4>
          <div className="grid gap-3 md:grid-cols-4">
            <label className="block text-xs text-slate-700">
              Kind
              <select
                aria-label="Geographic area kind"
                value={newKind}
                onChange={(e) => {
                  setNewKind(e.target.value as GeoAreaKind);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                {GEO_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-slate-700">
              Code
              <input
                type="text"
                aria-label="Geographic area code"
                value={newCode}
                onChange={(e) => {
                  setNewCode(e.target.value);
                }}
                placeholder="e.g. WARD-05"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block text-xs text-slate-700">
              Name
              <input
                type="text"
                aria-label="Geographic area name"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                }}
                placeholder="Ward 5 Coastal"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </label>
            <label className="block text-xs text-slate-700">
              Boundary Source
              <input
                type="text"
                aria-label="Boundary source"
                value={newSource}
                onChange={(e) => {
                  setNewSource(e.target.value);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </label>
          </div>
          <label className="block text-xs text-slate-700">
            Optional WGS 84 GeoJSON Polygon / MultiPolygon
            <textarea
              aria-label="GeoJSON boundary"
              rows={3}
              value={newGeoJson}
              onChange={(e) => {
                setNewGeoJson(e.target.value);
              }}
              placeholder='{"type":"Polygon","coordinates":[[[25.5,-33.9],[25.6,-33.9],[25.6,-33.8],[25.5,-33.8],[25.5,-33.9]]]}'
              className="mt-1 w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
              }}
              className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy === 'create'}
              onClick={() => {
                void handleCreate();
              }}
              className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
            >
              Save Area
            </button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <div className="mb-4 space-y-3 rounded-lg border border-sky-200 bg-sky-50/50 p-4">
          <h4 className="text-sm font-semibold text-slate-900">Edit Geographic Area: {editing.code}</h4>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-xs text-slate-700">
              Name
              <input
                type="text"
                aria-label="Edit geographic area name"
                value={editName}
                onChange={(e) => {
                  setEditName(e.target.value);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </label>
            <label className="block text-xs text-slate-700">
              Source
              <input
                type="text"
                aria-label="Edit boundary source"
                value={editSource}
                onChange={(e) => {
                  setEditSource(e.target.value);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </label>
          </div>
          <label className="block text-xs text-slate-700">
            Replace GeoJSON Boundary (optional)
            <textarea
              aria-label="Edit GeoJSON boundary"
              rows={3}
              value={editGeoJson}
              onChange={(e) => {
                setEditGeoJson(e.target.value);
              }}
              className="mt-1 w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(null);
              }}
              className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy === `edit:${editing.id}`}
              onClick={() => {
                void handleSaveEdit();
              }}
              className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              Update Area
            </button>
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
              <th className="pb-2 pr-4 font-medium">Code</th>
              <th className="pb-2 pr-4 font-medium">Name</th>
              <th className="pb-2 pr-4 font-medium">Kind</th>
              <th className="pb-2 pr-4 font-medium">Geometry</th>
              <th className="pb-2 pr-4 font-medium">Source</th>
              <th className="pb-2 pr-4 font-medium">Origin</th>
              {canManage ? <th className="pb-2 font-medium">Actions</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {areas.map((area) => (
              <tr key={area.id}>
                <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-800">{area.code}</td>
                <td className="py-2.5 pr-4 font-medium text-slate-900">{area.name}</td>
                <td className="py-2.5 pr-4 text-xs capitalize text-slate-600">
                  {area.kind.replace(/_/g, ' ')}
                </td>
                <td className="py-2.5 pr-4 text-xs text-slate-600">
                  {area.geoJson ? (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-800">
                      GeoJSON MultiPolygon
                    </span>
                  ) : (
                    <span className="text-slate-400">None</span>
                  )}
                </td>
                <td className="py-2.5 pr-4 font-mono text-xs text-slate-500">{area.source ?? '—'}</td>
                <td className="py-2.5 pr-4 text-xs">
                  {area.isSynthetic ? (
                    <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                      Synthetic
                    </span>
                  ) : (
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">Tenant</span>
                  )}
                </td>
                {canManage ? (
                  <td className="py-2.5">
                    {!area.validTo ? (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(area);
                            setEditName(area.name);
                            setEditSource(area.source ?? 'municipal-gis');
                            setEditGeoJson('');
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy === `retire:${area.id}`}
                          onClick={() => {
                            void handleRetire(area);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          Retire
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">Retired ({area.validTo})</span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
            {areas.length === 0 && !loading ? (
              <tr>
                <td colSpan={canManage ? 7 : 6} className="py-6 text-center text-xs text-slate-500">
                  No geographic areas found for this tenant.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
